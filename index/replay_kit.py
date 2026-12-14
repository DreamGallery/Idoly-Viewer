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


def collect(folder, target, stories, manifest):
    effects = dependencies(stories, manifest)
    target.mkdir(parents=True, exist_ok=False)
    files = {}
    for name, path in inventory(folder, effects):
        dest = target / name
        dest.parent.mkdir(parents=True, exist_ok=True)
        shutil.copyfile(path, dest)
        files[name] = digest(dest)
    save(target / 'kit.json', dict(schema=SCHEMA, effects=effects, files=files))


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
    cli.add_argument('output', type=Path, help='New directory to mount as /runtime/replay-inputs')
    cli.add_argument('--source', type=Path, default=Path('.local/replay'))
    cli.add_argument('--stories', type=Path, default=Path('public/data/stories'))
    cli.add_argument('--manifest', type=Path, default=Path('.local/OctoManifest.json'))
    args = cli.parse_args()
    collect(args.source, args.output, args.stories, read(args.manifest))
    print('Verified replay inputs:', verify(args.output))
