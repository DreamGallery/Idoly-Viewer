from base64 import b64decode
from types import SimpleNamespace
import unittest

from index.replay_models import colliders, order_swing_rows, shadow_bounds, surface_streams


class ColliderOrderTests(unittest.TestCase):
    def test_reference_defers_a_whole_row_and_its_dependent_strand(self):
        endpoints = {1: 'a', 2: 'b', 3: 'c', 4: 'd', 5: 'anchor'}
        nodes = [dict(name=name) for name in endpoints.values()]

        def row(*keys):
            return dict(radius=.04, bones=[dict(m_PathID=k, m_FileID=0) for k in keys])

        spans = order_swing_rows(nodes, {'c': 'anchor'}, {'anchor'},
                                 [row(1, 2, 3), row(1, 4), row(2, 0, 4)], endpoints)
        self.assertEqual([n['name'] for n in nodes if n.get('secondary')], ['c', 'anchor'])
        self.assertEqual([(s['left'], s['right'], s.get('deferred', False)) for s in spans],
                         [('a', 'b', True), ('b', 'c', True), ('a', 'd', False)])

    def test_capsules_follow_breadth_first_child_then_component_order(self):
        def owner(key, name, components):
            items = [SimpleNamespace(component=SimpleNamespace(path_id=i)) for i in components]
            go = SimpleNamespace(m_Component=items, m_Name=name)
            return SimpleNamespace(path_id=key, read=lambda: go)

        def capsule(key, joint, radius, enabled=True):
            pos = dict.fromkeys('xyz', 0)
            shape = dict(type=2, collisionMask=-1, vector3_A=pos, vector3_B=pos,
                         float_A=radius, float_B=0.04)
            return SimpleNamespace(
                type=SimpleNamespace(name='MonoBehaviour'), path_id=key,
                read=lambda: SimpleNamespace(m_Enabled=enabled, m_GameObject=joint),
                read_typetree=lambda: dict(staticCollider=shape))

        def transform(key, joint, parent, *children):
            tr = SimpleNamespace(m_GameObject=joint, m_Father=SimpleNamespace(path_id=parent),
                                 m_Children=[SimpleNamespace(path_id=i) for i in children])
            return SimpleNamespace(type=SimpleNamespace(name='Transform'), path_id=key, read=lambda: tr)

        leg = owner(1, 'LeftLeg', [44, 91, 28])
        spine = owner(2, 'Spine', [83])
        thigh = owner(3, 'LeftUpLeg', [54])
        root = owner(4, 'Hips', [])
        env = SimpleNamespace(objects=[
            transform(11, leg, 13), transform(12, spine, 14), transform(14, root, 0, 13, 12),
            transform(13, thigh, 14, 11), capsule(54, thigh, 0.07),
            capsule(91, leg, 0.068), capsule(83, spine, 0.06), capsule(44, leg, 0.04),
            capsule(28, leg, 0.05, enabled=False)])
        self.assertEqual([(c['name'], c['ra']) for c in colliders(env)],
                         [('LeftUpLeg', 0.07), ('Spine', 0.06), ('LeftLeg', 0.04), ('LeftLeg', 0.068)])


class SurfaceStreamsTests(unittest.TestCase):
    def setUp(self):
        self.mesh = SimpleNamespace(
            m_Vertices=[(0, 0, 0), (1, 0, 0)],
            m_UV0=[(0, 0), (1, 0)],
            m_UV1=None,
            m_Normals=[(1, 0, 0, 0), (0, 1, 0, 0)],
            m_Colors=[(0, 0, 0, 255), (78, 78, 78, 255)],
        )

    def test_rigid_prop_discards_padding_and_preserves_outline_colors(self):
        data = surface_streams(self.mesh)
        self.assertEqual(data['normals'], [1, 0, 0, 0, 1, 0])
        self.assertEqual(b64decode(data['colors']), bytes([0, 0, 0, 255, 78, 78, 78, 255]))

    def test_skinned_layout_supports_missing_colors_and_uv2(self):
        self.mesh.m_Normals = [(0, 0, 1), (1, 0, 0)]
        self.mesh.m_Colors = []
        self.assertEqual(surface_streams(self.mesh), {
            'uv': [0, 0, 1, 0], 'uv2': [], 'normals': [0, 0, 1, 1, 0, 0], 'colors': '',
        })

    def test_partial_streams_are_rejected_before_upload(self):
        for attribute, value in [('m_UV0', []), ('m_Normals', [(0, 1, 0)]),
                                 ('m_Colors', [(0, 0, 0), (0, 0, 0)])]:
            with self.subTest(attribute=attribute), self.assertRaises(ValueError):
                surface_streams(SimpleNamespace(**{**vars(self.mesh), attribute: value}))


class ShadowBoundsTests(unittest.TestCase):
    def test_parts_combine_local_boxes_before_rotation(self):
        def vector(x, y, z):
            return SimpleNamespace(x=x, y=y, z=z)

        obj = SimpleNamespace(read=lambda: SimpleNamespace(m_Name='Head_Hair'))
        root = SimpleNamespace(m_PathID=10, read=lambda: SimpleNamespace(m_GameObject=obj))

        def renderer(center, extent):
            return SimpleNamespace(m_RootBone=root, m_AABB=SimpleNamespace(m_Center=center, m_Extent=extent))

        parts = [renderer(vector(-1, 1, 0), vector(1, 2, 1)),
                 renderer(vector(1, 0, 3), vector(2, 2, 1))]
        self.assertEqual(shadow_bounds(parts, 'hair'), {
            'shadowRoot': 'Head_Hair', 'shadowBox': [-2, -2, -1, 3, 3, 4],
        })
        self.assertEqual(shadow_bounds(parts, 'body'), {})
        self.assertEqual(shadow_bounds([], 'face'), {})
