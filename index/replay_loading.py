"""Export loading-screen artwork and per-script title cards for local playback."""
import argparse
from pathlib import Path
import re
from zipfile import ZipFile

from .message_index import read, save
from .octo_source import decrypt_bundle
from .replay_apk import read_asset
from .replay_movies import cached
from .unity import load_bundle


def export_art(apk, output):
    import UnityPy

    # Prefab references in the supplied 6.1.1 base player.
    textures = {
        'love_bg': '365ba5e87cc9c4364b3f3c00029100c9',
        'love_loading_logo': '281b7515f71294a1f8aa204ff7785d88',
        'love_loading_heart': '3e341e91ae38d4963b9d1a97198cbdd1',
        'loading_ip': '80be6f3e9a2c74b639fa9b82ae1c6299',
    }
    output.mkdir(exist_ok=True, parents=True)
    env = UnityPy.Environment()
    with ZipFile(apk) as archive:
        def load(key):
            return env.files.get(key) or env.load_file(read_asset(archive, key), name=key)

        def sprite(key, expected):
            file = load(key)
            atlas = load(file.externals[0].name)
            for ref in atlas.externals:
                if ref.name.startswith('00000000'):
                    load(ref.name)
            obj = file.objects[1].read()
            if obj.m_Name != expected:
                raise ValueError('Unexpected sprite ' + obj.m_Name)
            return obj.image

        for name, key in textures.items():
            texture = load(key).objects[1].read()
            if texture.m_Name != name:
                raise ValueError('Unexpected texture ' + texture.m_Name)
            texture.image.save(output / (name + '.png'))
        sprite('a8df593fad3d648b194e630df9c62aca', 'love_tts').save(output / 'love_tts.png')


def export_extra(manifest, media, output):
    assets = {a['name']: a for a in manifest['assetBundleList'] if a.get('state') != 4}
    for suffix in ('load_icon', 'load_logo', 'background_icon'):
        name = 'img_love_extra_' + suffix + '-love-25-0426'
        bundle = load_bundle(decrypt_bundle(cached(media, assets[name]), name))
        texture, = [item.read() for item in bundle.objects if item.type.name == 'Texture2D']
        texture.image.save(output / ('extra_' + suffix + '.png'))


def cards(stories, translations, episodes, catalog, love=None):
    # A later shelf reissue may reference the original asset but have no translation.
    by_asset = {}
    for story in stories:
        key = story['id']
        priority = (not key.startswith('st-shelf-'), key in episodes, key in translations,
                    not key.endswith('-limited'))
        for ref in story['advAssetIds']:
            if ref not in by_asset or priority > by_asset[ref][0]:
                by_asset[ref] = (priority, story)
    for entry in catalog:
        script = entry['id']
        if activity := entry.get('activity'):
            # These short scenes have no numbered Story episode. The title
            # already distinguishes the character and the place or take.
            yield script, dict(category=activity['kind'], title=entry['title'], episode=None,
                               section='', description='', zh={})
            continue
        asset = script.removeprefix('adv_')
        row = by_asset.get(asset, by_asset.get(asset.removesuffix('_short')))
        story = row[1] if row else {}
        key = story.get('id')
        zh = translations.get(key, {})
        number = episodes.get(key)
        if number is None and entry.get('references'):
            number = entry['references'][0].get('episode')
        if number is None and entry['category'] in ('card', 'bond', 'event', 'group'):
            match = re.fullmatch(r'(?:event_\d{4}|(?:bond|card|group)_[a-z0-9]+)_\d+_(\d+)(?:_\d+)?', asset)
            if match:
                number = int(match[1])
        info = dict(category=entry['category'], episode=number,
                    title=story.get('name') or entry.get('originalTitle', ''),
                    section=story.get('sectionName', ''), description=story.get('description', ''),
                    zh={k: zh[k] for k in ('name', 'sectionName', 'description') if zh.get(k)})
        if love and key in love:
            info.update(love[key])
        yield script, info


def love_cast(master, endings=None):
    # Resolve the event's main character even if other speakers have more lines.
    costumes = {c['id']: c['sdAssetId'] for c in read(master / 'Costume.json')}
    by_event = {}
    for action in read(master / 'LoveHomeAction.json'):
        asset = costumes.get(action['costumeId'])
        if asset:
            by_event.setdefault(action['loveId'], set()).add(asset)
    # A character can have different names and label colors in different events.
    colors = {}
    for character in read(master / 'Character.json'):
        for info in character.get('loveInfos', []):
            if re.fullmatch(r'[a-fA-F0-9]{6}', info.get('colorCode', '')):
                colors.setdefault(info['loveId'], {})[info['name']] = '#' + info['colorCode']
    themes = {item['loveId']: dict(ink='#' + item['advMainColor'], notice='#' + item['noticeColor'])
              for item in read(master / 'LoveColor.json')}
    cast = {}
    for episode in read(master / 'LoveStoryEpisode.json'):
        event = episode['loveId']
        info = dict(outfits=sorted(by_event.get(event, set())),
                    loveColors=dict(actors=colors.get(event, {}), **themes.get(event, {})),
                    extra=event == 'love-extra-25-0426')
        if endings and (rules := endings.get(episode.get('id'))):
            info['endings'] = rules
        cast[episode['storyId']] = info
    return cast


def export_titles(master, translations, data, output, endings=None):
    episodes = {}
    groups = read(master / 'EventStory.json') + read(master / 'ExtraStory.json')
    for part in read(master / 'StoryPart.json'):
        groups.extend(part['chapters'])
    for group in groups:
        for episode in group['episodes']:
            episodes.setdefault(episode['storyId'], episode['episode'])
    catalog = read(data / 'catalog.json')['stories']
    folder = output / 'intro'
    folder.mkdir(exist_ok=True, parents=True)
    count = 0
    for key, info in cards(read(master / 'Story.json'), read(translations) if translations else {}, episodes, catalog, love_cast(master, endings)):
        if not re.fullmatch(r'adv_[\w-]+', key):
            raise ValueError('Unexpected script ID')
        save(folder / (key + '.json'), info)
        count += 1
    print(f'Replay: {count} story title cards', flush=True)


if __name__ == '__main__':
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('apk', type=Path)
    parser.add_argument('--master', type=Path, required=True)
    parser.add_argument('--translations', type=Path,
                        default=Path('../Idoly-localify-translations/master/zh-Hans/Story.json'))
    parser.add_argument('--data', type=Path, default=Path('public/data'))
    parser.add_argument('--manifest', type=Path, default=Path('.local/OctoManifest.json'))
    parser.add_argument('--media', type=Path, default=Path('.local/media'))
    parser.add_argument('--output', type=Path, default=Path('.local/replay/ui'))
    args = parser.parse_args()
    export_art(args.apk, args.output)
    export_extra(read(args.manifest), args.media, args.output)
    export_titles(args.master, args.translations, args.data, args.output)

