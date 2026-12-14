"""Build a private local HomeTalk preview from MasterDB and an Octo manifest."""
import argparse
import json
from pathlib import Path
import re

from index.message_index import read, save, safe_id


def business_key(*parts):
    return 'bk1:' + json.dumps(parts, ensure_ascii=False, separators=(',', ':'))


def convert(talks, calls, translations, manifest, characters=()):
    profiles = {row['id']: row for row in characters}
    patterns = {(call['characterId'], call['patternId']): call for call in calls}
    if len(patterns) != len(calls):
        raise ValueError('Duplicate HomeTalk call pattern')
    output, export_map, voices = [], {}, set()
    for talk in sorted(talks, key=lambda row: (row['characterId'], row.get('order', 0), row['homeTalkId'])):
        tid = safe_id(talk['homeTalkId'])
        if tid in export_map:
            raise ValueError('Duplicate HomeTalk ID: ' + tid)
        actor, pattern = safe_id(talk['characterId']), safe_id(talk['callPatternId'])
        call = patterns.get((actor, pattern))
        if call is None or not actor.startswith('char-'):
            raise ValueError('Missing character or call pattern for ' + tid)
        key = business_key(('homeTalkId', tid))
        call_key = business_key(('characterId', actor), ('patternId', pattern))
        zh = translations.get('HomeTalk', {}).get(key, {})
        intro = translations.get('HomeTalkCallPattern', {}).get(call_key, {})
        fields = {'managerText': ['managerText', 'choiceText']}
        # Each field in a row receives the same edited value on export.
        export_map[tid] = {
            'HomeTalkCallPattern': {'key': call_key, 'fields': {
                'managerCallText': ['managerCallText'], 'characterArrivalText': ['characterArrivalText']}},
            'HomeTalk': {'key': key, 'fields': fields},
        }
        lines = []

        def append(line_id, text, translated, *, manager=False, voice='', motion='', face=''):
            if voice:
                if not safe_id(voice).startswith('sud_vo_home_'):
                    raise ValueError('Unexpected HomeTalk voice ID: ' + voice)
                voices.add(voice)
            lines.append({'id': line_id, 'manager': manager, 'text': text or '', 'zh': translated or '',
                          'voice': voice or '', 'motion': motion or '', 'face': face or ''})

        for source in (talk, zh):
            if source.get('managerText') and source.get('choiceText') and source['managerText'] != source['choiceText']:
                raise ValueError('Cannot merge distinct manager and choice text for ' + tid)
        append('managerCallText', call.get('managerCallText'), intro.get('managerCallText'), manager=True)
        profile = profiles.get(actor, {})
        append('characterArrivalText', call.get('characterArrivalText'), intro.get('characterArrivalText'),
               voice=call.get('characterArrivalVoiceAssetId'),
               motion=profile.get('talkArrivalMotionAssetId'), face=profile.get('talkArrivalAdditionMotionAssetId'))
        append('managerText', talk.get('managerText') or talk.get('choiceText'),
               zh.get('managerText') or zh.get('choiceText'), manager=True)
        for step in talk['characterTalks']:
            # A voice ID also identifies its exact nested translation field. A missing bank
            # must not discard that identity or renumber any of the later editor rows.
            voice = safe_id(step['voiceAssetId'])
            if voice in fields:
                raise ValueError('Duplicate HomeTalk line ID: ' + voice)
            field = 'characterTalks[key={"voiceAssetId":"' + voice + '"}].text'
            fields[voice] = [field]
            append(voice, step.get('text'), zh.get(field), voice=voice,
                   motion=step.get('motionAssetId'), face=step.get('additionMotionAssetId'))
        output.append({'id': tid, 'actor': actor.removeprefix('char-'), 'title': talk.get('title') or '',
                       'height': profile.get('height') or '', 'zhTitle': zh.get('title') or '', 'lines': lines})

    assets = {}
    for item in manifest['assetBundleList']:
        name = item['name']
        if name not in voices or item.get('state') == 4:
            continue
        if name in assets or not re.fullmatch('[0-9a-f]{32}', item['md5']):
            raise ValueError('Invalid or duplicate HomeTalk bank: ' + name)
        assets[name] = item
    plan = {'revision': manifest['revision'], 'urlFormat': manifest['urlFormat'],
            'images': [], 'videos': {}, 'assets': assets, 'voices': {name: name for name in assets}}
    return output, export_map, plan


def materialize_voice(name, root=Path('.local/replay')):
    from .media import materialize
    import os
    import shutil
    if not re.fullmatch(r'sud_vo_home_[a-zA-Z0-9_-]+', name):
        raise ValueError('Invalid voice name')
    plan = read(root/'plan.json')
    if name not in plan['voices']:
        raise ValueError('Missing clip')
    source = materialize('voice', name, plan=plan, voice_names=[name])
    target = root/'voice'/(name+'.flac')
    target.parent.mkdir(exist_ok=True)
    if not target.is_file():
        try:
            os.link(source, target)
        except OSError:
            shutil.copyfile(source, target)


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('--master', type=Path, required=True, help='Decoded MasterDB directory')
    parser.add_argument('--translations', type=Path, help='Optional master/zh-Hans directory')
    parser.add_argument('--manifest', type=Path, default=Path('.local/OctoManifest.json'), help='OctoManifest.json')
    parser.add_argument('--output', type=Path, required=True, help='Private local preview directory')
    args = parser.parse_args()
    names = ('HomeTalk', 'HomeTalkCallPattern')
    tables = [read(args.master / (name + '.json')) for name in names]
    zh = {name: read(args.translations / (name + '.json')) for name in names} if args.translations else {}
    profiles = args.master / 'Character.json'
    talks, export_map, plan = convert(*tables, zh, read(args.manifest), read(profiles) if profiles.exists() else ())
    save(args.output / 'talks.json', talks)
    save(args.output / 'export-map.json', export_map)
    save(args.output / 'plan.json', plan)
    lines = [line for talk in talks for line in talk['lines']]
    voices = {line['voice'] for line in lines if line['voice']}
    print(f"{len(talks)} talks, {len(lines)} lines, {len(plan['voices'])}/{len(voices)} voice banks")


if __name__ == '__main__':
    import sys
    if len(sys.argv) == 3 and sys.argv[1] == '--voice':
        materialize_voice(sys.argv[2])
    else:
        main()
