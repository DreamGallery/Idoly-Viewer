import tempfile
import unittest
from pathlib import Path
from unittest.mock import patch

from index import replay_pipeline as replay
from index.film_supplements import placements
from index.message_index import read, save


class ReplayReuseTests(unittest.TestCase):
    def setUp(self):
        work = tempfile.TemporaryDirectory()
        self.addCleanup(work.cleanup)
        self.root = Path(work.name)
        self.stage = self.root / 'candidate'
        self.data = self.stage / 'web/data'
        self.manifest = self.root / 'manifest.json'
        self.tables = {'tables': {'Stage': 'original'}}
        self.script = self.data / 'stories/adv_sample.json'
        self.plan = self.data / 'media-plan.json'
        self.clip = 'sud_vo_adv_sample'
        self.raw = f'[voice voice={self.clip}]'
        self.anchor = next(iter(placements()))[1]
        save(self.manifest, {'assetBundleList': []})
        save(self.data / 'directory.json', {
            'revision': 1, 'provenance': {'translationCommit': 'v1'},
            'stories': {self.anchor: {'group': 'g', 'indexVisible': True}},
            'nodes': {'g': {'stories': [self.anchor], 'label': 'title'}},
        })
        save(self.data / 'roster.json', {'characters': [{'id': 'ktn'}]})
        save(self.data / 'catalog.json', {'stories': [{'id': 'adv_sample', 'category': 'main'}]})
        save(self.script, {'script': self.raw})
        save(self.data / 'media' / self.script.name, {'voices': {'lines': []}})
        save(self.plan, {'voices': {self.clip: 'source'}, 'assets': {}})

    def key(self):
        scripts = replay.include_story_voices(self.data, read(self.manifest))
        return replay.identity(self.data, self.manifest, self.tables, 'kit', scripts)

    def test_translation_only_update_reuses_verified_files_and_includes_extra_voices(self):
        previous = self.root / 'current'
        save(previous / 'replay-input.json', self.key())
        for name in ('plan.json', 'fitting-voices.json'):
            save(previous / 'replay' / name, {'voices': {'reaction': 'b'}, 'assets': {}})
        save(self.script, {'script': self.raw, 'title': 'translated', 'aiLines': 2})
        directory = self.data / 'directory.json'
        save(directory, {**read(directory), 'provenance': {'translationCommit': 'v2'}})
        catalog = self.data / 'catalog.json'
        obj = read(catalog)
        obj['stories'][0].update(translationStatus='reviewed', translatedTitle='translated')
        save(catalog, obj)
        with patch.object(replay, 'convert') as converter:
            replay.prepare(self.root, self.stage, self.root, self.manifest, read(self.manifest), 2,
                           master_info=self.tables, kit_id='kit', inputs=self.root, previous=previous)
            converter.assert_not_called()
        self.assertTrue((previous / 'replay/plan.json').samefile(self.stage / 'replay/plan.json'))
        self.assertEqual(read(self.plan)['voices']['reaction'], 'b')

    def test_source_cast_stage_audio_and_film_placements_all_invalidate_export(self):
        baseline = self.key()
        directory = read(self.data / 'directory.json')
        directory['nodes']['g']['stories'].append('adv_new')
        for path, change in (
            (self.script, {'script': self.raw + '\n[actor id=ktn]'}),
            (self.data / 'media' / self.script.name, {'voices': {'lines': [1]}}),
            (self.plan, {'voices': {self.clip: 'another-bank'}, 'assets': {}}),
            (self.data / 'roster.json', {'characters': [{'id': 'ngs'}]}),
            (self.data / 'directory.json', directory),
            (self.manifest, {'assetBundleList': [], 'revision': 2}),
        ):
            with self.subTest(path=path.name):
                before = read(path)
                save(path, change)
                self.assertNotEqual(baseline, self.key())
                save(path, before)
        self.tables['tables']['Stage'] = 'new'
        self.assertNotEqual(baseline, self.key())

    def test_stale_checksum_cannot_reuse_previous_export(self):
        save(self.script, {'script': self.raw, 'sourceHash': 'stale'})
        with self.assertRaisesRegex(ValueError, 'checksum'):
            self.key()
