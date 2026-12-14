from base64 import b64decode
from types import SimpleNamespace
import unittest

from index.replay_scene import material_settings, reflection_frames, reflection_index, reflection_pixels, split_mesh


def cube():
    # The constant base alpha in each ETC2 block identifies its face and mip.
    data = b''.join(bytes([10 * face + level + 1]) + bytes(15)
                    for face in range(6) for level in range(3))
    return SimpleNamespace(m_Name='probe', m_TextureFormat=47, m_ColorSpace=1,
                           m_Width=4, m_Height=4, m_MipCount=3, m_ImageCount=6,
                           m_CompleteImageSize=48, get_image_data=lambda: data,
                           object_reader=SimpleNamespace(version=(2022, 3, 57, 1), platform=13),
                           m_PlatformBlob=None)


class RoomReflectionTests(unittest.TestCase):
    def test_coast_water_uses_its_own_tint_and_glossiness_without_standard_maps(self):
        color = SimpleNamespace(r=.4, g=.8, b=1, a=1)
        props = SimpleNamespace(m_TexEnvs=[], m_Colors={'_Color': color, '_EmissionColor': color},
                                m_Floats={'_Surface': 0, '_Cutoff': .5, '_Glossiness': .6})
        water = SimpleNamespace(m_Name='m_water_coast', m_SavedProperties=props,
                                m_ValidKeywords=['_REFLECTION_PLANARREFLECTION'])
        data = material_settings(water, None, {}, {}, use_probes=True)
        self.assertEqual(data['BaseColor'], [.4, .8, 1, 1])
        self.assertEqual(data['Smoothness'], .6)
        self.assertEqual((data['BaseMap'], data['DefMap']), ('', ''))
        water.m_ValidKeywords = []
        with self.assertRaises(KeyError):
            material_settings(water, None, {}, {}, use_probes=True)

    def test_authored_faces_and_prefiltered_levels_keep_their_rgbm_multiplier(self):
        data = b64decode(reflection_pixels(cube()))
        alpha = b''.join(bytes([10 * face + level + 1]) * (width * width)
                         for face in range(6) for level, width in enumerate((4, 2, 1)))
        self.assertEqual(data[3::4], alpha)

    def test_invalid_cubemap_is_rejected_before_upload(self):
        for field, bad in (('m_ImageCount', 5), ('m_Height', 8), ('m_MipCount', 2),
                           ('m_ColorSpace', 0), ('m_CompleteImageSize', 16),
                           ('get_image_data', lambda: bytes(287))):
            with self.subTest(field=field), self.assertRaises(ValueError):
                probe = cube()
                setattr(probe, field, bad)
                reflection_pixels(probe)

    def test_probe_selection_uses_renderer_bounds_even_for_a_flat_surface(self):
        small = [(0, 2)] * 3
        large = [(-1, 4)] * 3
        plane = [(1, 1, 1), (2, 1, 2)]
        self.assertEqual(reflection_index([(1, large, None), (1, small, None)], plane), 2)
        self.assertEqual(reflection_index([(2, large, None), (1, small, None)], plane), 1)
        self.assertEqual(reflection_index([(1, small, None)], [(9, 1, 1)]), 0)
        self.assertEqual(reflection_index([(1, small, None)], []), 0)

    def test_baked_batch_preserves_normals_and_tangent_sign_without_sh_colors(self):
        group = {'outdoor': False, 'triangles': [1, 2, 3], 'reflection': 1}
        mesh = {'pos': [0, 0, 0] * 4, 'uv': [0, 0] * 4, 'uv2': [0, 0] * 4, 'groups': [group]}
        samples = {}
        reflection_frames(samples, [(0, 2, 0)] * 3, [(3, 0, 0, -1)] * 3, range(3), offset=1)
        part, = split_mesh(mesh, samples)
        self.assertEqual(part['normals'], [0, 1, 0] * 3)
        self.assertEqual(part['tangents'], [1, 0, 0, -1] * 3)
        self.assertEqual(part['groups'][0]['triangles'], [0, 1, 2])
        self.assertNotIn('probe', part)
        self.assertNotIn('sunVisibility', part)
