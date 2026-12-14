"""Resolve allowlisted game media into an atomic local cache, on demand."""
import argparse
import hashlib
import os
from pathlib import Path
import re
import sys

from .build import ROOT, WORK, load
from .downloads import download_file
from .audio import encode_flac
from .textures import PHONE_BACKGROUND_SUFFIX, pack_phone_background, roster_image_name, select_texture, trim_wordmark
from .unity import load_bundle


def select_voice_clips(clips, names):
    """Prefer exact Unity names, then an explicit .wav suffix used by some banks."""
    indexed = {}
    for clip in clips:
        indexed.setdefault(clip.m_Name, []).append(clip)
    selected = {}
    for name in names:
        matches = indexed.get(name) or indexed.get(name + '.wav') or []
        if len(matches) > 1:
            # Some game bundles repeat the same AudioClip object. Accept only
            # byte-identical decoded streams; different audio stays ambiguous.
            samples = [getattr(clip, 'samples', None) for clip in matches]
            if (any(not isinstance(stream, dict) or len(stream) != 1 for stream in samples)
                    or len({next(iter(stream.values())) for stream in samples}) != 1):
                raise ValueError('Ambiguous audio name in game bundle: ' + name)
        if matches:
            selected[name] = matches[0]
    return selected


def original_resource(plan, bank, cache_root, *, kind='voice', on_download=None):
    """Verify both downloaded and reused files against the current game manifest."""
    item = plan['assets'][bank]
    if not re.fullmatch('[a-f0-9]{32}', item['md5']):
        raise ValueError('Invalid media digest')
    cache = cache_root / item['md5']
    cache.mkdir(parents=True, exist_ok=True)
    bundle=cache/'source.bundle'
    if bundle.is_file():
        raw=bundle.read_bytes()
    else:
        url=plan['urlFormat']
        for k,v in {'v':item['uploadVersionId'],'type':'resources' if kind=='video' else 'assetbundle','o':item['objectName'],'g':item['generation']}.items():
            url=url.replace('{'+k+'}',str(v))
        if not url.startswith('https://') or '{' in url:raise ValueError('Invalid manifest URL')
        download_file(url,bundle,bank,size=item['size'],md5=item['md5'],on_download=on_download)
        raw=bundle.read_bytes()
    if len(raw)!=item['size'] or hashlib.md5(raw).hexdigest()!=item['md5']:
        raise ValueError('Game resource checksum mismatch')
    return bundle, raw


def materialize(kind, name, root=ROOT, *, plan=None, cache_root=None, voice_names=None, on_download=None):
    # No user-supplied URLs or paths: all downloads come from the indexed manifest.
    plan=plan if plan is not None else load(root/'public/data/media-plan.json')
    if not re.fullmatch(r'[A-Za-z0-9_.-]+',name):
        raise ValueError('Invalid asset name')
    if kind=='image' and name in plan['images']:
        bank=plan.get('imageSources',{}).get(name,name)
        roster_variant = bank != name and name == roster_image_name(bank)
        phone_background = bank.startswith('img_chr_full_') and name == bank + PHONE_BACKGROUND_SUFFIX
        if bank != name and not (roster_variant or phone_background):
            raise ValueError('Unsupported derived image')
    elif kind=='voice' and name in plan['voices']:
        bank=plan['voices'][name]
    elif kind=='video' and name in plan.get('videos',{}):
        bank=plan['videos'][name]
    else:
        raise ValueError('Asset is not referenced by this index')
    item=plan['assets'][bank]
    cache=(cache_root or root/'.local/media')/item['md5']
    if not re.fullmatch('[a-f0-9]{32}', item['md5']):
        raise ValueError('Invalid media digest')
    target=cache/(name+{'image':'.webp','video':'.mp4','voice':'.flac'}[kind])
    if target.is_file():return target
    bundle,raw=original_resource(plan,bank,cache.parent,kind=kind,on_download=on_download)
    def atomic(path, data):
        temp=path.with_name(path.name+'.'+str(os.getpid())+'.tmp');temp.write_bytes(data);temp.replace(path)
    if kind=='video':
        if b'ftyp' not in raw[:32]:raise ValueError('Invalid MP4 resource')
        atomic(target,raw)
        return target
    from .octo_source import decrypt_bundle
    decoded=decrypt_bundle(raw,bank)
    env=load_bundle(decoded)
    if kind=='image':
        picture=select_texture(env,bank).image
        from io import BytesIO
        output=BytesIO()
        if phone_background:
            pack_phone_background(picture).save(output,format='WEBP',lossless=True,exact=True)
        elif roster_variant:
            if bank.startswith('img_group_name_'):
                picture = trim_wordmark(picture)
            picture.save(output,format='WEBP',lossless=True,exact=True)
        else:
            picture.thumbnail((1600,1600))
            picture.save(output,format='WEBP',quality=88)
        atomic(target,output.getvalue())
    else:
        # Batch exports may request several clips. Interactive fallback needs only one.
        allowed=set(voice_names) if voice_names is not None else {n for n,b in plan['voices'].items() if b==bank}
        clips=[obj.read() for obj in env.objects if obj.type.name=='AudioClip']
        for output_name,clip in select_voice_clips(clips,allowed).items():
            output=cache/(output_name+'.flac')
            if output.is_file():continue
            samples=clip.samples
            if len(samples)!=1:continue
            value=next(iter(samples.values()))
            if value[:4]!=b'RIFF' or value[8:12]!=b'WAVE':raise ValueError('Invalid decoded audio')
            encode_flac(value,output)
    if not target.is_file():raise ValueError('Exact audio/image name missing from game bundle')
    return target

if __name__=='__main__':
    parser=argparse.ArgumentParser(description=__doc__)
    parser.add_argument('kind',choices=['image','voice','video']);parser.add_argument('name')
    args=parser.parse_args()
    print(materialize(args.kind,args.name, voice_names=[args.name] if args.kind == 'voice' else None))
