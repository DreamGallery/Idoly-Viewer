import json
from pathlib import Path
from types import SimpleNamespace
import unittest
from unittest.mock import patch
from zlib import crc32

from index.replay_mv_timeline import (
    Timeline, camera_frame, channels, check_shots, export, fixture_ids, layout, timing, value,
)


class LiveTimelineTests(unittest.TestCase):
    def test_streamed_lens_moves_before_constant_scale(self):
        position = SimpleNamespace(path=0, typeID=4, attribute=1)
        rotation = SimpleNamespace(path=0, typeID=4, attribute=2)
        scale = SimpleNamespace(path=0, typeID=4, attribute=3)
        camera = SimpleNamespace(path=0, typeID=20, attribute=crc32(b'm_FocalLength'))
        lens = SimpleNamespace(path=0, typeID=114, attribute=crc32(b'm_Lens.FocalLength'))
        for order, index in (([scale, camera, lens], 11), ([camera, lens, scale], 8)):
            bindings, width = channels([position, rotation, *order])
            self.assertEqual(width, 12)
            self.assertEqual(bindings[0, 'm_Lens.FocalLength'], slice(index, index + 1))

    def test_quaternion_sign_is_continuous_within_a_shot(self):
        values = {(0, 'position'): [0, 1, -3], (0, 'rotation'): [0, 0, 0, -2],
                  (0, 'm_FocalLength'): [49.995], (0, 'm_Lens.FocalLength'): [50]}
        previous = [0, 1, -3, 0, 0, 0, 1, 50]
        self.assertEqual(camera_frame(values, previous), previous)
        self.assertEqual(camera_frame(values, None)[6], -1)

    def test_cuts_are_half_open_and_cover_master(self):
        first = {'startFrame': 0, 'count': 230}
        check_shots([first, {'startFrame': 230, 'count': 208}], 438)
        for start in (229, 231):
            with self.assertRaises(ValueError):
                check_shots([first, {'startFrame': start, 'count': 438 - start}], 438)
        with self.assertRaises(ValueError):
            check_shots([first], 231)

    def test_muted_group_and_nested_light_binding(self):
        timeline = Timeline.__new__(Timeline)
        timeline.directors = {'Light': {'m_Tracks': [1, 2]}}
        timeline.shared = {1: {'m_Muted': True, 'm_Children': [3]},
                           2: {'m_Muted': False, 'm_Children': [4]},
                           4: {'m_Muted': False, 'm_Children': []}}
        timeline.bindings = {2: 17}
        self.assertEqual([(key, target) for key, _, target in timeline.tracks('Light')], [(2, 17), (4, 17)])

    def test_solo_keeps_only_primary_layout_slot(self):
        clip = {'m_DisplayName': 'motion', 'm_Start': 0, 'm_Duration': 3, 'm_ClipIn': .5, 'm_TimeScale': 1}
        timeline = SimpleNamespace(
            clips=lambda name: [(key, clip, {}) for key in ('ActorLayout', 'Actor_01', 'Actor_00')],
            shared=SimpleNamespace(name=lambda key: key), frames=2, fps=2, clock={'fps': 2})
        obj = SimpleNamespace(type=SimpleNamespace(name='AnimationClip'), read=lambda: None)
        path = crc32(b'Actor_00')

        def at(seconds):
            return {(0, 'position'): [1e-14, 0, 0], (path, 'position'): [seconds, 0, -1], (path, 'euler'): [0, 90, 0]}

        with patch('index.replay_mv_timeline.bundle', return_value=SimpleNamespace(objects=[obj])), \
                patch('index.replay_mv_timeline.sampler', return_value=at):
            result = layout(timeline, Path('example'), 1)
            self.assertEqual(result['frames'], [[[.5, 0, -1, 0, 90, 0]], [[1, 0, -1, 0, 90, 0]]])
            self.assertEqual(result['actors'][0]['slot'], 'Actor_00')
            with self.assertRaises(ValueError):
                layout(timeline, Path('example'), 3)

    def test_signed_fixture_words_include_their_top_bit(self):
        self.assertEqual(fixture_ids({'id0': 1, 'id1': -(1 << 63), 'id2': 1, 'id3': 3 << 48}),
                         [0, 127, 128, 240, 241])

    def test_volume_overlap_and_fallback_ease(self):
        clip = {'m_DisplayName': 'cut', 'm_Start': 1, 'm_Duration': 2, 'm_ClipIn': 0, 'm_TimeScale': 1,
                'm_BlendInDuration': 0, 'm_EaseInDuration': 1, 'm_BlendOutDuration': -1, 'm_EaseOutDuration': .5,
                'm_MixInCurve': {'m_Curve': []}, 'm_MixOutCurve': {'m_Curve': [{'value': 1}]},
                'm_BlendOutCurveMode': 1}
        row = timing(clip)
        self.assertEqual((row['fadeIn'], row['fadeOut']), (0, .5))
        self.assertEqual(row['mixOut'], [{'value': 1}])

    def test_preserve_shader_hdr_and_stepped_audio_in_strict_json(self):
        data = {'color': {'g': 1.5, 'r': 3.25, 'b': 8, 'a': 1}, 'slope': float('inf'),
                'texture': {'m_FileID': 3, 'm_PathID': 2**60 + 1}}
        result = json.loads(json.dumps(value(data), allow_nan=False))
        self.assertEqual(result['color'], [3.25, 1.5, 8, 1])
        self.assertEqual(result['slope'], 'Infinity')
        self.assertEqual(result['texture']['id'], str(2**60 + 1))

    def test_song_cannot_escape_output_directory(self):
        with self.assertRaises(ValueError):
            export(Path('.'), '../bad', Path('.'), Path('.'))
