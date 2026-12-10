import unittest

from index.character_roster import character_roster, original_idol_catalog, roster_artwork


class CharacterRosterTests(unittest.TestCase):
    def test_only_original_units_and_mana_contribute_roster_members_and_media(self):
        groups = [{'id': 'future-original', 'assetId': 'unit', 'characterType': 1},
                  {'id': 'solo', 'assetId': 'mna', 'characterType': 3},
                  {'id': 'guest', 'assetId': 'guest', 'characterType': 4}]
        catalog = {'groups': [{'id': group['id']} for group in groups], 'stories': [{'id': 'guest-story'}],
                   'characters': [{'id': group['assetId'], 'group': group['id']} for group in groups]}
        subset = original_idol_catalog(catalog, groups)
        self.assertEqual([g['id'] for g in subset['groups']], ['future-original', 'solo'])
        self.assertEqual([c['id'] for c in subset['characters']], ['unit', 'mna'])
        self.assertEqual(subset['stories'], catalog['stories'])
        assets = {prefix + group['assetId']: {} for group in groups
                  for prefix in ('img_group_kv_', 'img_group_thumb_', 'img_group_logo_', 'img_group_name_', 'img_chr_sign_')}
        entries, _, media = roster_artwork(subset, groups, assets, {})
        expected = {key for key in assets if not key.endswith('_guest')} - {'img_group_name_mna'}
        self.assertEqual(set(media.values()), expected)
        self.assertEqual(entries[0]['wordmark'], '/api/media/image/img_group_name_unit__trim.webp')
        self.assertNotIn('wordmark', entries[1])
        self.assertEqual(len(catalog['characters']), 3)
        self.assertEqual(len(catalog['groups']), 3)

    def test_profiles_use_the_playable_master_rows_and_already_indexed_art(self):
        group = {'id': 'g', 'name': 'グループ'}
        catalog = {
            'groups': [group],
            'characters': [{'id': 'a', 'group': 'g', 'image': '/images/characters/a.png'},
                           {'id': 'b', 'group': 'g', 'image': ''}],
            'stories': [{'id': 'normal', 'category': 'event'}, {'id': 'love', 'category': 'love'},
                        {'id': 'pending', 'category': 'event'}],
        }
        master = [{'id': 'char-a', 'assetId': 'a', 'characterGroupId': 'g',
                   'profile': '紹介文', 'catchphrase': '一行目\n二行目', 'height': 'ー'},
                  {'id': 'npc-a', 'assetId': 'a', 'profile': '別の役'},
                  {'id': 'char-b', 'assetId': 'b', 'characterGroupId': 'g', 'profile': '別の紹介文'}]
        portraits = {'a': {'images': [{'url': '/images/a.png', 'label': '常服', 'source': 'unpublished'}]}}
        speakers = {'char-a': {'portraitUrl': 'game-a'}, 'char-b': {'avatar': 'b-icon', 'portraitUrl': 'game-b'}}
        visibility = {story['id']: {'indexVisible': story['id'] != 'pending'} for story in catalog['stories']}
        assets = {'img_group_kv_unit': {}, 'img_group_thumb_unit': {'state': 4}, 'img_group_logo_unit': {},
                  'img_group_name_unit': {'state': 4},
                  'img_chr_sign_a': {}, 'img_chr_sign_b': {'state': 4}, 'img_chr_sign_npc': {}}
        groups, signatures, images = roster_artwork(catalog, [{'id': 'g', 'assetId': 'unit'}], assets,
                                                  {'images/groups/g.png': 'img_group_logo_unit'})
        self.assertEqual(images, {'img_group_kv_unit__native': 'img_group_kv_unit', 'img_chr_sign_a': 'img_chr_sign_a'})
        roster = character_roster(catalog, master, portraits, speakers, visibility, 10, groups, signatures)
        first, second = roster['characters']
        self.assertEqual(first['profile'], {'description': '紹介文', 'catchphrase': '一行目\n二行目'})
        self.assertEqual(first['portraits'], [{'url': '/images/a.png', 'label': '常服'}])
        self.assertEqual(second['image'], 'b-icon')
        self.assertEqual(second['portraits'], [{'url': 'game-b', 'label': '立绘'}])
        self.assertEqual(roster['groups'], [{**group, 'emblem': '/images/groups/g.png',
                                             'cover': '/api/media/image/img_group_kv_unit__native.webp'}])
        self.assertEqual(first['signature'], '/api/media/image/img_chr_sign_a.webp')
        self.assertNotIn('signature', second)
        self.assertEqual(roster['storyCounts'], {'event': 2})
        self.assertNotIn('stories', roster)
        self.assertNotIn('profile', catalog['characters'][0])
