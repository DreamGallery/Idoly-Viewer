import unittest

from index.speaker_avatars import build_speaker_avatars, script_speaker_avatars


class SpeakerAvatarTests(unittest.TestCase):
    def test_staff_and_player_are_included_without_changing_playable_character_filters(self):
        characters = [
            {'id': 'char-koh', 'assetId': 'koh', 'name': '牧野航平', 'firstName': '牧野', 'characterGroupId': ''},
            {'id': 'char-stm', 'assetId': 'stm', 'name': '橋本さとみ', 'firstName': '橋本'},
            {'id': 'char-stm1', 'assetId': 'stm', 'name': '橋本さとみ', 'firstName': 'さとみ'},
        ]
        avatars, used = build_speaker_avatars(characters, {'橋本さとみ': '桥本里美'}, {
            'img_chr_adv_koh-00': {}, 'img_message_icon_stm': {},
        })
        self.assertEqual(len(avatars), 2)
        self.assertIn('{user}', avatars[0]['aliases'])
        self.assertEqual(avatars[1]['name'], '橋本さとみ')
        self.assertIn('桥本里美', avatars[1]['aliases'])
        self.assertIn('さとみ', avatars[1]['aliases'])
        self.assertEqual(used, {'img_chr_adv_koh-00', 'img_message_icon_stm'})

    def test_each_row_keeps_its_own_thumbnail_when_speakers_share_a_name(self):
        script = '\n'.join([
            '[message text=一 name=？？？ thumbnial=img_mob_adv_mmob1_mmob1-00]',
            '[message text=二 name=？？？ thumbnial=img_chr_adv_stm-00]',
            '[message text=三 name={user} thumbnial=img_chr_adv_stm-00]',
            '[title text=見出し]',
        ])
        rows = [
            {'id': '1:text:1', 'name': '？？？', 'text': '一'},
            {'id': '2:text:1', 'name': '？？？', 'text': '二'},
            {'id': '3:text:1', 'name': '{user}', 'text': '三'},
            {'id': '4:title:1', 'name': '', 'text': '見出し'},
        ]
        assets = {name: {} for name in ('img_mob_adv_mmob1_mmob1-00', 'img_chr_adv_stm-00', 'img_chr_adv_koh-00')}
        avatars, used = script_speaker_avatars(script, rows, assets)
        self.assertEqual(len(avatars), 3)
        self.assertTrue(avatars[0]['url'].endswith('img_mob_adv_mmob1_mmob1-00.webp'))
        self.assertTrue(avatars[1]['url'].endswith('img_chr_adv_stm-00.webp'))
        self.assertTrue(avatars[2]['url'].endswith('img_chr_adv_koh-00.webp'))
        self.assertEqual(avatars[1]['text'], '二')
        self.assertEqual(used, set(assets))

    def test_removed_unknown_and_non_avatar_assets_are_not_published(self):
        script = '\n'.join('[message text=x name=N thumbnail=' + name + ']' for name in (
            'img_chr_adv_missing-00', 'img_chr_adv_deleted-00', 'img_story_thumb_main-01',
        ))
        rows = [{'id': f'{i}:text:1', 'name': 'N', 'text': 'x'} for i in range(1, 4)]
        self.assertEqual(script_speaker_avatars(script, rows, {
            'img_chr_adv_deleted-00': {'state': 4}, 'img_story_thumb_main-01': {},
        }), ([], set()))

    def test_fish_mascot_does_not_inherit_sakuras_picture(self):
        rows, used = build_speaker_avatars([
            {'id': 'char-gyo', 'assetId': 'skr', 'name': '魚魚っとさん'},
        ], {}, {'img_chr_adv_skr-00': {}, 'img_chr_adv_gyogyo-00': {}})
        self.assertEqual(rows[0]['id'], 'gyogyo')
        self.assertEqual(used, {'img_chr_adv_gyogyo-00'})


if __name__ == '__main__':
    unittest.main()
