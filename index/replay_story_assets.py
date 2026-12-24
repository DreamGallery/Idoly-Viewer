"""Complete local ADV actor, prop, and animation exports from the story scripts."""
import argparse
import math
from pathlib import Path
import re
from zlib import crc32

from .progress import AssetProgress
from .local_resources import check
from .message_index import read, save
from .octo_source import decrypt_bundle
from .replay_models import export, shader_names
from .replay_motion import motion_tracks, update_motion_index
from .replay_mv_timeline import camera_frame, sampler
from .unity import load_bundle


ASSET = re.compile(r' (?:body|face|hair|others|assets|prop|motion)=((?:mdl|mot)_[\w-]+)(?=[\s\]])', re.ASCII)


def references(stories):
    # IDs such as mdl_prp_flower2 name instances, not files. Several actors
    # have repeated others=/assets= fields, sometimes on both hands and head.
    names = set()
    for path in stories.glob('*.json'):
        names.update(ASSET.findall(read(path)['script']))
    return ({n for n in names if n.startswith('mdl_')},
            {n for n in names if n.startswith('mot_')})


def euler_quaternion(angles, order):
    # Animation bindings store their Euler order on the track. The mascot
    # was baked in XYZ, whereas the office door was animated in Unity ZXY.
    axes = {0: (0, 1, 2), 4: (2, 0, 1)}[order]
    x, y, z, w = 0, 0, 0, 1
    for axis in axes:
        half = math.radians(angles[axis]) / 2
        vector = [0, 0, 0]
        vector[axis] = math.sin(half)
        i, j, k = vector
        h = math.cos(half)
        x, y, z, w = (h*x+i*w+j*z-k*y, h*y-i*z+j*w+k*x,
                      h*z+i*y-j*x+k*w, h*w-i*x-j*y-k*z)
    return x, y, z, w


def transform_track(env, camera=False, rest=None):
    clip, = [o.read() for o in env.objects if o.type.name == 'AnimationClip']
    meta, = [o.read_typetree() for o in env.objects if o.type.name == 'MonoBehaviour']
    muscle, rate = clip.m_MuscleClip, clip.m_SampleRate
    at = sampler(clip)
    count = round((muscle.m_StopTime - muscle.m_StartTime) * rate) + 1
    frames = []
    if camera:
        # Use the virtual lens and the same x,y,z,qx,qy,qz,qw,mm as LIVE.
        for i in range(count):
            values = at(muscle.m_StartTime + i / rate)
            frames.append(camera_frame(values, frames[-1] if frames else None))
        return {'camera': {'rate': rate, 'frames': frames}}

    paths = {crc32(b['path'].encode()): b['name'] for b in meta['baseAnimation']['bindings']}
    orders = {b.path: b.customType for b in clip.m_ClipBindingConstant.genericBindings
              if b.typeID == 4 and b.attribute == 4}
    if {p for p, _ in at(muscle.m_StartTime)} != paths.keys() or len(set(paths.values())) != len(paths):
        raise ValueError('Ambiguous prop bone binding in ' + clip.m_Name)
    for i in range(count):
        values = at(muscle.m_StartTime + i / rate)
        row = []
        for path, name in paths.items():
            rot = (euler_quaternion(values[path, 'euler'], orders[path])
                   if path in orders else values[path, 'rotation'])
            length = math.hypot(*rot)
            if frames and sum(q*p for q, p in zip(rot, frames[-1][len(row)+3:len(row)+7])) < 0:
                length = -length
            # Doors rotate about a pivot stored in the stage mesh. The mascot
            # has a rest pose and only animates a subset of its translations.
            origin = rest[name]['position'] if rest is not None else [0, 0, 0]
            row.extend(values.get((path, 'position'), origin))
            row.extend(q / length for q in rot)
            row.extend(values.get((path, 'scale'), [1, 1, 1]))
        frames.append([round(v, 8) for v in row])
    result = {'rate': rate, 'loop': bool(muscle.m_LoopTime), 'names': list(paths.values()), 'frames': frames}
    if meta.get('animatorPath'):
        result['animatorPath'] = meta['animatorPath']
    return {'bones': result}


def prepare(stories, manifest, media, root, *, force=False):
    models, motions = references(stories)
    assets = {a['name']: a for a in read(manifest)['assetBundleList'] if a.get('state') != 4}

    def source(name):
        item = assets[name]
        if not re.fullmatch('[0-9a-f]{32}', item['md5']):
            raise ValueError('Invalid bundle identifier for ' + name)
        path = media / item['md5'] / 'source.bundle'
        if not check(path, item):
            raise FileNotFoundError(name)
        return path

    parts = root / 'models'
    clips = root / 'motions'
    parts.mkdir(parents=True, exist_ok=True)
    clips.mkdir(parents=True, exist_ok=True)
    shaders = None
    changed = [0, 0]
    with AssetProgress('Replay: story models and props', len(models)) as progress:
        for name in progress.track(sorted(models)):
            path = parts / (name + '.json')
            if path.is_file() and not force:
                if not name.startswith('mdl_chr_mng-') or b'"ghost":true' in path.read_bytes():
                    progress.cached += 1
                    continue
            if shaders is None:
                shaders = shader_names(parts, path=source('actor-shader'))
            export(source(name), parts, shaders, name=name)
            changed[0] += 1
    with AssetProgress('Replay: story motions', len(motions)) as progress:
        for name in progress.track(sorted(motions)):
            path = clips / (name + '.json')
            if path.is_file() and not force:
                # Upgrade only clips produced by the old left-hand-only exporter.
                data = path.read_bytes()
                if b'"hand":' not in data or b'"handRight":' in data:
                    progress.cached += 1
                    continue
            env = load_bundle(decrypt_bundle(source(name).read_bytes(), name))
            if name.endswith('_cam'):
                data = transform_track(env, camera=True)
            elif name.startswith('mot_adv_env_'):
                data = transform_track(env)
            elif name.startswith('mot_adv_oth_'):
                model = 'mdl_oth_' + name.split('_')[3] + '-normal-00.json'
                rest = {v['name']: v for v in read(parts / model)['nodes']}
                data = transform_track(env, rest=rest)
            else:
                data = motion_tracks(env)
            save(path, data)
            changed[1] += 1
    # Preserve the fitting-room and HomeTalk inventories when exporting ADV.
    existing = root / 'models.json'
    previous = set(read(existing)) if existing.is_file() else set()
    retained = previous.intersection(p.stem for p in parts.glob('*.json') if p.is_file())
    save(existing, sorted(retained | models))
    update_motion_index(clips, motions)
    return changed


if __name__ == '__main__':
    cli = argparse.ArgumentParser(description=__doc__)
    cli.add_argument('--stories', type=Path, default=Path('public/data/stories'))
    cli.add_argument('--manifest', type=Path, default=Path('.local/OctoManifest.json'))
    cli.add_argument('--media', type=Path, default=Path('.local/media'))
    cli.add_argument('--output', type=Path, default=Path('.local/replay'))
    cli.add_argument('--force', action='store_true')
    args = cli.parse_args()
    print('Converted models and motions:', *prepare(args.stories, args.manifest, args.media,
                                                    args.output, force=args.force))
