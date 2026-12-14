import math
from types import SimpleNamespace
import unittest
from unittest.mock import patch

from index import replay_scene
from index.replay_mv_stage import Stage, Textures, attach_canvas, batch_materials, canvas_coordinates, pose, screens
from index.replay_mv_stages import venues


def transform(index, parent=None, pos=(0, 0, 0), q=(0, 0, 0, 1), scale=(1, 1, 1)):
    def vector(v):
        return SimpleNamespace(**dict(zip('xyzw', v)))
    return SimpleNamespace(
        id=index,
        m_GameObject=SimpleNamespace(m_PathID=100 + index),
        m_Father=SimpleNamespace(m_PathID=parent.id if parent else 0, read=lambda: parent),
        m_LocalPosition=vector(pos), m_LocalRotation=vector(q), m_LocalScale=vector(scale))


class LiveStageTests(unittest.TestCase):
    def test_selectable_ids_retain_aliases_and_master_overrides(self):
        def row(key, kind, name, *, id=None, time='noon'):
            return dict(id=id or f'stage-live-{key}-00', assetId=key, name=name, type=kind,
                        timeDifference=time, overrideAssetVariationId='000', thumbnailAssetId=key + '-00')

        stages = list(venues([
            row('hall-00', 2, 'Rapture渋谷', id='stage-live-house-00-00-medium'),
            row('hall-00', 2, '新宿FLAME'),
            row('house-03', 1, '星見市高台のステージ', time='night'),
            row('unique-04', 3, 'ミライサマーステージ', id='stage-live-unique-004-00'),
            row('studio-03', 3, '撮影', id='photo_studio-03-000-noon'),
        ]))
        (hall, _), (hill, _), (special, thumb) = stages
        self.assertEqual(hall['name'], '新宿FLAME')
        self.assertEqual(hall['path'], 'mv/stage/')
        self.assertEqual(hall['stageIds'], ['stage-live-hall-00-00', 'stage-live-house-00-00-medium'])
        self.assertEqual(hill['environment'], 'env_live_house-03-000-night')
        self.assertEqual(special['stageIds'], ['stage-live-unique-004-00'])
        self.assertEqual(special['path'], 'mv/stages/unique-04/')
        self.assertEqual(thumb, 'img_stage_thumb_unique-04-00')
        with self.assertRaises(ValueError):
            list(venues([row('hall-00', 2, 'a'), row('hall-00', 2, 'b', time='night')]))

    def test_outdoor_hull_uses_first_crossing_of_reversed_cubic(self):
        field = replay_scene.ProbeField.__new__(replay_scene.ProbeField)
        field.points = [(1, 0, 0), (0, 1, 0), (0, 0, 0)]
        field.rays = [(1, 0, 1), (0, 0, 1), (0, 0, 1)]
        field.coeffs = [(1, 0, 0), (0, 1, 0), (0, 0, 1)]
        # (t - .25)(t - .5)(t + 1) is positive at both 0 and 1.
        field.cells = [([0, 1, 2, -1], [[0, 0, 0, v] for v in (.25, -.625, .125)])]
        for actual, expected in zip(field.sample((.25, .4, .25)), (.2, .4, .4), strict=True):
            self.assertAlmostEqual(actual, expected)

    def test_large_stage_mesh_is_not_truncated_or_preceded_by_an_empty_batch(self):
        ref = SimpleNamespace(m_FileID=0, m_PathID=42, read=lambda: None)
        instances = [(ref, transform(1), ['tube'], SimpleNamespace(x=1, y=1, z=0, w=0))]
        materials = {'tube': {'outdoor': False}}
        geometry = ([(0, 0, 0)] * 65537, [0.] * 131074, [(0, 0)] * 65537, [[0, 1, 65536]], [], [])
        with patch.object(replay_scene, 'geometry', return_value=geometry):
            with self.assertRaises(ValueError):
                list(replay_scene.baked_meshes(instances, materials, None, []))
            mesh, = replay_scene.baked_meshes(instances, materials, None, [], allow_large=True)
        self.assertEqual(mesh['groups'][0]['triangles'], [0, 1, 65536])

    @patch('index.replay_mv_stage.MeshHandler')
    def test_missing_panel_channel_is_zero_instead_of_borrowing_another_uv(self, handler):
        handler.return_value.m_UV2 = None
        self.assertEqual(canvas_coordinates(SimpleNamespace(m_SubMeshes=[1, 2])), [None, None])

    def test_rotated_pan_and_tilt_include_parent_scale_only_in_world_position(self):
        c = math.sqrt(.5)
        base = transform(1, pos=(5, 1, 2), q=(0, c, 0, c), scale=(2, 3, 4))
        head = transform(2, base, pos=(0, 0, 1), q=(c, 0, 0, c))
        self.assertEqual(pose(head), dict(position=[9, 1, 2], rotation=[.5, .5, -.5, .5],
                                          direction=[0, -1, 0], localRotation=[.7071068, 0, 0, .7071068]))

    def test_disabled_fixture_ancestor_and_nearest_pivot(self):
        stage = Stage.__new__(Stage)
        base = transform(1)
        arm = transform(2, base)
        body = transform(3, arm)
        lens = transform(4, body)
        stage.nodes = {node.id: node for node in (base, arm, body, lens)}
        stage.gos = {key + 100: SimpleNamespace(m_IsActive=key != 1) for key in stage.nodes}
        stage.parts = {101: (0, 'fixture', 'base'), 102: (0, 'fixture', 'arm'), 103: (0, 'fixture', 'body')}
        self.assertFalse(stage.active(lens))
        stage.gos[101].m_IsActive = True
        self.assertTrue(stage.active(lens))
        self.assertEqual(stage.part(lens), (0, 'fixture', 'body'))
        self.assertEqual(stage.part(arm), (0, 'fixture', 'arm'))

    def test_canvas_coordinates_survive_winding_reversal_and_merged_mesh(self):
        mesh = {'uv': [0] * 10,
                'groups': [{'triangles': [0, 1, 2]},
                           {'triangles': [4, 3, 2], '_canvas': [(0, .25), (0, .75), (.5, .25)]}]}
        attach_canvas(mesh)
        self.assertEqual(mesh['uv3'], [0, 0, 0, 0, 0, .25, 0, .75, .5, .25])
        self.assertNotIn('_canvas', mesh['groups'][1])
        with self.assertRaises(ValueError):
            attach_canvas({'uv': [0] * 6, 'groups': [{'triangles': [0, 1, 2], '_canvas': [(0, 0)]}]})

    def test_screen_is_classified_by_shader_and_bounded_by_its_own_triangles(self):
        textures = Textures(SimpleNamespace(objects=[]), None)
        textures.shaders[1] = 'Environment/CanvasMonitor'
        color = SimpleNamespace(r=4, g=4, b=4, a=1)
        props = SimpleNamespace(m_TexEnvs=[], m_Colors=[('_Color', color), ('_EmissionColor', color)],
                                m_Floats=[('_LEDScale', .125)])
        material = SimpleNamespace(m_Name='panel', m_Shader=SimpleNamespace(m_PathID=1),
                                   m_SavedProperties=props, m_ValidKeywords=[])
        group = textures.material(material)
        self.assertEqual(group['LEDScale'], .125)
        self.assertEqual(group['EmissionColor'], [4, 4, 4, 1])
        group['triangles'] = [0, 1, 2]
        mesh = {'pos': [0, 0, -1, 7, 1, -1, 6, 5, -1, 99, 99, 99],
                'groups': [{'stageRole': 'stage'}, group]}
        self.assertEqual(list(screens([mesh])), [dict(mesh=0, group=1, material='panel',
                                                      boundsMin=[0, 0, -1], boundsMax=[7, 5, -1])])

    def test_lamp_batch_preserves_distinct_pivots_and_index_offsets(self):
        lamp = dict(name='lamp', stageRole='fixture', Lightmap='', reflection=0,
                    equipmentId=0, equipmentPart='arm', objectName='arm0', emitter=False, triangles=[2, 1, 0])
        head = dict(lamp, equipmentPart='body', objectName='body0', emitter=True, triangles=[4, 3, 5])
        second = dict(lamp, equipmentId=16, objectName='arm16', triangles=[8, 6, 7])
        batch, = batch_materials([lamp, head, second])
        self.assertEqual(batch['equipmentId'], -1)
        self.assertEqual(batch['triangles'], [2, 1, 0, 4, 3, 5, 8, 6, 7])
        for i, (part, source) in enumerate(zip(batch['parts'], (lamp, head, second), strict=True)):
            for key in ('equipmentId', 'equipmentPart', 'objectName', 'emitter'):
                self.assertEqual(part[key], source[key])
            self.assertEqual((part['firstIndex'], part['indexCount']), (3*i, 3))
            self.assertEqual((part['firstVertex'], part['vertexCount']), (3*i, 3))

    def test_batch_keeps_probe_atlas_mask_and_alpha_order_separate(self):
        part = dict(name='floor', stageRole='stage', Lightmap='a', reflection=1, objectName='floor',
                    equipmentId=-1, equipmentPart='', emitter=False, triangles=[0, 2, 5])
        glass = dict(part, transparent=True)
        groups = batch_materials([part, dict(part, reflection=2), dict(part, Lightmap='b'),
                                  dict(part, stageRole='mirrorMask'), glass, glass])
        self.assertEqual(len(groups), 6)
        self.assertEqual(groups[0]['parts'][0]['firstVertex'], -1)
        self.assertEqual(groups[0]['parts'][0]['vertexCount'], 0)
