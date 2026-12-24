"""Export all authored LIVE, 360 and movie performances from a local Octo snapshot."""
import argparse
from collections import Counter
import json
import os
import re
import shutil
from pathlib import Path
from tempfile import TemporaryDirectory

from .progress import AssetProgress
from .replay_mv_media import (
    audio_sources, illustration_movie, jacket, movie_duration, screen, sound,
)
from .replay_mv_motion import actor_pointers, convert
from .replay_mv_timeline import Timeline, audio, camera, check_shots, layout, lighting, value

DEFAULT_CAST = ('skr', 'ktn', 'szk', 'ngs', 'mei')
REFERENCE_STAGE = 'env_live_hall-00-000-noon'
SONG = re.compile(r'[a-z0-9]+-\d{3}(?:-[a-z0-9]+)*', re.ASCII)
# These early PhotoPanorama.List entries have no stage in Music. Their regular
# LIVE editions still use the normal photo venue rules.
PANORAMA_STAGES = {
    'hsm-003': 'stage-live-dome-01-00',
    'hsm-015': 'stage-live-dome-03-00',
    'liz-005': 'stage-live-dome-01-01',
    'sun-004': 'stage-live-dome-00-00',
}
# A Music.json-only export can still match the credited artist.
GROUPS = {
    'hsm': '星見プロダクション', 'moon': '月のテンペスト', 'sun': 'サニーピース',
    'tri': 'TRINITYAiLE', 'liz': 'LizNoir', 'thrx': 'ⅢX', 'mna': '長瀬麻奈', 'other': 'その他',
}


def read(path):
    return json.loads(path.read_text(encoding='utf-8'))


def write(path, document):
    temp = path.with_suffix('.json.tmp')
    temp.write_text(json.dumps(document, ensure_ascii=False, separators=(',', ':'), allow_nan=False), encoding='utf-8')
    temp.replace(path)


def showcase_entries(master, showcase, filters):
    """Prefer a ShowcaseMusic row, then its recording, then its credited artist."""
    def group(key):
        code = key.removeprefix('showcase-music-filter-group-')
        return code if code in GROUPS else 'other'

    def recording(song):
        return re.sub(r'-(?:noaudience|gwhs-\d+)$', '', song['assetId'])

    artists = {name: code for code, name in GROUPS.items()}
    artists.update({r['name']: group(r['id']) for r in filters})
    entries = {r['musicId']: (group(r['showcaseMusicFilterId']), r['order']) for r in showcase}
    # An audio-only row may classify its movie, or vice versa. Don't use the
    # song title here: covers by other units can have the very same title.
    recordings = {recording(r): entries[r['id']] for r in master if r['id'] in entries}
    last = max((r['order'] for r in showcase), default=0)
    for song in master:
        key = recording(song)
        if key not in recordings:
            recordings[key] = (artists.get(song['singer'], 'other'), last + song['order'])
        entries.setdefault(song['id'], recordings[key])
    return entries


def performances(master, showcase=(), filters=()):
    """A Music row may have several performances, or none for audio-only songs."""
    ids = set()
    master = sorted(master, key=lambda r: r['order'])
    entries = showcase_entries(master, showcase, filters)
    for music in master:
        asset = music['assetId']
        for kind, flag in [('live', 'is3DAvailable'), ('360', 'is360LiveExist'), ('movie', 'mvAssetId')]:
            if not music[flag]:
                continue
            song = music['id'].removeprefix('music-') if kind == 'movie' else asset + ('-360' if kind == '360' else '')
            if not SONG.fullmatch(song) or song in ids or not SONG.fullmatch(asset):
                raise ValueError('Invalid or duplicate live performance: ' + song)
            if song == 'hsm-008' and kind == 'live':
                kind = 'special'
            ids.add(song)
            count = music['displayCharacterAmount']
            cast = [name.removeprefix('char-') for name in music['originalCharacterIds']] or list(DEFAULT_CAST[:count])
            if kind == 'special':
                cast = []
            elif kind != 'movie' and (len(cast) != count or not cast):
                raise ValueError('Missing performance cast for ' + song)
            row = {k: music[k] for k in ('name', 'singer', 'order', 'selectableStageIds',
                                         'notSelectableStageTypes', 'colorVariation')}
            row.update(id=song, kind=kind, cast=cast)
            row['category'], row['categoryOrder'] = entries[music['id']]
            if kind == '360' and not row['selectableStageIds'] and asset in PANORAMA_STAGES:
                row['selectableStageIds'] = [PANORAMA_STAGES[asset]]
            if kind in ('live', '360'):
                row['audience'] = not song.endswith('-noaudience')
                row['defaultStageId'] = next(iter(row['selectableStageIds']), 'hall-00')
            yield row, 'img_music_jacket_' + asset.removesuffix('-noaudience'), music['mvAssetId']


def cue_names(document):
    return {clip['name'] for track in document['tracks'] for clip in track['clips']}


def small_changes(directory, documents):
    """Share one playhead and the authored BGM across all stage sizes."""
    info = read(directory / 'motion/index.json')
    count, duration = info['frames'], info['duration']
    for doc in documents.values():
        if doc['fps'] != info['rate'] or doc['duration'] < duration:
            raise ValueError('Small stage does not cover the main performance')
        doc['duration'] = duration
    shots = documents['camera']['shots']
    shots[:] = [shot for shot in shots if shot['startFrame'] < count]
    last = shots[-1]
    if last['startFrame'] + last['count'] > count:
        last['count'] = count - last['startFrame']
        last['frames'] = last['frames'][:last['count']]
        last['duration'] = duration - last['start']
    check_shots(shots, count)
    del documents['layout']['frames'][count:]
    # Several small-stage recordings have extra trailing applause. Keep the
    # same BGM segment when switching in mid-song and take only venue sounds.
    master_audio = read(directory / 'audio.json')
    def music(track):
        return any(clip['name'].startswith('sud_music_short_') for clip in track['clips'])

    def starts(track):
        return [(clip['name'], clip['start'], clip['clipIn'], clip['speed']) for clip in track['clips']]

    original, = filter(music, master_audio['tracks'])
    tracks = documents['audio']['tracks']
    index, = [i for i, track in enumerate(tracks) if music(track)]
    if starts(tracks[index]) != starts(original):
        raise ValueError('Small venue BGM is not synchronised')
    tracks[index] = original
    sounds = cue_names(documents['audio']) - cue_names(master_audio)
    changes = {key + '.json': doc for key, doc in documents.items() if doc != read(directory / (key + '.json'))}
    return changes, sounds


def prepare_sources(manifest, cache, raw):
    from .replay_mv_stages import link_source

    items = {row['name']: row for group in ('assetBundleList', 'resourceList')
             for row in manifest[group] if row.get('state') != 4}
    names = {row['id']: row['name'] for row in manifest['assetBundleList'] if row.get('state') != 4}

    def link(name):
        if not (raw / name).is_file():
            link_source(cache, raw, items[name])
        return raw / name

    def live(song):
        name = 'tln_live_' + song
        deps = [names[key] for key in items[name]['dependencie'] if key in names]
        link(name)
        for dep in deps:
            if dep.startswith(('sud_music_short_', 'sud_se_live_', 'mot_live_', 'eff_cav_mov_',
                               song.removesuffix('-small') + '_')):
                link(dep)
        return Timeline(raw / name, deps), deps

    return items, link, live


def documents(raw, song, scene, deps, actors):
    stage, = [name for name in deps if name.endswith('_in_layout')]
    return value({'camera': camera(scene), 'layout': layout(scene, raw / stage, actors),
                  'lighting': lighting(scene, raw / REFERENCE_STAGE),
                  'audio': audio(scene, song, audio_sources(raw, deps))})


def publish_tracks(raw, directory, assets, sounds):
    directory.mkdir(exist_ok=True, parents=True)
    for filename, data in assets.items():
        write(directory / filename, data)
    for name in sorted(sounds):
        if not re.fullmatch('sud_(music_short|se_live)_[a-zA-Z0-9_-]+', name):
            raise ValueError('Invalid MV clip name')
        target = raw / (name + '.flac')
        if not target.is_file():
            sound(raw, name, target)
        shutil.copyfile(target, directory / target.name)


def export_live(row, raw, directory, get_scene, has_small):
    song, actors = row['id'], len(row['cast'])
    live, deps = get_scene(song)
    main = documents(raw, song, live, deps, actors)
    convert(raw, song, directory / 'motion', actors, dependencies=deps, live=live)
    publish_tracks(raw, directory, {key + '.json': data for key, data in main.items()}, cue_names(main['audio']))
    videos = [name.removeprefix('eff_cav_mov_') for name in deps if name.startswith('eff_cav_mov_')]
    if videos:
        video, = videos
        (directory / 'screen.mp4').write_bytes(screen(raw, video, live))
    if has_small:
        small, deps = get_scene(song + '-small')
        def movements(scene):
            return {key: pointer for key, pointer in actor_pointers(scene).items() if key != 'ActorLayout'}
        if movements(live) != movements(small):
            raise ValueError('Small stage requires different actor motion: ' + song)
        changes, sounds = small_changes(directory, documents(raw, song, small, deps, actors))
        if changes:
            publish_tracks(raw, directory.with_name(song + '-small'), changes, sounds)
            row['small'] = sorted([*changes, *(name + '.flac' for name in sounds)])


def validate_live(row, directory):
    motion = read(directory / 'motion/index.json')
    frames = motion['frames']
    if (motion['actors'] != len(row['cast']) or motion['stride'] != 141 + len(motion['hashes'])
            or (directory / 'motion/frames.bin').stat().st_size != 4 * frames * motion['actors'] * motion['stride']):
        raise ValueError('Invalid motion size: ' + row['id'])
    for files in ([], row['small']) if row.get('small') else ([],):
        def path(name):
            if name in files:
                return directory.with_name(row['id'] + '-small') / name
            return directory / name

        docs = {key: read(path(key + '.json')) for key in ('camera', 'layout', 'lighting', 'audio')}
        if any(d['duration'] != motion['duration'] or d['fps'] != motion['rate'] for d in docs.values()):
            raise ValueError('Inconsistent performance clock: ' + row['id'])
        check_shots(docs['camera']['shots'], frames)
        if len(docs['layout']['frames']) != frames or len(docs['layout']['actors']) != motion['actors']:
            raise ValueError('Invalid live layout: ' + row['id'])
        for name in cue_names(docs['audio']):
            if not re.fullmatch('sud_(music_short|se_live)_[a-zA-Z0-9_-]+', name):
                raise ValueError('Invalid MV cue name')
            with path(name + '.flac').open('rb') as audio_file:
                if audio_file.read(4) != b'fLaC':
                    raise ValueError('Invalid live audio: ' + name)
    row['screen'] = (directory / 'screen.mp4').is_file()
    row['duration'] = motion['duration']


def catalogue(master, manifest, cache, output, work, *, reuse=False, ffmpeg='ffmpeg'):
    music = read(master)
    showcase = master.with_name('ShowcaseMusic.json')
    filters = master.with_name('ShowcaseMusicFilter.json')
    versions = list(performances(music, read(showcase) if showcase.exists() else (),
                                 read(filters) if filters.exists() else ()))
    if not versions:
        raise ValueError('No performance in Music master')
    catalog = output / 'songs.json'
    previous = {r['id']: r for r in read(catalog)} if reuse and catalog.is_file() else {}
    work.mkdir(exist_ok=True, parents=True)
    rows = []
    with TemporaryDirectory(dir=work) as tmp, AssetProgress('Replay: LIVE performances', len(versions)) as progress:
        raw = Path(tmp)
        items, link, live = prepare_sources(read(manifest), cache, raw)
        for row, cover, movie in progress.track(versions):
            progress.current = song = row['id']
            folder = output / song
            folder.mkdir(exist_ok=True, parents=True)
            old = previous.get(song)
            if old and old['kind'] != row['kind']:
                old = None
            if old and old.get('small'):
                row['small'] = old['small']
            if not old:
                link(cover)
                jacket(raw, cover, folder / 'cover.webp')
            if row['kind'] == 'special':
                if not old:
                    scene, deps = live(song)
                    special_audio = value(audio(scene, song, audio_sources(raw, deps)))
                    publish_tracks(raw, folder, {'audio.json': special_audio}, cue_names(special_audio))
                    illustration_movie(scene, special_audio, folder, raw, ffmpeg)
                row['duration'] = read(folder / 'audio.json')['duration']
                if abs(movie_duration(folder / 'movie.mp4', ffmpeg) - row['duration']) > .05:
                    raise ValueError('Special performance clock mismatch')
            elif row['kind'] == 'movie':
                path = folder / 'movie.mp4'
                if not old:
                    shutil.copyfile(link(movie + '_1080p.mp4'), path)
                row['duration'] = movie_duration(path, ffmpeg)
            else:
                if not old:
                    link(REFERENCE_STAGE)
                    export_live(row, raw, folder, live, 'tln_live_' + song + '-small' in items)
                validate_live(row, folder)
            if not (folder / 'cover.webp').is_file():
                raise FileNotFoundError('Missing jacket: ' + song)
            rows.append(row)
            if old:
                progress.cached += 1
        write(catalog, rows)
        counts = Counter(row['kind'] for row in rows)
        labels = {'live': '3D', '360': '360°', 'movie': '2D MV', 'special': 'special'}
        progress.summary = ', '.join(f'{name}={counts[k]}' for k, name in labels.items() if counts[k])
    return rows


if __name__ == '__main__':
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('master', type=Path, help='Decoded Music.json')
    parser.add_argument('--manifest', type=Path, default=Path('.local/OctoManifest.json'))
    parser.add_argument('--cache', type=Path, default=Path('.local/media'))
    parser.add_argument('--output', type=Path, default=Path('.local/replay/mv'))
    parser.add_argument('--work', type=Path, default=Path('.agent-local/tmp'))
    parser.add_argument('--reuse', action='store_true', help='Validate and reuse same-snapshot catalog entries')
    parser.add_argument('--ffmpeg', default=os.environ.get('IDOLY_MUSIC_FFMPEG', 'ffmpeg'))
    args = parser.parse_args()
    catalogue(args.master, args.manifest, args.cache, args.output, args.work, reuse=args.reuse, ffmpeg=args.ffmpeg)
