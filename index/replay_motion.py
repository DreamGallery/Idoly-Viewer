"""Bake supplied Unity humanoid and face clips into browser and HumanPose tracks."""
import argparse
from bisect import bisect_right
import json
import math
from pathlib import Path
import struct
from zipfile import ZipFile
from zlib import crc32

from .message_index import read, save
from .octo_source import decrypt_bundle
from .unity import load_bundle


# The supplied 6.1.1 ADV and LoveADV ActorManagers reference these baseAdditive clips in order.
IDLE_CLIPS = (
    '40308a972422e4173af53a438604097d',
    '1928504e90310438faf4314e9d128fa3',
)


def bundle(path):
    raw = path.read_bytes()
    return load_bundle(raw if raw.startswith(b'UnityFS') else decrypt_bundle(raw, path.name))


def unpack_curves(stream):
    # Each streamed frame holds (time, count) then (scalar index, a, b, c, d).
    data = struct.pack(f'<{len(stream.data)}I', *stream.data)
    curves = [[] for _ in range(stream.curveCount)]
    pos = 0
    while pos < len(data):
        time, count = struct.unpack_from('<fi', data, pos)
        pos += 8
        assert count >= 0 and pos + 20 * count <= len(data)
        for _ in range(count):
            idx, a, b, c, d = struct.unpack_from('<i4f', data, pos)
            pos += 20
            assert 0 <= idx < len(curves) and math.isfinite(time)
            curves[idx].append((time, a, b, c, d))
    for keys in curves:
        assert keys and all(p[0] <= q[0] for p, q in zip(keys, keys[1:]))
    return curves


def evaluate(key, t):
    start, a, b, c, d = key
    # The initial -FLT_MAX key holds a value only.
    if start < -1e30 or t <= start:
        return d
    dt = t - start
    return ((a * dt + b) * dt + c) * dt + d


def sample(curves, constants, time):
    values = []
    for keys in curves:
        i = bisect_right(keys, time, key=lambda k: k[0]) - 1
        values.append(evaluate(keys[max(0, i)], time))
    return values + list(constants)


def cubic_offsets(keys, start, rate, steps, scale=1):
    """Factor the difference from linear interpolation as u(1-u)(p+qu)."""
    # A segment of the streamed cubic can span several sample intervals.
    # The coefficients here are in seconds relative to the *key*, not the
    # exported frame. Leave non-grid tracks on the legacy sampler.
    if any(abs((t-start)*rate-round((t-start)*rate)) > .0001
           for t, *_ in keys if -1e30 < t < 1e30):
        return
    for frame in range(steps):
        left = start + frame/rate
        i = bisect_right(keys, left+.5/rate, key=lambda k: k[0]) - 1
        if i < 0 or keys[i][0] < -1e30:
            continue
        t, a, b, _, _ = keys[i]
        cubic = a / rate**3
        square = (b + 3*a*(left-t)) / rate**2
        p = round(-scale*(square+cubic), 7)
        q = round(-scale*cubic, 7)
        if p or q:
            yield frame, p, q


def bake(clip, bindings):
    muscle = clip.m_MuscleClip
    data = muscle.m_Clip.data
    dense = data.m_DenseClip
    count = dense.m_CurveCount
    curves = unpack_curves(data.m_StreamedClip)
    constants = data.m_ConstantClip.data
    rouge = None
    move, human, shapes, width = [], {}, {}, 0
    handles = {"LeftHand1_I": "hand", "RightHand1_I": "handRight"}
    grips = {}
    paths = {crc32(b['path'].encode()): b['path'] for b in bindings}
    for track in clip.m_ClipBindingConstant.genericBindings:
        if track.typeID == 95 and track.customType == 8:
            human[track.attribute] = width
        elif track.typeID == 137 and track.customType == 20:
            shapes[str(track.attribute)] = width
        elif track.typeID == 137 and track.customType == 22 and track.attribute == 2185205518:
            rouge = width
        elif track.typeID == 4:
            size = 4 if track.attribute == 2 else 3
            # Photo clips can contain extra transform curves not exposed in
            # the actor bindings. Keep their channel widths in the stream.
            path = paths.get(track.path, '')
            if path.endswith('/Move') and track.attribute == 1:
                move = list(range(width, width+3))
            handle = handles.get(path.rsplit('/', 1)[-1])
            if handle and track.attribute in (1, 4):
                grips.setdefault(handle, {})[track.attribute] = list(range(width, width+3))
            width += size-1
        width += 1
    if width != len(curves) + count + len(constants):
        raise ValueError('Track width mismatch: ' + clip.m_Name)
    rate = clip.m_SampleRate
    frames = []
    steps = round((muscle.m_StopTime-muscle.m_StartTime)*rate)
    if count and (dense.m_BeginTime != muscle.m_StartTime or dense.m_SampleRate != rate
                  or dense.m_FrameCount <= steps or len(dense.m_SampleArray) != dense.m_FrameCount * count):
        raise ValueError('Unsupported dense sample grid: ' + clip.m_Name)
    # Embedded idle clips omit the identity root transform. Preserve their absolute body and muscles.
    root = [0, 0, 0, 0, 0, 0, 1] if human.keys() == set(range(7, 137)) else []
    if human and human.keys() != set(range(len(root), 137)):
        raise ValueError('Incomplete humanoid tracks: ' + clip.m_Name)
    hands = {key: parts[1] + parts[4] for key, parts in grips.items() if 1 in parts and 4 in parts}
    indices = [human[i] for i in range(len(root), 137)] if human else []
    for frame in range(steps+1):
        values = sample(curves, constants, min(muscle.m_StopTime, muscle.m_StartTime+frame/rate))
        if count:
            # Unity binding offsets address streamed, dense, then constant channels.
            values[len(curves):len(curves)] = dense.m_SampleArray[frame*count:(frame+1)*count]
        frames.append({'weights': {k: round(values[i]*.01, 5) for k,i in shapes.items() if abs(values[i])>.001},
                       'human': root + [round(values[i], 5) for i in indices],
                       'move': [round(values[i], 5) for i in move]})
        for key, slots in hands.items():
            frames[-1][key] = [round(values[i], 6) for i in slots]
        if rouge is not None:
            frames[-1]['rouge'] = round(values[rouge], 5)
    result = {'rate': rate, 'frames': frames}
    segments = [{} for _ in range(steps)]

    def export(channel, tracks, scale=1):
        for target, source in tracks:
            if source >= len(curves):
                continue
            for frame, p, q in cubic_offsets(curves[source], muscle.m_StartTime, rate, steps, scale):
                segments[frame].setdefault(channel, []).extend((target, p, q))

    export('human', human.items())
    export('move', enumerate(move))
    for key, slots in hands.items():
        export(key, enumerate(slots))
    export('weights', ((int(k), v) for k, v in shapes.items()), .01)
    if rouge is not None:
        export('rouge', [(0, rouge)])
    if any(segments):
        result['segments'] = segments
    return result


def read_idle(apk):
    clips = []
    with ZipFile(apk) as archive:
        for number, guid in enumerate(IDLE_CLIPS, 1):
            env = load_bundle(archive.read('assets/bin/Data/' + guid))
            clip, = [obj.read() for obj in env.objects if obj.type.name == 'AnimationClip']
            if clip.m_Name != f'mot_all_chr_cmn_idle-{number:03d}-add_lp_b' or not clip.m_MuscleClip.m_LoopTime:
                raise ValueError('Unexpected idle clip: ' + clip.m_Name)
            clips.append(bake(clip, []))
    return {'clips': clips}


def motion_tracks(env):
    # A photo prop can have its own controller before the actor's metadata.
    refs = {}
    for obj in env.objects:
        if obj.type.name != 'MonoBehaviour':
            continue
        for field, ref in obj.read_typetree().items():
            if field in ('baseAnimation', 'faceAnimation') and ref and ref.get('clip'):
                refs[ref['clip']['m_PathID']] = ref['bindings']
    result = {}
    for obj in env.objects:
        if obj.type.name != 'AnimationClip' or obj.path_id not in refs:
            continue
        clip = obj.read()
        track = bake(clip, refs[obj.path_id])
        result['body' if track['frames'][0]['human'] else 'face'] = track
    if not result:
        raise ValueError('Missing actor motion tracks')
    return result


def update_motion_index(output, names):
    """Story and fitting-room exports share tracks and can run in either order."""
    index = output.parent / 'motions.json'
    previous = set(read(index)) if index.exists() else set()
    retained = previous.intersection(p.stem for p in output.glob('mot_*.json') if p.is_file())
    save(index, sorted(retained.union(names)))


def convert(source, output, apk=None):
    idle = read_idle(apk) if apk else None
    output.mkdir(parents=True, exist_ok=True)
    names = []
    for path in sorted(source.glob('mot_*')):
        result = motion_tracks(bundle(path))
        (output / (path.name+'.json')).write_text(json.dumps(result, separators=(',', ':'), allow_nan=False))
        names.append(path.name)
    update_motion_index(output, names)
    if idle:
        (output.parent/'idle.json').write_text(json.dumps(idle, separators=(',', ':'), allow_nan=False))


if __name__ == '__main__':
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('source', type=Path)
    parser.add_argument('--output', type=Path, default=Path('.local/replay/motions'))
    parser.add_argument('--apk', type=Path, help='Also export the two baseAdditive loops from the supplied base APK')
    args = parser.parse_args()
    convert(args.source, args.output, args.apk)
