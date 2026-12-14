"""One immutable, byte-identical game bank, plus a fragment for each playable cue."""
from base64 import b64encode
import io
import json
from pathlib import Path
import re
import shutil
import zlib

from .build import load, save
from .media import original_resource
from .voice_bank import extract, index_bank
from .voice_vorbis import make_templates, PROFILES, read_bank

SCHEMA = 1
MAX_CACHED_BANK = 8 * 1024 * 1024


def setup_headers(cache, web, ffmpeg=None):
    """Only silent encoder setup packets are generated. No voice is re-encoded."""
    folder = cache / 'vorbis'
    folder.mkdir(parents=True, exist_ok=True)
    paths = {key: folder / f'{key:08x}.setup' for key in PROFILES}
    if not all(path.is_file() and zlib.crc32(path.read_bytes()) == key for key, path in paths.items()):
        make_templates(ffmpeg or shutil.which('ffmpeg') or 'ffmpeg', folder)
    save(web / 'data/voice-codecs.json', {
        f'{key:08x}': b64encode(p.read_bytes()).decode('ascii') for key, p in paths.items()
    })


def fragment(mapping, name):
    """Trim raw blocks exactly. Compressed blocks are independently decodable units.

    The fragment never reaches R2. All cues in a bank share a single HTTP cache key.
    The optional prefix covers only adjusted bytes before the first block boundary.
    """
    offset, size = mapping['clips'][name]
    first = mapping['blocks'][0][2]
    start = skip = None
    blocks = []
    for address, length, position, packed, mode in mapping['blocks']:
        if address >= offset + size:
            break
        if address + length <= offset:
            continue
        if mode == 0:
            if length != packed:
                raise ValueError('Inconsistent raw Unity block')
            trim = max(0, offset - address)
            address += trim
            position += trim
            length = packed = min(length - trim, offset + size - address)
        elif mode not in (2, 3):
            raise ValueError('Unsupported voice compression')
        if start is None:
            start, skip = position, offset - address
        elif position != stop:
            raise ValueError('Non-contiguous bank')
        stop = position + packed
        blocks.extend((length, packed, mode))
    if not blocks or stop > mapping['size'] or skip + size > sum(blocks[::3]):
        raise ValueError('Incomplete voice range')
    prefix = bytes.fromhex(mapping['prefix'])[start-first:stop-first].hex()
    spec = [mapping['size'], start, skip, size, prefix, *blocks]
    return '#ip1.' + b64encode(json.dumps(spec, separators=(',', ':')).encode('ascii')).decode('ascii')


def cue_index(source, raw, bank, names):
    """A cached table is valid only for this exact source and the current cue set."""
    table = source.with_name('voice-ranges.json')
    if table.is_file():
        previous = load(table)
        if (previous.get('schema') == SCHEMA and previous.get('bank') == bank
                and previous.get('md5') == source.parent.name and names <= previous['cues'].keys()):
            return {name: previous['cues'][name] for name in sorted(names)}
    path = source.with_name('voice-map.json')
    mapping = load(path) if path.is_file() else {}
    if (mapping.get('bank') != bank or mapping.get('size') != len(raw)
            or not names <= mapping.get('clips', {}).keys()):
        mapping = index_bank(source, bank, names)
        if names != mapping['clips'].keys():
            raise ValueError('Missing voice in bank ' + bank + ': ' + min(names - mapping['clips'].keys()))
        save(path, mapping)
    cues = {}
    stream = io.BytesIO(raw)
    for name in sorted(names):
        key, samples, packets = read_bank(extract(stream, mapping, name))
        hops = [2048 if packet[0] & 2 else 256 for packet in packets]
        elapsed = (sum(hops) * 2 - hops[0] - hops[-1]) // 4
        if not 0 <= elapsed - samples <= (hops[-1] + hops[-2]) // 4:
            raise ValueError('Unexpected Vorbis end trim: ' + name)
        cues[name] = [fragment(mapping, name), round(samples * 1000 / PROFILES[key][0])]
    save(table, dict(schema=SCHEMA, md5=source.parent.name, bank=bank, cues=cues))
    return cues


def prepare_bank(plan, cache, bank, names, on_download=None):
    if not re.fullmatch(r'sud_vo_[\w-]+', bank) or not names:
        raise ValueError('Invalid voice bank')
    source, raw = original_resource(plan, bank, cache, on_download=on_download)
    return source, cue_index(source, raw, bank, set(names))


def add_bank(stage, source, cues, refs, durations, link):
    target = Path('media/voice') / (source.parent.name + '.bank')
    link(source, stage / target)
    for name, (spec, duration) in cues.items():
        if name in refs:
            raise ValueError('Ambiguous voice: ' + name)
        refs[name] = [target.as_posix(), spec]
        if name.startswith('sud_vo_phone_'):
            durations[name] = duration


def published_voices(stage, files, base):
    path = stage / 'voice-index.json'
    if not path.is_file():
        return {}
    urls = {}
    for name, (logical, spec) in load(path).items():
        if (not re.fullmatch(r'sud_vo_[\w.-]+', name) or not re.fullmatch(r'media/voice/[a-f0-9]{32}\.bank', logical)
                or not re.fullmatch(r'#ip1\.[A-Za-z0-9+/=]+', spec)
                or not re.fullmatch(r'media/[a-f0-9]{64}/voice(?:-large)?\.bin', files[logical])):
            raise ValueError('Invalid original voice reference')
        urls['/api/media/voice/' + name + '.ogg'] = base + '/' + files[logical] + spec
    return urls
