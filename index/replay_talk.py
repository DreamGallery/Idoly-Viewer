"""Read the original ADV mouth, speech gesture and blink curves from a supplied base APK."""
import argparse
import json
from pathlib import Path
from struct import Struct
from zipfile import ZipFile
from zlib import crc32

from UnityPy.streams import EndianBinaryReader

from .unity import load_bundle


# Standalone ScriptableObjects in the 6.1.1 player. Their type trees are stripped.
ASSETS = {
    'VLActorTalkData': 'ca358176a26f449bbae02b7e7058b104',
    'VLActorEyeBlinkData': '1cbf872062ea64e7e807b5d89a358e3e',
    'VLActorFacialLimitData': 'c114b71bad98b4fd0b4bfd7b9f80fed8',
}
KEY = Struct('<4fi2f')


def shape(name):
    # Unity's nameHash is the same CRC used by the exported mesh channels.
    return str(crc32(name.encode()))


def curve(reader, scale=0.01):
    """Return Hermite keys in seconds, with values and tangents in the same units."""
    count = reader.read_int()
    if count < 2 or count * KEY.size > reader.Length - reader.Position:
        raise ValueError('Invalid animation key count')
    keys = []
    for t, value, left, right, weighted, _, _ in KEY.iter_unpack(reader.read_bytes(count * KEY.size)):
        if weighted or (keys and t <= keys[-1][0]):
            raise ValueError('Unsupported animation key')
        keys.append([t, value * scale, left * scale, right * scale])
    pre, post, _ = Struct('<iii').unpack(reader.read_bytes(12))
    if scale == 1 and (pre, post) != (2, 1):
        raise ValueError('Unexpected speech gesture wrap modes')
    return keys


def gestures(reader):
    clips = []
    for _ in range(reader.read_int()):
        bindings = []
        for _ in range(reader.read_int()):
            bone = reader.read_aligned_string().split('/')[-1]
            curves = [curve(reader, 1) for _ in range(reader.read_int())]
            axes = [reader.read_int() for _ in range(reader.read_int())]
            if bone not in ('Neck', 'Head') or sorted(axes) != [0, 1] or len(curves) != 2:
                raise ValueError('Unexpected speech gesture binding')
            bindings.append(dict(bone=bone, x=curves[axes.index(0)], z=curves[axes.index(1)]))
        clips.append(bindings)
    return clips


def talk(reader):
    rules = []
    for _ in range(reader.read_int()):
        curves = [(reader.read_int(), curve(reader)) for _ in range(reader.read_int())]
        reader.read_aligned_string()  # Preview label
        if reader.read_int() or reader.read_int() != 1:  # ignoreVoice, blends.Length
            raise ValueError('Unsupported mouth rule')
        match = shape(reader.read_aligned_string())
        rules.append(dict(match=match, value=round(reader.read_float(), 6), curves=curves))
    targets = [shape(reader.read_aligned_string()) for _ in range(reader.read_int())]
    count, keys = reader.read_int(), reader.read_int()
    for rule in rules:
        if rule['match'] not in targets or any(not 0 <= i < len(targets) for i, _ in rule['curves']):
            raise ValueError('Unknown mouth target')
        rule['curves'] = [dict(hash=targets[i], keys=points) for i, points in rule['curves']]
    tracks = [track for rule in rules for track in rule['curves']]
    if not tracks or count != len(tracks) or keys != sum(len(track['keys']) for track in tracks):
        raise ValueError('Mouth curve totals do not match')
    return dict(targets=targets, talks=rules, additive=gestures(reader))


def blink(reader):
    length = reader.read_float()
    if reader.read_int() != 1:
        raise ValueError('Expected one blink curve')
    keys = curve(reader)
    path = reader.read_aligned_string()
    target = shape(reader.read_aligned_string())
    if reader.read_int() != 1 or reader.read_aligned_string() != path or keys[-1][0] != length:
        raise ValueError('Unexpected blink limits')
    names = [shape(reader.read_aligned_string()) for _ in range(reader.read_int())]
    limits = [round(reader.read_float() * 0.01, 6) for _ in range(reader.read_int())]
    return dict(length=length, hash=target, keys=keys, limits=dict(zip(names, limits, strict=True)))


def facial_limits(reader):
    groups = []
    for _ in range(reader.read_int()):
        reader.read_aligned_string()  # Renderer path
        group = {}
        for _ in range(reader.read_int()):
            name = shape(reader.read_aligned_string())
            group[name] = round(reader.read_float() * 0.01, 6)
        groups.append(group)
    return groups


def read_asset(archive, name, parse):
    env = load_bundle(archive.read('assets/bin/Data/' + ASSETS[name]))
    asset, = [obj for obj in env.objects if obj.type.name == 'MonoBehaviour']
    reader = EndianBinaryReader(asset.get_raw_data(), endian='<')
    reader.Position = 28  # Unity component header
    if reader.read_aligned_string() != name:
        raise ValueError('Expected ' + name)
    data = parse(reader)
    if reader.Position != reader.Length:
        raise ValueError('Unexpected layout for ' + name)
    return data


def export(apk, output):
    with ZipFile(apk) as archive:
        data = read_asset(archive, 'VLActorTalkData', talk)
        data['blink'] = read_asset(archive, 'VLActorEyeBlinkData', blink)
        data['limits'] = read_asset(archive, 'VLActorFacialLimitData', facial_limits)
    payload = json.dumps(data, separators=(',', ':'), allow_nan=False)
    output.parent.mkdir(parents=True, exist_ok=True)
    output.write_text(payload)


if __name__ == '__main__':
    cli = argparse.ArgumentParser(description=__doc__)
    cli.add_argument('apk', type=Path)
    cli.add_argument('--output', type=Path, default=Path('.local/replay/talk.json'))
    args = cli.parse_args()
    export(args.apk, args.output)
