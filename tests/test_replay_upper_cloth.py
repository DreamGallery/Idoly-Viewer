from types import SimpleNamespace
import unittest

from index.replay_models import secondary_rig


class UpperClothTests(unittest.TestCase):
    def setUp(self):
        def owner(name):
            return SimpleNamespace(read=lambda: SimpleNamespace(m_Name=name))

        def transform(key, name):
            return SimpleNamespace(type=SimpleNamespace(name='Transform'), path_id=key,
                                   read=lambda: SimpleNamespace(m_GameObject=owner(name)))

        def frame(time, value, mode):
            return dict(time=time, value=value, inSlope=-0.2, outSlope=0.3,
                        inWeight=0.25, outWeight=0.55, weightedMode=mode)

        self.data = dict(
            breastCollider={}, m_Weight=0.85, useArmCorrection=1,
            damping=0.15, stiffness=0.06, spring=0.8, average=0.3,
            limitInfo=dict(useLimit=1, axisX=dict(x=-5, y=6),
                           axisY=dict(x=-8, y=9), axisZ=dict(x=-11, y=12)),
            upCurve=dict(m_Curve=[frame(-1., 0., 0), frame(1., 0.06, 3)], m_PreInfinity=2),
            sideCurve=dict(m_Curve=[frame(0., 0.05, 1), frame(2., -0.01, 2)]))
        self.component = SimpleNamespace(m_Enabled=1, m_GameObject=owner('Spine2'))
        self.controller = SimpleNamespace(type=SimpleNamespace(name='MonoBehaviour'),
                                          read=lambda: self.component, read_typetree=lambda: self.data)
        self.env = SimpleNamespace(objects=[self.controller])
        joints = [('rightBreastEnd', 'R_tip'), ('leftLowerArm', 'L_arm'),
                  ('leftBreast', 'L'), ('rightLowerArm', 'R_arm'),
                  ('leftBreastEnd', 'L_tip'), ('rightBreast', 'R')]
        for key, (field, name) in enumerate(joints, 1):
            self.data[field] = dict(m_FileID=0, m_PathID=-key)
            self.env.objects.append(transform(-key, name))

    def test_resolves_both_sides_and_preserves_curve_tangents(self):
        rig = secondary_rig(self.env)
        self.assertEqual(rig, dict(swings=[], drivers=[], upperCloth=dict(
            anchor='Spine2', left='L', right='R', leftTip='L_tip', rightTip='R_tip',
            leftArm='L_arm', rightArm='R_arm', useArmCorrection=True, weight=0.85,
            damping=0.15, stiffness=0.06, spring=0.8, average=0.3,
            low=[-5., -8., -11.], high=[6., 9., 12.],
            upCurve=self.data['upCurve']['m_Curve'], sideCurve=self.data['sideCurve']['m_Curve'])))
        self.assertIs(rig['upperCloth']['useArmCorrection'], True)

    def test_disabled_limits_and_arm_correction(self):
        self.data['useArmCorrection'] = 0
        self.data['limitInfo']['useLimit'] = 0
        cloth = secondary_rig(self.env)['upperCloth']
        self.assertIs(cloth['useArmCorrection'], False)
        self.assertEqual(cloth['low'], [-180.] * 3)
        self.assertEqual(cloth['high'], [180.] * 3)

    def test_disabled_controller_keeps_legacy_rig(self):
        self.component.m_Enabled = 0
        self.assertEqual(secondary_rig(self.env), dict(swings=[], drivers=[]))

    def test_rejects_unresolved_and_external_references(self):
        for ref in (dict(m_FileID=0, m_PathID=0), dict(m_FileID=1, m_PathID=-1)):
            with self.subTest(ref=ref):
                self.data['rightBreastEnd'] = ref
                with self.assertRaisesRegex(ValueError, 'rightBreastEnd'):
                    secondary_rig(self.env)

    def test_distinct_jacket_layers_are_applied_in_component_order(self):
        self.controller.path_id = 12
        other = SimpleNamespace(type=self.controller.type, path_id=15, read=self.controller.read,
                                read_typetree=lambda: dict(self.data, damping=.4))
        self.env.objects.append(other)
        self.component.m_GameObject.read = lambda: SimpleNamespace(
            m_Name='Spine2', m_Component=[SimpleNamespace(component=SimpleNamespace(m_PathID=k)) for k in [15, 12]])
        rig = secondary_rig(self.env)
        self.assertEqual(rig['upperCloth']['damping'], .4)
        self.assertEqual(rig['extraCloth'][0]['damping'], .15)

    def test_rejects_repeated_controller_reference(self):
        self.env.objects.append(self.controller)
        with self.assertRaisesRegex(ValueError, 'Multiple upper cloth'):
            secondary_rig(self.env)
