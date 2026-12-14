import unittest

from index.replay_wardrobe import photography_thumbnails, players, wardrobe


def setup(actor, body, hair, face):
    costume = dict(id='cos-'+actor, characterId='char-'+actor, bodyAssetId=body,
                   defaultHairId='hair-'+actor, name=body)
    style = dict(id='hair-'+actor, characterId='char-'+actor, hairAssetId=hair, faceAssetId=face)
    models = [f'mdl_chr_{body}_body', f'mdl_chr_{hair}_hair', f'mdl_chr_{face}_face']
    return costume, style, models


class ReplayWardrobeTests(unittest.TestCase):
    def test_photography_uses_active_sd_icons_and_complete_models(self):
        thumbnails = photography_thumbnails({'assetBundleList': [
            {'name': 'img_chr_thumb_sd_ktn'},
            {'name': 'img_chr_thumb_sd_stm'},
            {'name': 'img_chr_thumb_sd_chn', 'state': 4},
            {'name': 'img_chr_adv_lim-00'},
            {'name': 'img_chr_adv_lmn-00'},
            {'name': 'spi_sd_chr_cos_koh-casl-00'},
        ]})
        self.assertEqual(set(thumbnails), {'ktn', 'stm'})
        a, h, models = setup('ktn', 'ktn-idol-01', 'ktn-base-00', 'ktn-base-00')
        b, j, extra = setup('koh', 'koh-casl-00', 'koh-base-00', 'koh-base-00')
        result = wardrobe([a, b], [h, j], models+extra, thumbnails)
        self.assertEqual([o['body'] for o in result], [models[0]])
        self.assertNotIn('variant', result[0])
        self.assertEqual(wardrobe([a], [h], models[:-1], thumbnails), [])
        self.assertEqual(wardrobe([a], [dict(h, faceAssetId='koh-base-00')], models+extra), [])

    def test_satomi_is_one_performer_with_several_styles(self):
        variants = [setup(actor, 'stm-casl-00', hair, 'stm-base-00') for actor, hair in [
            ('stm', 'stm-base-00'), ('stm1', 'stm-base-00'), ('stm2', 'stm-hair-00')]]
        clothes, hair, models = zip(*variants)
        outfits = wardrobe(clothes, hair, sum(models, []), {'stm'})
        self.assertEqual([o['variant'] for o in outfits], [1, 2])
        roster = players([{'id': 'char-stm', 'name': '橋本さとみ'}], outfits)
        self.assertEqual([p['image'] for p in roster], ['players/stm.png'])

    def test_alternative_hair_uses_the_original_fitting_costume_and_face(self):
        c, h, models = setup('chn', 'chn-goch-00', 'chn-base-00', 'chn-base-01')
        bun = dict(h, id='hair-chn-hair-00', hairAssetId='chn-hair-00',
                   name='お団子ヘア', fittingCostumeId=c['id'])
        result = wardrobe([c], [h, bun], models+['mdl_chr_chn-hair-00_hair'])
        self.assertEqual(result[1]['variant'], bun['name'])
        self.assertEqual(result[1]['body'], result[0]['body'])
        self.assertEqual(result[1]['face'], models[2])
