"""Use the actual speaker thumbnail in each script, including non-idol actors."""
import re


AVATAR_PREFIXES = ('img_chr_adv_', 'img_mob_adv_', 'img_message_icon_')
PLAYER_AVATAR = 'img_chr_adv_koh-00'


def avatar_asset_candidates(code):
    return ('img_chr_adv_' + code + '-00', 'img_message_icon_' + code)


def avatar_url(asset):
    return '/api/media/image/' + asset + '.webp'


def available_avatar(asset, assets):
    return (isinstance(asset, str) and asset.startswith(AVATAR_PREFIXES)
            and re.fullmatch(r'[A-Za-z0-9_-]+', asset) is not None
            and asset in assets and assets[asset].get('state') != 4)


def build_speaker_avatars(characters, names, assets):
    """MasterDB includes guests and staff that must not become card filters."""
    speakers = {}
    used = set()
    for character in characters:
        code = character.get('assetId', '')
        if not re.fullmatch(r'[A-Za-z0-9_-]+', code):
            continue
        # The fish mascot shares Sakura's model ID but has its own portrait.
        candidates = ('img_chr_adv_gyogyo-00',) if character.get('id') == 'char-gyo' else avatar_asset_candidates(code)
        asset = next((asset for asset in candidates if available_avatar(asset, assets)), None)
        if not asset:
            continue
        identifier = 'gyogyo' if character.get('id') == 'char-gyo' else code
        original = character.get('name', '')
        record = speakers.setdefault(identifier, {
            'id': identifier, 'name': names.get(original, original),
            'aliases': [], 'avatar': avatar_url(asset),
        })
        for alias in (original, character.get('firstName', ''), names.get(original, ''),
                      names.get(character.get('firstName', ''), '')):
            if alias and alias not in record['aliases']:
                record['aliases'].append(alias)
        used.add(asset)
    if 'koh' in speakers:
        speakers['koh']['aliases'].extend(['{user}', 'マネージャー', '经纪人'])
    return list(speakers.values()), used


def script_speaker_avatars(script, rows, assets):
    """Rows keep their source identity so stale metadata cannot mislabel a line."""
    lines = script.splitlines()
    result, used = [], set()
    for row in rows:
        match = re.fullmatch(r'(\d+):text:\d+', row['id'])
        if not match or not 0 < int(match[1]) <= len(lines):
            continue
        line = lines[int(match[1]) - 1]
        if not line.startswith('[message '):
            continue
        thumbnail = re.search(r'\b(?:thumbnial|thumbnail)=([A-Za-z0-9_-]+)(?=[\s\]])', line)
        asset = PLAYER_AVATAR if '{user}' in row['name'] else thumbnail[1] if thumbnail else None
        if not available_avatar(asset, assets):
            continue
        result.append({'row_id': row['id'], 'speaker': row['name'], 'text': row['text'], 'url': avatar_url(asset)})
        used.add(asset)
    return result, used
