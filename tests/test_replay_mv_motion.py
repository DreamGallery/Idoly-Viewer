import json
from pathlib import Path
import struct
from types import SimpleNamespace
import unittest
from unittest.mock import patch
from zlib import crc32

from index.replay_mv_motion import Track, convert, write_actor


def track(bindings, constants, stream=()):
    """Build the Unity scalar stream for one polynomial per animated channel."""
    packed = struct.pack('<fi', 0, len(stream))
    for i, coefficients in enumerate(stream):
        packed += struct.pack('<i4f', i, *coefficients)
    data = SimpleNamespace(
        m_DenseClip=SimpleNamespace(m_CurveCount=0),
        m_ConstantClip=SimpleNamespace(data=constants),
        m_StreamedClip=SimpleNamespace(curveCount=len(stream), data=struct.unpack(f'<{len(packed)//4}I', packed)))
    clip = SimpleNamespace(
        m_Name='test', m_MuscleClip=SimpleNamespace(
            m_StartTime=0, m_StopTime=1, m_Clip=SimpleNamespace(data=data)),
        m_ClipBindingConstant=SimpleNamespace(genericBindings=[
            SimpleNamespace(typeID=type_id, customType=custom, attribute=attr, path=crc32(path.encode()))
            for type_id, custom, attr, path in bindings]))
    return Track(clip, [{'path': path} for _, _, _, path in bindings])


MOVE = (4, 0, 1, 'Root_Body/Move')
HUMAN = [(95, 8, i, '') for i in reversed(range(137))]
ROUGE = (137, 22, 2185205518, '')
SHAPE = (137, 20, 4000000000, '')


class LiveMotionTests(unittest.TestCase):
    def test_frame_major_samples_mix_sorted_hashes_constants_and_cubics(self):
        face0 = track([SHAPE, ROUGE, (137, 20, 5, '')], [1, 0], [(100, 0, 0, 0)])
        face1 = track([ROUGE, (137, 20, 100, '')], [.25, 50])
        body0 = track([MOVE] + HUMAN, [0, 0, *reversed(range(137))], [(0, 2, 0, 0)])
        body1 = track(HUMAN + [MOVE], [*reversed(range(137)), -1, 0, 1])
        refs = {'ActorLayout': 3, 'Actor_00': 7, 'Actor_01': 11}
        with patch('index.replay_mv_motion.timeline', return_value=(2, 4, refs)), \
             patch('index.replay_mv_motion.read_track', side_effect=[face0, face1, body0, body1]), \
             patch.object(Path, 'mkdir'), patch.object(Path, 'write_bytes') as binary, \
             patch.object(Path, 'write_text') as text:
            info = convert(Path('source'), 'example-001', Path('output'))
        self.assertEqual(info['hashes'], ['100', '4000000000'])
        self.assertEqual(info['stride'], 143)
        self.assertEqual(info['actors'], 2)
        self.assertEqual(info['duration'], 2)
        text.assert_called_once()
        self.assertEqual(json.loads(text.call_args.args[0]), info)
        rows = list(struct.iter_unpack('<143f', binary.call_args.args[0]))
        self.assertEqual(len(rows), 8)
        self.assertEqual(rows[2][:137], tuple(range(137)))
        self.assertEqual(rows[2][137:], (.5, 0, 0, 1, 0, .125))
        self.assertEqual(rows[3][137:], (-1, 0, 1, .25, .5, 0))
        self.assertEqual(rows[4], rows[6])  # Hold the last key beyond the motion endpoint.
        self.assertEqual(rows[6][-1], 1)

    def test_ik_keeps_only_weighted_intervals_and_unwrapped_rotation(self):
        path = 'Root_Body/IKGoal_LeftHand'
        body = track([(4, 0, attr, path) for attr in (3, 4, 1)] + [MOVE] + HUMAN,
                     [0, 0, 405, -100, 720, 1, 2, 3, 0, 0, 0, *range(137)], [(0, -4, 4, 0)])
        face = track([ROUGE], [0])
        info = {'rate': 2, 'frames': 3, 'actors': 1, 'stride': 141, 'hashes': [], 'ik': []}
        write_actor(bytearray(141 * 3 * 4), info, 0, body, face)
        self.assertEqual(info['ik'], [{'actor': 0, 'target': 'IKGoal_LeftHand', 'start': 1,
                                       'frames': [[1, 2, 3, 405, -100, 720, 1, 0, 0]]}])

    def test_reject_incomplete_pose(self):
        with self.assertRaisesRegex(ValueError, 'Incomplete live humanoid'):
            track(HUMAN[1:], [0] * 136)
