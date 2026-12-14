import unittest
from pathlib import Path
from tempfile import TemporaryDirectory
from types import SimpleNamespace
from unittest.mock import patch

from index.message_index import read, save
from index.replay_motion import cubic_offsets, evaluate, motion_tracks, update_motion_index


class StreamedCurvesTests(unittest.TestCase):
    def test_both_export_orders_retain_existing_tracks_without_indexing_unrelated_files(self):
        with TemporaryDirectory() as directory:
            root = Path(directory)
            target = root / 'motions'
            for name in ['mot_story', 'mot_photo', 'mot_unlisted']:
                save(target / (name + '.json'), {})
            save(root / 'motions.json', ['mot_missing'])
            for name in ['mot_story', 'mot_photo', 'mot_story']:
                update_motion_index(target, [name])
            self.assertEqual(read(root / 'motions.json'), ['mot_photo', 'mot_story'])

    def test_prop_component_before_the_character_does_not_hide_animation_refs(self):
        def component(data):
            return SimpleNamespace(type=SimpleNamespace(name='MonoBehaviour'), read_typetree=lambda: data)
        asset = SimpleNamespace(objects=[
            component({'m_Name': 'effect'}),
            component({'baseAnimation': {'clip': {'m_PathID': 42}, 'bindings': ['root']}}),
            SimpleNamespace(type=SimpleNamespace(name='AnimationClip'), path_id=41),
            SimpleNamespace(type=SimpleNamespace(name='AnimationClip'), path_id=42, read=lambda: 'pose'),
        ])
        with patch('index.replay_motion.bake', return_value={'frames': [{'human': [1]}]}) as bake:
            self.assertIn('body', motion_tracks(asset))
            bake.assert_called_once_with('pose', ['root'])

    def test_cubic_residual_over_multiple_intervals(self):
        keys = [(-3.4e38, 0, 0, 0, 2), (.25, 7, -3, 4, 2)]
        rate = 4
        offsets = list(cubic_offsets(keys, 0, rate, 4, scale=.01))
        self.assertEqual([i for i, *_ in offsets], [1, 2, 3])
        for i, p, q in offsets:
            left = evaluate(keys[1], i/rate)
            right = evaluate(keys[1], (i+1)/rate)
            for u in [0, .125, .5, .75, 1]:
                linear = left + u*(right-left)
                actual = linear*.01 + u*(1-u)*(p+u*q)
                expected = evaluate(keys[1], (i+u)/rate)*.01
                self.assertAlmostEqual(actual, expected, places=7)

    def test_nonzero_start_and_new_polynomial(self):
        keys = [(1.5, 0, 4, 0, 1), (2, 0, -2, 2, 2)]
        self.assertEqual(list(cubic_offsets(keys, 1.5, 2, 2)), [(0, -1, 0), (1, .5, 0)])

    def test_constant_linear_and_unsupported_intervals(self):
        for keys in ([], [(-3.4e38, 0, 0, 0, 2)], [(0, 0, 0, 3, 1)], [(0.01, 1, 1, 1, 1)]):
            self.assertEqual(list(cubic_offsets(keys, 0, 30, 3)), [])
