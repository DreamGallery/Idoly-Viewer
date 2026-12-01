import hashlib
import json
from pathlib import Path
import tempfile
from types import SimpleNamespace
import unittest
from unittest.mock import patch

from PIL import Image

from idoly_story_index.media import materialize
from idoly_story_index.publish import snapshot_plan
from idoly_story_index.runtime import load, materialize_snapshot
from idoly_story_index.textures import PHONE_BACKGROUND_SUFFIX


class PhoneBackgroundTests(unittest.TestCase):
    def test_original_rgb_and_alpha_survive_decode_cache_and_publication(self):
        bank = 'img_chr_full_ai_idol-00'
        name = bank + PHONE_BACKGROUND_SUFFIX
        raw = b'original unity bundle'
        md5 = hashlib.md5(raw).hexdigest()
        plan = {'images': [name], 'imageSources': {name: bank}, 'voices': {}, 'videos': {},
                'assets': {bank: {'md5': md5, 'size': len(raw)}}}
        # Include invisible colors, partial alpha and a dimension above the
        # ordinary artwork thumbnail limit; all channels must stay exact.
        source = Image.new('RGBA', (2048, 2), (223, 203, 205, 0))
        source.putpixel((1, 0), (20, 40, 60, 128))
        source.putpixel((2, 1), (90, 80, 70, 255))
        with tempfile.TemporaryDirectory() as folder:
            root = Path(folder)
            cached = root / 'cache/media' / md5
            cached.mkdir(parents=True)
            (cached / 'source.bundle').write_bytes(raw)
            (cached / (bank + '.webp')).write_bytes(b'old ordinary thumbnail')
            with patch('idoly_story_index.octo_source.decrypt_bundle', return_value=raw), \
                    patch('idoly_story_index.media.load_bundle', return_value=object()), \
                    patch('idoly_story_index.media.select_texture', return_value=SimpleNamespace(image=source)) as select, \
                    patch('idoly_story_index.media.download_file') as download:
                target = materialize('image', name, plan=plan, cache_root=root / 'cache/media')
                select.assert_called_once()
                self.assertEqual(select.call_args.args[1], bank)
                download.assert_not_called()
            with Image.open(target) as packed:
                self.assertEqual(packed.size, (2048, 4))
                self.assertEqual(packed.mode, 'RGB')
                self.assertEqual(packed.crop((0, 0, 2048, 2)).tobytes(), source.convert('RGB').tobytes())
                self.assertEqual(packed.crop((0, 2, 2048, 4)).convert('L').tobytes(), source.getchannel('A').tobytes())
            stage = root / 'release'
            data = stage / 'web/data'
            data.mkdir(parents=True)
            (data / 'catalog.json').write_text('{"characters":[]}')
            (data / 'media-plan.json').write_text(json.dumps(plan))
            (data / 'messages.json').write_text(json.dumps({'speakers': {
                'char-ai': {'backgroundPortraitUrl': '/api/media/image/' + name + '.webp'}}}))
            def read(path):
                return {} if path.name == 'image-assets.json' else load(path)
            with patch('idoly_story_index.runtime.load', side_effect=read), \
                    patch('idoly_story_index.media.load_bundle') as decode:
                materialize_snapshot(root, stage, {'assetBundleList': []}, 1)
                decode.assert_not_called()
            self.assertEqual((stage / 'media/image' / target.name).read_bytes(), target.read_bytes())
            files, jobs = snapshot_plan(stage, public_base='https://media.example', prefix='game')
            output = json.loads(jobs[files['web/data/messages.json']][0].read_text())
            expected = 'https://media.example/game/' + files['media/image/' + target.name]
            self.assertEqual(output['speakers']['char-ai']['backgroundPortraitUrl'], expected)

    def test_unknown_image_transforms_are_rejected(self):
        with self.assertRaisesRegex(ValueError, 'Unsupported derived image'):
            materialize('image', 'custom', plan={'images': ['custom'], 'imageSources': {'custom': 'bank'}})


if __name__ == '__main__':
    unittest.main()
