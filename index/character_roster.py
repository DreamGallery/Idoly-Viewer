"""Public character profiles for the standalone roster on the home page."""
from collections import Counter
from .textures import roster_image_name


PROFILE_FIELDS = ('firstName', 'cv', 'catchphrase', 'shortProfile', 'age', 'birthday',
                  'height', 'weight', 'threeSize', 'zodiacSign', 'hometown', 'favorite',
                  'unfavorite', 'groupName', 'idiom')


def original_idol_catalog(catalog, master_groups):
    # CharacterGroup.characterType 1 covers the regular units, 3 covers Mana's solo group.
    original = {group['id'] for group in master_groups if group.get('characterType') in (1, 3)}
    return {**catalog, 'groups': [group for group in catalog['groups'] if group['id'] in original],
            'characters': [member for member in catalog['characters'] if member['group'] in original]}


def roster_artwork(catalog, master_groups, assets, fixed_images):
    selected = {}

    def available(name):
        return name in assets and assets[name].get('state') != 4

    def image(name):
        output = roster_image_name(name)
        selected[output] = name
        return '/api/media/image/' + output + '.webp'

    group_assets = {row['id']: row['assetId'] for row in master_groups if row.get('assetId')}
    groups = []
    for group in catalog['groups']:
        item = dict(group)
        code = group_assets.get(group['id'])
        if code:
            for field, prefix in (('cover', 'img_group_kv_'), ('coverThumb', 'img_group_thumb_')):
                if available(prefix + code):
                    item[field] = image(prefix + code)
            logo = 'img_group_logo_' + code
            if available(logo):
                path = 'images/groups/' + group['id'] + '.png'
                item['emblem'] = '/' + path if fixed_images.get(path) == logo else image(logo)
            wordmark = 'img_group_name_' + code
            # Mana's name texture is transparent; use her MasterDB name.
            if code != 'mna' and available(wordmark):
                item['wordmark'] = image(wordmark)
        groups.append(item)
    signatures = {}
    for character in catalog['characters']:
        code = character['id']
        asset = 'img_chr_sign_' + code
        if available(asset):
            signatures[code] = image(asset)
    return groups, signatures, selected


def character_roster(catalog, master_characters, portrait_map, speakers, story_media, revision, groups, signatures):
    # Guest/NPC variants can reuse an idol's assetId. Only the roster member owns the profile.
    by_group = {(row['characterGroupId'], row['assetId']): row for row in master_characters
                if row.get('characterGroupId')}
    characters = []
    for character in catalog['characters']:
        code = character['id']
        source = by_group[(character['group'], code)]
        profile = {key: source.get(key) for key in PROFILE_FIELDS}
        profile['description'] = source.get('profile')
        # MasterDB uses a dash for undisclosed values. No substitute biography is generated.
        profile = {key: text for key, text in profile.items()
                   if isinstance(text, str) and text.strip() not in ('', '-', '－', 'ー', '—')}
        art = [{'label': image['label'], 'url': image['url']}
               for image in portrait_map.get(code, {}).get('images', [])]
        speaker = speakers.get(source['id'], {})
        if not art and speaker.get('portraitUrl'):
            art.append({'label': '立绘', 'url': speaker['portraitUrl']})
        member = {**character, 'profile': profile, 'portraits': art,
                  'image': character.get('image') or speaker.get('avatar') or ''}
        if code in signatures:
            member['signature'] = signatures[code]
        characters.append(member)

    counts = Counter('event' if story['category'] == 'love' else story['category']
                     for story in catalog['stories'] if story_media[story['id']]['indexVisible'])
    return {'revision': revision, 'characters': characters, 'groups': groups,
            'storyCounts': dict(counts)}
