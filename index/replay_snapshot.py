"""Trace published WebGL resources from the current scripts and catalogs only."""
from concurrent.futures import ThreadPoolExecutor
import gzip
from pathlib import Path
import re
import shutil

from .message_index import read, save
from .progress import AssetProgress
from .publish import digest
from .replay_kit import BAKED, BUILD, UI, atlas, file_at

MAPS = ('BaseMap', 'ShadeMap', 'LayerMap', 'BumpMap', 'EmissionMap', 'Lightmap', 'DefMap', 'NoiseMap', 'LEDMap')
COMPRESS = ('.ktx', '.json', '.bundle', '.bin')
RAW = ('.png', '.webp', '.mp4', '.flac', '.ogg')
PUBLIC = 'web/catalog/replay/'
EXTRA = ('ui/extra_load_logo.png', 'ui/extra_load_icon.png', 'ui/extra_background_icon.png')


def identifier(key, pattern=r'[\w-]+'):
    if not isinstance(key, str) or not re.fullmatch(pattern, key, re.ASCII):
        raise ValueError('Invalid replay asset ID')
    return key


def texture_names(doc):
    for part in doc['meshes']:
        for group in part['groups']:
            for key in MAPS:
                if group.get(key):
                    yield group[key]
    if doc.get('SkyMap'):
        yield doc['SkyMap']


def rig_names(doc):
    if isinstance(doc, list):
        for item in doc:
            yield from rig_names(item)
    elif isinstance(doc, dict):
        for key, value in doc.items():
            if key in MAPS and value:
                yield value
            elif isinstance(value, (dict, list)):
                yield from rig_names(value)


def material_maps(keys, directory):
    for key in keys:
        identifier(key, r'[\w-]+(?:\.ktx)?')
        yield directory + key + ('' if key.endswith('.ktx') else '.png')


def model(root, directory, name, owners=None):
    path = directory + identifier(name) + '.json'
    doc = read(file_at(root, path))
    if not doc['meshes']:
        raise ValueError('Empty meshes: ' + name)
    yield path
    if owners is not None:
        for part in doc['meshes']:
            if not part.get('tangents') or not part.get('normals'):
                for group in part['groups']:
                    if (group.get('BumpMap') or '').endswith('.ktx'):
                        key = directory + group['BumpMap']
                        owners.setdefault(key, set()).add(key)
    for key in material_maps(texture_names(doc), directory):
        if owners is not None and key.endswith('.ktx'):
            owners.setdefault(key, set()).add(path)
        yield key


def movies(library):
    for name in library['videos']:
        yield 'movies/' + identifier(name, r'(?:mov_adv_|mov_campaign_|adv_campaign_)[\w-]+') + '.mp4'
    for name in library['sounds'].values():
        yield 'movies/' + identifier(name, r'sud_(?:bgm|se)_[\w-]+\.(?:flac|ogg)')


def stages(root, owners=None):
    yield 'mv/stages.json'
    for item in read(file_at(root, 'mv/stages.json')):
        key = identifier(item['id'], r'(?:hall|house|dome|unique)-\d{2}')
        folder = 'mv/stages/' + key + '/'
        directory = 'mv/stage/' if key == 'hall-00' else folder
        if directory != item['path'] or item['thumbnail'] != folder + 'cover.png':
            raise ValueError('Unexpected stage path')
        yield item['thumbnail']
        yield from model(root, directory, identifier(item['environment'], r'env_live_[\w-]+'), owners)
        yield directory + 'lighting.json'
        yield directory + 'equipment.json'
        rig = read(file_at(root, directory + 'equipment.json'))
        if rig.get('audience'):
            yield directory + 'audience.json'
        for key in material_maps(rig_names(rig), directory):
            if owners is not None and key.endswith('.ktx'):
                # Optional audience / effects must not drag in another texture.
                owners.setdefault(key, set()).add(key)
            yield key


def performances(root, library):
    from .replay_mv_catalog import SONG, cue_names, validate_live
    yield 'mv/songs.json'
    rows = read(file_at(root, 'mv/songs.json'))
    songs = {row['id']: row for row in rows}
    if not songs or len(songs) != len(rows):
        raise ValueError('Empty or ambiguous LIVE catalog')
    for entries in library['sequences'].values():
        for cue in entries:
            if not isinstance(cue, dict) or cue['songId'] in songs:
                continue
            name = identifier(cue['songId'], SONG.pattern)
            path = 'mv/' + name + '/metadata.json'
            song = read(file_at(root, path))
            if song['id'] != name:
                raise ValueError('Mismatched story performance')
            songs[name] = song
            yield path
    for name, row in songs.items():
        folder = 'mv/' + identifier(name, SONG.pattern) + '/'
        yield folder + 'cover.webp'
        if row['kind'] in ('movie', 'special'):
            yield folder + 'movie.mp4'
            continue
        if row['kind'] not in ('live', '360'):
            raise ValueError('Unexpected performance type')
        validate_live(row, root / folder)
        for key in ('camera.json', 'layout.json', 'lighting.json', 'audio.json', 'motion/index.json', 'motion/frames.bin'):
            yield folder + key
        if (root / folder / 'screen.mp4').is_file():
            yield folder + 'screen.mp4'
        for clip in cue_names(read(root / folder / 'audio.json')):
            yield folder + identifier(clip, r'sud_(?:music_short|se_live)_[\w-]+') + '.flac'
        for filename in row.get('small', []):
            yield 'mv/' + name + '-small/' + identifier(
                filename, r'(?:(?:camera|layout|lighting|audio)\.json|sud_(?:music_short|se_live)_[\w-]+\.flac)')


def referenced(root, stories, owners=None):
    from .replay_story import references
    from .replay_effects import references as effects
    from .replay_story_assets import references as actors
    static = {*BUILD, *UI, *EXTRA, 'movies/index.json', 'sd/index.json', 'sd/common.json'}
    heavy = {*BAKED, *atlas(root), 'models/eye-sphere.png', 'models/actor.bin', 'models/eye.bin',
             'models/eye-live.bin', 'effects/proflare.json', 'effects/proflare.png',
             'models.json', 'motions.json', 'lighting.json', 'audio.json', 'audio-voices.json',
             'talks.json', 'home-camera.json', 'export-map.json', 'fitting.json', 'players.json', 'wardrobe.json'}
    models = set(read(file_at(root, 'models.json')))
    motions = set(read(file_at(root, 'motions.json')))
    required_parts, required_clips = actors(stories)
    if not required_parts <= models or not required_clips <= motions:
        raise ValueError('Incomplete ADV model or motion catalog')
    for name in models:
        heavy.update(model(root, 'models/', identifier(name, r'mdl_[\w-]+'), owners))
    for name in motions:
        heavy.add('motions/' + identifier(name, r'mot_[\w-]+') + '.json')
    for name in read(file_at(root, 'audio.json')):
        heavy.add('audio/' + identifier(name, r'sud_(?:bgm|se|music_bgm)_[\w-]+') + '.flac')
    scenes, overlays = references(stories)
    foregrounds = {key for key in overlays if key.startswith('fgd_2d_adv_')}
    if foregrounds:
        heavy.add('effects/foreground.json')
        if not foregrounds <= read(file_at(root, 'effects/foreground.json')).keys():
            raise ValueError('Missing ADV foreground layout')
    for time in ('noon', 'evening', 'night'):
        scenes.add('env_home_living-01-000-' + time)
    for name in scenes:
        identifier(name, r'env_[\w-]+')
        if name.startswith('env_adv_2d_'):
            overlays.add(name)
        else:
            heavy.update(model(root, 'models/', name, owners))
    for key in overlays:
        heavy.add('models/' + identifier(key, r'(?:img_|fgd_2d_adv_|env_adv_2d_)[\w-]+') + '.png')
    particles, flares = effects(stories)
    if not flares <= read(file_at(root, 'effects/proflare.json')).keys():
        raise ValueError('Incomplete flare atlas')
    for name in particles:
        heavy.add('effects/' + identifier(name, r'eff_ps_adv_[\w-]+') + '.bundle')
    for script in stories.glob('adv_*.json'):
        static.add('ui/intro/' + identifier(script.stem) + '.json')
    for actor, profile in read(file_at(root, 'sd/index.json')).items():
        for outfit in profile['outfits']:
            if not outfit.startswith(actor + '-'):
                raise ValueError('Invalid SD costume owner')
            key = identifier(outfit, r'[a-z]+-[a-z]+-\d\d')
            static.update({'sd/' + key + '.json', 'sd/' + key + '.png', 'fitting/img_cos_thumb_' + key + '.png'})
    cast = read(file_at(root, 'players.json'))
    rooms = read(file_at(root, 'fitting.json'))
    if not cast or {item['id'] for item in cast} != rooms.keys():
        raise ValueError('Fitting room cast mismatch')
    static.add('fitting/img_ornament_hair_thumb_default.png')
    for player, room in rooms.items():
        static.add('players/' + identifier(player, '[a-z0-9]+') + '.png')
        extra = (o for style in room['styles'] for o in style.get('ornaments', []))
        for part in [*room['outfits'], *room['styles'], *extra]:
            if any(part[key] not in models for key in ('body', 'face', 'hair') if key in part):
                raise ValueError('Missing fitting model')
            for key in ('icon', 'hairIcon'):
                if key in part:
                    static.add('fitting/' + identifier(part[key], r'img_(?:cos|hair)_thumb_[\w-]+') + '.png')
        if any(r['motion'] not in motions for r in room['reactions']):
            raise ValueError('Missing fitting gesture')
    for talk in read(file_at(root, 'talks.json')):
        for line in talk['lines']:
            if any(line.get(k) and line[k] not in motions for k in ('motion', 'face')):
                raise ValueError('Missing HomeTalk motion: ' + talk['id'])
    library = read(file_at(root, 'movies/index.json'))
    for group in library['groups']:
        if group.get('cover'):
            static.add('movies/' + identifier(group['cover'], r'img_banner_l_[\w-]+\.webp'))
    heavy.update(movies(library))
    heavy.update(stages(root, owners))
    heavy.update(performances(root, library))
    return static, heavy


def with_voices(name, path, urls):
    """Derive the three public audio catalogs without publishing Octo plans."""
    def link(cue):
        return urls['/api/media/voice/' + identifier(cue, r'sud_vo_[\w.-]+') + '.ogg']

    data = read(path)
    if name == 'audio-voices.json':
        return {cue: link(cue) for cue in data}
    if name == 'talks.json':
        for talk in data:
            talk.pop('zhTitle', None)
            for line in talk['lines']:
                line.pop('zh', None)
                if line['voice']:
                    line['voiceUrl'] = link(line['voice'])
    elif name == 'fitting.json':
        for room in data.values():
            for reaction in room['reactions']:
                if reaction.get('voice'):
                    reaction['voiceUrl'] = link(reaction['voice'])
    return data


def encode(path, dest):
    """Write deterministic gzip; in particular do not embed a name or a timestamp."""
    dest.parent.mkdir(parents=True, exist_ok=True)
    temp = dest.with_suffix('.tmp')
    try:
        with (path.open('rb') as source, temp.open('wb') as output,
              gzip.GzipFile(fileobj=output, mode='wb', filename='', mtime=0, compresslevel=4) as stream):
            shutil.copyfileobj(source, stream, length=1024 * 1024)
        temp.replace(dest)
    finally:
        temp.unlink(missing_ok=True)
    return dest


# Keep the working set of three parallel WebGL downloads bounded, even on
# drivers which must expand the source blocks to RGBA on upload.
PACK_LIMIT = 4 * 1024 * 1024


def texture_batches(owners, table, jobs, target):
    """Combine only complete mip chains with the same set of consumers.

    Identical chains can have different paths in an MV, a room and a character.
    Union their references *before* grouping, so reuse never pulls in part of
    a different room. Large singletons keep their original compressed bytes.
    """
    aliases, dependencies = {}, {}
    for name, uses in owners.items():
        sha = table[name]
        aliases.setdefault(sha, []).append(name)
        dependencies.setdefault(sha, set()).update(uses)

    groups = {}
    for sha, uses in sorted(dependencies.items()):
        groups.setdefault(tuple(sorted(uses)), []).append(sha)

    def batches():
        for group in groups.values():
            if len(group) < 2:
                continue
            batch, offset = [], 0
            for sha in group:
                key = 'media/' + sha + '/replay.ktx.gz'
                path = jobs[key][0]
                # The indexer writes one gzip member per KTX, well below 4 GiB.
                with path.open('rb') as stream:
                    stream.seek(-4, 2)
                    size = int.from_bytes(stream.read(4), 'little')
                if size > PACK_LIMIT:
                    continue
                if offset + size > PACK_LIMIT:
                    if len(batch) > 1:
                        yield batch
                    batch, offset = [], 0
                batch.append((key, path, offset, size))
                offset += size
            if len(batch) > 1:
                yield batch

    def write(batch):
        dest = target / (batch[0][0].split('/')[1] + '.ktx.gz')
        temp = dest.with_suffix('.tmp')
        try:
            with (temp.open('wb') as out,
                  gzip.GzipFile(filename='', fileobj=out, mode='wb', mtime=0, compresslevel=4) as packed):
                for _, path, _, size in batch:
                    with gzip.open(path, 'rb') as source:
                        chain = source.read(size + 1)
                    if len(chain) != size or size < 64 or not chain.startswith(b'\xabKTX 11\xbb\r\n\x1a\n'):
                        raise ValueError('Invalid mip chain')
                    packed.write(chain)
            temp.replace(dest)
        finally:
            temp.unlink(missing_ok=True)
        return batch, dest, digest(dest)

    target.mkdir(parents=True, exist_ok=True)
    packages = list(batches())
    if not packages:
        return
    with AssetProgress('Replay: texture packs', len(packages)) as progress, ThreadPoolExecutor(max_workers=3) as pool:
        for batch, path, sha in progress.map(pool, write, packages):
            for key, _, offset, size in batch:
                del jobs[key]
                for name in aliases[key.split('/')[1]]:
                    table[name] = f'{sha}#{offset},{size}'
            jobs['media/' + sha + '/replay.ktx.gz'] = path, sha


def publication(stage, base, urls, files, jobs):
    root = stage / 'replay'
    if not root.is_dir():
        return False
    if root.is_symlink() or any(name.startswith(PUBLIC) for name in files):
        raise ValueError('Invalid replay root')
    target = stage / 'public-export/replay'
    owners = {}
    with AssetProgress('Replay: checking dependencies') as progress:
        static, heavy = referenced(root, stage / 'web/data/stories', owners)
        progress.summary = f'{len(static)} UI files, {len(heavy)} playback files'
    known = {}
    for key in jobs:
        if re.fullmatch(r'media/[a-f0-9]{64}/sud_music_short_[\w-]+\.flac', key, re.ASCII):
            known[key.split('/')[1]] = key

    def pack(name):
        path = file_at(root, name + ('.gz' if name.endswith('.ktx') else ''))
        suffix = Path(name).suffix
        if name in ('talks.json', 'audio-voices.json', 'fitting.json'):
            value = with_voices(name, path, urls)
            path = target / name
            save(path, value)
        if suffix in COMPRESS:
            if suffix != '.ktx':
                path = encode(path, target / (name + '.gz'))
            suffix += '.gz'
        elif suffix not in RAW:
            raise ValueError('Unexpected replay type: ' + name)
        sha = digest(path)
        key = known.get(sha) if suffix == '.flac' else None
        return name, path, sha, key or 'media/' + sha + '/replay' + suffix

    table, aliases = {}, {}
    with AssetProgress('Replay: pack playback files', len(heavy)) as progress, ThreadPoolExecutor(max_workers=3) as pool:
        for name, path, sha, key in progress.map(pool, pack, sorted(heavy)):
            table[name] = sha
            if sha in known:
                aliases[sha] = key.rsplit('/', 1)[-1]
            jobs.setdefault(key, (path, sha))
    texture_batches(owners, table, jobs, target / 'textures')
    lookup = target / 'files.json'
    save(lookup, dict(schema=1, media=base + '/media/', files=table, names=aliases))
    for name in sorted(static | {'files.json'}):
        path = lookup if name == 'files.json' else file_at(root, name)
        if name in BUILD or name == 'files.json':
            path = encode(path, target / (name + '.gz'))
            leaf = 'replay' + Path(name).suffix + '.gz'
        else:
            leaf = path.name
        sha = digest(path)
        key = 'text/' + sha + '/' + leaf
        files[PUBLIC + name] = key
        jobs[key] = path, sha
    return True
