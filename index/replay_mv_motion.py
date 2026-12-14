"""Sample supplied live tracks at the master timeline rate for WebGL.

frames.bin is little-endian float32 [frame][actor][channel]. Each row has
137 HumanPose channels, Move.xyz, rouge, then weights in index.json hash order.
The actor layout is independent of Move, which is applied inside the skeleton.
"""
import argparse
import json
import math
from pathlib import Path
import re
import struct
from zlib import crc32

from .replay_motion import bundle, sample, unpack_curves
from .replay_mv_timeline import Timeline, ref


def actor_pointers(live):
    """Resolve the actual motion pointers, even for unnamed timeline clips."""
    refs = {}
    for key, clip, asset in live.clips('Actor'):
        name = live.shared.name(key)
        pointer = ref(asset['motion'])
        if clip['m_Start']:
            # The next loop may begin one 30 Hz sample before the 60 Hz master
            # ends. The active first pass already contains the final sample.
            if (round(clip['m_Start'] * live.fps) < live.frames - 2 or refs.get(name) != pointer):
                raise ValueError('Unexpected live motion splice: ' + name)
            continue
        if (clip['m_ClipIn'] or clip['m_TimeScale'] != 1 or asset['applyFootIK']
                or any(asset['positionOffsets'].values()) or any(asset['rotationOffsets'].values())):
            raise ValueError('Unsupported actor time or offset: ' + name)
        if name in refs:
            raise ValueError('Ambiguous actor track: ' + name)
        refs[name] = pointer
    return refs


def timeline(source, song, live=None):
    live = live or Timeline(source / f'tln_live_{song}')
    rate = int(live.fps) if live.fps.is_integer() else live.fps
    return rate, live.frames, actor_pointers(live)


class Track:
    """Unity binding order is independent of the humanoid and blendshape indices."""

    def __init__(self, clip, bindings):
        muscle = clip.m_MuscleClip
        data = muscle.m_Clip.data
        if muscle.m_StartTime != 0 or data.m_DenseClip.m_CurveCount:
            raise ValueError('Unsupported live clip grid: ' + clip.m_Name)
        self.end = muscle.m_StopTime
        self.curves = unpack_curves(data.m_StreamedClip)
        self.constants = data.m_ConstantClip.data
        self.transforms = {}
        self.weights = {}
        self.rouge = None
        human = {}
        paths = {crc32(b['path'].encode()): b['path'] for b in bindings}
        paths[0] = ''
        width = 0
        for key in clip.m_ClipBindingConstant.genericBindings:
            attr = key.attribute
            if key.typeID == 4 and attr in (1, 2, 3, 4):
                size = 4 if attr == 2 else 3
                self.transforms[paths[key.path], attr] = slice(width, width + size)
                width += size
                continue
            if key.typeID == 95 and key.customType == 8:
                human[attr] = width
            elif key.typeID == 137 and key.customType == 20:
                # Keep nonzero constants, including facial clips with no streamed keys.
                if width < len(self.curves) or self.constants[width - len(self.curves)]:
                    self.weights[str(attr)] = width
            elif key.typeID == 137 and key.customType == 22 and attr == 2185205518:
                self.rouge = width
            elif key.typeID == 25 and attr == 3305885265:
                # Legacy renderer visibility is outside the humanoid pose.
                pass
            else:
                raise ValueError(f'Unsupported binding in {clip.m_Name}: {key.typeID}/{attr}')
            width += 1
        if width != len(self.curves) + len(self.constants):
            raise ValueError('Track width mismatch: ' + clip.m_Name)
        if human and human.keys() != set(range(137)):
            raise ValueError('Incomplete live humanoid: ' + clip.m_Name)
        self.human = [human[i] for i in range(len(human))]

    def at(self, time):
        return sample(self.curves, self.constants, min(time, self.end))


def read_track(path, pointer, name):
    env = bundle(path)
    objects = {o.path_id: o for o in env.objects}
    meta = objects[pointer].read_typetree()
    ref = meta[name]
    if meta['m_Name'] != path.name or meta['isAdditive'] or ref['mask']['m_PathID']:
        raise ValueError('Unexpected live motion: ' + path.name)
    return Track(objects[ref['clip']['m_PathID']].read(), ref['bindings'])


def write_actor(data, info, actor, body, face):
    if not body.human or face.human or face.rouge is None:
        raise ValueError('Expected body and facial tracks')
    move = body.transforms['Root_Body/Move', 1]
    weights = [face.weights.get(h) for h in info['hashes']]
    row = struct.Struct(f"<{info['stride']}f")
    # The rig stores local IK weights on scale. Keep only active intervals.
    targets = [path for path, attr in body.transforms if attr == 1 and path.startswith('Root_Body/IK')]
    runs = {}
    for frame in range(info['frames']):
        time = frame / info['rate']
        pose = body.at(time)
        expression = face.at(time)
        values = [pose[i] for i in body.human] + pose[move] + [expression[face.rouge]]
        values.extend(expression[i] * .01 if i is not None else 0 for i in weights)
        if not all(map(math.isfinite, values)):
            raise ValueError(f'Non-finite live motion at actor {actor} frame {frame}')
        row.pack_into(data, (frame * info['actors'] + actor) * row.size, *values)
        for path in targets:
            scale = [round(v, 7) for v in pose[body.transforms[path, 3]]]
            if not any(scale):
                runs.pop(path, None)
                continue
            if path not in runs:
                runs[path] = []
                info['ik'].append({'actor': actor, 'target': path.split('/')[-1], 'start': frame, 'frames': runs[path]})
            rot = body.transforms.get((path, 4))
            euler = pose[rot] if rot else [0, 0, 0]
            runs[path].append([round(v, 7) for v in pose[body.transforms[path, 1]] + euler] + scale)


def convert(source, song, output, actors=None, *, dependencies=None, live=None):
    if not re.fullmatch(r'[a-z0-9_-]+', song):
        raise ValueError('Invalid song identifier')
    rate, frames, refs = timeline(source, song, live)
    if actors is None:
        actors = len(refs) - 1
    if not 1 <= actors < len(refs):
        raise ValueError('Invalid actor count')
    slots = [f'Actor_{i:02d}' for i in range(actors)]
    paths = [source / f'mot_live_chr_cmn_{song}_{i:02d}_in' for i in range(actors)]
    if dependencies is not None:
        for i in range(actors):
            paths[i], = [source / item for item in dependencies
                         if item.startswith('mot_live_chr_cmn_') and item.endswith(f'_{i:02d}_in')]
    # The master timeline owns placement, including clipIn and speed.
    # Parse each large body only once, after collecting the much smaller face tracks.
    faces = [read_track(path, refs[slot], 'faceAnimation') for path, slot in zip(paths, slots)]
    hashes = sorted({key for face in faces for key in face.weights}, key=int)
    info = {'rate': rate, 'frames': frames, 'duration': frames / rate, 'actors': actors,
            'stride': 141 + len(hashes), 'hashes': hashes, 'ik': []}
    data = bytearray(frames * actors * info['stride'] * 4)
    for i, slot in enumerate(slots):
        body = read_track(paths[i], refs[slot], 'baseAnimation')
        write_actor(data, info, i, body, faces[i])
        del body
    output.mkdir(parents=True, exist_ok=True)
    (output / 'frames.bin').write_bytes(data)
    (output / 'index.json').write_text(json.dumps(info, separators=(',', ':'), allow_nan=False))
    return info


if __name__ == '__main__':
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('source', type=Path)
    parser.add_argument('song')
    parser.add_argument('--actors', type=int, help='Use the first N slots, e.g. 1 for a solo performance')
    parser.add_argument('--output', type=Path, help='Defaults to .local/replay/mv/<song>/motion')
    args = parser.parse_args()
    out = args.output or Path('.local/replay/mv') / args.song / 'motion'
    convert(args.source, args.song, out, args.actors)
