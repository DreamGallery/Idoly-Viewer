"""Collect the WebGL runtime and editor-only assets for an offline updater.

The Linux indexer decodes Octo assets. It does not install or license an
Editor. The operator mounts this small, trusted, versioned input separately.
"""
import argparse
import hashlib
import json
from pathlib import Path
import re
import shutil

from .message_index import read, save

SCHEMA = 2
BUILD = tuple('Build/Replay.' + ext for ext in ('loader.js', 'framework.js', 'data', 'wasm'))
UI = (
    'ui/love.woff2', 'ui/wide.woff2',
    *('ui/' + key + '.png' for key in ('talk_selection', 'loading_ip', 'idolypride_repeat',
                                       'love_bg', 'love_loading_heart', 'love_loading_logo', 'love_tts')),
    *('ui/ADVAtlas/' + key + '.png' for key in ('frame', 'icon_play', 'icon_replay', 'cover')),
    *('ui/LoveADVAtlas/' + key + '.png' for key in ('msg_bg', 'icon_break', 'menu',
                                                   'label_auto', 'label_log', 'label_fastforward')),
)
BAKED = ('idle.json', 'talk.json')


def file_at(root, name):
    path = root / name
    if (not path.is_file() or not path.stat().st_size or
            path.resolve() != root.resolve() / name):
        raise ValueError('Invalid or missing replay input: ' + name)
    return path


def atlas(root):
    yield 'ui/han.json'
    pages = read(file_at(root, 'ui/han.json'))['pages']
    if not pages or pages != [f'han-{i}.png' for i in range(len(pages))] or len(pages) > 1000:
        raise ValueError('Unexpected caption atlas')
    for page in pages:
        yield 'ui/' + page


def dependencies(stories, manifest):
    from .replay_effects import references
    names, _ = references(stories)
    records = {row['name']: row['md5'] for row in manifest['assetBundleList'] if row.get('state') != 4}
    effects = {}
    for key in sorted(names):
        if not re.fullmatch(r'eff_ps_adv_[a-z0-9_-]+', key) or not re.fullmatch('[a-f0-9]{32}', records.get(key, '')):
            raise ValueError('Invalid or missing effect: ' + key)
        effects[key] = records[key]
    return effects


def inventory(folder, effects):
    bundles = ('effects/' + name + '.bundle' for name in effects)
    for name in (*BUILD, *UI, *BAKED, *atlas(folder), *bundles):
        yield name, file_at(folder, name)


def digest(path):
    return hashlib.sha256(path.read_bytes()).hexdigest()


def ending_titles(routes):
    """Project only the ending labels and choice conditions into the private kit."""
    result = {}
    for path in sorted(routes.glob('love-*.json')):
        data = read(path)
        names = {entry['id']: entry['name'] for entry in data['endings']}
        for key, episode in data['episodes'].items():
            if not re.fullmatch(r'love-event-story-[a-z0-9-]+', key) or key in result:
                raise ValueError('Unexpected or duplicate love episode: ' + key)
            rules = []
            for row in episode.get('outcomes', []):
                if not row.get('ending'):
                    continue
                name = names.get(row['ending'])
                if not name or set(row) - {'all', 'ending'}:
                    raise ValueError('Unsupported love ending: ' + key)
                choices = []
                for condition in row.get('all', []):
                    group, choice = condition['group'], condition['choice']
                    if set(condition) != {'group', 'choice'} or not all(
                            type(n) is int and n > 0 for n in (group, choice)):
                        raise ValueError('Invalid love choice: ' + key)
                    choices.append([group - 1, choice - 1])
                rules.append(dict(name=name, choices=choices))
            if rules:
                result[key] = rules
    if not result:
        raise ValueError('No love ending titles in route directory')
    return result


def collect(folder, target, stories, manifest, *, love_routes=None):
    effects = dependencies(stories, manifest)
    endings = ending_titles(love_routes) if love_routes else None
    target.mkdir(parents=True, exist_ok=False)
    files = {}
    for name, path in inventory(folder, effects):
        dest = target / name
        dest.parent.mkdir(parents=True, exist_ok=True)
        shutil.copyfile(path, dest)
        files[name] = digest(dest)
    meta = dict(schema=SCHEMA, effects=effects, files=files)
    if endings:
        meta['loveEndings'] = endings
    save(target / 'kit.json', meta)


def verify(folder, effects=None, output=None):
    meta = read(file_at(folder, 'kit.json'))
    if meta.get('schema') != SCHEMA:
        raise ValueError('Please rebuild the replay input kit')
    selected = meta['effects'] if effects is None else effects
    for key, md5 in selected.items():
        if not re.fullmatch(r'eff_ps_adv_[a-z0-9_-]+', key) or meta['effects'].get(key) != md5:
            raise ValueError('WebGL effect needs a new Editor export: ' + key)
    for name, path in inventory(folder, selected):
        if digest(path) != meta['files'].get(name):
            raise ValueError('Replay input checksum mismatch: ' + name)
        if output:
            dest = output / name
            dest.parent.mkdir(parents=True, exist_ok=True)
            shutil.copyfile(path, dest)
    return hashlib.sha256(json.dumps(meta, sort_keys=True).encode()).hexdigest()


if __name__ == '__main__':
    cli = argparse.ArgumentParser(description=__doc__)
    cli.add_argument('output', type=Path, help='New input directory, or existing directory with --verify')
    cli.add_argument('--verify', action='store_true', help='Check an existing input kit without writing any files')
    cli.add_argument('--source', type=Path, default=Path('.local/replay'))
    cli.add_argument('--stories', type=Path, default=Path('public/data/stories'))
    cli.add_argument('--manifest', type=Path, default=Path('.local/OctoManifest.json'))
    cli.add_argument('--love-routes', type=Path, help='Optional local directory of love-*.json route tables')
    args = cli.parse_args()
    if not args.verify:
        collect(args.source, args.output, args.stories, read(args.manifest), love_routes=args.love_routes)
    print('Verified replay inputs:', verify(args.output))
