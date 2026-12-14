"""Index original Unity banks once, then read only the blocks of a requested voice."""
import argparse
from collections import defaultdict
import hashlib
import io
import json
import os
from pathlib import Path
import re
import shutil
from struct import Struct
import sys
import zlib

from lz4.block import decompress

from .voice_vorbis import PROFILES, make_templates, remux

CACHE = Path('.local/media')


def unpack(data, size, mode):
    if mode in (2, 3):
        data = decompress(data, uncompressed_size=size)
    elif mode != 0:
        raise ValueError('Unsupported Unity block mode')
    if len(data) != size:
        raise ValueError('Invalid Unity block size')
    return data


def layout(raw):
    """UnityFS 7+ with inline block information, as used by the game voice banks."""
    stream = io.BytesIO(raw)

    def read(fmt):
        spec = Struct('>' + fmt)
        return spec.unpack(stream.read(spec.size))

    def text():
        start = stream.tell()
        end = stream.getvalue().index(b'\0', start)
        stream.seek(end + 1)
        return stream.getvalue()[start:end].decode()

    if text() != 'UnityFS' or read('I')[0] < 7:
        raise ValueError('Unsupported bundle')
    text()
    text()
    total, packed, size, flags = read('QIII')
    if total != len(raw) or flags & 128 or size > 16 * 1024 * 1024:
        raise ValueError('Unsupported bundle header')
    stream.seek((stream.tell() + 15) & ~15)
    header = unpack(stream.read(packed), size, flags & 63)
    cursor = stream.tell()
    if flags & 512:
        cursor = (cursor + 15) & ~15
    stream = io.BytesIO(header)
    stream.seek(16)
    blocks = []
    address = 0
    for _ in range(read('I')[0]):
        length, packed, flags = read('IIH')
        blocks.append((address, length, cursor, packed, flags & 63))
        cursor += packed
        address += length
    if cursor != total:
        raise ValueError('Invalid end of Unity blocks')
    files = {}
    for _ in range(read('I')[0]):
        offset, size, _flags = read('QQI')
        files[text()] = (offset, size)
    return blocks, files


def index_bank(path, bank, names):
    from .media import select_voice_clips
    from .octo_source import decrypt_bundle
    from .unity import load_bundle

    raw = path.read_bytes()
    if hashlib.md5(raw).hexdigest() != path.parent.name:
        raise ValueError('Original bank checksum mismatch')
    decoded = decrypt_bundle(raw, bank)
    blocks, files = layout(decoded)
    env = load_bundle(decoded)
    clips = [obj.read() for obj in env.objects if obj.type.name == 'AudioClip']
    selected = select_voice_clips(clips, names)
    entries = {}
    for name, clip in selected.items():
        resource = clip.m_Resource
        offset, size = files[Path(resource.m_Source).name]
        if not 0 < resource.m_Size <= size - resource.m_Offset:
            raise ValueError('Invalid audio extent')
        entries[name] = (offset + resource.m_Offset, resource.m_Size)
    # The named Unity header can straddle the start of the first compressed block.
    # Keep that short decoded prefix alongside the addresses, never a second audio copy.
    start = blocks[0][2]
    return {'bank': bank, 'size': len(raw), 'blocks': blocks, 'clips': entries,
            'prefix': decoded[start:256].hex()}


def extract(stream, mapping, name):
    start, length = mapping['clips'][name]
    end = start + length
    out = bytearray()
    first = mapping['blocks'][0][2]
    prefix = bytes.fromhex(mapping['prefix'])
    for address, size, position, packed, mode in mapping['blocks']:
        if address >= end:
            break
        if address + size <= start:
            continue
        stream.seek(position)
        data = stream.read(packed)
        if len(data) != packed:
            raise ValueError('Truncated bank')
        patch = prefix[position-first:position-first+packed]
        block = unpack(patch + data[len(patch):], size, mode)
        out.extend(block[max(0, start-address):end-address])
    if len(out) != length:
        raise ValueError('Incomplete sample')
    return bytes(out)


def prepare(plans, cache, ffmpeg):
    from .build import save
    templates = cache / 'vorbis'
    templates.mkdir(parents=True, exist_ok=True)
    if not all((path := templates / f'{key:08x}.setup').is_file()
               and zlib.crc32(path.read_bytes()) == key for key in PROFILES):
        if not ffmpeg:
            import imageio_ffmpeg
            ffmpeg = imageio_ffmpeg.get_ffmpeg_exe()
        make_templates(ffmpeg, templates)
    total = missing = 0
    for plan_path in plans:
        before = total
        plan = json.loads(plan_path.read_bytes())
        banks = defaultdict(set)
        for name, bank in plan['voices'].items():
            if bank.startswith('sud_vo_'):
                banks[bank].add(name)
        for bank, names in banks.items():
            digest = plan['assets'][bank]['md5']
            if not re.fullmatch('[a-f0-9]{32}', digest):
                raise ValueError('Invalid bank digest')
            source = cache / digest / 'source.bundle'
            if not source.is_file():
                missing += len(names)
                continue
            record = index_bank(source, bank, names)
            save(source.with_name('voice-map.json'), record)
            total += len(record['clips'])
            missing += len(names - record['clips'].keys())
        print(plan_path, 'banks', len(banks), 'indexed', total - before, 'total', total, 'missing', missing, flush=True)
    return missing


def segment(cache, digest, name):
    if not re.fullmatch('[a-f0-9]{32}', digest) or not re.fullmatch(r'sud_vo_[\w.-]+', name):
        raise ValueError('Invalid clip identifier')
    directory = cache / digest
    mapping = json.loads((directory / 'voice-map.json').read_bytes())
    with (directory / 'source.bundle').open('rb') as f:
        if os.fstat(f.fileno()).st_size != mapping['size']:
            raise ValueError('Bank size changed')
        sample = extract(f, mapping, name)
    return remux(sample, lambda key: (cache / 'vorbis' / f'{key:08x}.setup').read_bytes())


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('--cache', type=Path, default=CACHE)
    commands = parser.add_subparsers(dest='command', required=True)
    build = commands.add_parser('prepare')
    build.add_argument('plans', nargs='+', type=Path)
    build.add_argument('--ffmpeg', default=os.environ.get('IDOLY_MUSIC_FFMPEG') or shutil.which('ffmpeg'))
    read = commands.add_parser('read')
    read.add_argument('digest')
    read.add_argument('name')
    args = parser.parse_args()
    if args.command == 'prepare':
        if prepare(args.plans, args.cache, args.ffmpeg):
            raise SystemExit(1)
    else:
        sys.stdout.buffer.write(segment(args.cache, args.digest, args.name))


if __name__ == '__main__':
    main()
