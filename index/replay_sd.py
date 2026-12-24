"""Prepare local Spine costumes and shared motions from supplied SD bundles."""
import argparse
from collections import defaultdict
from concurrent.futures import ThreadPoolExecutor
import json
from pathlib import Path
import re

from .octo_source import decrypt_bundle
from .progress import AssetProgress
from .unity import load_bundle


VERSION = '3.8.99'
PERSONALITIES = {1: 'LIVELY', 2: 'PURE', 3: 'ELEGANT', 4: 'STYLISH', 5: 'CAREFREE'}
ACTIONS = ('cmn/bow', 'cmn/yell') + tuple(
    f'cmn/{action}--{style}' for style in PERSONALITIES.values() for action in ('loop_run', 'stop', 'glad')
)
COSTUME = re.compile(r'spi_sd_chr_cos_([a-z]+)-([a-z]+-[0-9]{2})')


def asset(path, kind, files=None):
    source = path
    if files is not None:
        from .local_resources import check
        source, record = files[path.name]
        if not check(source, record):
            raise FileNotFoundError(path.name)
    bundle = load_bundle(decrypt_bundle(source.read_bytes(), path.name))
    ref = bundle.container[path.name]
    if ref.type.name != kind:
        raise ValueError(f'{path.name} is not a {kind}')
    return ref.read()


def text(path, files=None):
    value = asset(path, 'TextAsset', files).m_Script
    return value.decode('utf-8') if isinstance(value, bytes) else value


def skeleton(path, files=None):
    data = json.loads(text(path, files))
    if data['skeleton']['spine'] != VERSION:
        raise ValueError(f'{path.name} requires a different Spine runtime')
    return data


def pair(value):
    x, y = value.split(',')
    return int(x), int(y)


def regions(path, size, files=None):
    # The supplied 3.8 atlases have one texture page. The stored size describes
    # the upright trimmed region, so only its packed extent swaps on rotation.
    lines = text(path, files).strip().splitlines()
    if not lines or lines[0] != path.with_suffix('.png').name:
        raise ValueError('Atlas and texture names do not match')
    header = {}
    entry = header
    entries = {}
    for line in lines[1:]:
        if not line.strip():
            continue
        if ':' in line:
            key, value = line.strip().split(':', 1)
            entry[key] = value.strip()
        else:
            if line in entries or line.endswith('.png'):
                raise ValueError(f'Unexpected atlas region or page {line}')
            entry = entries[line] = {}
    if pair(header['size']) != size:
        raise ValueError('Atlas and texture dimensions do not match')
    result = {}
    for name, info in entries.items():
        x, y = pair(info['xy'])
        w, h = pair(info['size'])
        ow, oh = pair(info['orig'])
        dx, dy = pair(info['offset'])
        rotate = {'true': 90, 'false': 0, '90': 90, '180': 180, '270': 270, '0': 0}[info['rotate']]
        pw, ph = (h, w) if rotate in (90, 270) else (w, h)
        if min(x, y) < 0 or min(w, h) <= 0 or x+pw > size[0] or y+ph > size[1]:
            raise ValueError(f'Invalid atlas region {name}')
        result[name] = dict(x=x, y=y, width=w, height=h, rotate=rotate,
                            originalWidth=ow, originalHeight=oh, offsetX=dx, offsetY=dy)
    return result


def check_costume(data, atlas, common):
    slots = defaultdict(set)
    for skin in data['skins']:
        for slot, attachments in skin['attachments'].items():
            slots[slot].update(attachments)
            for name, attachment in attachments.items():
                if attachment.get('type', 'region') in ('region', 'mesh', 'linkedmesh'):
                    region = attachment.get('path', attachment.get('name', name))
                    if region not in atlas:
                        raise ValueError(f'Missing atlas region {region}')
    for action in ACTIONS:
        animation = common[action]
        for field in ('bones', 'slots', 'ik', 'transform'):
            available = {entry['name'] for entry in data.get(field, [])}
            missing = set(animation.get(field, {})) - available
            if missing:
                raise ValueError(f'{action} needs {field} {sorted(missing)}')
        for event in animation.get('events', []):
            if event['name'] not in data['events']:
                raise ValueError(f'{action} needs event {event["name"]}')
        for slot, tracks in animation.get('slots', {}).items():
            for frame in tracks.get('attachment', []):
                name = frame.get('name')
                if name and name not in slots[slot]:
                    raise ValueError(f'{action} needs attachment {slot}/{name}')


def write_json(path, value):
    path.write_text(json.dumps(value, separators=(',', ':'), ensure_ascii=False, allow_nan=False),
                    encoding='utf-8')


def wardrobe(roster, characters, costumes):
    """Use unique SD models, keeping the game's live costume as the default."""
    people = {c['id']: c for c in characters}
    catalog = {}
    ordered = sorted(costumes, key=lambda c: (c['order'], c['id']))
    for member in roster:
        actor = member['id']
        person = people['char-' + actor]
        items = {}
        default = None
        for row in ordered:
            if row['characterId'] != person['id'] or row.get('isUserUnavailable'):
                continue
            key = row.get('sdAssetId', '')
            if not key.startswith(actor + '-') or not COSTUME.fullmatch('spi_sd_chr_cos_' + key):
                continue
            if row['id'] == person['defaultLiveCostumeId']:
                default = key
            items.setdefault(key, row['name'])
        if items:
            catalog[actor] = dict(personality=PERSONALITIES[person['sdPersonalityType']],
                                  default=default or next(iter(items)), outfits=items)
    return catalog


def prepare(source, output, *, files=None, catalog=None, jobs=1):
    common = skeleton(source / 'spi_sd_chr_mot_cmn.skl', files)['animations']
    if not all(key in common for key in ACTIONS):
        raise ValueError('Missing shared SD motions')
    output.mkdir(parents=True, exist_ok=True)
    index = defaultdict(list)
    if catalog is None:
        paths = sorted(p for p in source.glob('spi_sd_chr_cos_*') if COSTUME.fullmatch(p.name))
    else:
        paths = [source / ('spi_sd_chr_cos_' + key) for actor in catalog.values() for key in actor['outfits']]

    def convert(path):
        actor, costume = COSTUME.fullmatch(path.name).groups()
        name = f'{actor}-{costume}'
        try:
            data = skeleton(path.with_suffix('.skl'), files)
            image = asset(path, 'Texture2D', files).image
            atlas = regions(path.with_suffix('.atlas'), image.size, files)
            check_costume(data, atlas, common)
            if not data['animations'].get('loop_idle'):
                raise ValueError('Missing idle')
        except (FileNotFoundError, KeyError, ValueError) as error:
            print(f'Replay: skipping SD costume {name} ({error})', flush=True)
            return None
        image.save(output / (name + '.png'), compress_level=3)
        write_json(output / (name + '.json'), {'data': data, 'regions': atlas})
        return actor, costume

    with AssetProgress('Replay: SD costumes', len(paths)) as progress, ThreadPoolExecutor(jobs) as pool:
        for result in progress.map(pool, convert, paths):
            if result:
                actor, costume = result
                index[actor].append(costume)
        if not index:
            raise ValueError('No compatible SD costumes')
        saved = sum(map(len, index.values()))
        progress.summary = f'{len(index)} characters, {saved} saved, {len(paths) - saved} skipped'
    write_json(output / 'common.json', common)
    if catalog is not None:
        for actor, costumes in index.items():
            entry = catalog[actor]
            items = {actor + '-' + c: entry['outfits'][actor + '-' + c] for c in costumes}
            entry['outfits'] = items
            if entry['default'] not in items:
                entry['default'] = next(iter(items))
        write_json(output / 'index.json', {actor: catalog[actor] for actor in index})
    else:
        write_json(output / 'index.json', index)


if __name__ == '__main__':
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('source', nargs='?', type=Path, help='Directory of named bundles in place of the media cache')
    parser.add_argument('--master', type=Path)
    parser.add_argument('--roster', type=Path, default=Path('public/data/roster.json'))
    parser.add_argument('--manifest', type=Path, default=Path('.local/OctoManifest.json'))
    parser.add_argument('--media', type=Path, default=Path('.local/media'))
    parser.add_argument('--output', type=Path, default=Path('.local/replay/sd'))
    parser.add_argument('--jobs', type=int, default=4)
    args = parser.parse_args()
    files = catalog = None
    if args.master:
        from .message_index import read
        catalog = wardrobe(read(args.roster)['characters'], read(args.master / 'Character.json'),
                           read(args.master / 'Costume.json'))
    if not args.source:
        if not catalog:
            parser.error('Provide --master to select SD bundles from the local media cache')
        files = {a['name']: (args.media / a['md5'] / 'source.bundle', a)
                 for a in read(args.manifest)['assetBundleList']
                 if a.get('state') != 4 and a['name'].startswith('spi_sd_chr_')
                 and re.fullmatch('[0-9a-f]{32}', a['md5'])}
    prepare(args.source or Path(), args.output, files=files, catalog=catalog, jobs=args.jobs)
