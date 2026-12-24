"""Build the local fitting room from owned bundles and the photography roster."""
import argparse
from pathlib import Path
import re

from .progress import AssetProgress
from .message_index import read, save


def fitting_motion_names(assets, players):
    """Character clips are independently playable. Live tracks use the MV clock and layout."""
    owners = {'cmn', *players}
    pattern = re.compile(r'mot_(adv|all|dress|event|home|photo)_chr_([a-z]+)_[a-z0-9-]+_(in|pose|lp)')
    return {name for name in assets if (match := pattern.fullmatch(name)) and match[2] in owners}


def prepare_motions(root, catalog, assets, bundle):
    from .replay_motion import motion_tracks, update_motion_index

    library = fitting_motion_names(assets, catalog)
    library.update(r['motion'] for room in catalog.values() for r in room['reactions'])
    target = root / 'motions'
    with AssetProgress('Replay: fitting room motions', len(library)) as progress:
        for name in progress.track(sorted(library)):
            path = target / (name + '.json')
            if not path.is_file():
                tracks = motion_tracks(bundle(name))
                required = 'face' if '_facial-' in name else 'body'
                if not tracks.get(required, {}).get('frames'):
                    raise ValueError(f'Missing {required} track for {name}')
                save(path, tracks)
            else:
                progress.cached += 1
    for character, room in catalog.items():
        # Several ADV idle poses are identical copies of the home pose.
        home = f'mot_all_chr_{character}_idle-001_pose'
        story = f'mot_adv_chr_{character}_idle-001_pose'
        if {home, story} <= library and read(target / (home + '.json')) != read(target / (story + '.json')):
            room['separateIdle'] = True
    update_motion_index(target, library)
    return len(library)


def fitting_catalog(players, characters, costumes, hairs, ornaments, available):
    """Keep outfit-specific defaults separate from compatible hairstyle overrides."""
    result = {}
    by_id = {row['id']: row for row in hairs}
    variants = {row['baseHairId']: row['ornamentHairIds'] for row in ornaments}
    decorated = {style for ids in variants.values() for style in ids}
    people = {row['id']: row for row in characters}
    defaults = {row['defaultHairId'] for row in costumes}

    def ordered(rows):
        return sorted(rows, key=lambda row: (row.get('order', 0), row['id']))

    for player in players:
        code = player['id']
        actor = 'char-' + code
        person = people[actor]
        prefix = 'mdl_chr_' + code + '-'

        def style(row):
            hair = 'mdl_chr_' + row['hairAssetId'] + '_hair'
            face = 'mdl_chr_' + row['faceAssetId'] + '_face'
            if not all(k.startswith(prefix) and k in available for k in (hair, face)):
                return None
            part = dict(id=row['id'], name=row['name'], hair=hair, face=face)
            thumb = 'img_hair_thumb_' + row['hairAssetId']
            if thumb in available:
                part['icon'] = thumb
            for src, dst in [('wearableCostumeIds', 'allow'), ('notWearableCostumeIds', 'deny')]:
                if row.get(src):
                    part[dst] = row[src]
            return part

        outfits, styles, reactions = [], [], []
        bodies = {}
        for row in ordered(costumes):
            owner = row['characterId']
            slot = code == 'stm' and re.fullmatch('char-stm[1-5]?', owner)
            if not slot and (actor != owner or row.get('isUserUnavailable')):
                continue
            body = 'mdl_chr_' + row['bodyAssetId'] + '_body'
            default = by_id.get(row['defaultHairId'])
            if not body.startswith(prefix) or body not in available or not default or default['characterId'] != owner:
                continue
            part = style(default)
            if not part:
                continue
            if body in bodies:
                # Satomi's five performance slots are one person in the viewer.
                main = bodies[body]
                if slot and owner[-1].isdigit() and part['hair'] != main['hair']:
                    part.update(name=str(int(owner[-1])), allow=[main['id']])
                    styles.append(part)
                continue
            outfit = dict(id=row['id'], name=row['name'], body=body, face=part['face'], hair=part['hair'])
            if 'icon' in part:
                outfit['hairIcon'] = part['icon']
            thumb = 'img_cos_thumb_' + row['bodyAssetId']
            if thumb in available:
                outfit['icon'] = thumb
            outfits.append(outfit)
            bodies[body] = outfit

        for row in ordered(hairs):
            if row['characterId'] != actor or row['id'] in decorated or row['id'] in defaults:
                continue
            part = style(row)
            if not part:
                continue
            options = [style(by_id[key]) for key in variants.get(row['id'], [])
                       if key in by_id and by_id[key]['characterId'] == actor]
            part['ornaments'] = [item for item in options if item]
            styles.append(part)
        for i, motion in enumerate(person.get('costumeMotionAssetIds', [])):
            if motion not in available:
                continue
            reaction = dict(motion=motion)
            voices = person.get('costumeVoiceAssetIds', [])
            if i < len(voices) and voices[i] in available:
                reaction['voice'] = voices[i]
            reactions.append(reaction)
        if outfits:
            result[code] = dict(outfits=outfits, styles=styles, reactions=reactions)
            variant = person.get('personalityType', 0)
            if 1 <= variant <= 5:
                result[code]['personality'] = 'abcde'[variant - 1]
    return result


def convert(master, manifest, media, root, *, local_voices=False):
    from .local_resources import check
    from .octo_source import decrypt_bundle
    from .replay_models import export, shader_names
    from .unity import load_bundle

    assets = {a['name']: a for a in manifest['assetBundleList'] if a.get('state') != 4}

    def source(name):
        info = assets[name]
        if not re.fullmatch('[0-9a-f]{32}', info['md5']) or not re.fullmatch(r'[\w-]+', name, re.ASCII):
            raise ValueError(name)
        path = media / info['md5'] / 'source.bundle'
        if not check(path, info):
            raise FileNotFoundError(name)
        return path

    def bundle(name):
        return load_bundle(decrypt_bundle(source(name).read_bytes(), name))

    players = read(root/'players.json')
    catalog = fitting_catalog(players, *(read(master / (table + '.json'))
                                        for table in ('Character', 'Costume', 'Hair', 'OrnamentHair')), assets)
    if len(catalog) != len(players):
        raise ValueError('Missing fitting room models')
    icons = {'img_ornament_hair_thumb_default'}
    needed, reactions, voices = set(), set(), {}
    for item in catalog.values():
        for row in [*item['outfits'], *item['styles'], *(o for h in item['styles'] for o in h.get('ornaments', []))]:
            needed.update(row[k] for k in ('body', 'face', 'hair') if k in row)
            if 'icon' in row:
                icons.add(row['icon'])
            if 'hairIcon' in row:
                icons.add(row['hairIcon'])
        for reaction in item['reactions']:
            reactions.add(reaction['motion'])
            if name := reaction.get('voice'):
                voices[name] = name

    target = root/'fitting'
    target.mkdir(exist_ok=True)
    with AssetProgress('Replay: fitting room thumbnails', len(icons)) as progress:
        for name in progress.track(sorted(icons)):
            path = target / (name + '.png')
            if not path.exists():
                env = bundle(name)
                # Some decoration bundles contain two exports under one name.
                texture = next(o.read() for key, o in env.container.items()
                               if key == name and o.type.name == 'Texture2D')
                texture.image.save(path)
            else:
                progress.cached += 1
    shaders = shader_names(media, path=source('actor-shader'))
    with AssetProgress('Replay: fitting room model parts', len(needed)) as progress:
        for name in progress.track(sorted(needed)):
            if not (root/'models'/(name+'.json')).is_file():
                export(source(name), root/'models', shaders, name=name)
            else:
                progress.cached += 1
    prepare_motions(root, catalog, assets, bundle)
    # Voice maps reference original compressed blocks. Do not create per-line audio.
    plan = root/'fitting-voices.json'
    save(plan, dict(assets={key: assets[key] for key in voices}, voices=voices))
    if local_voices:
        from .voice_bank import prepare
        if prepare([plan], media, None):
            raise ValueError('Incomplete fitting room voices')
    save(root/'models.json', sorted(set(read(root/'models.json')) | needed))
    save(root/'fitting.json', catalog)
    print(f'Replay: fitting room | {len(catalog)} characters, {len(reactions)} gestures, {len(voices)} voices', flush=True)


if __name__ == '__main__':
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('--master', type=Path, required=True)
    parser.add_argument('--manifest', type=Path, default=Path('.local/OctoManifest.json'))
    parser.add_argument('--media', type=Path, default=Path('.local/media'))
    parser.add_argument('--output', type=Path, default=Path('.local/replay'))
    args = parser.parse_args()
    convert(args.master, read(args.manifest), args.media, args.output, local_voices=True)

