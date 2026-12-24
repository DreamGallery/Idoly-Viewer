import json
from pathlib import Path
import tempfile
from types import SimpleNamespace
import unittest
from unittest.mock import patch

from PIL import Image

from index.replay_environment import PREVIEW_SCENES, REFLECTION_MAPS, compose, prepare, preview_bundles
from index.replay_story import foreground_rect, png_ready, scene_ready


class SceneLightingTests(unittest.TestCase):
    def test_foreground_anchor_size_and_non_centered_pivot(self):
        rect = foreground_rect({
            'm_AnchorMin': {'x': 0, 'y': .75}, 'm_AnchorMax': {'x': .25, 'y': 1},
            'm_AnchoredPosition': {'x': 10, 'y': -5}, 'm_SizeDelta': {'x': 96, 'y': -54},
            'm_Pivot': {'x': 0, 'y': 1},
        })
        self.assertEqual(rect['position'], {'x': -662, 'y': 427})
        self.assertEqual(rect['scale'], {'x': .3, 'y': .2})

    def test_scene_grading_and_fog_keep_authored_ranges_and_omit_inactive_volumes(self):
        def param(value):
            return {'m_OverrideState': True, 'm_Value': value}

        environment = compose([
            (1, 1, 'VLDensityFogVolume', {'active': True, 'density': param(.07),
                'spherePosition': param({'x': 8, 'y': 1, 'z': -9}), 'sphereMaxAmount': param(.3)}),
            (2, .5, 'VLDensityFogVolume', {'active': True, 'density': param(.01)}),
            (1, 1, 'Vignette', {'active': True, 'intensity': param(.21)}),
            (1, .5, 'WhiteBalance', {'active': True, 'temperature': param(40)}),
            (2, 1, 'WhiteBalance', {'active': False, 'temperature': param(0)}),
            (1, 1, 'ColorAdjustments', {'active': True, 'contrast': param(-4)}),
        ])
        self.assertEqual(environment['fog']['spherePosition'], [8, 1, -9])
        self.assertEqual(environment['fog']['density'], .04)
        self.assertEqual(environment['fog']['maxAmount'], 1)
        self.assertEqual(environment['fog']['sphereMaxAmount'], .3)
        self.assertEqual(environment['vignetteIntensity'], .21)
        self.assertEqual((environment['contrast'], environment['temperature']), (-4, 20))
        self.assertNotIn('fog', compose([]))

    def test_backdrop_and_merged_lighting_are_written_to_separate_files(self):
        name = 'env_adv_2d_example'
        texture = SimpleNamespace(m_Name=name, image=Image.new('RGB', (2, 1), 'red'))
        obj = SimpleNamespace(type=SimpleNamespace(name='Texture2D'), read=lambda: texture)
        profiles = [(1, 1, 'ColorAdjustments', {'active': True})]
        with tempfile.TemporaryDirectory() as folder:
            root = Path(folder)
            bundle = root / 'source.bundle'
            bundle.touch()
            lighting = root / 'lighting.json'
            lighting.write_text('{"home":{"saturation":3}}')
            with patch('index.replay_environment.decrypt_bundle', return_value=b''), \
                    patch('index.replay_environment.load_bundle', return_value=SimpleNamespace(objects=[obj])), \
                    patch('index.replay_environment.scene_profiles', return_value=profiles):
                noon = 'env_adv_2d_example-noon'
                prepare({name: bundle, noon: bundle}, root, merge=True)
            # The noon scene can reference a single texture from another time of day.
            self.assertTrue(json.loads(lighting.read_bytes())[noon]['backdrop'])
            self.assertTrue(png_ready(root / 'models' / (noon + '.png')))
            self.assertTrue(json.loads(lighting.read_bytes())[name]['backdrop'])
            self.assertEqual(json.loads(lighting.read_bytes())['home'], {'saturation': 3})
            self.assertFalse(png_ready(lighting))
            image = root / 'models' / (name + '.png')
            self.assertTrue(png_ready(image))
            with Image.open(image) as decoded:
                self.assertEqual(decoded.getpixel((0, 0)), (255, 0, 0))

    def test_scene_cache_requires_textures_material_state_and_door_pivots(self):
        with tempfile.TemporaryDirectory() as folder:
            root = Path(folder)
            path = root / 'env_adv_3d_office-01-000-noon.json'
            group = {'BaseMap': 'material.ktx', 'Lightmap': 'baked'}
            meshes = [{'groups': [group]}]
            def ready():
                path.write_text(json.dumps({'meshes': meshes}))
                return scene_ready(path)

            self.assertFalse(ready())
            for side in ('Left', 'Right'):
                meshes.append({'name': f'Office_01_Entrance_{side}Door', 'pivot': [1, 2, 3], 'groups': [group]})
            (root / 'material.ktx.gz').write_bytes(b'ktx')
            (root / 'baked.png').write_bytes(b'png')
            self.assertFalse(ready())
            group['Cull'] = 0
            self.assertTrue(ready())
            group['Lightmap'] = 'missing'
            self.assertFalse(ready())

    def test_scene_cache_rejects_capped_environment_materials(self):
        with tempfile.TemporaryDirectory() as folder:
            root = Path(folder)
            path = root / 'env_adv_3d_office-00-000-noon.json'
            group = {'Cull': 2}
            data = {'meshes': [{'groups': [group]}]}
            data['baseMapLimit'] = 512
            for field, suffix in [('BaseMap', 'alb'), ('BaseMap', 'alb_alp'), ('DefMap', 'def'), ('BumpMap', 'nml')]:
                for level in (1, 2):
                    group[field] = f't_env_office_{suffix}_mip{level}.ktx'
                    (root / (group[field] + '.gz')).write_bytes(b'ktx')
                    path.write_text(json.dumps(data))
                    self.assertFalse(scene_ready(path))
                group[field] = f't_env_office_{suffix}.ktx'
                (root / (group[field] + '.gz')).write_bytes(b'ktx')
            del data['baseMapLimit']
            path.write_text(json.dumps(data))
            self.assertTrue(scene_ready(path))

    def test_saturation_respects_active_overrides_and_volume_priority(self):
        def volume(priority, weight, value, override=True, active=True):
            return (priority, weight, 'ColorAdjustments', {
                'active': active,
                'saturation': {'m_OverrideState': override, 'm_Value': value},
            })

        self.assertEqual(compose([])['saturation'], 0)
        profiles = [volume(20, .5, 2), volume(10, 1, 5),
                    volume(30, 1, 0, False), volume(40, 1, 0, active=False)]
        self.assertEqual(compose(profiles)['saturation'], 3.5)

    def test_shadow_controls_distinguish_missing_and_zero(self):
        def param(value):
            return {'m_OverrideState': True, 'm_Value': value}

        self.assertNotIn('shadowAngle', compose([]))
        settings = compose([(0, 1, 'VLActorShadow', {
            'active': True, 'shadowStrength': param(0), 'useOffset': param(.9),
            'lightDirectional': param({'x': 5, 'y': 18}),
        }), (1, .5, 'VLActorShadow', {
            'active': True, 'directionalType': param(2), 'useOffset': param(.5),
        })])
        self.assertEqual(settings['shadowStrength'], 0)
        self.assertEqual(settings['shadowAngle'], [5, 18])
        self.assertEqual(settings['shadowOffset'], .7)
        self.assertEqual(settings['shadowMode'], 2)
        self.assertNotIn('shadowStrength', compose([]))

    def test_preview_bundles_prefer_source_and_only_read_active_cache_entries(self):
        with tempfile.TemporaryDirectory() as folder:
            root = Path(folder)
            dress, home = PREVIEW_SCENES
            live = REFLECTION_MAPS['eye-live']
            digest = 'a' * 32
            bundle = root / digest / 'source.bundle'
            bundle.parent.mkdir()
            bundle.touch()
            (root / dress).touch()
            manifest = root / 'manifest.json'
            manifest.write_text(json.dumps({'assetBundleList': [
                {'name': dress, 'md5': digest}, {'name': home, 'md5': digest, 'state': 4},
                {'name': live, 'md5': digest}, {'name': 'env_home_other', 'md5': digest},
            ]}))
            self.assertEqual(preview_bundles(root, manifest, root), {dress: root / dress, live: bundle})
            manifest.write_text(json.dumps({'assetBundleList': [{'name': home, 'md5': '../'}]}))
            with self.assertRaises(ValueError):
                preview_bundles(root, manifest, root)
