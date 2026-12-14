import gzip
from pathlib import Path
import struct
from tempfile import TemporaryDirectory
from types import SimpleNamespace
import unittest

from PIL import Image

from index.replay_models import texture_key
from index.replay_scene import material_map


def solid(rgba):
    # An ASTC constant-color block stores four normalized 16-bit components.
    return b'\xfc\xfd' + b'\xff' * 6 + struct.pack('<4H', *(n * 257 for n in rgba))


def texture(block, space):
    colors = [bytes([n, 60, 160, 255 - n]) for n in (10, 35, 70, 120, 220)]
    raw = b''.join(map(solid, colors))
    return SimpleNamespace(
        m_Name='t_chr_sample-00_eye_col', m_ColorSpace=space,
        m_Width=block, m_Height=block * 2, m_MipCount=4,
        m_TextureFormat={4: 48, 6: 50}[block], get_image_data=lambda: raw,
        object_reader=SimpleNamespace(platform=13, version=(2022, 3, 57, 1)), m_PlatformBlob=None,
    ), colors


class ActorMipmapsTests(unittest.TestCase):
    def test_ktx_keeps_row_order_color_space_and_every_authored_level(self):
        for block, space, internal in ((4, 0, 0x93B0), (6, 1, 0x93D4)):
            with self.subTest(block=block), TemporaryDirectory() as folder:
                obj, colors = texture(block, space)
                key = texture_key(obj, Path(folder))
                self.assertRegex(key, r'^t_chr_[0-9a-f]{64}\.ktx$')
                with gzip.open(Path(folder, key + '.gz'), 'rb') as ktx:
                    self.assertEqual(ktx.read(12), b'\xabKTX 11\xbb\r\n\x1a\n')
                    self.assertEqual(struct.unpack('<13I', ktx.read(52)), (
                        0x04030201, 0, 1, 0, internal, 0x1908,
                        block, 2 * block, 0, 0, 1, 4, 0,
                    ))
                    for level in range(4):
                        expected = (solid(colors[0]) + solid(colors[1]) if not level
                                    else solid(colors[level + 1]))
                        self.assertEqual(struct.unpack('<I', ktx.read(4)), (len(expected),))
                        self.assertEqual(ktx.read(len(expected)), expected)
                    self.assertEqual(ktx.read(), b'')

    def test_streaming_scene_maps_use_authored_mips_without_reencoding(self):
        for suffix, block, space in (('alb', 6, 1), ('alb_alp', 6, 1), ('def', 10, 0), ('nml', 10, 0)):
            with self.subTest(suffix=suffix), TemporaryDirectory() as folder:
                # Include both long-axis orientations above the old 512px cap.
                # Each level is a distinct
                # constant color with its own alpha, not a resample of level 0.
                obj, _ = texture(6, space)
                w, h = (1024, 16) if suffix == 'alb' else (16, 1024)
                obj.m_Width, obj.m_Height = w, h
                obj.m_TextureFormat = 50 if block == 6 else 52
                obj.m_MipCount, obj.m_StreamingMipmaps = 11, True
                obj.m_Name = 't_env_room-00_wall_' + suffix
                obj.m_TextureSettings = SimpleNamespace(m_WrapU=0, m_WrapV=0)
                colors = [bytes((25 * i, 51, 98, 210 - i)) for i in range(obj.m_MipCount)]
                def blocks(size, level):
                    return (max(1, size >> level) + block - 1) // block
                raw = b''.join(solid(color) * (blocks(w, i) * blocks(h, i))
                               for i, color in enumerate(colors))
                obj.get_image_data = lambda: raw
                slot = SimpleNamespace(m_Scale=SimpleNamespace(x=1, y=1), m_Offset=SimpleNamespace(x=0, y=0),
                                       m_Texture=SimpleNamespace(m_FileID=0, m_PathID=10, read=lambda: obj))
                key = material_map(slot, Path(folder), {}, {}, raw=suffix == 'nml')
                self.assertRegex(key, r'^t_env_[0-9a-f]{64}\.ktx$')
                with gzip.open(Path(folder, key + '.gz'), 'rb') as ktx:
                    fields = struct.unpack('<12s13I', ktx.read(64))
                    self.assertEqual(fields[5], (0x93B4 if block == 6 else 0x93BB) + 32 * space)
                    self.assertEqual(fields[7:13], (w, h, 0, 0, 1, 11))
                    for i in range(obj.m_MipCount):
                        payload = solid(colors[i]) * (blocks(w, i) * blocks(h, i))
                        self.assertEqual(struct.unpack('<I', ktx.read(4)), (len(payload),))
                        self.assertEqual(ktx.read(len(payload)), payload)
                    self.assertEqual(ktx.read(), b'')
                obj.m_StreamingMipmaps = False
                obj.image = Image.new('RGBA', (2048, 32))
                self.assertEqual(material_map(slot, Path(folder), {}, {}, raw=suffix == 'nml'), obj.m_Name)
                with Image.open(Path(folder, obj.m_Name + '.png')) as image:
                    self.assertEqual(image.size, obj.image.size)

    def test_content_identity_includes_color_space_and_all_levels_but_not_costume_names(self):
        with TemporaryDirectory() as folder:
            a, _ = texture(6, 1)
            first = texture_key(a, Path(folder))
            a.m_Name = 't_chr_other-hair'
            self.assertEqual(first, texture_key(a, Path(folder)))
            raw = a.get_image_data()
            a.get_image_data = lambda: raw[:-16] + solid([1, 2, 3, 4])
            second = texture_key(a, Path(folder))
            self.assertNotEqual(first, second)
            a.m_ColorSpace = 0
            self.assertNotEqual(texture_key(a, Path(folder)), second)
            self.assertEqual(len(list(Path(folder).glob('*.ktx.gz'))), 3)

    def test_invalid_source_does_not_publish_a_partial_texture(self):
        obj, _ = texture(4, 0)
        raw = obj.get_image_data()
        with TemporaryDirectory() as folder:
            for payload in (raw[:-1], raw + b'\x00'):
                obj.get_image_data = lambda: payload
                with self.assertRaises(ValueError):
                    texture_key(obj, Path(folder))
                self.assertEqual(list(Path(folder).iterdir()), [])
        for key, value in (('m_MipCount', 3), ('m_Width', 0), ('m_Height', 8193), ('m_ColorSpace', 2)):
            obj, _ = texture(4, 0)
            setattr(obj, key, value)
            with self.subTest(key=key), TemporaryDirectory() as folder, self.assertRaises(ValueError):
                texture_key(obj, Path(folder))

    def test_non_actor_texture_keeps_the_png_key(self):
        obj = SimpleNamespace(m_Name='t_prp_phone_col', image=Image.new('RGB', (1, 1)))
        with TemporaryDirectory() as folder:
            self.assertEqual(texture_key(obj, Path(folder)), obj.m_Name)
            self.assertTrue(Path(folder, obj.m_Name + '.png').is_file())
