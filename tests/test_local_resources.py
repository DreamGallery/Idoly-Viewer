import hashlib
from pathlib import Path
import tempfile
import unittest
from unittest.mock import patch

from index.local_resources import objects, sync


def entry(name, data):
    return {'name': name, 'md5': hashlib.md5(data).hexdigest(), 'size': len(data)}


class ResourcesTest(unittest.TestCase):
    def setUp(self):
        root = tempfile.TemporaryDirectory()
        self.addCleanup(root.cleanup)
        self.cache = Path(root.name)
        self.first = entry('first', b'original')
        self.second = entry('second', b'second')
        self.manifest = {
            'revision': 42,
            'assetBundleList': [self.first, {**self.first, 'name': 'alias'}, {'state': 4}],
            'resourceList': [self.second],
        }

    def test_resumes_only_absent_distinct_objects(self):
        saved = self.cache / self.first['md5'] / 'source.bundle'
        saved.parent.mkdir()
        saved.write_bytes(b'original')
        with patch('index.local_resources.download_raw') as download:
            errors, missing = sync(self.manifest, self.cache)
            self.assertFalse(errors)
            self.assertEqual(missing, [('resourceList', self.second)])
            download.assert_not_called()
            self.assertEqual(sync(self.manifest, self.cache, fetch=True), ({}, []))
            download.assert_called_once()
            self.assertEqual(download.call_args.args[1:3], ('resourceList', self.second))

    def test_bad_input_or_corruption_is_never_silently_replaced(self):
        saved = self.cache / self.first['md5'] / 'source.bundle'
        saved.parent.mkdir()
        saved.write_bytes(b'corrupt!')
        with patch('index.local_resources.download_raw') as download:
            errors, _ = sync(self.manifest, self.cache, fetch=True, exclude=[self.second['md5']])
            self.assertIn('Checksum mismatch', errors['first'])
            download.assert_not_called()
            self.assertEqual(saved.read_bytes(), b'corrupt!')
        self.manifest['resourceList'].append({**self.first, 'size': 900})
        with self.assertRaises(ValueError):
            objects(self.manifest)
        self.manifest['resourceList'] = [{**self.second, 'name': '../unsafe'}]
        with self.assertRaises(ValueError):
            objects(self.manifest)

