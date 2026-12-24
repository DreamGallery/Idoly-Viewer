"""Build local ADV audio from Octo bundles. Use --all for the indexed story library."""
import argparse
from collections import defaultdict
from concurrent.futures import ThreadPoolExecutor
import io
from pathlib import Path
import re
import subprocess
import wave

from .audio import encode_flac
from .build import load, save
from .media import select_voice_clips
from .octo_source import decrypt_bundle
from .progress import AssetProgress
from .replay_movies import SOUND, cached
from .unity import load_bundle

CUE = re.compile(r'^\[(bgmplay|bgm|se|voice)\b.*$', re.MULTILINE)
NAME = re.compile(r'sud_(?:bgm|se|vo_adv|music_bgm)_[a-zA-Z0-9_-]+')


def audio_names(script):
    """Match timeline.ts fields in all branches, including voices outside editor rows."""
    for command in CUE.finditer(script):
        tag, raw = command[1], command[0]
        key = 'bgm' if tag == 'bgmplay' else tag
        field = re.search(' ' + key + r'=([^\s\]]+)', raw)
        if not field and tag == 'voice' and re.search(r'"_duration":0(?:\.0+)?[,}]', raw):
            continue  # Empty zero-length placeholders have no asset.
        name = field[1] if field else ''
        if tag == 'voice':
            name = name.removesuffix('.wav')
        if not NAME.fullmatch(name):
            raise ValueError('Unexpected ADV sound: ' + name)
        yield name


def references(data, voices):
    """Only supplement a known API voice if a referencing story omitted its binding."""
    needed, bridge, banks = set(), set(), defaultdict(set)
    stories = sorted((data / 'stories').glob('adv_*.json'))
    if not stories:
        raise ValueError('No indexed story scripts')
    for path in stories:
        story = load(path)
        media = load(data / 'media' / path.name)
        if media['source_script_sha256'] != story['sourceHash']:
            raise ValueError('Stale story media: ' + path.name)
        labels = {c['label'] for row in media['voices']['lines'] for c in row['clips']}
        for name in set(audio_names(story['script'])):
            if name in voices:
                banks[voices[name]].add(name)
                if name not in labels:
                    bridge.add(name)
            else:
                needed.add(name)
    return needed, bridge, banks


def bank_for(name, assets):
    # Some chorus names end with '-koh004-1'. Only accept an indexed bank prefix.
    key = name
    while key not in assets and key.startswith('sud_vo_adv_') and '-' in key:
        key = key.rsplit('-', 1)[0]
    if key not in assets:
        raise ValueError('Missing ADV audio bundle: ' + name)
    return key


def music_fragment(bundle, dependency):
    """Instrumental BGM can reference a bounded region in an external AudioClip."""
    metadata, = [obj.read_typetree() for obj in bundle.objects if obj.type.name == 'MonoBehaviour']
    fragment, = metadata['_fragments']
    ref = fragment['_clip']
    if ref['m_FileID'] != 1 or fragment.get('_startFromInitial'):
        raise ValueError('Unsupported music fragment layout')
    clip, = [obj.read() for obj in dependency.objects
             if obj.type.name == 'AudioClip' and obj.path_id == ref['m_PathID']]
    pcm, = clip.samples.values()
    output = io.BytesIO()
    with wave.open(io.BytesIO(pcm), 'rb') as source, wave.open(output, 'wb') as dest:
        start, end = (round(fragment[key] * source.getframerate()) for key in ('_startTime', '_endTime'))
        if not 0 <= start < end <= source.getnframes():
            raise ValueError('Invalid music fragment range')
        source.setpos(start)
        dest.setparams(source.getparams())
        dest.writeframes(source.readframes(end - start))
    return output.getvalue()


def write_clips(bundle, names, output):
    clips = [obj.read() for obj in bundle.objects if obj.type.name == 'AudioClip']
    selected = select_voice_clips(clips, names)
    missing = names - selected.keys()
    if missing:
        raise ValueError('Missing AudioClip: ' + ', '.join(sorted(missing)))
    for name, clip in selected.items():
        pcm, = clip.samples.values()
        encode_flac(pcm, output / (name + '.flac'))


def verify_banks(media, assets, banks):
    """Validate the existing byte ranges in memory. Never materialize dialogue files."""
    from .voice_bank import extract
    from .voice_vorbis import read_bank, remux

    profiles = set()
    for key, names in banks.items():
        item = assets[key]
        source = io.BytesIO(cached(media, item))
        mapping = load(media / item['md5'] / 'voice-map.json')
        if mapping['bank'] != key or mapping['size'] != item['size']:
            raise ValueError('Stale voice map: ' + key)
        for name in names:
            raw = extract(source, mapping, name)
            profile, _, _ = read_bank(raw)
            if profile not in profiles:
                remux(raw, lambda crc: (media / 'vorbis' / f'{crc:08x}.setup').read_bytes())
                profiles.add(profile)


def prepare_all(data, manifest, media, root, *, movies=None, jobs=2, verify=False):
    source, plan = load(manifest), load(data / 'media-plan.json')
    if source['revision'] != plan['revision']:
        raise ValueError('Story media plan and Octo revision differ')
    assets = {item['name']: item for item in source['assetBundleList'] if item.get('state') != 4}
    by_id = {item['id']: item for item in assets.values()}
    needed, bridge, banks = references(data, plan['voices'])
    for key in banks:
        if assets[key]['md5'] != plan['assets'][key]['md5']:
            raise ValueError('Voice bank differs from media plan: ' + key)
    movies = movies or root / 'movies'
    movie_files = []
    if (movies / 'index.json').is_file():
        for key, filename in load(movies / 'index.json')['sounds'].items():
            if (key in needed and SOUND.fullmatch(filename.rsplit('.', 1)[0])
                    and filename.endswith(('.flac', '.ogg')) and (movies / filename).is_file()):
                needed.remove(key)
                movie_files.append(movies / filename)

    output = root / 'audio'
    output.mkdir(parents=True, exist_ok=True)
    # Track dependency checksums too. Updating another bundle must not rebuild all cues.
    stamps = root / 'audio-sources.json'
    previous = load(stamps) if stamps.is_file() else {}
    sources, pending = {}, defaultdict(set)
    for name in sorted(needed):
        key = bank_for(name, assets)
        item = assets[key]
        sources[name] = [item['md5'], *(by_id[i]['md5'] for i in item.get('dependencie', []))]
        target = output / (name + '.flac')
        if previous.get(name) != sources[name] or not target.is_file() or target.stat().st_size <= 42:
            pending[key].add(name)

    def bundle(item):
        return load_bundle(decrypt_bundle(cached(media, item), item['name']))

    def convert(key):
        item = assets[key]
        if key.startswith('sud_music_bgm_') and item.get('dependencie'):
            dep, = item['dependencie']
            pcm = music_fragment(bundle(item), bundle(by_id[dep]))
            encode_flac(pcm, output / (key + '.flac'))
        else:
            write_clips(bundle(item), pending[key], output)

    with AssetProgress('Replay: story audio bundles', len(pending)) as progress, ThreadPoolExecutor(jobs) as pool:
        list(progress.map(pool, convert, pending))
        tracks = sum(map(len, pending.values()))
        progress.summary = (f'{tracks} audio clips converted, '
                            f'{sum(map(len, banks.values()))} voice cues in original banks')
    if verify:
        verify_banks(media, assets, banks)
        flacs = [output / (name + '.flac') for name in needed]
        flacs.extend(path for path in movie_files if path.suffix == '.flac')
        for offset in range(0, len(flacs), 200):
            subprocess.run(['flac', '-s', '-t', *flacs[offset:offset + 200]], check=True)
    save(stamps, sources)
    save(root / 'audio-voices.json', sorted(bridge))
    save(root / 'audio.json', sorted(needed))
    return dict(audio=len(needed), converted=sum(map(len, pending.values())), movies=len(movie_files),
                api=sum(map(len, banks.values())), bridge=len(bridge))


def prepare(source, scripts, root):
    """Keep the original CLI for a small directory of named bundles and scripts."""
    plan = load(Path('public/data/media-plan.json'))
    banks = {p.name: (p, {p.name}) for p in source.glob('sud_*')
             if re.fullmatch(r'sud_(?:bgm|se)_[a-zA-Z0-9_-]+', p.name)}
    for script in scripts:
        for name in set(audio_names(script.read_text())) - plan['voices'].keys():
            if not name.startswith('sud_vo_adv_'):
                continue
            try:
                key = bank_for(name, plan['assets'])
            except ValueError:
                continue
            bundle = Path('.local/media') / plan['assets'][key]['md5'] / 'source.bundle'
            if bundle.is_file():
                banks.setdefault(key, (bundle, set()))[1].add(name)
    output = root / 'audio'
    output.mkdir(parents=True, exist_ok=True)
    for key, (path, names) in banks.items():
        pending = {name for name in names if not (output / (name + '.flac')).exists()}
        if pending:
            write_clips(load_bundle(decrypt_bundle(path.read_bytes(), key)), pending, output)
    save(root / 'audio.json', sorted(f.stem for f in output.glob('*.flac') if NAME.fullmatch(f.stem)))


if __name__ == '__main__':
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('source', nargs='?', type=Path)
    parser.add_argument('scripts', nargs='*', type=Path)
    parser.add_argument('--all', action='store_true', help='Scan the full local story library')
    parser.add_argument('--data', type=Path, default=Path('public/data'))
    parser.add_argument('--manifest', type=Path, default=Path('.local/OctoManifest.json'))
    parser.add_argument('--media', type=Path, default=Path('.local/media'))
    parser.add_argument('--movies', type=Path)
    parser.add_argument('--output', type=Path, default=Path('.local/replay'))
    parser.add_argument('--jobs', type=int, default=2)
    parser.add_argument('--verify', action='store_true', help='Validate cached bank segments and FLAC files')
    args = parser.parse_args()
    if args.all and not args.source:
        print(prepare_all(args.data, args.manifest, args.media, args.output, movies=args.movies,
                          jobs=args.jobs, verify=args.verify))
    elif args.source and not args.all:
        prepare(args.source, args.scripts, args.output)
    else:
        parser.error('Supply either --all or a source directory')
