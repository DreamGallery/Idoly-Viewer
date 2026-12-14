from copy import deepcopy
from pathlib import Path
from types import SimpleNamespace
import unittest
from unittest.mock import patch

from index.replay_mv_catalog import catalogue, performances, small_changes
from index.replay_mv_motion import actor_pointers
from index.replay_mv_timeline import audio, remap_references


def track(asset, **extra):
    return dict({'id': 'music-' + asset, 'assetId': asset, 'name': asset, 'singer': 'test', 'order': 1,
                 'is3DAvailable': True, 'is360LiveExist': False, 'mvAssetId': '', 'displayCharacterAmount': 1,
                 'originalCharacterIds': ['char-mna'], 'notSelectableStageTypes': [], 'colorVariation': '000',
                 'selectableStageIds': []}, **extra)


class LiveCatalogTests(unittest.TestCase):
    def test_multiple_editions_and_stage_rules(self):
        catalog = list(performances([
            track('sun-001', is360LiveExist=True, selectableStageIds=['stage-live-unique-004-00']),
            track('sun-001-noaudience'),
            track('hsm-008'),
            track('sun-001', id='music-mv-002', is3DAvailable=False,
                  originalCharacterIds=['char-mna', 'char-kor'], mvAssetId='mov_mv_mv-002-short'),
            track('sun-003', is3DAvailable=False)
        ]))
        self.assertEqual([r['kind'] for r, _, _ in catalog], ['live', '360', 'live', 'special', 'movie'])
        self.assertEqual(catalog[1][0]['id'], 'sun-001-360')
        self.assertEqual(catalog[1][0]['defaultStageId'], 'stage-live-unique-004-00')
        self.assertEqual(catalog[1][1], catalog[2][1])
        self.assertFalse(catalog[2][0]['audience'])
        self.assertEqual(catalog[3][0]['cast'], [])
        self.assertEqual(catalog[4][0]['id'], 'mv-002')
        self.assertEqual(catalog[4][0]['cast'], ['mna', 'kor'])

    def test_panorama_stage_overrides_do_not_restrict_the_regular_live(self):
        expected = {'hsm-003': '01-00', 'hsm-015': '03-00', 'liz-005': '01-01', 'sun-004': '00-00'}
        for song, suffix in expected.items():
            with self.subTest(song=song):
                source = track(song, is360LiveExist=True)
                live, panorama = [r for r, _, _ in performances([source])]
                self.assertEqual(live['selectableStageIds'], [])
                self.assertEqual(source['selectableStageIds'], [])
                self.assertEqual(panorama['selectableStageIds'], ['stage-live-dome-' + suffix])
                self.assertEqual(panorama['defaultStageId'], 'stage-live-dome-' + suffix)
                source['selectableStageIds'] = ['stage-live-dome-04-00']
                self.assertEqual(list(performances([source]))[1][0]['defaultStageId'], 'stage-live-dome-04-00')

    def test_showcase_groups_recordings_across_editions_but_keeps_covers_separate(self):
        music = [
            track('moon-001', is360LiveExist=True),
            track('moon-001-noaudience'), track('moon-001-gwhs-01'),
            track('moon-001', id='music-mv-001', is3DAvailable=False, mvAssetId='movie'),
            track('moon-001-sun', name='moon-001', singer='Sunny', order=2),
            track('moon-001-unit', name='moon-001', singer='Guest', order=3),
            track('moon-002', is3DAvailable=False),
            track('moon-002', id='music-mv-002', is3DAvailable=False, mvAssetId='movie'),
        ]
        filters = [dict(id='showcase-music-filter-group-sun', name='Sunny')]
        showcase = [
            dict(musicId='music-mv-001', showcaseMusicFilterId='showcase-music-filter-group-moon', order=11002),
            dict(musicId='music-moon-002', showcaseMusicFilterId='showcase-music-filter-group-moon', order=11003),
        ]
        versions = {r['id']: (r['category'], r['categoryOrder']) for r, _, _ in performances(music, showcase, filters)}
        for key in ('moon-001', 'moon-001-360', 'moon-001-noaudience', 'moon-001-gwhs-01', 'mv-001'):
            self.assertEqual(versions[key], ('moon', 11002))
        self.assertEqual(versions['mv-002'], ('moon', 11003))
        self.assertEqual(versions['moon-001-sun'][0], 'sun')
        self.assertEqual(versions['moon-001-unit'][0], 'other')
        self.assertGreater(versions['moon-001-sun'][1], versions['mv-002'][1])
        self.assertLess(versions['moon-001-sun'][1], versions['moon-001-unit'][1])
        self.assertEqual(next(performances([track('sun-009', singer='サニーピース')]))[0]['category'], 'sun')

    def test_deny_bad_paths_and_duplicate_editions(self):
        for master in [[track('../sun-001')], [track('sun-001'), track('sun-001')],
                       [track('sun-001', displayCharacterAmount=2)]]:
            with self.assertRaises(ValueError):
                list(performances(master))

    def test_special_audio_does_not_replace_next_panorama_digest(self):
        music = [track('hsm-008'), track('tri-010', is360LiveExist=True, is3DAvailable=False,
                                       digests=[{'startMillisecond': 60150}])]
        def read(path):
            if path.name == 'ShowcaseMusic.json':
                return [dict(musicId='music-tri-010', showcaseMusicFilterId='showcase-music-filter-group-tri',
                             order=13110)]
            if path.name == 'ShowcaseMusicFilter.json':
                return [dict(id='showcase-music-filter-group-tri', name='TRINITYAiLE')]
            return music if path.name == 'Music.json' else {'duration': 95.53}

        preview = 'mov_ui_panorama_music_tri-010.mp4'
        linked = []
        sources = ({preview: {}}, lambda key: linked.append(key) or Path(key), lambda song: (None, []))
        with patch.multiple('index.replay_mv_catalog', read=read, write=lambda *args: None,
                            prepare_sources=lambda *args: sources, jacket=lambda *args: None,
                            audio=lambda *args: {'tracks': []}, publish_tracks=lambda *args: None,
                            illustration_movie=lambda *args: None, movie_duration=lambda *args: 95.53,
                            export_live=lambda *args: None,
                            validate_live=lambda row, directory: row.update(duration=94.37)), \
             patch('index.replay_mv_catalog.TemporaryDirectory') as scratch, \
             patch.object(Path, 'exists', return_value=True), patch.object(Path, 'mkdir'), \
             patch.object(Path, 'is_file', return_value=True), patch('builtins.print'):
            scratch.return_value.__enter__.return_value = 'cache'
            rows = catalogue(Path('Music.json'), Path('manifest'), Path('cache'), Path('output'), Path('work'))
            self.assertEqual((rows[1]['category'], rows[1]['categoryOrder']), ('tri', 13110))
            self.assertNotIn(preview, linked)
            self.assertTrue(all('teaser' not in item for item in rows))

    def test_house_clips_share_music_and_trim_only_the_tail(self):
        clock = dict(fps=2, duration=2)
        song = {'name': 'sud_music_short_sun-001', 'clipIn': 0, 'start': 0, 'speed': 1, 'duration': 1.95}
        audio = dict(clock, tracks=[{'clips': [song]}, {'clips': [{'name': 'sud_se_live_cheers-l'}]}])
        master = {'index': {'rate': 2, 'frames': 4, 'duration': 2}, 'audio': audio,
                  'layout': dict(clock, frames=[1, 2, 3, 4]), 'lighting': clock, 'camera': {}}
        small = {'audio': deepcopy(audio), 'layout': dict(clock, frames=[1, 2, 3, 4, 5]), 'lighting': dict(clock),
                 'camera': dict(clock, shots=[dict(start=0, startFrame=0, count=5, frames=[1, 2, 3, 4, 5])])}
        small['audio']['tracks'][0]['clips'][0]['duration'] = 2.03
        small['audio']['tracks'][1]['clips'][0]['name'] = 'sud_se_live_cheers-s'
        for item in small.values():
            item['duration'] = 2.5
        with patch('index.replay_mv_catalog.read', side_effect=lambda path: master[path.stem]):
            changes, sounds = small_changes(Path('song'), small)
            self.assertEqual(set(changes), {'camera.json', 'audio.json'})
            self.assertEqual(sounds, {'sud_se_live_cheers-s'})
            self.assertEqual(changes['camera.json']['shots'][0]['frames'], [1, 2, 3, 4])
            self.assertEqual(changes['audio.json']['tracks'][0]['clips'][0], song)

    def test_audio_uses_clip_pointer_when_display_name_is_stale(self):
        class Shared(dict):
            def kind(self, key):
                return 'AudioTrack'

            def name(self, key):
                return 'Voice'

        clip = {'m_Asset': 1, 'm_DisplayName': 'cheers-l', 'm_Start': 0, 'm_Duration': 1,
                'm_ClipIn': 0, 'm_TimeScale': 1}
        track = {'m_Curves': 0, 'm_Clips': [clip], 'm_TrackProperties': {}}
        scene = SimpleNamespace(clock={}, shared=Shared({1: {'m_Loop': False, 'm_ClipProperties': {}, 'm_Clip': 7}}),
                                tracks=lambda director: [(9, track, None)])
        self.assertEqual(audio(scene, 'song', {7: 'cheers-s'})['tracks'][0]['clips'][0]['name'], 'cheers-s')

    def test_distinguish_local_ids_within_shared_files(self):
        file = SimpleNamespace(name='main', externals=[SimpleNamespace(path='archive:/pv/pv.sharedAssets')])
        refs = [{'m_FileID': i, 'm_PathID': 3} for i in (0, 1)]
        remap_references(refs, file, {('main', 3): 7, ('pv.sharedAssets', 3): 11})
        self.assertEqual([r['m_PathID'] for r in refs], [7, 11])

    def test_actor_loop_just_outside_master_does_not_restart_dance(self):
        start = dict(m_Start=0, m_ClipIn=0, m_TimeScale=1)
        asset = dict(motion=19, applyFootIK=False, positionOffsets={}, rotationOffsets={})
        clips = [(1, start, asset), (1, dict(start, m_Start=1.9666667), asset)]
        scene = SimpleNamespace(fps=60, frames=120, clips=lambda name: clips,
                                shared=SimpleNamespace(name=lambda key: 'Actor_00'))
        self.assertEqual(actor_pointers(scene), {'Actor_00': 19})
        clips[1][1]['m_Start'] = 1
        with self.assertRaises(ValueError):
            actor_pointers(scene)
