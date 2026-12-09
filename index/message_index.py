"""Message graphs, associated telephone audio, and original ASR subtitles."""
import argparse
import hashlib
import json
from pathlib import Path
import re

from .textures import PHONE_BACKGROUND_SUFFIX


def read(path):
    return json.loads(path.read_text())


def save(path, value):
    path.parent.mkdir(parents=True, exist_ok=True)
    temporary = path.with_suffix(path.suffix + '.tmp')
    temporary.write_text(json.dumps(value, ensure_ascii=False, separators=(',', ':')))
    temporary.replace(path)


def fingerprint(value):
    return hashlib.sha256(json.dumps(value, ensure_ascii=False, sort_keys=True).encode()).hexdigest()


def safe_id(value):
    if not isinstance(value, str) or not re.fullmatch(r'[A-Za-z0-9_-]{1,200}', value):
        raise ValueError('Invalid Message/Telephone identifier')
    return value


def graph_root(details):
    if not details:
        return None
    indexed = {str(row['messageDetailId']): row for row in details}
    if len(indexed) != len(details):
        raise ValueError('Duplicate message detail ID')
    references = {str(child) for row in details for child in row.get('nextMessageDetailIds', [])}
    if not references <= indexed.keys():
        raise ValueError('Missing message detail reference')
    roots = indexed.keys() - references
    if len(roots) != 1:
        raise ValueError('Message graph must have exactly one root')
    root = next(iter(roots))
    done, pending = set(), set()

    def visit(key):
        if key in pending:
            raise ValueError('Message graph contains a cycle')
        if key in done:
            return
        pending.add(key)
        for child in indexed[key].get('nextMessageDetailIds', []):
            visit(str(child))
        pending.remove(key)
        done.add(key)

    visit(root)
    if len(done) != len(indexed):
        raise ValueError('Message graph contains unreachable details')
    return root


def phone_cues(path):
    if not path.exists():
        return []
    rows = read(path)
    if not isinstance(rows, list):
        raise ValueError('Telephone subtitles must be an array')
    result, previous_end = [], 0
    for row in rows:
        start, end, text = row.get('startMs'), row.get('endMs'), row.get('text')
        if (type(start) is not int or type(end) is not int or start < previous_end
                or end <= start or not isinstance(text, str)):
            raise ValueError('Invalid telephone subtitle timeline: ' + path.name)
        result.append({'startMs': start, 'endMs': end, 'text': text})
        previous_end = end
    return result


def message_index(messages, groups, telephones, characters, assets, translations, *,
                  catalog=None, voice_extension='.flac', character_motif='idol-00'):
    """Only original dialogue/subtitles enter this public snapshot."""
    if voice_extension not in ('.flac', '.mp3', '.m4a'):
        raise ValueError('Unsupported voice extension')
    safe_id(character_motif)
    catalog = catalog or {}
    images, voices, image_sources = set(), {}, {}
    phone_characters = {telephone.get('characterId') for telephone in telephones}
    names = {'char-' + row['id']: row.get('originalName') or row['name'] for row in catalog.get('characters', [])}

    def image(name):
        if name and name in assets and assets[name].get('state') != 4:
            images.add(name)
            return '/api/media/image/' + name + '.webp'
        return None

    speakers = {}
    for character in characters:
        cid = character['id']
        code = character.get('assetId') or cid.removeprefix('char-')
        color = character.get('color', '')
        speakers[cid] = {'id': cid, 'name': names.get(cid) or character.get('name') or code,
                         'enName': character.get('enName', ''),
                         'facePositionX': character.get('facePositionX', 0),
                         'facePositionY': character.get('facePositionY', 0),
                         'color': '#' + color if re.fullmatch(r'[A-Fa-f0-9]{6}', color) else None,
                         'avatar': image('img_message_icon_' + code) or image('img_chr_adv_' + code + '-00'),
                         'chatAvatar': image('img_chr_icon_' + code),
                         'portraitUrl': image('img_chr_full_' + code + '_' + character_motif)}
        portrait = 'img_chr_full_' + code + '_' + character_motif
        if cid in phone_characters and speakers[cid]['portraitUrl']:
            background = portrait + PHONE_BACKGROUND_SUFFIX
            images.add(background)
            image_sources[background] = portrait
            speakers[cid]['backgroundPortraitUrl'] = '/api/media/image/' + background + '.webp'
    # The player is the game's manager, Makino Kohei.
    player = {'id': 'user', 'name': '经纪人', 'avatar': image('img_chr_adv_koh-00'), 'chatAvatar': None}
    speakers['user'] = player
    speakers[''] = player
    contacts = {}
    for group in groups:
        gid = safe_id(group['id'])
        ids = group.get('characterIds', [])
        contacts[gid] = {'id': gid, 'name': group.get('name') or gid,
                         'avatar': image('img_message_icon_' + group.get('assetId', '')),
                         'kind': 'character' if len(ids) == 1 else 'group',
                         'characterIds': ids, 'threads': []}
        if len(ids) == 1 and ids[0] in names:
            contacts[gid]['name'] = names[ids[0]]
    phones = {}
    unlocked_by = {}
    for telephone in telephones:
        tid = safe_id(telephone['id'])
        asset = safe_id(telephone.get('assetId') or tid)
        character_id = telephone.get('characterId', '')
        character = safe_id(character_id.removeprefix('char-'))
        bank = 'sud_vo_phone_' + asset
        audio = None
        if bank in assets and assets[bank].get('state') != 4:
            voices[bank] = bank
            audio = '/api/media/voice/' + bank + voice_extension
        cues = phone_cues(translations / 'phone/orig' / character / (asset + '.json'))
        phones[tid] = {'id': tid, 'assetId': asset, 'title': telephone.get('name') or tid,
                       'characterId': character_id, 'audioUrl': audio, 'cues': cues,
                       'sourceSha256': fingerprint({'asset': asset, 'audioMd5': assets.get(bank, {}).get('md5'),
                                                    'voiceExtension': voice_extension, 'cues': cues})}
        condition = telephone.get('unlockConditionId', '')
        if condition.startswith('cd-ms-read-'):
            unlocked_by.setdefault(condition.removeprefix('cd-ms-read-'), []).append(tid)
    threads, linked = {}, set()

    def add_thread(thread):
        gid = thread['contactId']
        if gid not in contacts:
            raise ValueError('Message group missing from MasterDB: ' + gid)
        thread['sourceSha256'] = fingerprint(thread)
        threads[thread['id']] = thread
        contacts[gid]['threads'].append({
            'id': thread['id'], 'title': thread['title'], 'messageCount': len(thread['messages']),
            'phones': [{'id': phone['id'], 'title': phone['title']} for phone in thread['phones']],
            'url': '/data/messages/' + thread['id'] + '.json',
        })

    for message in messages:
        mid = safe_id(message['id'])
        details = message.get('details', [])
        root = graph_root(details)
        associated = list(unlocked_by.get(mid, []))
        lines = []
        for detail in details:
            phone_id = detail.get('telephoneId') or None
            if phone_id and phone_id not in associated:
                associated.append(phone_id)
            stamp = detail.get('stampAssetId')
            picture = detail.get('imageAssetId')
            lines.append({'id': str(detail['messageDetailId']), 'characterId': detail.get('characterId', ''),
                          'text': detail.get('text', ''), 'choiceText': detail.get('choiceText', ''),
                          'nextIds': [str(value) for value in detail.get('nextMessageDetailIds', [])],
                          'stampUrl': image('img_message_stamp_' + stamp) if stamp else None,
                          'imageUrl': image('img_message_picture_' + picture) if picture else None,
                          'phoneId': phone_id})
        linked.update(associated)
        add_thread({'id': mid, 'contactId': message['messageGroupId'],
                    'title': message.get('name') or mid, 'rootId': root, 'messages': lines,
                    'phones': [phones[tid] for tid in associated if tid in phones]})
    for telephone in telephones:
        tid = telephone['id']
        if tid not in linked:
            add_thread({'id': tid, 'contactId': telephone['messageGroupId'],
                        'title': phones[tid]['title'], 'rootId': None, 'messages': [], 'phones': [phones[tid]]})
    order = {row['id']: index for index, row in enumerate(catalog.get('characters', []))}
    def contact_order(contact):
        members = contact['characterIds']
        return (contact['kind'] == 'group', min((order.get(cid.removeprefix('char-'), 1000) for cid in members), default=1000), contact['id'])
    result = {'schemaVersion': 1, 'contacts': sorted((c for c in contacts.values() if c['threads']), key=contact_order),
              'speakers': speakers}
    used = {image_sources.get(name, name) for name in images} | set(voices.values())
    media = {'images': sorted(images), 'imageSources': image_sources, 'voices': voices,
             'assets': {name: assets[name] for name in sorted(used)}}
    return result, threads, media


def write_message_snapshot(master, translations, output, manifest, *, voice_extension='.flac'):
    tables = {name: read(master / (name + '.json')) for name in ('Message', 'MessageGroup', 'Telephone', 'Character', 'Setting')}
    assets = {item['name']: item for item in manifest['assetBundleList']}
    catalog = read(output / 'catalog.json') if (output / 'catalog.json').exists() else {}
    index, threads, media = message_index(tables['Message'], tables['MessageGroup'], tables['Telephone'],
                                         tables['Character'], assets, translations, catalog=catalog,
                                         voice_extension=voice_extension,
                                         character_motif=tables['Setting'][0]['characterMotifAssetId'])
    index['uiImages'] = {
        path.name: '/images/message-ui/' + path.name
        for path in sorted((output.parent / 'images/message-ui').glob('*.png'))
        if path.is_file() and not path.is_symlink() and re.fullmatch(r'[A-Za-z0-9_.-]+\.png', path.name)
    }
    for mid, thread in threads.items():
        save(output / 'messages' / (mid + '.json'), thread)
    save(output / 'messages.json', index)
    plan_path = output / 'media-plan.json'
    plan = read(plan_path) if plan_path.exists() else {
        'revision': manifest['revision'], 'urlFormat': manifest['urlFormat'], 'assets': {}, 'images': [], 'voices': {}, 'videos': {}}
    plan['assets'].update(media['assets'])
    plan['images'] = sorted(set(plan['images']) | set(media['images']))
    plan.setdefault('imageSources', {}).update(media['imageSources'])
    plan['voices'].update(media['voices'])
    save(plan_path, plan)
    print(f"Updater: indexed {len(index['contacts'])} message contacts, {len(threads)} histories and {len(media['voices'])} calls", flush=True)
    return index, threads


def add_phone_durations(output, durations):
    """Add decoded audio metadata without invalidating dialogue/subtitle drafts."""
    if not durations:
        return
    for path in sorted((output / 'messages').glob('*.json')):
        thread = read(path)
        changed = False
        for phone in thread.get('phones', []):
            duration = durations.get('sud_vo_phone_' + phone['assetId'])
            if (phone.get('audioUrl') and type(duration) is int and duration > 0
                    and phone.get('durationMs') != duration):
                phone['durationMs'] = duration
                changed = True
        if changed:
            # sourceSha256 identifies source text/audio, not display metadata.
            save(path, thread)


if __name__ == '__main__':
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('--master', required=True, type=Path)
    parser.add_argument('--translations', required=True, type=Path)
    parser.add_argument('--manifest', required=True, type=Path)
    parser.add_argument('--output', type=Path, default=Path('public/data'))
    arguments = parser.parse_args()
    write_message_snapshot(arguments.master, arguments.translations, arguments.output, read(arguments.manifest))
