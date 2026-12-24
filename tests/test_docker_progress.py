import hashlib
import io
import json
import tempfile
import threading
import unittest
from concurrent.futures import ThreadPoolExecutor
from contextlib import redirect_stdout
from pathlib import Path
from unittest.mock import patch

from index import local_resources, replay_mv_catalog, replay_pipeline, replay_story
from index.progress import AssetProgress, elapsed, size_text
from index.publish import Progress


class UpdaterProgressTests(unittest.TestCase):
    def setUp(self):
        self.root = Path(self.enterContext(tempfile.TemporaryDirectory()))
        self.output = self.enterContext(redirect_stdout(io.StringIO()))

    def test_sizes_and_elapsed_time_have_distinct_units(self):
        self.assertEqual([size_text(n) for n in (7, 2048, 2361805, 3 * 1024**3)],
                         ['7 B', '2.00 KiB', '2.25 MiB', '3.00 GiB'])
        self.assertEqual([elapsed(n) for n in (.1, 7.2, 176, 3742)],
                         ['<1s', '7s', '2m 56s', '1h 02m 22s'])

    def test_optional_stages_do_not_emit_empty_ratios(self):
        with AssetProgress('No images', 0):
            pass
        with Progress('No transfers', 0):
            pass
        with AssetProgress('Replay: checking dependencies') as task:
            task.summary = '5 UI files, 7 playback files'
        rows = self.output.getvalue().splitlines()
        self.assertEqual(len(rows), 1)
        self.assertIn('checking dependencies | 5 UI files, 7 playback files | elapsed', rows[0])

    def test_one_uploaded_file_is_one_line(self):
        with Progress('R2: release map', 1) as task:
            task.transfer(512)
            task.finish('uploaded')
        rows = self.output.getvalue().splitlines()
        self.assertEqual(len(rows), 1)
        self.assertIn('1/1 file | uploaded=1 skipped=0 failed=0 | transferred=512 B', rows[0])

    def test_short_image_batch_prints_one_summary_and_counts_reused_files(self):
        cache = self.root / 'cache'
        source = b'fixture'
        md5 = hashlib.md5(source).hexdigest()
        (cache / md5).mkdir(parents=True)
        (cache / md5 / 'source.bundle').write_bytes(source)
        names = [f'img_card_full_{n}' for n in range(530)]
        items = [dict(name=name, md5=md5, size=len(source)) for name in names]
        manifest = self.root / 'manifest.json'
        manifest.write_text(json.dumps({'assetBundleList': items}))
        out = self.root / 'replay'

        def save_texture(name, path, target):
            target.write_bytes(b'\x89PNG\r\n\x1a\n' + bytes(1016))

        with patch.object(replay_story, 'references', return_value=(set(), set(names))), \
             patch.object(replay_story, 'texture', side_effect=save_texture) as texture:
            replay_story.build(self.root, manifest, cache, out, images_only=True)
            replay_story.build(self.root, manifest, cache, out, images_only=True)
        self.assertEqual(texture.call_count, 530)
        lines = self.output.getvalue().splitlines()
        self.assertEqual(len(lines), 2)
        self.assertIn('story images | 530/530 | 530.00 KiB written', lines[0])
        self.assertIn('530/530 | 530 cached', lines[1])
        self.assertNotIn('written', lines[1])
        self.assertNotIn('img_card_full_', self.output.getvalue())

    def test_live_summary_preserves_durations_in_catalog_only(self):
        master = self.root / 'Music.json'
        master.write_text('[]')
        out = self.root / 'mv'
        versions = []
        for i, kind in enumerate(('movie', 'live', '360', 'special')):
            row = dict(id=f'song-{i:03}', kind=kind, duration=129.375)
            folder = out / row['id']
            folder.mkdir(parents=True)
            (folder / 'cover.webp').touch()
            (folder / 'audio.json').write_text(json.dumps({'duration': row['duration']}))
            versions.append((row, 'cover', 'movie'))
        expected = [row.copy() for row, _, _ in versions]
        replay_mv_catalog.write(out / 'songs.json', expected)
        with patch.object(replay_mv_catalog, 'performances', return_value=iter(versions)), \
             patch.object(replay_mv_catalog, 'prepare_sources', return_value=({}, None, None)), \
             patch.object(replay_mv_catalog, 'validate_live'), \
             patch.object(replay_mv_catalog, 'movie_duration', return_value=129.375):
            replay_mv_catalog.catalogue(master, master, self.root, out, self.root, reuse=True)
        self.assertEqual(replay_mv_catalog.read(out / 'songs.json'), expected)
        lines = self.output.getvalue().splitlines()
        self.assertEqual(len(lines), 1)
        self.assertIn('LIVE performances | 4/4 | 4 cached', lines[0])
        self.assertIn('3D=1, 360°=1, 2D MV=1, special=1', lines[0])
        self.assertNotIn('129.375', lines[0])
        self.assertNotIn('song-', lines[0])

    def test_heartbeat_runs_during_blocking_work_and_stops_before_summary(self):
        signal = threading.Event()
        log = []

        def capture(message, **kwargs):
            log.append(message)
            if '1/2' in message:
                signal.set()

        progress = AssetProgress('Replay: story scenes', 2)
        progress.interval = .01
        with patch('builtins.print', side_effect=capture), progress:
            for item in progress.track(['scene_1', 'scene_2']):
                if item == 'scene_2':
                    self.assertTrue(signal.wait(2))
        self.assertFalse(progress.thread.is_alive())
        self.assertTrue(any('1/2' in row for row in log[:-1]))
        self.assertIn('2/2', log[-1])
        self.assertTrue(all('elapsed ' in row and 'scene_' not in row for row in log))

    def test_failed_asset_is_not_counted_and_exception_is_not_swallowed(self):
        with self.assertRaisesRegex(ValueError, 'invalid geometry'), AssetProgress('Replay: scenes', 3) as task:
            for item in task.track(['good_1', 'bad_2', 'pending_3']):
                if item == 'bad_2':
                    raise ValueError('invalid geometry')
        self.assertIn('failed at bad_2 | 1/3', self.output.getvalue())
        self.assertFalse(task.thread.is_alive())

    def test_parallel_failures_do_not_log_urls_or_exception_details(self):
        def fail(name):
            raise OSError('private error')

        with self.assertRaises(OSError), AssetProgress('Assets', 1) as task, ThreadPoolExecutor(2) as pool:
            list(task.map(pool, fail, ['https://example.invalid/media?private=1']))
        self.assertIn('failed | 0/1', self.output.getvalue())
        self.assertNotIn('private', self.output.getvalue())
        self.assertNotIn('https', self.output.getvalue())
        self.assertFalse(task.thread.is_alive())

    def test_parallel_totals_follow_worker_completion_not_result_order(self):
        release = threading.Event()
        ready = threading.Event()

        def work(index):
            if index == 0:
                self.assertTrue(release.wait(2))
            if index == 2:
                ready.set()
            return index

        with AssetProgress('Assets', 3) as task, ThreadPoolExecutor(2) as pool:
            results = task.map(pool, work, range(3))
            try:
                self.assertTrue(ready.wait(2))
                self.assertIn(task.done, (1, 2))
            finally:
                release.set()
            self.assertEqual(list(results), [0, 1, 2])
        self.assertIn('3/3', self.output.getvalue())

    def test_cache_failure_reports_one_sanitized_example(self):
        errors = {'img_example': 'Checksum mismatch', 'next': 'private error'}
        with patch.object(replay_pipeline.replay_kit, 'verify'), \
             patch.object(replay_pipeline.replay_kit, 'dependencies'), \
             patch.object(local_resources, 'sync', return_value=(errors, [])), \
             self.assertRaisesRegex(ValueError, '2 failed.*img_example.*Checksum mismatch') as failed:
            replay_pipeline.convert(self.root, self.root, self.root, {}, self.root, self.root, self.root, 2, '')
        self.assertNotIn('private', str(failed.exception))

    def test_download_progress_is_per_batch_not_per_200_assets(self):
        items = [dict(name=f'asset_{i}', md5=f'{i:032x}', size=1024) for i in range(401)]
        manifest = dict(revision=1, assetBundleList=items, resourceList=[])

        def download(*args, on_download, **kwargs):
            on_download(1024)

        with patch.object(local_resources, 'download_raw', side_effect=download):
            self.assertEqual(local_resources.sync(manifest, self.root, fetch=True), ({}, []))
        rows = self.output.getvalue().splitlines()
        self.assertEqual(len(rows), 2)
        self.assertIn('401 missing (401.00 KiB)', rows[0])
        self.assertIn('401/401 files', rows[1])
        self.assertIn('downloaded=401.00 KiB', rows[1])
        self.assertNotIn('asset_', self.output.getvalue())


if __name__ == '__main__':
    unittest.main()
