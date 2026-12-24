"""Build local story scenery and overlays from the same verified snapshot as the reader."""
import argparse
import json
from pathlib import Path
import re
import tempfile

from .progress import AssetProgress
from .local_resources import check
from .octo_source import decrypt_bundle
from .replay_environment import prepare
from .replay_models import asset_name
from .replay_scene import export
from .unity import load_bundle


def references(stories):
    scenes, overlays = set(), set()
    for story in sorted(stories.glob('adv*.json')):
        script = json.loads(story.read_bytes())['script']
        for kind, name in re.findall(r'\[(background|still|foreground) [^\]\n]*?\bsrc=([\w-]+)', script):
            (scenes if kind == 'background' else overlays).add(name)
    if not scenes:
        raise ValueError('No ADV scenes in ' + str(stories))
    return scenes, overlays


def foreground_rect(rect):
    """Resolve the RawImage inside its reference canvas, before the ADV transform."""
    def axis(key, length):
        start = rect['m_AnchorMin'][key] * length
        end = rect['m_AnchorMax'][key] * length
        delta = rect['m_SizeDelta'][key]
        center = (start + end - length) / 2 + rect['m_AnchoredPosition'][key]
        return round(center + (.5 - rect['m_Pivot'][key]) * delta, 5), round((end - start + delta) / length, 8)

    x, width = axis('x', 1920)
    y, height = axis('y', 1080)
    if width <= 0 or height <= 0:
        raise ValueError('Empty foreground image')
    return {'position': {'x': x, 'y': y}, 'scale': {'x': width, 'y': height}}


def foreground(name, path):
    env = load_bundle(decrypt_bundle(path.read_bytes(), name))
    raw, = (obj.read() for obj in env.objects if obj.type.name == 'MonoBehaviour'
            and obj.read().m_Script.read().m_Name == 'RawImage')
    rect, = (obj for obj in env.objects if obj.type.name == 'RectTransform'
             and obj.read().m_GameObject.m_PathID == raw.m_GameObject.m_PathID)
    return foreground_rect(rect.read_typetree())


def texture(name, path, destination):
    env = load_bundle(decrypt_bundle(path.read_bytes(), name))
    textures = [o.read() for o in env.objects if o.type.name == 'Texture2D']
    matches = [t for t in textures if t.m_Name == name] or textures
    if len(matches) != 1:
        raise ValueError('Ambiguous texture: ' + name)
    temp = destination.with_suffix('.png.tmp')
    matches[0].image.save(temp, format='PNG', compress_level=2)
    temp.replace(destination)


def scene_ready(path):
    """Reject stale scene geometry, truncated mip chains and missing files."""
    if not path.is_file():
        return False
    try:
        data = json.loads(path.read_bytes())
        meshes = data['meshes']
        if not meshes or any(not m.get('groups') for m in meshes):
            return False
        if re.fullmatch(r'env_adv_3d_office-01-000-(night|noon)', path.stem):
            names = {m.get('name') for m in meshes if 'pivot' in m}
            if not {'Office_01_Entrance_LeftDoor', 'Office_01_Entrance_RightDoor'} <= names:
                return False
        maps = {data.get('SkyMap')}
        for mesh in meshes:
            for group in mesh['groups']:
                if group.get('Cull') not in (0, 1, 2):
                    return False
                maps.update(group.get(k) for k in ('BaseMap', 'DefMap', 'BumpMap', 'Lightmap'))
        for key in filter(None, maps):
            if key.startswith('t_env_') and re.search(r'_mip[0-9]+\.ktx$', key):
                return False
            filename = asset_name(key) + ('.gz' if key.endswith('.ktx') else '.png')
            texture_file = path.parent / filename
            if not texture_file.is_file() or not texture_file.stat().st_size:
                return False
    except (KeyError, TypeError, ValueError, AttributeError):
        return False
    return True


def png_ready(path):
    if not path.is_file():
        return False
    with path.open('rb') as file:
        return file.read(8) == b'\x89PNG\r\n\x1a\n'


def build(stories, manifest, cache, output, *, rebuild=False, images_only=False):
    scenes, overlays = references(stories)
    bundles = {r['name']: r for r in json.loads(manifest.read_bytes())['assetBundleList'] if r.get('state') != 4}
    models = output / 'models'
    models.mkdir(parents=True, exist_ok=True)

    def source(name):
        row = bundles[name]
        if not re.fullmatch(r'[\w-]+', name, re.ASCII) or not re.fullmatch('[a-f0-9]{32}', row['md5']):
            raise ValueError('Invalid scene key')
        path = cache / row['md5'] / 'source.bundle'
        if not check(path, row):
            raise FileNotFoundError(path)
        return path

    if not images_only:
        with tempfile.TemporaryDirectory(dir=output) as folder:
            root = Path(folder)
            shared = {n for n in bundles if n.startswith('m_sky_') or n == 'environment-shader'}
            for name in sorted(scenes | shared):
                (root / name).symlink_to(source(name).resolve())
            rooms = sorted(n for n in scenes if not n.startswith('env_adv_2d_'))
            with AssetProgress('Replay: 3D story scenes', len(rooms)) as progress:
                for name in progress.track(rooms):
                    if rebuild or not scene_ready(models / (name + '.json')):
                        export(root / name, models)
                    else:
                        progress.cached += 1
            prepare({n: root / n for n in scenes}, output, merge=True, label='story')
    layouts = {}
    images = sorted(overlays | {n for n in scenes if n.startswith('env_adv_2d_')})
    with AssetProgress('Replay: story images', len(images)) as progress:
        for name in progress.track(images):
            target = models / (name + '.png')
            path = source(name)
            if name.startswith('fgd_2d_adv_'):
                layouts[name] = foreground(name, path)
            if (rebuild and (images_only or name in overlays)) or not png_ready(target):
                texture(name, path, target)
                progress.written += target.stat().st_size
            else:
                progress.cached += 1
        if overlays:
            progress.summary = f'{len(overlays)} overlays'
    layout_file = output / 'effects/foreground.json'
    layout_file.parent.mkdir(exist_ok=True)
    layout_file.write_text(json.dumps(layouts, separators=(',', ':')), encoding='utf-8')


if __name__ == '__main__':
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('--stories', type=Path, default=Path('public/data/stories'))
    parser.add_argument('--manifest', type=Path, default=Path('.local/OctoManifest.json'))
    parser.add_argument('--cache', type=Path, default=Path('.local/media'))
    parser.add_argument('--output', type=Path, default=Path('.local/replay'))
    parser.add_argument('--rebuild', action='store_true')
    parser.add_argument('--images-only', action='store_true')
    build(**vars(parser.parse_args()))
