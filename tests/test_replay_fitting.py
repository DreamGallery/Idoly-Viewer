import unittest

from index.replay_fitting import fitting_catalog, fitting_motion_names
from index.replay_models import asset_name


class FittingTests(unittest.TestCase):
    def test_preview_uses_manifest_ownership_instead_of_a_story_subset(self):
        common = {'mot_adv_chr_cmn_bow-011_in', 'mot_adv_chr_cmn_00-00-03_in',
                  'mot_all_chr_cmn_facial-067_lp', 'mot_all_chr_cmn_no-001-add_in',
                  'mot_photo_chr_cmn_pattern-004-de_lp', 'mot_event_chr_cmn_event-01-006_in'}
        solo = {'mot_adv_chr_mna_etc-008_in', 'mot_photo_chr_mna_idle-001_pose'}
        excluded = {'mot_adv_chr_koh_idle-001_pose', 'mot_live_chr_cmn_stage-001_in',
                    'mot_live_stage-001_in_cam', 'mot_adv_chr_mna_../outside_in'}
        self.assertEqual(fitting_motion_names(common | solo | excluded, ['mna']), common | solo)

    def test_outfit_and_accessories_use_separate_slots_and_valid_owners(self):
        alice = 'char-abc'
        costumes = [dict(id='cos-abc', name='Dress', characterId=alice, bodyAssetId='abc-dress',
                         defaultHairId='default')]
        people = [dict(id=alice, costumeMotionAssetIds=['missing', 'move'], costumeVoiceAssetIds=['bad', 'voice'])]
        hairs = [dict(id=hair_id, characterId=alice, hairAssetId='abc-'+hair_id, faceAssetId='abc-face',
                      name=hair_id, fittingCostumeId='cos-abc', notWearableCostumeIds=['cos-other'])
                 for hair_id in ('default', 'braid', 'bow')]
        hairs.append(dict(hairs[2], id='invalid', hairAssetId='other-bow'))
        ornaments = [dict(baseHairId='braid', ornamentHairIds=['bow', 'invalid'])]
        assets = {'mdl_chr_abc-dress_body', 'mdl_chr_abc-face_face', 'img_cos_thumb_abc-dress',
                  'img_hair_thumb_abc-bow', 'move', 'voice', 'mdl_chr_other-bow_hair'}
        assets.update('mdl_chr_abc-'+key+'_hair' for key in ('default', 'braid', 'bow'))
        room = fitting_catalog([dict(id='abc')], people, costumes, hairs, ornaments, assets)['abc']
        self.assertEqual([o['icon'] for o in room['outfits']], ['img_cos_thumb_abc-dress'])
        self.assertEqual([s['id'] for s in room['styles']], ['braid'])
        self.assertEqual(room['styles'][0]['deny'], ['cos-other'])
        self.assertEqual([o['icon'] for o in room['styles'][0]['ornaments']], ['img_hair_thumb_abc-bow'])
        self.assertEqual(room['reactions'], [dict(motion='move', voice='voice')])

    def test_embedded_texture_space_does_not_allow_directories(self):
        self.assertEqual(asset_name('t_chr_ngs-casl 02_bdy_col'), 't_chr_ngs-casl_20_02_bdy_col')
        for name in ['../file', 't_chr_a /b', 'unexpected space']:
            with self.assertRaises(ValueError):
                asset_name(name)

