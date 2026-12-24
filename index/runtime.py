"""Docker updater: GitHub text/MasterDB -> Octo media -> snapshot -> R2."""
import argparse
from concurrent.futures import ThreadPoolExecutor
import fcntl
import hashlib
import json
import os
from pathlib import Path
import re
import shutil
import subprocess
import sys
import time

from . import replay_kit, replay_pipeline
from .voice_snapshot import SCHEMA as BANK_SCHEMA, add_bank, prepare_bank, setup_headers
from .build import ROOT, build, load, save
from .game_archive import prepare_archives
from .master_source import fetch_master, REPO_PATTERN
from .media import materialize
from .message_index import add_phone_durations
from .music_index import music_index
from .octo_source import update_manifest
from .progress import AssetProgress
from .publish import connect, digest, read_current, publish, Progress, public_media_base, snapshot_plan
from .public_text import original_csv
from .downloads import download_bytes


def sync_repo(root,name,repository,branch,token):
    if not REPO_PATTERN.fullmatch(repository) or not re.fullmatch(r'[\w./-]+',branch) or branch.startswith('-'):
        raise ValueError('Invalid source repository or branch')
    root.mkdir(parents=True,exist_ok=True)
    target=root/name
    # The token is only an environment value read by askpass; never in argv,
    # remote URL, git config, publication provenance or Docker image layers.
    askpass=root/'askpass.sh'
    askpass.write_text('#!/bin/sh\ncase "$1" in *Username*) printf "%s" "x-access-token";; *) printf "%s" "$IDOLY_GITHUB_TOKEN";; esac\n')
    askpass.chmod(0o700)
    env={**os.environ,'GIT_TERMINAL_PROMPT':'0','GIT_ASKPASS':str(askpass.resolve()),'IDOLY_GITHUB_TOKEN':token}
    def git(args):
        result=subprocess.run(['git',*args],env=env,text=True,stdout=subprocess.PIPE,stderr=subprocess.PIPE)
        if result.returncode:
            raise RuntimeError(f'Git sync failed for {name}; check repository access and branch')
        return result.stdout.strip()
    if not (target/'.git').exists():
        if target.exists(): raise ValueError('Repository destination already contains other files')
        pending=root/(name+'.clone-pending')
        if pending.exists():shutil.rmtree(pending)
        git(['clone','--filter=blob:none','--branch',branch,'https://github.com/'+repository+'.git',str(pending)])
        pending.replace(target)
    else:
        if git(['-C',str(target),'status','--porcelain']):
            raise ValueError('Updater source checkout has local changes: '+name)
        expected='https://github.com/'+repository+'.git'
        if git(['-C',str(target),'remote','get-url','origin'])!=expected:
            raise ValueError('Updater source repository differs from configuration: '+name)
        git(['-C',str(target),'fetch','origin',branch])
        git(['-C',str(target),'checkout','--detach','FETCH_HEAD'])
    return target,git(['-C',str(target),'rev-parse','HEAD'])


def fixed_images():
    # The release identity and the snapshot must include the same files even
    # when a developer checkout also has downloaded art or generated avatars.
    source = ROOT / 'public/images'
    for pattern in ('background/ip-pattern.png', 'card-filters/*.png', 'photos/photo_frame_5.png', 'message-ui/*.png'):
        for image in sorted(source.glob(pattern)):
            if image.is_symlink() or not image.is_file() or not image.resolve().is_relative_to(source.resolve()):
                raise ValueError('Unexpected UI symlink')
            yield image


def seed_images(web, cache):
    for image in fixed_images():
        target = web / image.relative_to(ROOT / 'public')
        target.parent.mkdir(parents=True, exist_ok=True)
        shutil.copyfile(image, target)
    cache.mkdir(parents=True, exist_ok=True)
    portraits=load(ROOT/'deploy/docker/character-portraits.json')
    save(web/'data/character-portraits.json',portraits)
    for record in portraits.values():
        for image in record['images']:
            path=web/image['url'].lstrip('/')
            expected = image['sha256']
            if not re.fullmatch('[a-f0-9]{64}', expected) or not path.resolve().is_relative_to(web.resolve()):
                raise ValueError('Invalid portrait mapping')
            saved = cache / expected
            source_path = ROOT / 'public' / image['url'].lstrip('/')
            known = next((p for p in (saved, source_path)
                          if p.is_file() and not p.is_symlink() and digest(p) == expected), None)
            if known:
                link_file(known, path)
                continue
            url=image['source']
            if not url.startswith('https://idolypride.jp/'):
                raise ValueError('Unexpected portrait source')
            content=download_bytes(url,'Official portrait '+path.name)
            if hashlib.sha256(content).hexdigest()!=image['sha256']:
                raise ValueError('Official portrait changed; review its source mapping before publication')
            temp = saved.with_suffix('.tmp')
            temp.write_bytes(content)
            temp.replace(saved)
            link_file(saved, path)


def link_file(source,dest):
    dest.parent.mkdir(parents=True,exist_ok=True)
    if dest.exists():dest.unlink()
    try:os.link(source,dest)
    except OSError:shutil.copyfile(source,dest)


def materialize_snapshot(root,stage,manifest,workers):
    from PIL import Image
    web=stage/'web';plan=load(web/'data/media-plan.json')
    assets={item['name']:item for item in manifest['assetBundleList'] if item.get('state')!=4}
    catalog=load(web/'data/catalog.json')
    ui_assets=load(ROOT/'deploy/docker/image-assets.json')
    for char in catalog['characters']:
        ui_assets[f'images/characters/chibi/{char["id"]}.png']='img_chr_icon_'+char['id']
        portrait=next((name for name in ('img_chr_adv_'+char['id']+'-00','img_message_icon_'+char['id']) if name in assets),None)
        if portrait:
            ui_assets[f'images/characters/{char["id"]}.png']=portrait
            char['image']='/images/characters/'+char['id']+'.png'
    for path,name in ui_assets.items():
        if name in assets:
            plan['assets'][name]=assets[name]
            if name not in plan['images']:plan['images'].append(name)
        elif not (web/path).is_file():
            raise ValueError('No source for UI artwork: '+path)
    # Dialogue stays in the original bank. Only standalone music and
    # non-voice assets pass through the legacy media decoder.
    voices = {}
    phone_durations = {}
    refs = {}
    for name,bank in plan['voices'].items():voices.setdefault(bank,[]).append(name)
    jobs=[('image',name,[name]) for name in plan['images']]
    jobs += [('voice',names[0],names) for names in voices.values()]
    jobs += [('video',name,[name]) for name in plan['videos']]
    with Progress('Assets: website media',len(jobs),mode='download') as progress:
        def process(job):
            kind,name,names=job
            try:
                bank=plan['voices'][name] if kind=='voice' else plan['videos'][name] if kind=='video' else plan.get('imageSources',{}).get(name,name)
                cache = root / 'cache/media'
                directory = cache / plan['assets'][bank]['md5']
                if kind == 'voice' and bank.startswith('sud_vo_'):
                    reused = (directory / 'voice-ranges.json').is_file()
                    source, cues = prepare_bank(plan, cache, bank, names, progress.transfer)
                    progress.finish('cached' if reused else 'completed')
                    return source, cues
                extension = {'image': '.webp', 'voice': '.flac', 'video': '.mp4'}[kind]
                reused = all((directory / (item + extension)).is_file() for item in names)
                first = materialize(kind, name, plan=plan, cache_root=cache,
                                    voice_names=names if kind == 'voice' else None,
                                    on_download=progress.transfer)
                for item in names:
                    file = first.parent / (item + extension)
                    if not file.is_file():
                        raise ValueError('Referenced media was not decoded: ' + item)
                    link_file(file, stage / 'media' / kind / file.name)
                progress.finish('cached' if reused else 'completed')
            except Exception:progress.finish('failed');raise
        with ThreadPoolExecutor(max_workers=workers) as pool:
            for result in pool.map(process, jobs):
                if result:
                    add_bank(stage, *result, refs, phone_durations, link_file)
    if refs:
        setup_headers(root / 'cache/media', web)
        save(stage / 'voice-index.json', refs)
    add_phone_durations(web/'data',phone_durations)
    for relative,name in ui_assets.items():
        file=stage/'media/image'/(name+'.webp')
        if not file.exists():continue
        target=web/relative;target.parent.mkdir(parents=True,exist_ok=True)
        with Image.open(file) as image:image.save(target,'PNG')
    save(web/'data/catalog.json',catalog)
    # Internal CDN names/URLs remain in the updater runtime, not in the public web snapshot.
    save(stage/'media-plan.json',plan)
    (web/'data/media-plan.json').unlink()


def add_music_snapshot(stage,master,translations,manifest):
    translated=translations/'master/zh-Hans/Music.json'
    catalog,music=music_index(manifest,load(master/'Music.json'),load(translated) if translated.exists() else {})
    if not catalog['tracks']:
        raise ValueError('No matched game music; check Music.json and Octo manifest')
    web=stage/'web'
    plan=load(web/'data/media-plan.json')
    plan['assets'].update(music['assets'])
    plan['voices'].update(music['voices'])
    plan['images']=sorted(set(plan['images'])|set(music['images']))
    save(web/'data/media-plan.json',plan)
    save(web/'data/music.json',catalog)
    print(f"Updater: music | {len(catalog['tracks'])} songs with covers | FLAC 8", flush=True)


def build_snapshot(root,stage,master,toolkit,source,translations,manifest,workers=2,with_media=True,*,replay=None):
    web=stage/'web';web.mkdir(parents=True,exist_ok=True)
    seed_images(web, root / 'cache/portraits')
    subprocess.run([sys.executable,str(ROOT/'scripts/build-idoly-data.py'),
        '--master',str(master),'--toolkit',str(toolkit),'--source',str(source),
        '--translations',str(translations),'--output',str(web/'data'),
        '--report',str(stage/'data-validation.json'),'--original-only','--quiet'],check=True)
    validation = load(stage/'data-validation.json')
    if validation['warnings']:
        raise ValueError(f"Translated script validation failed ({len(validation['warnings'])} warnings). "
                         "Inspect data-validation.json before publication")
    if validation.get('mismatches'):
        print(f"Updater: {len(validation['mismatches'])} translation mismatches | see data-validation.json", flush=True)
    stats = build(master,toolkit,source,translations,web/'data',report=stage/'index-report.json',history_cache=None)
    print(f"Updater: story index | {stats['stories']} stories in {stats['groups']} groups, "
          f"{stats['images']} images, {stats.get('voiceLines', 0)} voiced lines", flush=True)
    add_music_snapshot(stage,master,translations,manifest)
    if with_media:
        if replay:
            replay_pipeline.prepare(root, stage, master, toolkit / 'cache/OctoManifest.json',
                                    manifest, workers, **replay)
        materialize_snapshot(root, stage, manifest, workers)
    catalog=load(web/'data/catalog.json')
    for story in catalog['stories']:
        relative=Path(story['path'])
        original=source/'CSV'/relative
        target=stage/'story'/relative;target.parent.mkdir(parents=True,exist_ok=True)
        target.write_bytes(original_csv(original.read_bytes().decode('utf-8-sig')).encode())
        chapter_path=web/'catalog/chapters'/(story['id']+'.json')
        chapter=load(chapter_path);chapter['label']='原文';save(chapter_path,chapter)
        link_file(source/'Resource'/(story['id']+'.txt'),stage/'adv'/(story['id']+'.txt'))
    manifest_json=load(web/'catalog/manifest.json')
    manifest_json['base_path']='/catalog/releases/'+stage.name
    save(web/'catalog/manifest.json',manifest_json)
    save(stage/'resource-manifest.json',manifest)
    return catalog


def fingerprint(inputs):
    recipe=hashlib.sha256()
    for folder in ('index','vendor/hoshimi','deploy/docker'):
        for path in sorted((ROOT/folder).rglob('*')):
            if path.is_file() and path.suffix in ('.py','.json') and '.local.' not in path.name:
                recipe.update(path.relative_to(ROOT).as_posix().encode());recipe.update(path.read_bytes())
    recipe.update((ROOT/'scripts/build-idoly-data.py').read_bytes())
    # Intentional fixed UI artwork updates also trigger a release.
    for path in fixed_images():
        recipe.update(path.relative_to(ROOT).as_posix().encode())
        recipe.update(path.read_bytes())
    return hashlib.sha256(json.dumps([inputs,recipe.hexdigest()],sort_keys=True).encode()).hexdigest()


def cleanup_local_releases(root,current):
    """Keep the published baseline and its predecessor; never touch shared caches."""
    releases=root/'releases'
    valid_name=lambda name:isinstance(name,str) and re.fullmatch(r'idoly-r\d+-[a-f0-9]{16}',name)
    try:
        if releases.is_symlink() or not valid_name(current):
            raise ValueError('Unsafe releases directory or current release')
        active=releases/current
        if active.is_symlink() or (active/'complete.json').is_symlink():
            raise ValueError('Published baseline is a symlink')
        metadata=load(active/'complete.json')
        if not isinstance(metadata,dict) or 'base_release' not in metadata:
            raise ValueError('Published baseline metadata is missing')
        previous=metadata['base_release']
        if previous is not None and not valid_name(previous):
            raise ValueError('Invalid previous release')
        retained={current,previous}
        obsolete=sorted(path for path in releases.iterdir()
                        if valid_name(path.name) and path.name not in retained
                        and not path.is_symlink() and path.is_dir() and not path.is_mount())
    except (OSError,ValueError) as error:
        print(f'Updater: local release cleanup deferred ({type(error).__name__})',flush=True)
        return
    if not obsolete:return
    removed=failed=0
    with AssetProgress('Updater: local release cleanup', len(obsolete)) as progress:
        for path in progress.track(obsolete):
            try:
                shutil.rmtree(path)
                removed += 1
            except OSError as error:
                failed += 1
                print(f'Updater: local release cleanup deferred for {path.name} ({type(error).__name__})', flush=True)
        progress.summary = f'removed={removed} deferred={failed}'


def run_once(root,env=os.environ,prepare_only=False):
    root.mkdir(parents=True,exist_ok=True)
    token=env.get('IDOLY_GITHUB_TOKEN','')
    public_base=public_media_base(env.get('IDOLY_R2_PUBLIC_BASE_URL',''))
    s3,bucket,prefix=connect(env) if not prepare_only else (None,None,None)
    remote,etag=read_current(s3,bucket,prefix) if s3 else (None,None)
    previous=root/'releases'/remote['release'] if remote else None
    if previous and not (previous/'complete.json').is_file():
        raise ValueError('Remote release exists but local updater baseline is missing; restore its runtime volume or use a fresh R2 prefix')
    kit = Path(env.get('IDOLY_REPLAY_INPUTS') or root / 'replay-inputs')
    kit_id = replay_kit.verify(kit)
    print('Updater: syncing text repositories',flush=True)
    source,source_commit=sync_repo(root/'repos','source',env.get('IDOLY_SOURCE_REPO','DreamGallery/Hoshimi-Adv'),env.get('IDOLY_SOURCE_BRANCH','main'),token)
    translations,translation_commit=sync_repo(root/'repos','translations',env.get('IDOLY_TRANSLATION_REPO','DreamGallery/Idoly-localify-translations'),env.get('IDOLY_TRANSLATION_BRANCH','main'),token)
    print('Updater: checking GitHub MasterDB snapshot',flush=True)
    master,master_info=fetch_master(root/'master',env.get('IDOLY_MASTER_REPO','MalitsPlus/ipr-master-diff'),token,env.get('IDOLY_MASTER_REF','main'))
    toolkit=root/'toolkit';(toolkit/'src').mkdir(parents=True,exist_ok=True)
    shutil.copyfile(ROOT/'vendor/hoshimi/src/adv_csv.py',toolkit/'src/adv_csv.py')
    print('Updater: checking Octo resource manifest',flush=True)
    manifest=update_manifest(toolkit/'cache/OctoManifest.json',env)
    inputs={'replay_kit':kit_id,'voice_banks':BANK_SCHEMA,'source':source_commit,'translations':translation_commit,'master':master_info,'octo':digest(toolkit/'cache/OctoManifest.json'),
            'public_media_base':public_base,'r2_prefix':env.get('IDOLY_R2_PREFIX','idoly-v1'),'text_policy':'original-only'}
    identity=fingerprint(inputs)
    if previous and load(previous/'complete.json')['fingerprint']==identity:
        print('Updater: inputs unchanged; retaining current release',flush=True)
        cleanup_local_releases(root,previous.name)
        return
    release=f'idoly-r{manifest["revision"]}-{identity[:16]}'
    stage=root/'releases'/release
    workers=max(1,min(8,int(env.get('IDOLY_DOWNLOAD_WORKERS','2'))))
    marker = stage / 'complete.json'
    base = remote['release'] if remote else None
    if stage.is_symlink() or marker.is_symlink():
        raise ValueError('Unsafe local release path')
    ready = load(marker) if marker.exists() else None
    if marker.exists() and (not isinstance(ready, dict) or ready.get('fingerprint') != identity):
        raise ValueError('Local release fingerprint does not match its inputs')
    if ready is None:
        if stage.exists():shutil.rmtree(stage)
        stage.mkdir(parents=True)
        print('Updater: generating index and materializing referenced website media',flush=True)
        build_snapshot(root,stage,master,toolkit,source,translations,manifest,workers,
                       replay=dict(inputs=kit, kit_id=kit_id, master_info=master_info, previous=previous))
    if prepare_only:
        # Without R2 we cannot know which game snapshot to diff. Validate all
        # browser files now, but let the publishing run bind the real baseline.
        if ready is None or not (stage / 'file-map.json').is_file():
            snapshot_plan(stage, public_base=public_base, prefix=inputs['r2_prefix'])
        if ready is None:
            save(marker, {'fingerprint': identity, 'inputs': inputs, 'offline': True, 'base_release': None})
        print('Updater: local website snapshot prepared; no R2 upload: '+release,flush=True)
        return
    if ready is None or ready.get('offline') is True:
        print('Updater: preparing full-game increment',flush=True)
        versions=prepare_archives(root,stage,manifest,previous,workers)
        save(marker, {'fingerprint':identity,'inputs':inputs,'base_release':base})
    else:
        if ready.get('base_release') != base:
            raise ValueError('Prepared release baseline no longer matches remote current')
        versions=load(stage/'resource-versions.json')
    publish(s3,bucket,prefix,stage,versions,etag,root/'downloads',max(1,min(8,int(env.get('IDOLY_UPLOAD_WORKERS','4')))),public_base=public_base)
    save(root/'last-success.json',{'release':release,'fingerprint':identity,'at':int(time.time())})
    cleanup_local_releases(root,release)
    # Delete only archives previously recorded by this updater, after publication.
    retained={v['filename'] for v in versions['versions']}
    for old in (remote or {}).get('versions',{}).get('versions',[]):
        name=old.get('filename','')
        if name in retained or not re.fullmatch(r'idoly-resources-r\d+-[a-f0-9]{12}\.tar\.gz',name):continue
        try:
            s3.delete_object(Bucket=bucket,Key=prefix+'/downloads/'+name)
            (root/'downloads'/name).unlink(missing_ok=True)
        except Exception:print('R2: old archive cleanup deferred',flush=True)


def main():
    parser=argparse.ArgumentParser(description=__doc__)
    parser.add_argument('--root',type=Path,default=Path(os.getenv('IDOLY_RUNTIME_ROOT','/runtime')))
    parser.add_argument('--once',action='store_true')
    parser.add_argument('--prepare-only',action='store_true',help='Prepare website files locally, without accessing R2 or changing the game archive baseline')
    args=parser.parse_args();args.root.mkdir(parents=True,exist_ok=True)
    interval=max(60,int(os.getenv('IDOLY_UPDATE_INTERVAL','21600')))
    with (args.root/'update.lock').open('a') as lock:
        fcntl.flock(lock,fcntl.LOCK_EX|fcntl.LOCK_NB)
        while True:
            print('Updater: update started '+time.strftime('%Y-%m-%dT%H:%M:%SZ',time.gmtime()),flush=True)
            try:run_once(args.root,prepare_only=args.prepare_only);delay=interval
            except Exception as error:
                # Exception types/messages from our checks are safe. SDK request
                # dumps and signed URLs must not enter persistent Docker logs.
                message=str(error) if isinstance(error,(ValueError,RuntimeError)) else type(error).__name__
                if hasattr(error,'response') and isinstance(error.response,dict):
                    message+=' '+str(error.response.get('Error',{}).get('Code',''))
                print('Updater: update failed; published snapshot unchanged: '+message,flush=True)
                if args.once or args.prepare_only:raise SystemExit(1)
                delay=min(interval,900)
            if args.once or args.prepare_only:return
            print(f'Updater: next check in {delay} seconds',flush=True);time.sleep(delay)


if __name__=='__main__':main()
