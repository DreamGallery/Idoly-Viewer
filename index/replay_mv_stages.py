"""Export one replay venue per distinct live scene in the local Stage master."""
import argparse
from collections import defaultdict
import json
from pathlib import Path
import re
from tempfile import TemporaryDirectory

from .local_resources import check
from .progress import AssetProgress
from .replay_models import asset_name
from .replay_motion import bundle
from .replay_mv_stage import export, write_json
from .replay_mv_timeline import profile, scene_files


def read(path):
    return json.loads(path.read_text(encoding='utf-8'))


def venues(rows):
    aliases = defaultdict(list)
    for row in rows:
        if row['id'].startswith('stage-live-'):
            aliases[asset_name(row['assetId'])].append(row)
    for key in sorted(aliases, key=lambda k: (k != 'hall-00', aliases[k][0]['type'], k)):
        group = aliases[key]
        # Different quest venues and the medium-size replacements of small
        # stages can all refer to one model. Retain every original selection ID.
        canonical = 'stage-live-' + key + '-00'
        row = min(group, key=lambda r: (r['id'] != canonical, r['id']))
        variants = {(r['type'], r['overrideAssetVariationId'], r['timeDifference']) for r in group}
        if len(variants) != 1:
            raise ValueError('Conflicting scene variants for ' + key)
        environment = asset_name(f"env_live_{key}-{row['overrideAssetVariationId']}-{row['timeDifference']}")
        yield {
            'id': key, 'name': row['name'], 'type': row['type'], 'environment': environment,
            'stageIds': sorted(r['id'] for r in group),
            'path': 'mv/stage/' if key == 'hall-00' else f'mv/stages/{key}/',
            'thumbnail': f'mv/stages/{key}/cover.png',
        }, asset_name('img_stage_thumb_' + row['thumbnailAssetId'])


def link_source(cache, raw, item):
    name = asset_name(item['name'])
    if not re.fullmatch('[0-9a-f]{32}', item['md5']):
        raise ValueError('Invalid bundle digest for ' + name)
    path = cache / item['md5'] / 'source.bundle'
    if not check(path, item):
        raise FileNotFoundError('Missing local bundle: ' + name)
    # Bundle decoding needs the original Octo asset name, not the cache key.
    (raw / name).symlink_to(path.resolve())


def thumbnail(source, target):
    textures = [obj for obj in bundle(source).objects if obj.type.name == 'Texture2D']
    texture, = textures
    target.parent.mkdir(parents=True, exist_ok=True)
    temp = target.with_suffix('.png.tmp')
    texture.read().image.save(temp, format='PNG')
    temp.replace(target)


def check_scene(directory, name):
    data = read(directory / (name + '.json'))
    rig = read(directory / 'equipment.json')
    read(directory / 'lighting.json')
    if data['name'] != name or not data['meshes'] or not rig['lights']:
        raise ValueError('Incomplete stage: ' + name)
    audience = rig.get('audience', {})
    if audience and len(read(directory / 'audience.json')['seats']) != audience['count']:
        raise ValueError('Audience count does not match: ' + name)
    textures = {data.get('SkyMap')}
    for mesh in data['meshes']:
        for group in mesh['groups']:
            textures.update(group.get(k) for k in ('BaseMap', 'BumpMap', 'DefMap', 'LEDMap', 'Lightmap'))
    for key in filter(None, textures):
        path = directory / (asset_name(key) + ('.gz' if key.endswith('.ktx') else '.png'))
        if not path.is_file():
            raise FileNotFoundError(path)
    return bool(rig['screens'])


def catalogue(master, manifest, cache, output, work, *, reuse=False):
    rows = list(venues(read(master)))
    if not rows:
        raise ValueError('No live venues in the Stage master')
    items = {i['name']: i for i in read(manifest)['assetBundleList'] if i.get('state') != 4}
    required = {'environment-shader'}
    for venue, cover in rows:
        required.update((venue['environment'], cover))
    dependencies = {key for venue, _ in rows for key in items[venue['environment']]['dependencie']}
    required.update(n for n, item in items.items() if n.startswith('m_sky_') and item['id'] in dependencies)
    work.mkdir(exist_ok=True, parents=True)
    with TemporaryDirectory(dir=work) as tmp, AssetProgress('Replay: LIVE stages', len(rows)) as progress:
        raw = Path(tmp)
        for name in sorted(required):
            link_source(cache, raw, items[name])
        for venue, cover in progress.track(rows):
            progress.current = name = venue['environment']
            directory = output / venue['path'].removeprefix('mv/')
            # Do not replace the original hall used by older replay clients.
            if not ((reuse or venue['id'] == 'hall-00') and (directory / (name + '.json')).exists()):
                export(raw / name, directory)
            else:
                progress.cached += 1
            venue['screen'] = check_scene(directory, name)
            scene, shared = scene_files(raw / name)
            venue['profiles'] = [profile(scene, shared, k) for k, _ in scene.of('Volume', 'LightVolume')]
            thumbnail(raw / cover, output / venue['thumbnail'].removeprefix('mv/'))
        write_json(output / 'stages.json', [venue for venue, _ in rows])
        progress.summary = f"{sum(len(venue['stageIds']) for venue, _ in rows)} stage IDs"


if __name__ == '__main__':
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('master', type=Path, help='Decoded Stage.json')
    parser.add_argument('--manifest', type=Path, default=Path('.local/OctoManifest.json'))
    parser.add_argument('--cache', type=Path, default=Path('.local/media'))
    parser.add_argument('--output', type=Path, default=Path('.local/replay/mv'))
    parser.add_argument('--work', type=Path, default=Path('.agent-local/tmp'))
    parser.add_argument('--reuse', action='store_true', help='Validate and reuse previously exported scenes')
    args = parser.parse_args()
    catalogue(args.master, args.manifest, args.cache, args.output, args.work, reuse=args.reuse)
