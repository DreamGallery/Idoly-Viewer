import unittest

from index.film_supplements import add_supplements, placements
from index.replay_movies import catalog, film_groups, live_sequences, title


class StoryMovieTests(unittest.TestCase):
    def test_only_explicit_episode_assignments_restore_textless_films_in_master_order(self):
        films = [{'id': 'adv_campaign_2023_0401-01', 'title': 'A', 'script': 'film A'},
                 {'id': 'adv_event_2304_05_01', 'title': 'Unlisted', 'script': 'film B'}]
        records = [{'id': 'opening', 'advAssetIds': ['campaign_2023_0401-01']},
                   {'id': 'closing', 'advAssetIds': ['event_2304_02_a', 'live-x', 'event_2304_02_b']}]
        extra = [{'id': 'before', 'episodes': []},
                 {'id': 'spring', 'name': 'Spring', 'assetId': 'img_banner_l_campaign-23-0401',
                  'episodes': [{'episode': 2, 'storyId': 'closing', 'assetId': 'event_2304_05_01'},
                               {'episode': 1, 'storyId': 'opening', 'assetId': 'event_2304_05_01'}]},
                 {'id': 'after', 'episodes': []}]
        links = film_groups(records, extra, films, {'adv_event_2304_02_b', 'adv_event_2304_02_a'})
        self.assertEqual(links['groupOrder'], ['before', 'spring', 'after'])
        self.assertEqual(links['episodes'], [dict(films[0], group='spring', episode=1)])
        self.assertEqual(links['groups'], [dict(id='spring', label='Spring', sortTime=1680307200000,
                                               stories=[films[0]['id'], 'adv_event_2304_02_a',
                                                        'adv_event_2304_02_b'])])
        with self.assertRaisesRegex(ValueError, 'Ambiguous movie'):
            film_groups(records, [*extra, dict(extra[1], id='copy')], films, set())

    def test_companion_videos_keep_split_episodes_intact_and_require_the_correct_parent(self):
        ids = [key for key, *_ in placements()]
        self.assertEqual(len(set(ids)), 20)
        part1, part2 = 'adv_event_2404_02_03_01', 'adv_event_2404_02_03_02'
        first, video = 'adv_love_2311_01_01', 'adv_event_2404_03_03'
        preview, ending = 'adv_event_2311_02_01', 'adv_event_2311_02_02'
        films = [dict(id=s, script='film') for s in (preview, ending, video)]
        links = dict(groups=[], episodes=[])
        directory = dict(stories={first: dict(group='route', indexVisible=True),
                                  part2: dict(group='show', indexVisible=True)},
                         nodes={'route': dict(parent='event:normal', label='Wrong', stories=[first]),
                                'show': dict(parent='event:normal', label='Show', stories=[part2, part1])})
        self.assertEqual(add_supplements(links, films, directory), [preview, ending])
        self.assertEqual(links['groups'][0]['stories'], [part1, part2, video])
        directory['nodes']['route']['parent'] = 'event:love'
        self.assertFalse(add_supplements(links, films, directory))
        self.assertEqual(links['groups'][1]['stories'], [preview, first, ending])
        self.assertEqual(links['episodes'][1]['opening'], first)
        self.assertFalse(add_supplements(links, films, directory))
        self.assertEqual(len(links['episodes']), 3)
        self.assertEqual(directory['nodes']['route']['stories'], [first])

    def test_editable_intro_reuses_its_verified_love_opening_only(self):
        intro, first = 'adv_event_2505_01_01', 'adv_love_2505_01_01'
        links = dict(groups=[], episodes=[])
        directory = dict(stories={intro: dict(group='wrong', indexVisible=True),
                                  first: dict(group='route', indexVisible=True)},
                         nodes={'route': dict(parent='event:love')})
        add_supplements(links, [], directory)
        self.assertNotIn('openings', links)
        directory['stories'][intro]['group'] = 'route'
        add_supplements(links, [], directory)
        self.assertEqual(links['openings'], {intro: first})
        self.assertFalse(links['episodes'])

    def test_live_order_includes_leading_and_trailing_cues_without_duplicate_reruns(self):
        cues = [dict(id='live-x', musicId='m1', costumeIds=['c1', 'c2'], stageId='st1', audiencePercent=100,
                     playStartMillisecond=400, playEndMillisecond=1700),
                dict(id='live-y', musicId='m2', costumeIds=['c2'], stageId='st2', audiencePercent=0,
                     playStartMillisecond=0, playEndMillisecond=0)]
        music = [dict(id='m1', assetId='aa-001', is3DAvailable=False, is360LiveExist=True),
                 dict(id='m2', assetId='bb-302-360-noaudience', is3DAvailable=False, is360LiveExist=False)]
        split = dict(id='base', advAssetIds=['one', 'live-x', 'two'], advPlayTypes=[1, 2, 1])
        rerun = dict(split, id='limited')
        leading = dict(id='lead', advAssetIds=['live-y', 'three'], advPlayTypes=[2, 1])
        trailing = dict(id='end', advAssetIds=['four', 'live-x'], advPlayTypes=[1, 2])
        stories = [split, rerun, leading, trailing]
        published = {'adv_one', 'adv_two', 'adv_three', 'adv_four'}
        result = live_sequences(stories, cues, music, published)
        x = dict(cues[0], songId='aa-001-360')
        y = dict(cues[1], songId='bb-302-360-noaudience')
        self.assertEqual(result, {'adv_one': ['adv_one', x, 'adv_two'],
                                  'adv_three': [y, 'adv_three'], 'adv_four': ['adv_four', x]})
        self.assertNotIn('adv_one', live_sequences(stories, cues, music, published - {'adv_two'}))
        conflicting = dict(rerun, advAssetIds=['one', 'live-y', 'two'])
        with self.assertRaisesRegex(ValueError, 'Conflicting LIVE'):
            live_sequences([split, conflicting], cues, music, published)

    def test_live_tracks_use_exact_master_id_and_reject_invalid_references(self):
        row = dict(id='episode', advAssetIds=['one', 'live'], advPlayTypes=[1, 2])
        cue = dict(id='live', musicId='different')
        track = dict(id='different', assetId='aa-001', is3DAvailable=True, is360LiveExist=True)
        site = {'adv_one'}
        self.assertEqual(live_sequences([row], [cue], [track], site)['adv_one'][1]['songId'], 'aa-001')
        with self.assertRaisesRegex(ValueError, 'Invalid LIVE asset'):
            live_sequences([row], [cue], [dict(track, assetId='../aa-001')], site)
        with self.assertRaisesRegex(ValueError, 'Invalid LIVE sequence'):
            live_sequences([dict(row, advPlayTypes=[1, 2, 1])], [cue], [track], site)
        with self.assertRaisesRegex(ValueError, 'Duplicate master ID'):
            live_sequences([row], [cue, cue], [track], site)

    def test_movie_and_sound_keys_are_independent_and_deduplicated(self):
        film = 'mov_adv_main_04_01_05_movie-01'
        soundtrack = 'sud_bgm_adv_main_04_01_04_movie-01'
        script = (f'[video video={film} clip=...]\n'
                  f'[bgm bgm={soundtrack} sync=true clip=...]\n'
                  '[bgmplay bgm=sud_bgm_adv_park-01 clip=...]\n'
                  '[se se=sud_se_adv_gaya-01 clip=...]\n'
                  '[voice voice=sud_vo_adv_other-01 clip=...]\n[message text=Hello]')
        keys, sounds, extra = catalog({'adv_main_04_01_05': script, 'adv_main_04_01_06': script}, set(), {})
        self.assertEqual(keys, {film})
        self.assertEqual(sounds, {soundtrack, 'sud_bgm_adv_park-01', 'sud_se_adv_gaya-01'})
        self.assertEqual(extra, [])

    def test_standalone_only_contains_unpublished_pure_films(self):
        script = ('[video video=mov_campaign_24-0624-anniv clip=...]\n'
                  '[bgm bgm=sud_bgm_campaign_24-0624-anniv sync=true clip=...]\n'
                  '[fade from=1 to=0 clip=...]\n[timeline]')
        story = 'adv_event_2406_03_01'
        titles = {story: '3周年'}
        index = {story: script, 'adv_event_2406_03_02': script}
        self.assertEqual(catalog(index, set(), titles)[2], [dict(id=story, title='3周年', script=script)])
        self.assertEqual(catalog(index, {'adv_event_2406_03_02'}, titles)[2], [])
        for extra in ('[message text=A]', '[narration text=B]', '[branch ...]', 'other'):
            self.assertFalse(catalog({story: script + '\n' + extra}, set(), titles)[2])
        self.assertFalse(catalog({story: script.replace('sync=true', '')}, set(), titles)[2])

    def test_campaign_aliases_and_title_priority(self):
        movie_id = 'adv_campaign_2023_0401-01'
        script = (f'[title title=原題 ①]\n[video video={movie_id} clip=...]\n'
                  '[bgm bgm=sud_bgm_campaign_2023_0401-01 sync=true clip=...]')
        keys, _, entries = catalog({movie_id: script}, set(), {})
        self.assertEqual(keys, {movie_id})
        self.assertEqual(entries[0]['title'], '原題 ①')
        self.assertEqual(title(movie_id, script, {movie_id: '公式\nタイトル'}), '公式 タイトル')
        self.assertEqual(title('adv_event_2404_03_05', '', {}), 'イベント 2024.04 · 03-05')

    def test_excludes_draws_and_rewards_even_if_a_script_mentions_them(self):
        scripts = {'adv_gacha_2025_0910': '[video video=mov_gacha_dokan_pickup]',
                   'adv_campaign_2025_0101': '[video video=mov_campaign_dokan_bonus-25-0101]',
                   'adv_league_2023_0106': '[video video=mov_campaign_dokan_league-23-0106]',
                   'adv_event_2412_03_01': '[video video=mov_campaign_dokan_dijest-24-1217]'}
        self.assertEqual(catalog(scripts, set(), {}), (set(), set(), []))

    def test_disallows_unrelated_banks_and_paths(self):
        for script in ('[video video=mov_adv_main_../movie-01]', '[video video=mov_card_full_1]',
                       '[video video=mov_adv_card_ngs_15_01_movie-01]\n[se se=../../audio]',
                       '[video video=mov_adv_card_ngs_15_01_movie-01]\n[bgm bgm=sud_music_short_other]'):
            with self.subTest(script=script), self.assertRaises(ValueError):
                catalog({'adv_event_2012_01_01': script}, set(), {})
