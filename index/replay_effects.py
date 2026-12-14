"""Unpack local ADV effects for FxProject and collect the original ProFlare atlas."""
import argparse
import hashlib
import json
from pathlib import Path
import re
import subprocess
import os
import shutil
import tempfile
from index.local_resources import check
from index.octo_source import decrypt_bundle
from index.unity import load_bundle


def write_json(name, obj):
    name.write_text(json.dumps(obj, allow_nan=False, separators=(',', ':'), ensure_ascii=False), encoding='utf8')


def material(obj, texture_files):
    m = obj.read()
    textures = []
    for key, slot in m.m_SavedProperties.m_TexEnvs:
        if slot.m_Texture.path_id and key in ('_BaseMap', '_CrunchTex', '_DistortionTex'):
            textures.append(dict(key=key, png=texture_files[slot.m_Texture.path_id],
                                 scale=vars_xy(slot.m_Scale), offset=vars_xy(slot.m_Offset)))
    values = dict(m.m_SavedProperties.m_Floats)
    settings = {key[1:]:values.get(key, default) for key, default in (
        ('_SrcBlend',5), ('_DstBlend',10), ('_ZTest',4), ('_ZWrite',0), ('_Cull',2),
        ('_ColorMask',15), ('_WorldNormalPower',1), ('_DistortionPower',1),
        ('_OffsetUnits',0), ('_OffsetFactor',0))}
    cols = dict(m.m_SavedProperties.m_Colors)
    shader = str(m.m_Name)
    diffuse = cols.get('_BaseColor' if shader == 'ParticlesUnlit' else '_Color')
    crunch = cols.get('_CrunchParams')
    flags = set(m.m_ValidKeywords or [])
    return dict(name=shader, textures=textures, queue=m.m_CustomRenderQueue,
                tint=rgba(diffuse), crunch=rgba(crunch), premul='_MULTIPLY_ALPHA' in flags,
                fetchAlpha='_FETCH_ALPHA_ONLY' in flags, hasCrunch='_CRUNCH' in flags,
                distort='_DISTORTION' in flags, custom=bool(flags & {'_DISTORTION','_CRUNCH','_UV_SCROLL'}),
                normal=-1 if '_WORLD_NORMAL_INVERSE' in flags else int('_WORLD_NORMAL' in flags), **settings)


def vars_xy(v):
    return dict(x=v.x, y=v.y)


def rgba(v):
    return {k:getattr(v,k) for k in 'rgba'} if v is not None else dict(r=1,g=1,b=1,a=1)


def references(stories):
    effects, flares = set(), set()
    for path in stories.glob('*.json'):
        text = json.loads(path.read_bytes())['script']
        for typ, ref in re.findall(r'^\[(effect|proflare) (?:effect|flare)=([^\s\]]+)', text, re.M):
            (effects if typ=='effect' else flares).add(ref.split('::')[0].lower())
    return effects, flares


def export_flares(flares, ready, read):
    atlas = load_bundle(read('eff_flare_atlas_element_00'))
    atlas_meta = next(o.read_typetree() for o in atlas.objects if o.type.name=='MonoBehaviour')
    texture = next(o.read() for o in atlas.objects if o.path_id == atlas_meta['texture']['m_PathID'])
    texture.image.save(ready/'proflare.png')
    index = {}
    for key in sorted(flares):
        bundle = load_bundle(read(key))
        flare = next(o.read_typetree() for o in bundle.objects if o.type.name=='MonoBehaviour')
        for item in flare['Elements']:
            source = atlas_meta['elementsList'][item['elementTextureID']]
            if item['SpriteName'] != source['name']:
                raise ValueError('Bad atlas ref '+key)
            item['uv'] = source['UV']
            for prop in 'flare','flareAtlas','Editing':
                item.pop(prop,None)
        index[key] = {k:v for k,v in flare.items() if k in (
            'GlobalScale','GlobalBrightness','GlobalTintColor','useMaxDistance','useDistanceScale',
            'useDistanceFade','GlobalMaxDistance','UseAngleLimit','maxAngle','UseAngleScale',
            'UseAngleBrightness','UseAngleCurve','AngleCurve','OffScreenFadeDist','useDynamicEdgeBoost',
            'DynamicEdgeBoost','DynamicEdgeBrightness','DynamicEdgeRange','Elements')}
    write_json(ready/'proflare.json',index)


def prepare(stories, manifest, media, out, destination, project, unity, editor_sources=None, prepare_only=False):
    raw = out / 'raw'
    tex = out / 'texture'
    ready = out / 'export'
    for d in raw, tex, ready:
        d.mkdir(exist_ok=True, parents=True)
    bundles = {b['name']:b for b in json.loads(manifest.read_bytes())['assetBundleList'] if b.get('state') != 4}
    def read(key):
        if not re.fullmatch('eff_[a-z0-9_-]+', key):
            raise ValueError('Invalid key '+key)
        entry = bundles[key]
        path = media / entry['md5'] / 'source.bundle'
        if not check(path, entry):
            raise ValueError('Missing asset '+key)
        return decrypt_bundle(path.read_bytes(), key)

    effects, flares = references(stories)
    destination.mkdir(exist_ok=True, parents=True)
    editor = out / 'FxProject'
    scripts = Path(editor_sources) if editor_sources else project / 'Assets' / 'Editor'
    editor_files = [
        (scripts / 'ReplayEffectBuild.cs', 'Assets/Editor/ReplayEffectBuild.cs'),
        (scripts / 'AdvParticle.shader', 'Assets/AdvParticle.shader'),
        (project / 'ProjectSettings/ProjectVersion.txt', 'ProjectSettings/ProjectVersion.txt'),
    ]
    signature = hashlib.sha256(Path(__file__).read_bytes())
    for src, rel in editor_files:
        target = editor / rel
        target.parent.mkdir(exist_ok=True, parents=True)
        signature.update(src.read_bytes())
        if not target.exists() or target.read_bytes() != src.read_bytes():
            shutil.copyfile(src, target)
    packages = editor / 'Packages'
    packages.mkdir(exist_ok=True)
    write_json(packages/'manifest.json', {'dependencies':{'com.unity.modules.'+n:'1.0.0' for n in (
        'particlesystem','assetbundle','jsonserialize','imageconversion')}})
    cache_path = out / 'effects-cache.json'
    cache = json.loads(cache_path.read_bytes()) if cache_path.exists() else {}
    signature = signature.hexdigest()
    def marker(key):
        return signature + ':' + bundles[key]['md5']
    def cached(key):
        dest = destination / (key+'.bundle')
        if key not in cache or not dest.is_file():
            return False
        return cache[key] == [marker(key), hashlib.sha256(dest.read_bytes()).hexdigest()]
    pending = {key for key in effects if not cached(key)}
    counts = dict(systems=0, materials=0, textures=0)
    for key in sorted(pending):
        data = read(key)
        (raw/key).write_bytes(data)
        objects = list(load_bundle(data).objects)
        files = {}
        for obj in objects:
            if obj.type.name != 'Texture2D':
                continue
            tx = obj.read()
            if tx.m_ColorSpace != 1 or tx.m_TextureSettings.m_WrapU or tx.m_TextureSettings.m_WrapV:
                raise ValueError('Unexpected particle texture settings '+key)
            image = tx.image.convert('RGBA')
            png = hashlib.sha256(image.tobytes()+str(image.size).encode('ascii')).hexdigest()[:32]+'.png'
            files[obj.path_id] = png
            if not (tex/png).is_file():
                image.save(tex/png)
        mats = [material(o, files) for o in objects if o.type.name=='Material']
        if len(set(m['name'] for m in mats)) != len(mats):
            raise ValueError('Non-unique material '+key)
        n = sum(o.type.name=='ParticleSystem' for o in objects)
        write_json(raw/(key+'.json'), dict(materials=mats,systems=n))
        counts['materials'] += len(mats)
        counts['systems'] += n
        counts['textures'] += len(files)
    write_json(raw/'sources.json',dict(names=sorted(pending)))

    export_flares(flares, ready, read)
    print('Rebuilt',len(pending),'cached',len(effects)-len(pending),counts,flush=True)
    if prepare_only:
        return
    if pending:
        # Mono enumerates every inherited variable during Bee compilation. A
        # native texture decoder can add non-UTF-8 values to that environment.
        keep = ('HOME', 'TMPDIR', 'USER', 'LOGNAME', 'PATH', 'SHELL', 'SystemRoot', 'TEMP', 'TMP',
                'LOCALAPPDATA', 'APPDATA', 'ProgramFiles', 'USERPROFILE', 'XDG_RUNTIME_DIR', 'DISPLAY')
        env = {k:os.environ[k] for k in keep if k in os.environ}
        env.update(LANG='en_US.UTF-8', LC_ALL='en_US.UTF-8')
        subprocess.run([str(unity.resolve()), '-batchmode','-nographics','-quit','-buildTarget','WebGL',
                        '-projectPath',str(editor.resolve()),'-executeMethod','ReplayEffectBuild.Run',
                        '-logFile',str((out/'build.log').resolve())], cwd=out.resolve(), env=env, check=True)
    for key in sorted(pending):
        package = ready / (key+'.bundle')
        with package.open('rb') as stream:
            if stream.read(8) != b'UnityFS'+bytes([0]):
                raise ValueError('Bad bundle '+str(package))
    with tempfile.TemporaryDirectory(dir=out) as d:
        staging = Path(d)
        for filename in [k+'.bundle' for k in sorted(pending)] + ['proflare.json','proflare.png']:
            result = destination/filename
            src = ready/filename
            if src != result and (not result.exists() or result.read_bytes()!=src.read_bytes()):
                stage = staging/filename
                shutil.copyfile(src, stage)
                stage.replace(result)
        for key in pending:
            cache[key] = [marker(key),hashlib.sha256((destination/(key+'.bundle')).read_bytes()).hexdigest()]
        temp_index = staging/'cache.json'
        write_json(temp_index,cache)
        temp_index.replace(cache_path)
    print('Flares',len(index),'elements',sum(len(f['Elements']) for f in index.values()),texture.image.size)


if __name__ == '__main__':
    parser = argparse.ArgumentParser()
    parser.add_argument('--stories',type=Path,default=Path('public/data/stories'))
    parser.add_argument('--manifest',type=Path,default=Path('.local/OctoManifest.json'))
    parser.add_argument('--media',type=Path,default=Path('.local/media'))
    parser.add_argument('--out',type=Path,required=True,help='Dedicated ignored Unity scratch directory')
    parser.add_argument('--destination',type=Path,required=True)
    parser.add_argument('--project',type=Path,default=Path('unity/Replay'))
    parser.add_argument('--unity',type=Path,required=True)
    parser.add_argument('--editor-sources',type=Path)
    parser.add_argument('--prepare-only',action='store_true')
    options = parser.parse_args()
    if options.out.resolve() == options.destination.resolve() or options.out.resolve() == options.project.resolve():
        parser.error('Use a dedicated scratch directory')
    prepare(**vars(options))
