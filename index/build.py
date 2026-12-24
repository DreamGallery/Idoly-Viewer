"""Build ordered groups and verified script/media references from local snapshots.

Uses Campus Viewer's group/membership model; game-specific master tables and
Unity audio replace Campus's master schemas and ACB cue banks. No network I/O.
"""
import argparse
from collections import Counter
from datetime import datetime, timezone
import hashlib
import importlib.util
import json
from pathlib import Path
import re
import sys

from .card_traits import card_traits
from .character_roster import character_roster, original_idol_catalog, roster_artwork
from .exclusions import confirmed_exclusions
from .film_supplements import LOVE_INTROS
from .text_updates import build_updates
from .index_visibility import is_indexed_story
from .speaker_avatars import build_speaker_avatars, script_speaker_avatars

ROOT = Path(__file__).resolve().parents[1]
WORK = ROOT.parent

def load(path):
    return json.loads(path.read_text())

def save(path, value):
    path.parent.mkdir(parents=True, exist_ok=True)
    temp = path.with_suffix(path.suffix + '.tmp')
    temp.write_text(json.dumps(value, ensure_ascii=False, separators=(',', ':')))
    temp.replace(path)

def birthday_group_label(kind, sequence, master_name):
    if kind == 'userhbd':
        return '玩家生日'
    year = re.search(r'(?<!\d)(20\d{2})(?!\d)', master_name or '')
    return year[1]+'年' if year else '偶像生日 · '+sequence


def birthday_photos(photos, assets):
    """Bind available birthday memorial photos through MasterDB ownership."""
    result = {}
    # The asset family contains the original birthday date in YY-MMDD order.
    for photo in sorted(photos, key=lambda row: row['assetId']):
        asset = 'img_photo_full_' + photo['assetId']
        if (re.fullmatch(r'phot-birthday-\d{2}-\d{4}-[a-z]+', photo['assetId'])
                and photo.get('focusCharacterId') and asset in assets and assets[asset].get('state') != 4):
            result[photo['focusCharacterId']] = photo
    return result


def story_part_cover(part, group_covers):
    if part['type'] != 2:
        return 'img_story_parttop_' + part['assetId']
    # StoryPart has no group foreign key. Its episode assets carry CharacterGroup.assetId.
    codes = {match[1] for chapter in part['chapters'] for episode in chapter['episodes']
             if (match := re.fullmatch(r'group_([^_]+)_.+', episode['assetId']))}
    if len(codes) == 1:
        cover = group_covers.get(codes.pop())
        if cover:
            return cover
    return 'img_story_partthumb_' + part['assetId']


def card_cover_reference(group, story_media):
    """Use an unambiguous illustration of the card's owner from its scripts."""
    if not group['id'].startswith('adv_card_'):
        return None
    owner = group['id'].split('_')[2]
    references = {}
    for sid in group['stories']:
        for image in story_media[sid]['images']:
            asset = image.get('asset', '')
            if asset.startswith('img_card_full_1_' + owner + '-'):
                references.setdefault(asset, []).append(sid)
    if len(references) == 1:
        asset, scripts = next(iter(references.items()))
        return {'kind':'script-reference', 'scripts':scripts, 'asset':asset}
    return None


def event_sort_time(story_ids, asset_id=''):
    """Original story month, not the date of a later permanent/rerun release."""
    months = []
    for sid in story_ids:
        match = re.match(r'^adv_(?:event|love)_(\d{2})(\d{2})_', sid)
        if match:
            year, month = map(int, match.groups())
            if 1 <= month <= 12:
                months.append(int(datetime(2000+year, month, 1, tzinfo=timezone.utc).timestamp()*1000))
    if months:
        return min(months)
    # Some events reuse main-story script names, without a CSV month code.
    match = re.search(r'-(\d{2})-(\d{2})(\d{2})(?:-|$)', asset_id)
    if match:
        year, month, day = map(int, match.groups())
        try:
            return int(datetime(2000+year, month, day, tzinfo=timezone.utc).timestamp()*1000)
        except ValueError:
            pass
    return None


def timing(line):
    match = re.search(r'clip=(.*)\]$', line)
    if not match:
        return None
    try:
        clip = json.loads(match[1].replace('\\{', '{').replace('\\}', '}'))
        return float(clip['_startTime']), float(clip['_duration'])
    except (ValueError, KeyError):
        return None

def voice_links(script, rows, assets):
    """Associate by timeline and actor, including a cue spanning several messages.

    Never infer the next cue from CSV order; overlapping incompatible speakers
    are excluded. The browser also verifies the exact row ID, speaker and text.
    """
    lines = script.splitlines()
    messages, voices = [], []
    for row in rows:
        line = lines[int(row['id'].split(':')[0]) - 1]
        if not line.startswith('[message '):
            continue
        t = timing(line)
        if t:
            thumb = re.search(r'thumbnial=img_(?:chr|mob)_adv_([a-z]+)[_-]', line)
            messages.append((row, t, thumb[1] if thumb else None))
    for line in lines:
        if not line.startswith('[voice '):
            continue
        ref = re.search(r'\bvoice=([\w-]+)', line)
        t = timing(line)
        if not ref or not t:
            continue
        name = ref[1]
        bank = name if name in assets else name.split('-', 1)[0]
        if bank not in assets:
            continue
        actor = re.search(r'\bactorId=([a-z]+)', line)
        suffix_actor = re.search(r'-([a-z]+)\d+$', name)
        voices.append((name, bank, t, actor[1] if actor else suffix_actor[1] if suffix_actor else None))
    result = []
    for row, (start, duration), actor in messages:
        clips = []
        # A later cue replaces that actor's earlier cue even when the exported
        # duration leaves an overlapping tail. Keep independent actors for a
        # chorus, and use timeline order rather than the script's line order.
        latest_start = {}
        for _, _, (vstart, _), vactor in voices:
            if vactor and vstart < start + .08:
                latest_start[vactor] = max(vstart, latest_start.get(vactor, vstart))
        for name, bank, (vstart, vduration), vactor in voices:
            if actor and vactor and actor != vactor:
                continue
            if vactor and vstart < latest_start.get(vactor, vstart) - 1e-6:
                continue
            exact = abs(start - vstart) < .08
            continuation = vstart < start < vstart + vduration - .05 and actor and actor == vactor
            if exact or continuation:
                clips.append({'asset': name, 'bank': bank, 'url': '/api/media/voice/' + name + '.ogg', 'label': name})
        if clips:
            result.append({'row_id': row['id'], 'text': row['text'], 'speaker': row['name'], 'clips': clips})
    return result

def build(master, toolkit, source, translations, output, report=ROOT/'reports/idoly-index.json', history_cache=ROOT/'.local/text-history/Hoshimi-Adv.git', manifest=None):
    catalog = load(output/'catalog.json')
    excluded = confirmed_exclusions(source)
    catalog['stories']=[s for s in catalog['stories'] if not s['id'].endswith('_short') and s['id'] not in excluded]
    manifest = manifest or toolkit/'cache/OctoManifest.json'
    octo = load(manifest)
    assets = {x['name']: x for x in octo['assetBundleList']}
    resources = {x['name']:x for x in octo['resourceList']}
    used_videos = {}
    tables = {n: load(master/(n+'.json')) for n in ['Story', 'StoryPart', 'EventStory', 'ExtraStory', 'LoveStoryEpisode', 'Card', 'CardEvolution', 'Character', 'CharacterGroup', 'Skill', 'PhotoAllInOne']}
    evolving_cards = {row['cardId'] for row in tables['CardEvolution']}
    translated_names = {}
    for table in ('StoryPart', 'EventStory', 'ExtraStory', 'Card'):
        path = translations/'master/zh-Hans'/(table+'.json')
        translated_names[table] = load(path) if path.exists() else {}
    categories = {'main':'主线剧情', 'group':'组合剧情', 'bond':'交流剧情', 'card':'卡牌剧情', 'event':'活动剧情', 'hbd':'生日剧情'}
    roster_catalog = original_idol_catalog(catalog, tables['CharacterGroup'])
    roster_groups, signatures, roster_images = roster_artwork(roster_catalog, tables['CharacterGroup'], assets,
                                                             load(ROOT/'deploy/docker/image-assets.json'))
    group_covers = {bank.removeprefix('img_group_kv_'): name for name, bank in roster_images.items()
                    if bank.startswith('img_group_kv_')}
    nodes = {}
    def node(key, label, parent=None, image=None, translated=None):
        if key not in nodes:
            nodes[key] = {'id':key, 'label':label, 'parent':parent, 'children':[], 'stories':[], 'images':[], 'videos':[]}
            if translated and translated != label:
                nodes[key]['translatedLabel'] = translated
            if parent:
                nodes[parent]['children'].append(key)
        if image and (image in assets or image in roster_images) and not nodes[key]['images']:
            nodes[key]['images'] = [image_info(image, label)]
        return key
    def master_node(table, row, parent, cover, field='name'):
        translated = translated_names[table].get(row['id'], {}).get(field)
        return node(row['id'], row.get(field) or row['id'], parent, cover, translated)

    catalog['speakerAvatars'], used_images = build_speaker_avatars(
        tables['Character'], load(translations/'glossary/names.json'), assets)
    save(output/'catalog.json', catalog)
    def image_info(asset, label):
        used_images.add(asset)
        ratio = 16/9 if asset.startswith(('img_card_full_', 'img_photo_full_phot-birthday-')) else 4/3 if asset.startswith('img_story_parttop_') else 1 if asset.startswith(('img_story_partthumb_', 'img_group_kv_', 'img_chr_thumb_dress_')) else 3 if asset.startswith(('img_story_event_banner_', 'img_banner_l_')) else None
        return {'asset':asset, 'url':'/api/media/image/'+asset+'.webp', 'label':label, 'aspect_ratio':ratio}
    for key, label in categories.items():
        cover={'main':'img_story_top_main','group':'img_story_top_group','bond':'img_story_top_ex','card':'img_story_top_card','event':'img_story_top_sp','hbd':'img_story_parttop_birthday-01'}[key]
        node(key, label,image=cover)
    node('event:normal', '通常', 'event')
    node('event:love', '若恋', 'event')
    node('event:surprise', '合宿惊喜', 'event')
    node('bond:excursion', '外出剧情', 'bond')
    chars = {c['id']:c for c in catalog['characters']}
    def character_name(code):
        character = chars.get(code, {})
        return character.get('originalName') or character.get('name') or code
    portrait_path=output/'character-portraits.json'
    portraits=load(portrait_path) if portrait_path.exists() else {}
    master_story = {}
    for s in tables['Story']:
        for asset in s.get('advAssetIds', []) + [x['advAssetId'] for x in s.get('branchChoices', []) if x.get('advAssetId')]:
            master_story['adv_'+asset] = s['id']
    membership = {}
    asset_membership = {}
    story_records = {s["id"]:s for s in tables["Story"]}
    # Preserve master table order, including nested chapter/route identity.
    parts = sorted(tables['StoryPart'], key=lambda p: (0 if 'original' in p['id'] else 1, p.get('order',0), p['id']))
    for part in parts:
        category = 'group' if part['type'] == 2 else 'main'
        key = master_node('StoryPart', part, category, story_part_cover(part, group_covers))
        for chapter in part['chapters']:
            ck = node(key+':'+str(chapter['chapter'])+':'+str(chapter.get('route',0)), '第 '+str(chapter['chapter'])+' 章 · '+chapter['name'], key)
            for episode in chapter['episodes']:
                membership[(category,episode['storyId'])] = (ck, episode['episode'])
                for asset in [episode['assetId']] + story_records.get(episode['storyId'],{}).get('advAssetIds',[]):
                    asset_membership[(category,'adv_'+asset)] = (ck,episode['episode'])
    for table in ['EventStory', 'ExtraStory']:
        for event in tables[table]:
            candidate = event['assetId'] if event['assetId'].startswith('img_') else next((name for name in ['img_story_event_banner_'+event['assetId'], 'img_banner_l_'+event['assetId'], 'img_story_top_'+event['assetId']] if name in assets), None)
            key = master_node(table, event, 'event:normal', candidate, 'description' if table=='EventStory' else 'name')
            for ep in event['episodes']:
                membership[('event',ep['storyId'])] = (key, ep['episode'])
                for asset in [ep['assetId']] + story_records.get(ep['storyId'],{}).get('advAssetIds',[]):
                    asset_membership[('event','adv_'+asset)] = (key,ep['episode'])
    owner_by_story = {}
    for character in tables["Character"]:
        for ep in character.get("companyEnjoyStories",[]):
            owner_by_story[ep["storyId"]]=character["assetId"]
    skills = {skill['id']:skill for skill in tables['Skill']}
    card_by_story = {}
    for card in tables['Card']:
        for ep in card['stories']:
            card_by_story[ep['storyId']] = card
            owner_by_story[ep['storyId']]=next((c['assetId'] for c in tables['Character'] if c['id']==card['characterId']),card['characterId'].removeprefix('char-'))
    love_by_story = {ep['storyId']:ep for ep in tables['LoveStoryEpisode']}
    photos_by_character = birthday_photos(tables['PhotoAllInOne'], assets)
    contacts = {}
    for category in ['bond', 'bond:excursion', 'event:surprise', 'card', 'hbd']:
        for c in catalog['characters']:
            k=node(category+':'+c['id'], character_name(c['id']), category)
            if category in ('bond', 'bond:excursion', 'event:surprise'):
                contacts[k] = c['id']
            photo = photos_by_character.get('char-'+c['id'])
            if category == 'hbd' and photo:
                image = image_info('img_photo_full_'+photo['assetId'], '生日纪念图')
                if photo.get('rarity') == 5:
                    image['frame_url'] = '/images/photos/photo_frame_5.png'
                nodes[k]['images'] = [image]
                nodes[k]['coverSource'] = {'kind':'birthday-photo', 'photoId':photo['id']}
            elif k in contacts and c['id'] in portraits:
                nodes[k]['images']=[{'url':image['url'],'label':character_name(c['id'])+'·'+image['label']} for image in portraits[c['id']]['images']]
                nodes[k]['portraitCover']=True
            elif c['image']:
                nodes[k]['images']=[{'url':c['image'], 'label':character_name(c['id'])}]
    prefix_members = {}
    for s in catalog['stories']:
        if s['category']=='main' and ('main',s['id']) in asset_membership:
            prefix_members.setdefault(s['id'].rsplit('_',1)[0],set()).add(asset_membership[('main',s['id'])][0])
    # Attach CSV-only supplements to the unique named event with the same CSV
    # month code. Master event IDs can name a different month (e.g. 2506/2507).
    event_month_groups = {}
    for story in catalog['stories']:
        match = re.match(r'^adv_event_(\d{4})_', story['id'])
        if not match:
            continue
        mid = story['masterId'] or master_story.get(story['id'])
        resolved = asset_membership.get(('event', story['id'])) or membership.get(('event', mid))
        if resolved and nodes[resolved[0]]['parent'] == 'event:normal':
            event_month_groups.setdefault(match[1], set()).add(resolved[0])
    spec = importlib.util.spec_from_file_location('idoly_adv', toolkit/'src/adv_csv.py')
    adv = importlib.util.module_from_spec(spec);sys.modules[spec.name]=adv;spec.loader.exec_module(adv)
    voice_plan, story_media, counts = {}, {}, Counter()
    for s in catalog['stories']:
        sid, category = s['id'], s['category']
        mid = s['masterId'] or master_story.get(sid.removesuffix('_short'))
        pieces=sid.split('_')
        intro = None
        if not mid and sid in LOVE_INTROS:
            intro = love_by_story.get(master_story.get(LOVE_INTROS[sid]))
        if activity := s.get('activity'):
            # CSV storage remains under event/. Use the verified actor, not the
            # word "excursion" at the usual position of a bond story's owner.
            key = category + ':' + activity['kind'] + ':' + s['characters'][0]
        elif category in ['bond','card','hbd']:
            code = pieces[2] if category in ['bond','card'] else pieces[3]
            code=owner_by_story.get(mid,code)
            ckey=category+':'+code
            if ckey not in nodes:
                node(ckey, character_name(code),category)
            key=ckey
            if category=='card':
                card=card_by_story.get(mid)
                if card:
                    key=master_node('Card', card, ckey, 'img_card_full_1_'+card['assetId'])
                    nodes[key]['sortTime']=int(card.get('releaseDate') or 0) or None
                    nodes[key]['cardTraits']={**card_traits(card, skills), 'hasEvolution':card['id'] in evolving_cards}
                    evolves=card['id'] in evolving_cards
                    card_title=nodes[key]['label']
                    movie_stages=[('full',1,'觉醒前' if evolves else '')]
                    if evolves:
                        movie_stages.append(('evolution',2,'觉醒后'))
                        for image in nodes[key]['images']:
                            if image['asset']=='img_card_full_1_'+card['assetId']:
                                image['label']=card_title+'·觉醒前'
                    nodes[key]['videos']=[]
                    for movie_kind,image_stage,stage_label in movie_stages:
                        movie_base='mov_card_'+movie_kind+'_'+card['assetId']
                        for movie in [movie_base+'_1080p.mp4',movie_base+'.mp4']:
                            if movie in resources:
                                video_id=movie.removesuffix('.mp4');used_videos[video_id]=movie
                                nodes[key]['videos'].append({'url':'/api/media/video/'+movie,'label':card_title+'·'+stage_label if stage_label else '动态卡面','poster':'/api/media/image/img_card_full_'+str(image_stage)+'_'+card['assetId']+'.webp','aspect_ratio':16/9})
                                break
                    for stage in [0,1,2]:
                        asset='img_card_full_'+str(stage)+'_'+card['assetId']
                        if asset in assets and not any(x.get('asset')==asset for x in nodes[key]['images']):
                            label=card_title+('·觉醒前' if stage==1 else '·觉醒后') if evolves and stage in [1,2] else '卡面 '+str(stage)
                            nodes[key]['images'].append(image_info(asset,label))
                else:
                    key=node('_'.join(pieces[:4]),'卡牌 '+pieces[3],ckey)
            elif category=='hbd':
                label=birthday_group_label(pieces[1],pieces[2],story_records.get(mid,{}).get('name'))
                key=node(ckey+':'+pieces[1]+':'+pieces[2],label,ckey)
        elif category=='love' or intro:
            ep=intro or love_by_story.get(mid)
            period=ep['loveId'] if ep else 'love-'+pieces[2]
            month=pieces[2]
            key=node(period,'若恋 · 20'+month[:2]+'年'+str(int(month[2:]))+'月','event:love','img_banner_l_event-'+period.replace('love-extra-','love-'))
        elif (category,sid) in asset_membership:
            key=asset_membership[(category,sid)][0]
        elif (category,mid) in membership:
            key=membership[(category,mid)][0]
        elif category=='main' and len(prefix_members.get(sid.rsplit('_',1)[0],set()))==1:
            key=next(iter(prefix_members[sid.rsplit('_',1)[0]]))
        elif category=='event':
            if pieces[2] in ['cmn','excursion']:
                parent=node('event:'+pieces[2], '惊喜通用' if pieces[2]=='cmn' else '外出剧情', 'event:normal')
                key=node(parent+':'+pieces[3],character_name(pieces[3]),parent)
            else:
                candidates = event_month_groups.get(pieces[2], set())
                if len(candidates) == 1:
                    parent = next(iter(candidates))
                    key = node(parent+':other', '其他剧情', parent)
                else:
                    key=node('_'.join(pieces[:4]),'活动 '+pieces[2]+' · '+pieces[3],'event:normal')
        else:
            key=node(category+':unmapped','补充剧情',category)
        if intro:
            nodes[key]['stories'].insert(0,sid)
        else:
            nodes[key]['stories'].append(sid)
        # Exact episode thumbnails are preferred to generic character pictures.
        plain=sid.removeprefix('adv_').removesuffix('_short')
        images=[]
        for asset in ['img_story_thumb_'+plain,'img_story_episode_vert_'+plain,'img_story_event_episode_'+plain]:
            if asset in assets:
                images=[image_info(asset,'剧情预览')];break
        script=(source/'Resource'/(sid+'.txt')).read_text()
        fields=[f for f in adv.fields(script) if f.key!='name']
        rows=[{'id':adv.csv_identifier(f),'name':f.name,'text':f.source} for f in fields]
        speaker_avatars, speaker_images = script_speaker_avatars(script, rows, assets)
        used_images.update(speaker_images)
        voice=voice_links(script,rows,assets)
        for line in voice:
            for clip in line['clips']:
                voice_plan[clip['asset']]=clip['bank']
        # Still images explicitly referenced in this script, capped only in the UI.
        stills=list(dict.fromkeys(re.findall(r'\b(?:src|image|texture)=(img_[\w-]+|env_adv_2d_[\w-]+)',script)))
        for asset in stills:
            if asset in assets and not any(x['asset']==asset for x in images):
                images.append(image_info(asset,'场景预览'))
        story_media[sid]={'group':key,'images':images,'voiceLines':len(voice),'indexVisible':is_indexed_story(s,key,nodes)}
        save(output/'media'/(sid+'.json'),{'script_id':sid,'source_script_sha256':hashlib.sha256(script.encode()).hexdigest(),'images':images,'voices':{'lines':voice},'speakerAvatars':speaker_avatars})
        counts['voiceLines']+=len(voice)
        counts['storiesWithVoice']+=bool(voice)
    # A missing Card/Story row does not mean the artwork is missing. Only use
    # an unambiguous card illustration explicitly referenced by this story group.
    for group in nodes.values():
        reference = card_cover_reference(group, story_media)
        if reference:
            group['images'] = [image_info(reference['asset'], '卡面')]
            group['coverSource'] = reference
    # Prune empty master groups without losing any CSV-only entries.
    def prune(key):
        n=nodes[key];n['children']=[k for k in n['children'] if prune(k)]
        n['count']=len(n['stories'])+sum(nodes[k]['count'] for k in n['children'])
        if not n['images']:
            for sid in n['stories']:
                if story_media[sid]['images']:
                    n['images']=story_media[sid]['images'][:1];break
        return n['count']>0
    for key in categories:prune(key)
    for key, actor in contacts.items():
        if not nodes[key]['count']:
            continue
        asset = 'img_chr_thumb_dress_' + actor
        if asset in assets and assets[asset].get('state') != 4:
            nodes[key]['communicationCover'] = image_info(asset, nodes[key]['label'])
    # Keep player birthdays before all yearly idol birthday chapters.
    for key in nodes['hbd']['children']:
        nodes[key]['children'].sort(key=lambda child: ':userhbd:' not in child)
    # Sort only the top-level event/card entries; episode and supplement order stays intact.
    event_assets = {event['id']:event['assetId'] for table in ['EventStory','ExtraStory'] for event in tables[table]}
    for parent in ['event:normal', 'event:love']:
        for key in nodes[parent]['children']:
            nodes[key]['sortTime']=event_sort_time(nodes[key]['stories'], event_assets.get(key,''))
    # Intro CSVs live under event/ and can precede earlier releases under love/.
    nodes['event:love']['children'].sort(key=lambda key: nodes[key]['sortTime'] or float('inf'))
    active={k:v for k,v in nodes.items() if v.get('count')}
    assert sum(len(n['stories']) for n in active.values())==len(catalog['stories'])
    provenance={'masterTables':{n:hashlib.sha256((master/(n+'.json')).read_bytes()).hexdigest() for n in tables},'catalogSha256':hashlib.sha256((output/'catalog.json').read_bytes()).hexdigest(),'manifestSha256':hashlib.sha256(manifest.read_bytes()).hexdigest()}
    save(output/'directory.json',{'provenance':provenance,'roots':list(categories),'nodes':active,'stories':story_media,'stats':dict(counts),'revision':octo['revision']})
    save(output/'updates.json',build_updates(source,catalog,active,story_media,history_cache))
    used_images.update(roster_images)
    image_sources = {name: bank for name, bank in roster_images.items() if name != bank}
    selected={image_sources.get(name, name) for name in used_images}|set(voice_plan.values())
    selected_assets={k:assets[k] for k in sorted(selected)}
    selected_assets.update({k:resources[k] for k in used_videos.values()})
    save(output/'media-plan.json',{'revision':octo['revision'],'urlFormat':octo['urlFormat'],'assets':selected_assets,'images':sorted(used_images),'imageSources':image_sources,'voices':voice_plan,'videos':used_videos})
    from .message_index import write_message_snapshot
    speakers = write_message_snapshot(master, translations, output, octo)[0]['speakers']
    save(output/'roster.json', character_roster(roster_catalog, tables['Character'], portraits,
                                               speakers, story_media, octo['revision'], roster_groups, signatures))
    save(report,{'stories':len(catalog['stories']),'groups':len(active),'images':len(used_images),'voiceAssets':len(voice_plan),'videoAssets':len(used_videos),'stats':dict(counts)})
    return {'stories':len(catalog['stories']),'groups':len(active),'images':len(used_images),**counts}

def main():
    p=argparse.ArgumentParser(description=__doc__)
    p.add_argument('--master',type=Path,default=WORK/'Idoly-localify/.analysis/master-fetch-full')
    p.add_argument('--toolkit',type=Path,default=WORK/'HoshimiToolkit')
    p.add_argument('--source',type=Path,default=WORK/'Hoshimi-Adv')
    p.add_argument('--translations',type=Path,default=WORK/'Idoly-localify-translations')
    p.add_argument('--output',type=Path,default=ROOT/'public/data')
    p.add_argument('--report',type=Path,default=ROOT/'reports/idoly-index.json')
    p.add_argument('--manifest', type=Path, help='Override the local Octo snapshot')
    args = p.parse_args()
    shared = ROOT/'.local/OctoManifest.json'
    if not args.manifest and args.toolkit == WORK/'HoshimiToolkit' and shared.is_file():
        args.manifest = shared
    print(json.dumps(build(**vars(args))))

if __name__=='__main__':main()
