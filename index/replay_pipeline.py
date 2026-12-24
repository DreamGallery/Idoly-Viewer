"""Convert the same pinned inputs as the text catalog into a WebGL release."""
import hashlib
import os
from pathlib import Path
import re
import shutil

from . import hometalk, replay_kit
from .message_index import fingerprint, read, save
from .progress import asset_label


def identity(data, manifest, master_info, kit_id, scripts):
    """Hash playback dependencies, excluding translation commits and editor progress."""
    from .film_supplements import placements

    directory = read(data / 'directory.json')
    # The only directory-dependent movie assignments are the supplemental clips.
    # Keep the actual category, label and episode ordering used by add_supplements.
    anchors = {}
    for _, anchor, _, _ in placements():
        entry = directory['stories'].get(anchor, {})
        owner = entry.get('group')
        node = directory['nodes'].get(owner, {})
        anchors[anchor] = [owner, entry.get('indexVisible'), node.get('parent'),
                           node.get('label'), node.get('sortTime'), node.get('stories')]

    def sha(path):
        return hashlib.sha256(path.read_bytes()).hexdigest()

    return fingerprint({
        'kit': kit_id, 'manifest': sha(manifest), 'master': master_info['tables'],
        'converter': {p.name: sha(p) for p in Path(__file__).parent.glob('*.py')},
        'scripts': scripts,
        'media': {name: sha(data / 'media' / name) for name in scripts},
        'roster': [c['id'] for c in read(data / 'roster.json')['characters']],
        'titles': [[s['id'], s['category'], s.get('originalTitle'), s.get('references'),
                    s.get('activity'), s.get('title') if s.get('activity') else None]
                   for s in read(data / 'catalog.json')['stories']],
        'movies': [directory['revision'], anchors],
    })


def cast(master, manifest, media, output):
    from . import replay_wardrobe as clothes, replay_fitting
    icons = clothes.photography_thumbnails(manifest)
    names = {row['name'] for row in manifest['assetBundleList'] if row.get('state') != 4}
    sets = clothes.wardrobe(read(master / 'Costume.json'), read(master / 'Hair.json'), names, icons)
    if not sets:
        raise ValueError('Missing playable cast')
    clothes.export_players(read(master / 'Character.json'), sets, icons, media, output)
    replay_fitting.convert(master, manifest, media, output)
    available = set(read(output / 'models.json'))
    save(output / 'wardrobe.json', [s for s in sets if all(s[k] in available for k in ('body', 'hair', 'face'))])


def home(master, manifest, manifest_path, media, output):
    from . import replay_home, replay_environment as env
    rooms = env.preview_bundles(output, manifest_path, media)
    env.export_reflections(rooms, output)
    env.prepare({key: rooms[key] for key in env.PREVIEW_SCENES}, output, merge=True, label='model preview')
    talks, fields, plan = hometalk.convert(read(master / 'HomeTalk.json'), read(master / 'HomeTalkCallPattern.json'),
                                           {}, manifest, read(master / 'Character.json'))
    missing = {line['voice'] for talk in talks for line in talk['lines'] if line['voice']} - plan['voices'].keys()
    if not talks or missing:
        raise ValueError(f'Incomplete HomeTalk catalog ({len(missing)} voices missing)')
    save(output / 'talks.json', talks)
    save(output / 'export-map.json', fields)
    save(output / 'plan.json', plan)
    replay_home.generate(master, manifest_path, media, output, ('noon', 'evening', 'night'))


def sd(master, data, manifest, media, output, workers):
    from . import replay_sd
    catalog = replay_sd.wardrobe(read(data / 'roster.json')['characters'], read(master / 'Character.json'),
                                 read(master / 'Costume.json'))
    files = {a['name']: (media / a['md5'] / 'source.bundle', a)
             for a in manifest['assetBundleList'] if a.get('state') != 4 and a['name'].startswith('spi_sd_chr_')
             and re.fullmatch('[0-9a-f]{32}', a['md5'])}
    replay_sd.prepare(Path(), output / 'sd', files=files, catalog=catalog, jobs=workers)


def ui(master, data, manifest, media, output, endings=None):
    from . import replay_loading, replay_effects
    from .octo_source import decrypt_bundle
    from .replay_movies import cached
    replay_loading.export_extra(manifest, media, output / 'ui')
    replay_loading.export_titles(master, None, data, output / 'ui', endings)
    _, flares = replay_effects.references(data / 'stories')
    assets = {row['name']: row for row in manifest['assetBundleList'] if row.get('state') != 4}

    def raw(key):
        if not re.fullmatch('eff_[a-z0-9_-]+', key):
            raise ValueError('Unexpected flare')
        return decrypt_bundle(cached(media, assets[key]), key)

    (output / 'effects').mkdir(exist_ok=True)
    replay_effects.export_flares(flares, output / 'effects', raw)


def story_concerts(master, manifest_path, media, output, work):
    from . import replay_story_live
    directory = output / 'mv'
    available = {song['id'] for song in read(directory / 'songs.json')}
    for entries in read(output / 'movies/index.json')['sequences'].values():
        for cue in entries:
            if isinstance(cue, dict) and cue['songId'] not in available:
                track = replay_story_live.export(master, cue['id'], manifest_path, media, directory, work)
                if track['id'] != cue['songId']:
                    raise ValueError('Mismatched story performance')
                available.add(track['id'])


def convert(master, data, manifest_path, manifest, media, output, inputs, workers, ffmpeg, *, fetch=True):
    from . import (local_resources, replay_story, replay_story_assets, replay_audio,
                   replay_movies, replay_mv_catalog, replay_mv_stages)
    stories = data / 'stories'
    work = output.parent
    replay_kit.verify(inputs, replay_kit.dependencies(stories, manifest), output)
    failures, missing = local_resources.sync(manifest, media, fetch=fetch, workers=workers)
    if failures or missing:
        name = next(iter(failures)) if failures else missing[0][1]['name']
        reason = failures.get(name, 'missing')
        if reason not in ('missing', 'Length mismatch', 'Checksum mismatch', 'Unexpected symlink in media cache'):
            reason = 'read or download failed'
        first = f"first asset: {asset_label(name) or 'unknown'} ({reason})"
        raise ValueError(f'Octo cache incomplete ({len(failures)} failed, {len(missing)} missing), {first}')
    print('Replay: preparing characters and scenes', flush=True)
    replay_story_assets.prepare(stories, manifest_path, media, output)
    cast(master, manifest, media, output)
    replay_story.build(stories, manifest_path, media, output)
    home(master, manifest, manifest_path, media, output)
    ui(master, data, manifest, media, output, read(inputs / 'kit.json').get('loveEndings'))
    sd(master, data, manifest, media, output, workers)
    replay_movies.prepare(manifest_path, media, master, stories, output, ffmpeg, workers)
    replay_audio.prepare_all(data, manifest_path, media, output, jobs=workers)
    replay_mv_catalog.catalogue(master / 'Music.json', manifest_path, media, output / 'mv', work, ffmpeg=ffmpeg)
    replay_mv_stages.catalogue(master / 'Stage.json', manifest_path, media, output / 'mv', work)
    story_concerts(master, manifest_path, media, output, work)


def include_story_voices(data, manifest):
    """Index standalone and overlapping cues, even without a matching CSV line."""
    from .replay_audio import audio_names, bank_for
    plan = read(data / 'media-plan.json')
    assets = {row['name']: row for row in manifest['assetBundleList'] if row.get('state') != 4}
    scripts = {}
    for path in sorted((data / 'stories').glob('adv_*.json')):
        story = read(path)
        script = story['script']
        digest = hashlib.sha256(script.encode()).hexdigest()
        if story.get('sourceHash', digest) != digest:
            raise ValueError('Unexpected source checksum: ' + path.name)
        bindings = {}
        for name in audio_names(script):
            if name.startswith('sud_vo_adv_') and name not in plan['voices']:
                bank = bank_for(name, assets)
                plan['voices'][name] = bank
                plan['assets'][bank] = assets[bank]
            if name in plan['voices']:
                bindings[name] = plan['voices'][name]
        scripts[path.name] = fingerprint([digest, bindings])
    save(data / 'media-plan.json', plan)
    return scripts


def include_voices(data, output):
    plan = read(data / 'media-plan.json')
    for name in ('plan.json', 'fitting-voices.json'):
        extra = read(output / name)
        for key in ('assets', 'voices'):
            for ref, item in extra[key].items():
                if plan[key].setdefault(ref, item) != item:
                    raise ValueError('Conflicting replay media: ' + ref)
    save(data / 'media-plan.json', plan)


def prepare(root, stage, master, manifest_path, manifest, workers, *, master_info, inputs, kit_id,
            previous=None, ffmpeg='ffmpeg', fetch=True):
    data, output = stage / 'web/data', stage / 'replay'
    scripts = include_story_voices(data, manifest)
    key = identity(data, manifest_path, master_info, kit_id, scripts)
    if previous and (previous / 'replay-input.json').is_file() and read(previous / 'replay-input.json') == key:
        print('Replay: unchanged inputs, reusing previous export', flush=True)
        shutil.copytree(previous / 'replay', output, copy_function=os.link)
    else:
        convert(master, data, manifest_path, manifest, root / 'cache/media', output, inputs, workers,
                ffmpeg, fetch=fetch)
    include_voices(data, output)
    save(stage / 'replay-input.json', key)
