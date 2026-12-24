import unittest
from pathlib import Path
from unittest.mock import patch

from index.replay_loading import cards, love_cast


class LoadingCardTests(unittest.TestCase):
    def test_activity_card_uses_the_catalog_title_and_has_no_artificial_episode(self):
        entry = dict(id='adv_event_cmn_ktn_02_01', category='event', title='長瀬琴乃 · サプライズ 2',
                     originalTitle='琴乃　汎用サプライズ2', activity={'kind':'surprise','episode':2})
        card = dict(cards([], {}, {}, [entry]))[entry['id']]
        self.assertEqual(card['category'], 'surprise')
        self.assertEqual(card['title'], entry['title'])
        self.assertIsNone(card['episode'])

    def test_show_original_episode_with_line_breaks_and_localized_summary(self):
        story = dict(id='st-event', advAssetIds=['event_2401_01_05'], name='One\nTwo', sectionName='Act',
                     description='Summary')
        shelf = dict(story, id='st-shelf-reissue', name='Reissue')
        catalog = [dict(id='adv_event_2401_01_05', category='event')]
        for rows in ([shelf, story], [story, shelf]):
            data = dict(cards(rows, {'st-event': {'description': '简介'}}, {'st-event': 5}, catalog))
            self.assertEqual(data[catalog[0]['id']], {
                'category': 'event', 'episode': 5, 'title': 'One\nTwo', 'section': 'Act',
                'description': 'Summary', 'zh': {'description': '简介'},
            })

    def test_live_splits_keep_same_episode_and_unmatched_scripts_use_catalog(self):
        ids = ['main_01_01_02_01', 'live-example', 'main_01_01_02_02']
        story = dict(id='episode', advAssetIds=ids, name='Title')
        catalog = [dict(id='adv_' + ids[i], category='main') for i in (0, 2)]
        catalog.append(dict(id='adv_card_ab_02_03', category='card', originalTitle='Other'))
        result = list(cards([story], {}, {'episode': 14}, catalog))
        self.assertEqual([key for key, _ in result], [item['id'] for item in catalog])
        self.assertEqual([entry['episode'] for _, entry in result], [14, 14, 3])
        self.assertEqual(result[-1][1]['title'], 'Other')

    def test_love_colors_follow_the_event_even_for_a_recurring_character(self):
        master = {
            'Costume.json': [],
            'LoveHomeAction.json': [],
            'Character.json': [dict(color='FFFFFF', loveInfos=[
                dict(loveId='a', name='伊吹渚', colorCode='FF6AA0'),
                dict(loveId='b', name='渚', colorCode='F56D9E'),
            ])],
            'LoveColor.json': [dict(loveId='b', advMainColor='5D5DAA', noticeColor='FF79F5')],
            'LoveStoryEpisode.json': [dict(storyId='one', loveId='a'), dict(storyId='two', loveId='b')],
        }
        with patch('index.replay_loading.read', side_effect=lambda file: master[file.name]):
            cast = love_cast(Path('.'))
        self.assertEqual(cast['one']['loveColors'], dict(actors={'伊吹渚': '#FF6AA0'}))
        self.assertEqual(cast['two']['loveColors'],
                         dict(actors={'渚': '#F56D9E'}, ink='#5D5DAA', notice='#FF79F5'))

    def test_love_theme_uses_the_episode_cast(self):
        story = dict(id='love', advAssetIds=['love_2305_01_01'], name='A')
        info = dict(outfits=['rei-schl-00'], extra=False)
        catalog = [dict(id='adv_love_2305_01_01', category='love', characters=['hrk', 'rei'])]
        result = dict(cards([story], {}, {}, catalog, {'love': info}))
        self.assertEqual(result[catalog[0]['id']]['outfits'], ['rei-schl-00'])

