import json
from pathlib import Path
from tempfile import TemporaryDirectory
import unittest
from index.build import voice_links, timing, event_sort_time, birthday_group_label, birthday_photos, card_cover_reference, story_part_cover
from index.card_traits import card_traits, is_birthday_card
from index.translation_status import translation_status
from index.exclusions import confirmed_exclusions
from index.index_visibility import is_indexed_story
from vendor.hoshimi.src import adv_csv

ROOT=Path(__file__).resolve().parents[1]

class ScriptIdentityTest(unittest.TestCase):
    def test_love_speaker_is_a_portrait_key_but_dialogue_is_translated(self):
        with TemporaryDirectory() as folder:
            root = Path(folder)
            for script, speaker in [('adv_love_2305_01_01', '琴乃'), ('adv_main_01_01_01', '琴音')]:
                with self.subTest(script=script):
                    source = root / (script + '.txt')
                    source.write_text('[message name=琴乃 text=おはよう]\n', encoding='utf-8')
                    csv, output = root / 'translation.csv', root / 'merged.txt'
                    adv_csv.export_file(source, csv)
                    adv_csv.merge_file(source, csv, output, {'琴乃': '琴音', 'おはよう': '早安'})
                    self.assertEqual(output.read_text(encoding='utf-8'),
                                     f'[message name={speaker} text=早安]\n')

class BirthdayLabelTest(unittest.TestCase):
    def test_same_sequence_can_mean_different_years(self):
        self.assertEqual(birthday_group_label('hbd','04','長瀬琴乃 誕生日2023'),'2023年')
        self.assertEqual(birthday_group_label('hbd','04','長瀬麻奈 誕生日2024'),'2024年')

    def test_unknown_year_and_player_birthday_are_not_invented(self):
        self.assertEqual(birthday_group_label('hbd','06',None),'偶像生日 · 06')
        self.assertEqual(birthday_group_label('userhbd','01',None),'玩家生日')

class CardTraitsTest(unittest.TestCase):
    def test_sp_skill_does_not_replace_support_role(self):
        card={'type':3,'vocalRatioPermil':430,'danceRatioPermil':300,'visualRatioPermil':270,'skillId1':'sp','skillId2':'a'}
        self.assertEqual(card_traits(card,{'sp':{'categoryType':1},'a':{'categoryType':2}}),{'attribute':'vocal','role':'supporter','hasSp':True,'isBirthday':False})

    def test_tied_parameters_and_missing_skill_are_not_guessed(self):
        card={'type':2,'vocalRatioPermil':400,'danceRatioPermil':400,'visualRatioPermil':200,'skillId1':'missing'}
        self.assertEqual(card_traits(card,{}),{'attribute':None,'role':'buffer','hasSp':False,'isBirthday':False})

    def test_birthday_cards_use_asset_family_not_translated_names(self):
        self.assertTrue(is_birthday_card({'assetId':'szk-05-birt-03','name':'dear precious 雫'}))
        self.assertFalse(is_birthday_card({'assetId':'szk-05-casl-00','name':'生日礼物'}))
        self.assertFalse(is_birthday_card({}))

class BirthdayPhotosTest(unittest.TestCase):
    def test_memorial_photos_require_master_ownership_and_available_art(self):
        def photo(year,character='szk'):
            asset=f'phot-birthday-{year}-1015-{character}'
            return {'id':asset,'assetId':asset,'focusCharacterId':'char-'+character,'rarity':5}
        old,current,missing,removed,other=photo(23),photo(24),photo(25),photo(26),photo(24,'mna')
        ordinary={**photo(24),'id':'phot-ordinary','assetId':'phot-ordinary','name':'生日纪念'}
        ownerless={**photo(27),'focusCharacterId':''}
        assets={'img_photo_full_'+row['assetId']:{} for row in [old,current,other,ordinary,ownerless]}
        assets['img_photo_full_'+removed['assetId']]={'state':4}
        result=birthday_photos([missing,current,old,removed,other,ordinary,ownerless],assets)
        self.assertEqual(result,{'char-szk':current,'char-mna':other})

class StoryPartCoverTest(unittest.TestCase):
    def test_episode_membership_selects_one_available_group_cover(self):
        part = {'type': 2, 'assetId': 'group-05', 'chapters': [
            {'episodes': [{'assetId': 'group_moon_01_01'}]},
            {'episodes': [{'assetId': 'group_moon_02_01'}]},
        ]}
        covers = {'moon': 'img_group_kv_moon__native', 'sun': 'img_group_kv_sun__native'}
        self.assertEqual(story_part_cover(part, covers), covers['moon'])
        self.assertEqual(story_part_cover(part, {}), 'img_story_partthumb_group-05')
        part['chapters'][1]['episodes'][0]['assetId'] = 'group_sun_01_01'
        self.assertEqual(story_part_cover(part, covers), 'img_story_partthumb_group-05')


class CardCoverReferenceTest(unittest.TestCase):
    def test_later_chapter_can_identify_unmapped_card_cover(self):
        group={'id':'adv_card_ski_54','stories':['adv_card_ski_54_01','adv_card_ski_54_03']}
        asset='img_card_full_1_ski-05-birt-03'
        media={group['stories'][0]:{'images':[{'asset':'img_card_full_1_szk-05-birt-03'}]},
               group['stories'][1]:{'images':[{'asset':asset}]}}
        self.assertEqual(card_cover_reference(group,media),
                         {'kind':'script-reference','scripts':['adv_card_ski_54_03'],'asset':asset})
        media[group['stories'][0]]['images'].append({'asset':'img_card_full_1_ski-05-birt-02'})
        self.assertIsNone(card_cover_reference(group,media),'Ambiguous card art must not be guessed')
        self.assertIsNone(card_cover_reference({**group,'id':'card-ski-05-birt-03'},media),
                          'MasterDB artwork takes precedence over script references')

class IndexVisibilityTest(unittest.TestCase):
    def test_main_prologue_requires_a_resolved_master_chapter(self):
        story={'id':'adv_main_02_01_00','category':'main','masterId':None}
        nodes={'chapter':{'parent':'part'},'part':{'parent':'main'},'main:unmapped':{'parent':'main'}}
        self.assertTrue(is_indexed_story(story,'chapter',nodes))
        self.assertFalse(is_indexed_story(story,'main:unmapped',nodes))

    def test_resolved_event_supplement_survives_missing_story_row(self):
        story={'id':'adv_event_2506_02_ai','category':'event','masterId':None}
        nodes={'named:other':{'parent':'named'},'named':{'parent':'event:normal'},'unknown':{'parent':'event:normal'}}
        self.assertTrue(is_indexed_story(story,'named:other',nodes))
        self.assertFalse(is_indexed_story(story,'unknown',nodes))
        self.assertFalse(is_indexed_story(story,'missing:other',nodes))

class TranslationStatusTest(unittest.TestCase):
    def test_ai_only_remains_untranslated(self):
        self.assertEqual(translation_status([{'text':'original','ai':'译文'}]),'empty')

    def test_human_and_partial_review_remain_pending_review(self):
        self.assertEqual(translation_status([{'text':'one','human':'译文'}]),'human')
        self.assertEqual(translation_status([{'text':'one','reviewed':'译文'},{'text':'two','reviewed':' '}]),'human')

    def test_only_complete_review_is_completed(self):
        self.assertEqual(translation_status([{'text':'one','reviewed':'译文'},{'text':'','reviewed':''}]),'completed')
        self.assertEqual(translation_status([]),'empty')
        self.assertEqual(translation_status([{'text':'one','reviewed':''}]),'empty')

class VoiceLinksTest(unittest.TestCase):
    def test_continuous_cue_and_other_actor(self):
        script='\n'.join([
            '[message text=one name=愛 thumbnial=img_chr_adv_ai-00 clip=\\{"_startTime":1,"_duration":2\\}]',
            '[message text=two name=愛 thumbnial=img_chr_adv_ai-00 clip=\\{"_startTime":3,"_duration":2\\}]',
            '[message text=other name=優 thumbnial=img_chr_adv_yu-00 clip=\\{"_startTime":3,"_duration":2\\}]',
            '[voice voice=sud_vo_adv_test-ai001 actorId=ai clip=\\{"_startTime":1,"_duration":4\\}]',
            '[message text=later name=愛 thumbnial=img_chr_adv_ai-00 clip=\\{"_startTime":6,"_duration":2\\}]',
        ])
        rows=[{'id':f'{i}:text:1','text':text,'name':name} for i,text,name in [(1,'one','愛'),(2,'two','愛'),(3,'other','優'),(5,'later','愛')]]
        links=voice_links(script,rows,{'sud_vo_adv_test':{}})
        self.assertEqual([x['row_id'] for x in links],['1:text:1','2:text:1'])
        self.assertEqual(links[0]['clips'],links[1]['clips'])
        self.assertEqual(voice_links(script,rows,{}),[])

    def test_bad_timeline_is_not_guessed(self):
        self.assertIsNone(timing('[voice voice=test]'))
        self.assertIsNone(timing('[voice clip=broken]'))

    def test_new_cue_replaces_overlapping_tail_for_same_actor(self):
        # Mirrors adv_bond_ai_01_05 row 25: ai001 ends at 13.789s,
        # but ai002 has already started at 13.6s.
        script='\n'.join([
            '[message text=new name=愛 thumbnial=img_chr_adv_ai-00 clip={"_startTime":13.6,"_duration":2}]',
            '[message text=continued name=愛 thumbnial=img_chr_adv_ai-00 clip={"_startTime":15,"_duration":1}]',
            '[voice voice=sud_vo_adv_test-ai002 actorId=ai clip={"_startTime":13.6,"_duration":4}]',
            '[voice voice=sud_vo_adv_test-ai001 actorId=ai clip={"_startTime":0.8,"_duration":20}]',
            '[message text=after name=愛 thumbnial=img_chr_adv_ai-00 clip={"_startTime":19,"_duration":1}]',
        ])
        rows=[{'id':f'{i}:text:1','text':text,'name':'愛'} for i,text in [(1,'new'),(2,'continued'),(5,'after')]]
        links=voice_links(script,rows,{'sud_vo_adv_test':{}})
        self.assertEqual([line['row_id'] for line in links],['1:text:1','2:text:1'])
        for line in links:
            self.assertEqual([clip['asset'] for clip in line['clips']],['sud_vo_adv_test-ai002'])

    def test_same_time_chorus_keeps_each_actor(self):
        script='\n'.join([
            '[message text=hello name=一同 clip={"_startTime":10,"_duration":2}]',
            '[voice voice=sud_vo_adv_test-ai001 actorId=ai clip={"_startTime":10,"_duration":2}]',
            '[voice voice=sud_vo_adv_test-yu001 actorId=yu clip={"_startTime":10,"_duration":2}]',
        ])
        links=voice_links(script,[{'id':'1:text:1','text':'hello','name':'一同'}],{'sud_vo_adv_test':{}})
        self.assertEqual([clip['asset'] for clip in links[0]['clips']],['sud_vo_adv_test-ai001','sud_vo_adv_test-yu001'])

class DirectorySnapshotTest(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cls.directory=json.loads((ROOT/'public/data/directory.json').read_text())
        cls.catalog=json.loads((ROOT/'public/data/catalog.json').read_text())
        cls.nodes=cls.directory['nodes']

    def ancestor(self,key):
        while self.nodes[key]['parent']:
            key=self.nodes[key]['parent']
        return key

    def test_every_csv_exactly_once_and_correct_category(self):
        memberships=[sid for n in self.nodes.values() for sid in n['stories']]
        self.assertEqual(len(memberships),len(set(memberships)))
        self.assertEqual(set(memberships),{s['id'] for s in self.catalog['stories']})
        for s in self.catalog['stories']:
            group=self.directory['stories'][s['id']]['group']
            self.assertEqual(self.ancestor(group),'event' if s['category']=='love' else s['category'])

    def test_master_storypart_aliases_keep_primary_chapters(self):
        master=ROOT.parent/'Idoly-localify/.analysis/master-fetch-full'
        for part in json.loads((master/'StoryPart.json').read_text()):
            for chapter in part['chapters']:
                expected=part['id']+':'+str(chapter['chapter'])+':'+str(chapter.get('route',0))
                for ep in chapter['episodes']:
                    sid='adv_'+ep['assetId']
                    if sid in self.directory['stories']:
                        self.assertEqual(self.directory['stories'][sid]['group'],expected,sid)

    def test_chronology_uses_card_release_and_original_event_month(self):
        cards=json.loads((ROOT.parent/'Idoly-localify/.analysis/master-fetch-full/Card.json').read_text())
        for card in cards:
            if card['id'] in self.nodes:
                self.assertEqual(self.nodes[card['id']]['sortTime'],int(card['releaseDate']))
        # This 2022 event was reissued in 2023; keep its original story month.
        self.assertEqual(self.nodes['ex-st-part-limited-23-0528-01']['sortTime'],event_sort_time(['adv_event_2206_01_01']))
        for parent in ['event:normal','event:love']:
            for key in self.nodes[parent]['children']:
                self.assertIsInstance(self.nodes[key]['sortTime'],int,key)
        for key in ('bond:excursion','event:surprise'):
            self.assertNotIn('sortTime', self.nodes[key])

    def test_outings_and_camp_surprises_follow_the_idol_order_with_distinct_titles(self):
        stories = {s['id']: s for s in self.catalog['stories']}
        updates = {r['script_id']: r for r in json.loads((ROOT/'public/data/updates.json').read_text())['items']}
        actors = [key.split(':')[1] for key in self.nodes['bond']['children'] if key != 'bond:excursion']
        for parent, pattern, size in [('bond:excursion', 'excursion_{}_01_{:02}', 5),
                                      ('event:surprise', 'cmn_{}_{:02}_01', 3)]:
            root, kind = parent.split(':')
            self.assertEqual(self.nodes[parent]['parent'],root)
            self.assertEqual(self.nodes[parent]['children'],[parent + ':' + actor for actor in actors])
            for actor in actors:
                key = parent + ':' + actor
                ids = ['adv_event_' + pattern.format(actor,i) for i in range(1,size+1)]
                self.assertEqual(self.nodes[key]['stories'], ids)
                self.assertEqual(len({stories[sid]['title'] for sid in ids}), size)
                for i,sid in enumerate(ids,1):
                    story = stories[sid]
                    self.assertEqual(story['activity']['kind'],kind)
                    self.assertEqual(story['activity']['episode'],i)
                    self.assertNotIn('adv_event_', story['title'])
                    self.assertTrue(story['path'].startswith('event/'))
                    self.assertEqual(story['characters'],[actor])
                    self.assertTrue(self.directory['stories'][sid]['indexVisible'])
                    self.assertEqual(updates[sid]['category_id'],root)
                    self.assertEqual(updates[sid]['group_id'],key)
                    self.assertFalse(updates[sid]['pending'])
        self.assertEqual(stories['adv_event_excursion_ktn_01_03']['activity']['placeId'],'ex-pool')
        self.assertNotIn('placeId',stories['adv_event_excursion_ktn_01_05']['activity'])
        self.assertEqual(stories['adv_event_cmn_ngs_03_01']['title'],'伊吹渚 · サプライズ 3')

    def test_short_csv_is_excluded(self):
        self.assertFalse(any(sid.endswith('_short') for sid in self.directory['stories']))
        self.assertFalse(any(s['id'].endswith('_short') for s in self.catalog['stories']))

    def test_confirmed_duplicate_excluded_but_split_parts_retained(self):
        excluded=confirmed_exclusions(ROOT.parent/'Hoshimi-Adv')
        ids={s['id'] for s in self.catalog['stories']}
        self.assertTrue(excluded.isdisjoint(ids))
        self.assertTrue(excluded.isdisjoint(self.directory['stories']))
        for sid in ['adv_event_2410_01_05_01','adv_event_2410_01_05_02']:
            self.assertIn(sid,ids)
        self.assertNotIn('adv_event_2410_01',self.nodes)
        for sid in excluded:
            for folder in ['public/data/stories','public/data/media','public/catalog/chapters']:
                self.assertFalse((ROOT/folder/(sid+'.json')).exists())

    def test_same_month_supplements_fold_under_named_event(self):
        expected={
            '2109':'st-eve-2109-backside',
            '2111':'st-eve-2111-backside',
            '2208':'ex-st-part-limited-23-0528-02',
            '2302':'ex-st-part-limited-23-0611-06',
            '2309':'st-eve-2309-backside',
            '2506':'st-eve-2507-race',
        }
        supplements=[]
        for month,parent in expected.items():
            child=self.nodes[parent+':other']
            self.assertEqual(child['label'],'其他剧情')
            self.assertEqual(child['parent'],parent)
            self.assertTrue(child['stories'])
            for sid in child['stories']:
                self.assertTrue(sid.startswith('adv_event_'+month+'_02_'))
                self.assertEqual(self.directory['stories'][sid]['group'],child['id'])
                self.assertTrue(self.directory['stories'][sid]['indexVisible'])
            supplements.extend(child['stories'])
            self.assertNotIn('adv_event_'+month+'_02',self.nodes)
        self.assertEqual(len(supplements),52)
        updates=json.loads((ROOT/'public/data/updates.json').read_text())
        update_by_id={row['script_id']:row for row in updates['items']}
        self.assertTrue(all(not update_by_id[sid]['pending'] for sid in supplements))

    def test_editable_love_intros_precede_their_routes(self):
        dates=[self.nodes[key]['sortTime'] for key in self.nodes['event:love']['children']]
        self.assertEqual(dates,sorted(dates))
        for month,part in [('2305','02'),('2505','01')]:
            intro=f'adv_event_{month}_{part}_01'
            first=f'adv_love_{month}_01_01'
            entry=self.directory['stories'][intro]
            self.assertTrue(entry['indexVisible'])
            group=self.nodes[entry['group']]
            self.assertEqual(group['parent'],'event:love')
            self.assertEqual(group['stories'][:2],[intro,first])
            self.assertEqual(sum(n['stories'].count(intro) for n in self.nodes.values()),1)

    def test_tokyo_prologue_stays_first_in_its_resolved_chapter(self):
        sid='adv_main_02_01_00'
        entry=self.directory['stories'][sid]
        self.assertTrue(entry['indexVisible'])
        self.assertEqual(entry['group'],'st-part-main-01:1:1')
        self.assertEqual(self.nodes[entry['group']]['stories'][0],sid)
        updates=json.loads((ROOT/'public/data/updates.json').read_text())
        self.assertFalse(next(row for row in updates['items'] if row['script_id']==sid)['pending'])

    def test_counts_and_no_dangling_nodes(self):
        for n in self.nodes.values():
            self.assertEqual(n['count'],len(n['stories'])+sum(self.nodes[k]['count'] for k in n['children']))
            self.assertTrue(n['count']>0)
        stories=self.catalog['stories']
        self.assertEqual(sum(self.nodes[k]['count'] for k in self.directory['roots']),len(stories))
        self.assertEqual(self.nodes['event:normal']['count']+self.nodes['event:surprise']['count'],
                         sum(s['category']=='event' for s in stories)-2)
        self.assertEqual(self.nodes['event:love']['count'],sum(s['category']=='love' for s in stories)+2)

    def test_evolving_cards_keep_both_forms_and_movies_in_one_group(self):
        master=ROOT.parent/'Idoly-localify/.analysis/master-fetch-full'
        evolutions=json.loads((master/'CardEvolution.json').read_text())
        cards={c['id']:c for c in json.loads((master/'Card.json').read_text())}
        plan=json.loads((ROOT/'public/data/media-plan.json').read_text())
        for row in evolutions:
            card=cards[row['cardId']]
            node=self.nodes.get(card['id'])
            if not node:
                continue
            self.assertTrue(node['cardTraits']['hasEvolution'])
            self.assertEqual([image['label'] for image in node['images']],
                             [node['label']+'·觉醒前',node['label']+'·觉醒后'])
            self.assertEqual(len(node['videos']),2)
            for video,kind,stage in zip(node['videos'],['full','evolution'],[1,2]):
                name='mov_card_'+kind+'_'+card['assetId']+'_1080p.mp4'
                self.assertEqual(video['url'],'/api/media/video/'+name)
                self.assertEqual(video['poster'],node['images'][stage-1]['url'])
                self.assertEqual(video['label'],node['images'][stage-1]['label'])
                self.assertIn(name,plan['assets'])
                self.assertEqual(plan['videos'][name.removesuffix('.mp4')],name)
        evolving_ids={row['cardId'] for row in evolutions}
        for key,node in self.nodes.items():
            if key not in evolving_ids:
                self.assertFalse(any('·觉醒' in image['label'] for image in node['images']))

    def test_story_part_covers_use_category_specific_game_frame(self):
        for key in self.nodes['main']['children']:
            image = self.nodes[key]['images'][0]
            self.assertTrue(image['asset'].startswith('img_story_parttop_'))
            self.assertEqual(image['aspect_ratio'], 4 / 3)

        roster = json.loads((ROOT/'public/data/roster.json').read_text())
        plan = json.loads((ROOT/'public/data/media-plan.json').read_text())
        covers = {group['name']: group['cover'] for group in roster['groups'] if group.get('cover')}
        for key in self.nodes['group']['children']:
            node = self.nodes[key]
            image, = node['images']
            self.assertEqual(image['aspect_ratio'], 1)
            if node['label'] in covers:
                self.assertEqual(image['url'], covers[node['label']])
                self.assertIn(image['asset'], plan['images'])
                self.assertIn(plan['imageSources'][image['asset']], plan['assets'])
            else:
                self.assertTrue(image['asset'].startswith('img_story_partthumb_'))
            for chapter in node['children']:
                self.assertNotIn(image, self.nodes[chapter]['images'])

    def test_bond_groups_use_game_communication_covers_and_keep_update_artwork(self):
        plan = json.loads((ROOT/'public/data/media-plan.json').read_text())
        group_ids = set(self.nodes['bond']['children']) - {'bond:excursion'}
        for key in ('bond:excursion','event:surprise'):
            group_ids.update(self.nodes[key]['children'])
        self.assertEqual(group_ids, {key for key, node in self.nodes.items() if node.get('communicationCover')})
        for key in group_ids:
            node = self.nodes[key]
            name = 'img_chr_thumb_dress_' + key.rsplit(':',1)[1]
            self.assertEqual(node['communicationCover'], {
                'asset': name, 'url': '/api/media/image/' + name + '.webp', 'label': node['label'], 'aspect_ratio': 1,
            })
            self.assertIn(name, plan['images'])
            self.assertIn(name, plan['assets'])
            self.assertNotIn(node['communicationCover'], node['images'])

    def test_birthday_groups_have_one_memorial_photo_without_date_label(self):
        plan=json.loads((ROOT/'public/data/media-plan.json').read_text())
        for key in self.nodes['hbd']['children']:
            node=self.nodes[key]
            self.assertNotIn('birthday',node)
            self.assertEqual(len(node['images']),1)
            self.assertFalse(node.get('portraitCover'))
            self.assertEqual(node['coverSource']['kind'],'birthday-photo')
            asset_id=node['coverSource']['photoId']
            self.assertTrue(asset_id.startswith('phot-birthday-'))
            self.assertEqual(node['images'][0]['asset'],'img_photo_full_'+asset_id)
            self.assertIn(node['images'][0]['asset'],plan['images'])
            self.assertEqual(node['images'][0]['aspect_ratio'],16/9)
            self.assertTrue((ROOT/'public'/node['images'][0]['frame_url'].lstrip('/')).is_file())
            bond=self.nodes.get('bond:'+key.removeprefix('hbd:'))
            if bond:
                self.assertTrue(bond['portraitCover'])

    def test_event_covers_use_available_landscape_banner(self):
        manifest=json.loads((ROOT.parent/'HoshimiToolkit/cache/OctoManifest.json').read_text())
        assets={item['name'] for item in manifest['assetBundleList']}
        events=json.loads((ROOT.parent/'Idoly-localify/.analysis/master-fetch-full/EventStory.json').read_text())
        for event in events:
            node=self.nodes.get(event['id'])
            banner='img_story_event_banner_'+event['assetId']
            if node and banner in assets:
                self.assertEqual(node['images'][0]['asset'],banner,event['id'])
        # Vertical story-top images must never inherit a landscape 2:1 ratio.
        for node in self.nodes.values():
            for image in node['images']:
                if image.get('asset','').startswith('img_story_top_event'):
                    self.assertIsNone(image.get('aspect_ratio'))

    def test_voice_rows_match_current_script_snapshot(self):
        # Full-corpus alignment, not a positional sample: edited translations do
        # not affect these original row IDs/text/speakers.
        for sid in self.directory['stories']:
            media=json.loads((ROOT/'public/data/media'/(sid+'.json')).read_text())
            story=json.loads((ROOT/'public/data/stories'/(sid+'.json')).read_text())
            original={r['id']:(r['text'],r['name']) for r in story['rows']}
            self.assertEqual(media['source_script_sha256'],story['sourceHash'])
            for line in media['voices']['lines']:
                self.assertEqual((line['text'],line['speaker']),original[line['row_id']])

if __name__=='__main__':unittest.main()
