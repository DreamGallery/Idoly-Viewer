from contextlib import nullcontext
import gzip
from pathlib import Path
from types import SimpleNamespace
import tempfile
import unittest
from unittest.mock import patch

from index.message_index import read, save
from index.publish import snapshot_plan, upload_batch
from index.replay_kit import BAKED, BUILD, UI, collect, ending_titles, verify
from index.replay_scene import embedded_sky
from index.replay_snapshot import material_maps, rig_names, texture_names


class KitTests(unittest.TestCase):
    def test_missing_story_source_cannot_create_a_kit_without_any_effects(self):
        with tempfile.TemporaryDirectory() as tmp:
            root = Path(tmp)
            with self.assertRaisesRegex(ValueError, 'No story scripts'):
                collect(root, root / 'pack', root / 'missing', {'assetBundleList': []})
            self.assertFalse((root / 'pack').exists())

    def test_ending_titles_only_export_labels_and_local_choice_numbers(self):
        with tempfile.TemporaryDirectory() as tmp:
            root = Path(tmp)
            episode = 'love-event-story-2305-008-a'
            rules = [{'next': 'branch-b'}, {'ending': 'good', 'all': [{'group': 2, 'choice': 3}]},
                     {'ending': 'fallback'}]
            data = {'endings': [{'id': 'good', 'name': 'A'}, {'id': 'fallback', 'name': 'B'}],
                    'episodes': {episode: {'outcomes': rules}}, 'other': 'omit'}
            file = root / 'love-event.json'
            save(file, data)
            self.assertEqual(ending_titles(root), {episode: [
                {'name': 'A', 'choices': [[1, 2]]}, {'name': 'B', 'choices': []},
            ]})
            rules[1]['all'][0]['choice'] = 0
            save(file, data)
            with self.assertRaisesRegex(ValueError, 'choice'):
                ending_titles(root)

    def test_collect_limits_files_and_detects_changes_before_conversion(self):
        with tempfile.TemporaryDirectory() as tmp:
            path = Path(tmp)
            src, pack = path / 'art', path / 'pack'
            save(src / 'ui/han.json', {'pages': ['han-0.png']})
            save(src / 'plan.json', {'private': 'not public'})
            for name in (*UI, *BAKED, *BUILD, 'ui/han-0.png', 'effects/eff_ps_adv_a.bundle'):
                file = src / name
                file.parent.mkdir(parents=True, exist_ok=True)
                file.write_bytes(b'export')
            save(path / 'scripts/intro.json', {'script': '[effect effect=eff_ps_adv_a]'})
            record = {'name': 'eff_ps_adv_a', 'md5': '1' * 32}
            collect(src, pack, path / 'scripts', {'assetBundleList': [record]})
            self.assertFalse((pack / 'plan.json').exists())
            self.assertEqual(len(verify(pack)), 64)
            with self.assertRaisesRegex(ValueError, 'Editor export'):
                verify(pack, {'eff_ps_adv_a': '2' * 32})
            (pack / BUILD[0]).write_bytes(b'changed')
            with self.assertRaisesRegex(ValueError, 'checksum'):
                verify(pack)
            with self.assertRaisesRegex(ValueError, 'kit.json'):
                verify(path / 'missing')

    def test_auxiliary_and_scene_maps_only_publish_bound_textures(self):
        keys = texture_names({'SkyMap': 'sky', 'meshes': [{'groups': [{'BaseMap': 'stone.ktx', 'DefMap': 'wall'}]}]})
        self.assertEqual(set(material_maps(keys, 'models/')), {'models/sky.png', 'models/stone.ktx', 'models/wall.png'})
        self.assertEqual(list(rig_names({'fixtures': [{'NoiseMap': 'laser'}], 'unused': 'private'})), ['laser'])
        with self.assertRaises(ValueError):
            list(material_maps(['../unsafe'], 'models/'))

    def test_local_sky_materials_are_distinct_from_an_unresolved_reference(self):
        black = SimpleNamespace(r=0, g=0, b=0, a=0.5)
        shader = SimpleNamespace(m_ParsedForm=SimpleNamespace(m_Name='Skybox/Cubemap'))
        mat = SimpleNamespace(m_Shader=SimpleNamespace(read=lambda: shader),
                              m_SavedProperties=SimpleNamespace(m_Colors=[('_Tint', black)]), m_Name='black')
        self.assertEqual(embedded_sky(mat), {'SkyMode': 'black'})
        black.r = .5
        with self.assertRaises(ValueError):
            embedded_sky(mat)
        mat.m_Name = 'Default-Skybox'
        shader.m_ParsedForm.m_Name = 'Skybox/Procedural'
        self.assertEqual(embedded_sky(mat), {'SkyMode': 'procedural'})


class ReplaySnapshotTests(unittest.TestCase):
    def test_publish_deduplicates_sound_and_scopes_execution_to_pinned_build(self):
        with tempfile.TemporaryDirectory() as tmp:
            stage = Path(tmp) / 'release'
            root = stage / 'replay'
            for name in ('catalog', 'roster'):
                save(stage / ('web/data/' + name + '.json'), {})
            save(root / 'talks.json', [{'zhTitle': 'private', 'lines': [{'zh': 'private', 'voice': 'sud_vo_home_k'}]}])
            save(root / 'audio-voices.json', ['sud_vo_home_k'])
            save(root / 'plan.json', {'private': 'unsafe'})
            (root / 'Build').mkdir()
            (root / 'Build/Replay.wasm').write_bytes(b'wasm')
            voice = 'media/voice/' + 'a'*32 + '.bank'
            save(stage / 'voice-index.json', {'sud_vo_home_k': [voice, '#ip1.QQ==']})
            (stage / 'media/voice').mkdir(parents=True)
            (stage / voice).write_bytes(b'bank')
            song = 'sud_music_short_a-001.flac'
            (root / song).write_bytes(b'music')
            (stage / 'media/voice' / song).write_bytes(b'music')
            packed = gzip.compress(b'mips', mtime=0)
            (root / 'texture.ktx.gz').write_bytes(packed)
            inventory = ({'Build/Replay.wasm'}, {'audio-voices.json', 'talks.json', 'texture.ktx', song})
            with patch('index.replay_snapshot.referenced', return_value=inventory):
                files, jobs = snapshot_plan(stage, public_base='https://cdn.example.test', prefix='media/test')
                self.assertEqual((files, jobs), snapshot_plan(stage, public_base='https://cdn.example.test', prefix='media/test'))
            self.assertFalse(any('plan.json' in k for k in files))
            for kind in ('catalog', 'roster'):
                self.assertEqual(read(jobs[files[f'web/data/{kind}.json']][0])['replay'], {'schema': 1})
            table = read(stage / 'public-export/replay/files.json')
            self.assertEqual(table['media'], 'https://cdn.example.test/media/test/media/')
            self.assertNotIn('Build/Replay.wasm', table['files'])
            self.assertEqual(table['names'][table['files'][song]], song)
            self.assertEqual(sum(k.endswith('.flac') for k in jobs), 1)
            self.assertTrue(files['web/catalog/replay/Build/Replay.wasm'].endswith('replay.wasm.gz'))
            def lookup(name, suffix):
                return jobs['media/' + table['files'][name] + '/replay.' + suffix + '.gz'][0].read_bytes()
            self.assertEqual(lookup('texture.ktx', 'ktx'), packed)
            talk = gzip.decompress(lookup('talks.json', 'json'))
            self.assertIn(b'/voice.bin#ip1.QQ==', talk)
            self.assertNotIn(b'private', talk)
            self.assertIn('zhTitle', read(root / 'talks.json')[0])

    @patch('index.publish._batch_transfer', lambda client, workers: nullcontext(client))
    def test_upload_preserves_browser_content_type_and_compression(self):
        with tempfile.TemporaryDirectory() as tmp:
            path = Path(tmp) / 'Replay.wasm.gz'
            path.write_bytes(gzip.compress(b'wasm'))
            sha = 'a'*64
            key = 'text/' + sha + '/replay.wasm.gz'
            headers = {}
            def upload(*args, **kwargs):
                headers.update(kwargs['extra_args'])
            with patch('index.publish.inventory_for', return_value={key: path.stat().st_size}):
                upload_batch(SimpleNamespace(upload_file=upload), 'storage', 'site', {key: (path, sha)}, 'test', 1, {})
            self.assertEqual(headers['ContentEncoding'], 'gzip')
            self.assertEqual(headers['ContentType'], 'application/wasm')
            self.assertIn('no-transform', headers['CacheControl'])


class TextureBatchTests(unittest.TestCase):
    def test_only_identical_consumers_share_a_payload_and_each_span_decodes_exactly(self):
        from index.replay_snapshot import texture_batches
        from index.publish import digest
        with tempfile.TemporaryDirectory() as tmp:
            root = Path(tmp)
            jobs, refs, table, raw = {}, {}, {}, {}
            for i, (name, part) in enumerate([('a', 'one'), ('b', 'one'), ('c', 'one'),
                                                ('d', 'two'), ('e', 'one')]):
                path = root / (name + '.ktx.gz')
                # A full payload, not just the first mip of each texture.
                raw[name] = b'\xabKTX 11\xbb\r\n\x1a\n' + bytes([i]) * (60 if name != 'e' else 200)
                path.write_bytes(gzip.compress(raw[name], mtime=0))
                sha = table[name] = digest(path)
                jobs['media/' + sha + '/replay.ktx.gz'] = path, sha
                refs[name] = {part}
            table['alias'] = table['c']
            refs['alias'] = {'two'}
            before = table.copy()
            with patch('index.replay_snapshot.PACK_LIMIT', 150):
                texture_batches(refs, table, jobs, root / 'export')
            self.assertEqual(len(jobs), 4)
            self.assertEqual(table['a'].split('#')[0], table['b'].split('#')[0])
            for name in ('a', 'b'):
                sha, span = table[name].split('#')
                packed, _ = jobs['media/' + sha + '/replay.ktx.gz']
                start, size = map(int, span.split(','))
                self.assertEqual(gzip.decompress(packed.read_bytes())[start:start + size], raw[name])
            for name in ('alias', 'c', 'd', 'e'):
                self.assertEqual(table[name], before[name])
