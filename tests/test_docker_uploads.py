"""Exercise the real boto3 scheduler without credentials or network requests."""
from collections import Counter
from pathlib import Path
import tempfile
import threading
import time
import unittest
from unittest.mock import patch

import boto3
from boto3.s3.transfer import TransferConfig

from index.publish import upload_batch


class UploadBudgetTests(unittest.TestCase):
    def setUp(self):
        folder = tempfile.TemporaryDirectory()
        self.addCleanup(folder.cleanup)
        self.root = Path(folder.name)
        self.s3 = boto3.client('s3', region_name='auto', endpoint_url='https://r2.invalid',
                               aws_access_key_id='test', aws_secret_access_key='test')

    def jobs(self, sizes):
        jobs = {}
        for i, parts in enumerate(sizes):
            path = self.root / f'{i}.bin'
            # Sparse files let the SDK schedule real parts without sending bytes.
            with path.open('wb') as stream:
                stream.truncate(parts * TransferConfig().multipart_chunksize or 32)
            sha = f'{i:064x}'
            jobs[f'media/{sha}/{path.name}'] = (path, sha)
        return jobs

    def check_budget(self, workers, sizes):
        jobs = self.jobs(sizes)
        stored = {key: path.stat().st_size for key, (path, _) in jobs.items()}
        lock = threading.Lock()
        filled = threading.Event()
        counts = Counter()
        running = sending = peak = 0

        def request(operation, args):
            nonlocal running, sending, peak
            data = operation in ('PutObject', 'UploadPart')
            with lock:
                counts[operation] += 1
                running += 1
                sending += int(data)
                peak = max(peak, running)
                if sending >= workers:
                    filled.set()
            try:
                if data:
                    self.assertTrue(filled.wait(timeout=5), 'Upload pool never filled')
                    time.sleep(0.005)  # Give any extra per-file pools time to overlap.
                    return {'ETag': '"part"'}
                if operation == 'CreateMultipartUpload':
                    return {'UploadId': args['Key']}
                self.assertEqual(operation, 'CompleteMultipartUpload')
                return {}
            finally:
                with lock:
                    running -= 1
                    sending -= int(data)

        # Patch only the API boundary. The real transfer manager still chooses
        # between single PUT and multipart and schedules every individual part.
        with patch.object(self.s3, '_make_api_call', side_effect=request), \
                patch('index.publish.inventory_for', return_value=stored):
            upload_batch(self.s3, 'bucket', 'prefix', jobs, 'test', workers, inventory={})
        self.assertEqual(peak, workers)
        self.assertEqual(counts['PutObject'], sizes.count(0))
        self.assertEqual(counts['UploadPart'], sum(sizes))
        self.assertEqual(counts['CreateMultipartUpload'], len(sizes) - sizes.count(0))
        self.assertEqual(counts['CompleteMultipartUpload'], counts['CreateMultipartUpload'])

    def test_files_and_parts_share_request_slots(self):
        for workers, sizes in [(1, [3, 0]), (2, [0, 4, 4, 0]), (4, [12] * 4),
                               (4, [0, 5, 0, 5, 0, 0]), (8, [0] * 12)]:
            with self.subTest(workers=workers, sizes=sizes):
                self.check_budget(workers, sizes)

    def test_one_large_file_can_use_all_slots(self):
        self.check_budget(4, [8])

    def test_failed_part_aborts_and_stops_queued_files(self):
        jobs = self.jobs([4, 0, 0])
        operations = []

        def fail_part(operation, args):
            operations.append(operation)
            if operation == 'CreateMultipartUpload':
                return {'UploadId': 'broken'}
            if operation == 'UploadPart':
                raise RuntimeError('part failed')
            self.assertEqual(operation, 'AbortMultipartUpload')
            self.assertEqual(args['UploadId'], 'broken')
            return {}

        with patch.object(self.s3, '_make_api_call', side_effect=fail_part), \
                self.assertRaisesRegex(RuntimeError, 'part failed'):
            upload_batch(self.s3, 'bucket', 'prefix', jobs, 'test', 1, inventory={})
        self.assertEqual(operations, ['CreateMultipartUpload', 'UploadPart', 'AbortMultipartUpload'])

    def test_complete_inventory_never_starts_transfer_pool(self):
        jobs = self.jobs([3, 0])
        inventory = {key: path.stat().st_size for key, (path, _) in jobs.items()}
        with patch('index.publish._batch_transfer') as pool:
            upload_batch(self.s3, 'bucket', 'prefix', jobs, 'test', 4, inventory)
        pool.assert_not_called()
