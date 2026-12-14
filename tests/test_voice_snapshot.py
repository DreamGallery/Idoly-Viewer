import base64
import json
from pathlib import Path
import tempfile
import unittest

from index.message_index import read, save
from index.publish import snapshot_plan
from index.replay_pipeline import include_story_voices
from index.voice_snapshot import add_bank, fragment, MAX_CACHED_BANK


class VoiceSnapshotTests(unittest.TestCase):
    def test_only_trim_uncompressed_blocks_and_keep_the_decoded_prefix(self):
        bank = {'size': 30, 'blocks': [[0, 6, 10, 6, 0], [6, 8, 16, 5, 3], [14, 9, 21, 9, 0]],
                'clips': {'a': [4, 12], 'b': [11, 3]}, 'prefix': 'aabbccddeeff'}

        def spec(name):
            value = fragment(bank, name)
            self.assertTrue(value.startswith('#ip1.'))
            return json.loads(base64.b64decode(value[5:]))

        self.assertEqual(spec('a'), [30, 14, 0, 12, 'eeff', 2, 2, 0, 8, 5, 3, 2, 2, 0])
        self.assertEqual(spec('b'), [30, 16, 5, 3, '', 8, 5, 3])
        bank['blocks'][1][-1] = 1
        with self.assertRaisesRegex(ValueError, 'compression'):
            spec('a')
        bank['blocks'][1][-1] = 3
        bank['blocks'][1][2] += 1
        with self.assertRaisesRegex(ValueError, 'contiguous'):
            spec('a')

    def test_standalone_cues_also_use_the_matching_whole_bank(self):
        with tempfile.TemporaryDirectory() as tmp:
            data = Path(tmp)
            save(data / 'media-plan.json', {'voices': {'sud_vo_adv_b': 'sud_vo_adv_b'}, 'assets': {}})
            save(data / 'stories/adv_01.json', {'script': '[voice voice=sud_vo_adv_a-01-p01.wav]\n'
                                              '[voice voice=sud_vo_adv_b]\n[se se=sud_se_test]'})
            include_story_voices(data, {'assetBundleList': [{'name': 'sud_vo_adv_a'}, {'name': 'sud_vo_adv_a-01'}]})
            plan = read(data / 'media-plan.json')
            self.assertEqual(plan['voices'], {'sud_vo_adv_b': 'sud_vo_adv_b', 'sud_vo_adv_a-01-p01': 'sud_vo_adv_a-01'})
            self.assertEqual(list(plan['assets']), ['sud_vo_adv_a-01'])

    def test_hash_addressed_bank_serves_two_cues_without_publishing_private_index(self):
        with tempfile.TemporaryDirectory() as tmp:
            stage = Path(tmp)
            path = stage / 'raw' / ('4' * 32) / 'source.bundle'
            path.parent.mkdir(parents=True)
            path.write_bytes(b'original')
            refs, durations = {}, {}

            def link(source, target):
                target.parent.mkdir(parents=True, exist_ok=True)
                target.hardlink_to(source)

            add_bank(stage, path, {'sud_vo_phone_1': ['#ip1.YQ==', 543],
                                   'sud_vo_adv_1': ['#ip1.Yg==', 432]}, refs, durations, link)
            self.assertEqual(durations, {'sud_vo_phone_1': 543})
            save(stage / 'voice-index.json', refs)
            contents = ['/api/media/voice/' + key + '.ogg' for key in refs]
            save(stage / 'web/data/media/adv_a.json', contents)
            files, jobs = snapshot_plan(stage, public_base='https://media.example.test')
            self.assertEqual(len(jobs), 2)
            self.assertNotIn('voice-index.json', files)
            result = read(jobs[files['web/data/media/adv_a.json']][0])
            self.assertEqual(len(set(url.split('#')[0] for url in result)), 1)
            self.assertNotEqual(*result)
            self.assertTrue(result[0].startswith('https://media.example.test/idoly-v1/media/'))
            self.assertTrue(result[0].endswith('/voice.bin#ip1.YQ=='))
            self.assertEqual(read(stage / 'web/data/media/adv_a.json'), contents)
            self.assertEqual(path.read_bytes(), b'original')
            with path.open('a+b') as fp:
                fp.truncate(MAX_CACHED_BANK + 1)
            _, grown = snapshot_plan(stage)
            self.assertTrue(any(key.endswith('/voice-large.bin') for key in grown))

    def test_no_missing_or_split_voices_can_be_published(self):
        with tempfile.TemporaryDirectory() as tmp:
            stage = Path(tmp)
            save(stage / 'web/data/media/story.json', ['/api/media/voice/sud_vo_adv_1.ogg'])
            with self.assertRaisesRegex(ValueError, 'Unresolved voice'):
                snapshot_plan(stage)
            (stage / 'media/voice').mkdir(parents=True)
            (stage / 'media/voice/sud_vo_adv_1.flac').write_bytes(b'fLaC')
            with self.assertRaisesRegex(ValueError, 'per-line'):
                snapshot_plan(stage)
