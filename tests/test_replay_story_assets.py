from pathlib import Path
from tempfile import TemporaryDirectory
from types import SimpleNamespace
import unittest
from zlib import crc32

from index.message_index import save
from index.replay_motion import bake
from index.replay_story_assets import euler_quaternion, references


class StoryAssetsTests(unittest.TestCase):
    def test_multiple_props_and_instance_aliases(self):
        with TemporaryDirectory() as directory:
            root = Path(directory)
            save(root / 'story.json', {'script': (
                '[actorgroup actors=[actor id= koh body=mdl_body hair=mdl_hair face=mdl_face '
                'others=mdl_prp_phone others=mdl_prp_tea]]\n'
                '[propgroup props=[prop id=mdl_prp_flower2 prop=mdl_prp_flower]]\n'
                '[actorrenderer id=koh assets=0]\n'
                '[actormotion id=koh motion=mot_adv_chr_koh_idle]\n'
                '[cameramotion motion=mot_adv_00-00-03_in_cam]\n'
                '[backgroundmotion motion=mot_adv_env_door animatorPath=root/mdl_env_office Variant]'
            )})
            models, motions = references(root)
            self.assertEqual(models, {'mdl_body', 'mdl_face', 'mdl_hair', 'mdl_prp_phone',
                                      'mdl_prp_tea', 'mdl_prp_flower'})
            self.assertEqual(motions, {'mot_adv_chr_koh_idle', 'mot_adv_00-00-03_in_cam', 'mot_adv_env_door'})

    def test_right_and_left_grips_resolve_independently_of_channel_order(self):
        left, right = 'Root/LeftHand1_I', 'Root/RightHand1_I'
        slots = [(left, 1), (right, 4), (right, 1), (left, 4)]
        tracks = [SimpleNamespace(typeID=4, path=crc32(path.encode()), attribute=attribute)
                  for path, attribute in slots]
        data = SimpleNamespace(m_DenseClip=SimpleNamespace(m_CurveCount=0),
                               m_StreamedClip=SimpleNamespace(data=[], curveCount=0),
                               m_ConstantClip=SimpleNamespace(data=list(range(12))))
        clip = SimpleNamespace(
            m_ClipBindingConstant=SimpleNamespace(genericBindings=tracks), m_SampleRate=30,
            m_MuscleClip=SimpleNamespace(m_Clip=SimpleNamespace(data=data), m_StopTime=0, m_StartTime=0))
        frame = bake(clip, [{'path': left}, {'path': right}])['frames'][0]
        self.assertEqual(frame['hand'], [0, 1, 2, 9, 10, 11])
        self.assertEqual(frame['handRight'], [6, 7, 8, 3, 4, 5])

    def test_raw_euler_order_is_preserved(self):
        for order, expected in ((0, (.5, .5, .5, .5)), (4, (.5, -.5, .5, .5))):
            actual = euler_quaternion((90, 0, 90), order)
            for x, y in zip(actual, expected):
                self.assertAlmostEqual(x, y)
