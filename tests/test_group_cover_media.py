import hashlib
from pathlib import Path
import tempfile
from types import SimpleNamespace
import unittest
from unittest.mock import patch

from PIL import Image

from index.media import materialize
from index.textures import roster_image_name, trim_wordmark


class GroupCoverMediaTests(unittest.TestCase):
    def test_wordmark_keeps_soft_edges_and_discards_transparent_padding(self):
        source = Image.new('RGBA', (16, 12), (0, 0, 0, 0))
        source.putpixel((0, 0), (255, 255, 255, 1))
        source.putpixel((5, 4), (255, 255, 255, 255))
        source.putpixel((8, 7), (255, 255, 255, 8))
        self.assertEqual(trim_wordmark(source).tobytes(), source.crop((4, 3, 10, 9)).tobytes())

    def test_full_resolution_cover_reuses_cached_bundle_and_preserves_every_pixel(self):
        bank = 'img_group_kv_moon'
        name = roster_image_name(bank)
        raw = b'cached group bundle'
        checksum = hashlib.md5(raw).hexdigest()
        plan = {'images': [name], 'imageSources': {name: bank},
                'assets': {bank: {'md5': checksum, 'size': len(raw)}}}
        source = Image.new('RGBA', (2048, 2), (192, 57, 90, 255))
        source.putpixel((3, 0), (4, 92, 2, 0))
        source.putpixel((5, 1), (201, 4, 63, 118))
        with tempfile.TemporaryDirectory() as tmp:
            root = Path(tmp)
            cached = root / checksum
            cached.mkdir()
            (cached / 'source.bundle').write_bytes(raw)
            old_file = cached / (bank + '.webp')
            old_file.write_bytes(b'existing standard thumbnail')
            with patch('index.octo_source.decrypt_bundle', return_value=raw), \
                    patch('index.media.download_file') as download, \
                    patch('index.media.load_bundle') as decode, \
                    patch('index.media.select_texture', return_value=SimpleNamespace(image=source)):
                result = materialize('image', name, plan=plan, cache_root=root)
                self.assertEqual(materialize('image', name, plan=plan, cache_root=root), result)
                decode.assert_called_once()
                download.assert_not_called()
            with Image.open(result) as image:
                self.assertEqual(image.size, source.size)
                self.assertEqual(image.convert('RGBA').tobytes(), source.tobytes())
            self.assertEqual(old_file.read_bytes(), b'existing standard thumbnail')
