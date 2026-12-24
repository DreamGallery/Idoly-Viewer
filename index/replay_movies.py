"""Extract original ADV movies and their separate sound banks from the local Octo cache."""
import argparse
from concurrent.futures import ThreadPoolExecutor
from pathlib import Path
import re
import subprocess

from .audio import encode_flac
from .film_supplements import add_supplements
from .message_index import read, save
from .progress import AssetProgress

STORY = re.compile(r'adv_(?:card|group|main|event|campaign)_[a-z0-9_-]+')
MOVIE = re.compile(r'(?:mov_adv_(?:card|group|main|event)_[a-z0-9_-]+_movie-\d+'
                   r'|mov_campaign_\d{2}-\d{4}(?:-[a-z0-9]+)?|adv_campaign_\d{4}_\d{4}-\d{2})', re.ASCII)
SOUND = re.compile(r'sud_(?:bgm_(?:adv|campaign)|se_adv)_[a-zA-Z0-9_-]+')
VIDEO = re.compile(r'^\[video\s+video=([^\s\]]+)', re.MULTILINE)
AUDIO = re.compile(r'^\[(?:bgm(?:play)?\s+bgm|se\s+se)=([^\s\]]+)', re.MULTILINE)


def title(story, script, titles):
    source = re.search(r'^\[title title=([^\]\n]+)\]', script, re.MULTILINE)
    name = titles.get(story) or (source[1] if source else '')
    if name.strip():
        return ' '.join(name.split())
    event = re.fullmatch(r'adv_event_(\d\d)(\d\d)_(\d+)_(\d+)', story)
    if event:
        year, month, group, episode = event.groups()
        return f'イベント 20{year}.{month} · {group}-{episode}'
    return story


def catalog(scripts, published, titles):
    """Select only authored movie cues. Movie, chapter and BGM keys can all differ."""
    movies, sounds, standalone = set(), set(), []
    # A textless film can also have a chapter page or appear in a second script.
    indexed = set()
    for story, script in scripts.items():
        if not STORY.fullmatch(story):
            continue
        keys = VIDEO.findall(script)
        if not keys or any(key.startswith(('mov_gacha_', 'mov_campaign_dokan_')) for key in keys):
            continue
        banks = AUDIO.findall(script)
        if not all(MOVIE.fullmatch(key) for key in keys) or not all(SOUND.fullmatch(key) for key in banks):
            raise ValueError('Unexpected story movie or sound reference in ' + story)
        movies.update(keys)
        sounds.update(banks)
        if story in published:
            indexed.update(keys)
            continue
        # Keep editor scripts, dialogues, choices and unrecognised commands out of this index.
        if (len(keys) == 1 and all(re.match(r'^\[(?:video|bgm|fade|title|timeline)(?:\s|\])', line)
                                   for line in script.splitlines() if line.strip())
                and re.search(r'^\[bgm [^\n]*\bsync=true\b', script, re.MULTILINE)):
            standalone.append((keys[0], story))
    items = []
    for key, story in sorted(standalone, key=lambda row: row[1]):
        if key in indexed:
            continue
        indexed.add(key)
        script = scripts[story]
        items.append(dict(id=story, title=title(story, script, titles), script=script))
    return movies, sounds, items


def cached(media, item):
    from .local_resources import check
    if not re.fullmatch('[0-9a-f]{32}', item['md5']):
        raise ValueError('Invalid movie cache identifier')
    path = media / item['md5'] / 'source.bundle'
    if not check(path, item):
        raise FileNotFoundError(item['name'])
    return path.read_bytes()


def video_file(bundle, key, output, ffmpeg):
    from UnityPy.helpers.ResourceReader import get_resource_data
    ref = bundle.container[key]
    if ref.type.name != 'VideoClip':
        raise ValueError('Missing video clip: ' + key)
    clip = ref.read()
    if (clip.m_Name != key or clip.m_HasSplitAlpha or clip.m_FrameRate <= 0
            or min(clip.Width, clip.Height, clip.m_FrameCount) <= 0):
        raise ValueError('Invalid ADV video metadata: ' + key)
    resource = clip.m_ExternalResources
    data = get_resource_data(resource.m_Source, clip.object_reader.assets_file,
                             resource.m_Offset, resource.m_Size)
    if len(data) != resource.m_Size or data[4:8] != b'ftyp':
        raise ValueError('Invalid embedded MP4: ' + key)
    target = output / (key + '.mp4')
    temp = target.with_suffix('.tmp')
    try:
        temp.write_bytes(data)
        # Decode a frame from a seekable file. The MP4 itself remains byte-for-byte original.
        result = subprocess.run([ffmpeg, '-nostdin', '-hide_banner', '-xerror', '-threads', '1',
                                 '-protocol_whitelist', 'file', '-f', 'mov', '-i', str(temp), '-map', '0:v:0', '-frames:v', '1', '-f', 'null', '-'],
                                capture_output=True, timeout=60, check=True)
        if b'Video: h264 ' not in result.stderr or not re.search(rb'frame=\s*[1-9]', result.stderr):
            raise ValueError('Expected playable H.264 in ' + key)
        temp.replace(target)
    finally:
        temp.unlink(missing_ok=True)
    return dict(width=clip.Width, height=clip.Height, audio=bool(clip.m_AudioChannelCount),
                duration=clip.m_FrameCount / clip.m_FrameRate)


def sound_file(bundle, key, output):
    from .media import select_voice_clips
    clips = [obj.read() for obj in bundle.objects if obj.type.name == 'AudioClip']
    clip = select_voice_clips(clips, {key})[key]
    # These music banks use a different Vorbis profile from ADV voices. Sound effects are PCM.
    pcm, = clip.samples.values()
    return encode_flac(pcm, output / (key + '.flac')).name


def unique_rows(rows):
    by_id = {}
    for row in rows:
        if row['id'] in by_id:
            raise ValueError('Duplicate master ID: ' + row['id'])
        by_id[row['id']] = row
    return by_id


def live_sequences(stories, live_rows, music_rows, published):
    """Join by the typed, ordered Story references. Limited reruns share a sequence."""
    live = unique_rows(live_rows)
    music = unique_rows(music_rows)
    sequences = {}
    for story in stories:
        kinds = story['advPlayTypes']
        if 2 not in kinds:
            continue
        assets = story['advAssetIds']
        if len(kinds) != len(assets) or set(kinds) != {1, 2}:
            raise ValueError('Invalid LIVE sequence: ' + story['id'])
        scripts = ['adv_' + ref for kind, ref in zip(kinds, assets) if kind == 1]
        if not all(key in published for key in scripts):
            continue
        parts = []
        for kind, ref in zip(kinds, assets):
            if kind == 1:
                parts.append('adv_' + ref)
                continue
            cue = live[ref]
            track = music[cue['musicId']]
            # Story-exclusive versions may have neither public availability flag.
            song = track['assetId']
            if not track['is3DAvailable'] and track['is360LiveExist']:
                song += '-360'
            if not re.fullmatch(r'[a-z0-9]+-\d{3}(?:-[a-z0-9]+)*', song):
                raise ValueError('Invalid LIVE asset: ' + song)
            parts.append(dict(cue, songId=song))
        if sequences.setdefault(scripts[0], parts) != parts:
            raise ValueError('Conflicting LIVE sequences: ' + scripts[0])
    return sequences


def film_groups(stories, extra, films, published):
    """Keep only films explicitly assigned to episodes, never inferred from their month."""
    from .build import event_sort_time

    by_story = unique_rows(stories)
    by_film = unique_rows(films)
    order = list(unique_rows(extra))
    groups, episodes, assigned = [], [], set()
    for group in extra:
        keys, entries = [], []
        for episode in sorted(group['episodes'], key=lambda ep: ep['episode']):
            story = by_story.get(episode['storyId'])
            if not story:
                continue
            # The display asset can be shared by episodes. Only Story identifies the script.
            for ref in story['advAssetIds']:
                key = 'adv_' + ref
                if key in by_film:
                    if key in assigned:
                        raise ValueError('Ambiguous movie episode: ' + key)
                    assigned.add(key)
                    entries.append(dict(by_film[key], group=group['id'], episode=episode['episode']))
                elif key not in published:
                    continue
                keys.append(key)
        if not entries:
            continue
        episodes.extend(entries)
        groups.append(dict(id=group['id'], label=group['name'], stories=keys,
                           sortTime=event_sort_time(keys, group['assetId'])))
    return dict(episodes=episodes, groups=groups, groupOrder=order)


def add_covers(groups, extra, published, assets, output, bundle):
    from .textures import select_texture

    by_id = unique_rows(extra)
    for group in groups:
        if any(key in published for key in group['stories']):
            continue  # Already has a directory cover.
        name = by_id[group['id']]['assetId']
        if name not in assets or not re.fullmatch(r'img_banner_l_[a-zA-Z0-9_-]+', name):
            continue
        path = output / (name + '.webp')
        tmp = path.with_suffix('.webp.tmp')
        select_texture(bundle(name), name).image.save(tmp, format='WEBP', quality=94)
        tmp.replace(path)
        group['cover'] = path.name


def prepare(manifest, media, master, stories, root, ffmpeg, jobs, index_only=False):
    from .octo_source import decrypt_bundle
    from .unity import load_bundle

    source = read(manifest)
    assets = {item['name']: item for item in source['assetBundleList'] if item.get('state') != 4}
    scripts = {}
    for item in source['resourceList']:
        name = item['name']
        if item.get('state') == 4 or not name.endswith('.txt') or not STORY.fullmatch(name[:-4]):
            continue
        data = cached(media, item)
        if b'[video ' in data:
            scripts[name[:-4]] = data.decode('utf-8-sig')
    records = read(master / 'Story.json')
    extra = read(master / 'ExtraStory.json')
    titles = {'adv_' + key: row['name'] for row in records for key in row['advAssetIds']}
    published = {path.stem for path in stories.glob('adv_*.json')}
    movies, sounds, films = catalog(scripts, published, titles)
    links = film_groups(records, extra, films, published)
    directory = stories.parent / 'directory.json'
    if directory.is_file():
        index = read(directory)
        if index['revision'] != source['revision']:
            raise ValueError('Movie and directory revisions differ')
        unmatched = add_supplements(links, films, index)
        if unmatched:
            print('Replay: unassigned movie scripts:', ', '.join(unmatched), flush=True)
    links['sequences'] = live_sequences(records, read(master / 'AdvLiveMovie.json'),
                                        read(master / 'Music.json'), published)
    if not movies:
        raise ValueError('No ADV movie references')
    if (root / 'audio.json').is_file():
        sounds.difference_update(key for key in read(root / 'audio.json')
                                 if SOUND.fullmatch(key) and (root / 'audio' / (key + '.flac')).is_file())
    output = root / 'movies'
    output.mkdir(parents=True, exist_ok=True)

    def bundle(key):
        return load_bundle(decrypt_bundle(cached(media, assets[key]), key))

    def extract(key):
        if key in movies:
            return key, video_file(bundle(key), key, output, ffmpeg)
        return key, sound_file(bundle(key), key, output)

    with AssetProgress('Replay: story movie assets', len(movies) + len(sounds)) as progress:
        if index_only:
            previous = read(output / 'index.json')
            videos, banks = previous['videos'], previous['sounds']
            if set(videos) != movies or set(banks) != sounds:
                raise ValueError('Movie or sound references changed. Run the full export.')
            progress.done = progress.cached = progress.total
        else:
            with ThreadPoolExecutor(jobs) as pool:
                videos = dict(progress.map(pool, extract, sorted(movies)))
                banks = dict(progress.map(pool, extract, sorted(sounds)))
        add_covers(links['groups'], extra, published, assets, output, bundle)
        save(output / 'index.json', dict(revision=source['revision'], videos=videos, sounds=banks, **links))
        progress.summary = f'{len(videos)} videos, {len(banks)} sound banks'


if __name__ == '__main__':
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('--master', type=Path, required=True)
    parser.add_argument('--manifest', type=Path, default=Path('.local/OctoManifest.json'))
    parser.add_argument('--media', type=Path, default=Path('.local/media'))
    parser.add_argument('--stories', type=Path, default=Path('public/data/stories'))
    parser.add_argument('--output', type=Path, default=Path('.local/replay'))
    parser.add_argument('--ffmpeg', default='ffmpeg')
    parser.add_argument('--jobs', type=int, default=3)
    parser.add_argument('--index-only', action='store_true', help='Reuse existing video and audio exports')
    args = parser.parse_args()
    prepare(args.manifest, args.media, args.master, args.stories, args.output, args.ffmpeg, args.jobs,
            args.index_only)
