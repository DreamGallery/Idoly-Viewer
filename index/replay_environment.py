"""Collect scene lighting, post effects and reflection maps from local bundles."""
import argparse
import json
from pathlib import Path
import re

from UnityPy.enums import TextureFormat

from .progress import AssetProgress
from .octo_source import decrypt_bundle
from .replay_models import asset_name
from .unity import load_bundle


REFLECTION_MAPS = {
    'eye': 't_evm_chr-eye_cub_spclit_general-00',
    'eye-live': 't_evm_chr-eye_cub_spclit_live-00',
    'actor': 't_evm_chr-all_cub_spclit_general-00',
}
EYE_SPHERE = 't_evm_chr-ehl_sph_spclit_general-00'
PREVIEW_SCENES = ('env_dress_dressroom-00-000-noon', 'env_home_office-01-005-noon')

# The light angles stay in degrees so Unity can resolve the view-relative axes.
WHITE = [1, 1, 1, 1]
ACTOR_DEFAULTS = {
    'lightColor': WHITE, 'mainLightSpace': 0, 'mainLightAngle': [-15, 15],
    'matCapOffset': .3, 'matCapSmoothScale': 1,
    'shadeColorMultiply': WHITE, 'shadeApplyRatio': 1,
    'rimAngle': [0, 0], 'rimColor': [0, 0, 0, 1], 'rimPower': 8, 'rimAdditive': 1,
    'giScale': 1, 'additiveLightScale': 1,
    'reflectionColor': WHITE, 'eyeReflectionColor': WHITE,
}
SHADOW_DEFAULTS = {'shadowStrength': 1, 'shadowOffset': 1, 'shadowMode': 0, 'shadowAngle': [-7, 7]}
GRADE_DEFAULTS = {
    'postExposure': 0, 'contrast': 0, 'colorFilter': WHITE, 'hueShift': 0, 'temperature': 0, 'tint': 0,
    'vignetteColor': [0, 0, 0, 1], 'vignetteCenter': [.5, .5], 'vignetteIntensity': 0,
    'vignetteSmoothness': .2, 'aberration': 0, 'toneMode': 0,
}
FOG_DEFAULTS = {
    'density': 0, 'maxAmount': 1, 'color': [.5, .6, .7, 1], 'spherePosition': [0, 0, 0],
    'sphereRadius': 0, 'sphereMaxAmount': 1, 'sphereColor': [1, .9, .7, 1],
}
PROFILE_FIELDS = {
    'VLActorParameter': {name: name for name in ACTOR_DEFAULTS},
    'VLActorShadow': {'shadowStrength': 'shadowStrength', 'useOffset': 'shadowOffset',
                      'directionalType': 'shadowMode', 'lightDirectional': 'shadowAngle'},
    'ColorAdjustments': {name: name for name in ('postExposure', 'contrast', 'colorFilter', 'hueShift', 'saturation')},
    'WhiteBalance': {'temperature': 'temperature', 'tint': 'tint'},
    'Vignette': {'center': 'vignetteCenter', 'intensity': 'vignetteIntensity',
                 'smoothness': 'vignetteSmoothness', 'color': 'vignetteColor'},
    'ChromaticAberration': {'intensity': 'aberration'},
    'Tonemapping': {'mode': 'toneMode'},
    'VLDensityFogVolume': {name: name for name in FOG_DEFAULTS},
    'VLBloom': {'intensity': 'bloomIntensity', 'threshold': 'bloomThreshold', 'diffusion': 'bloomDiffusion'},
}


def flare_settings(value):
    result = {'type': value['type']}
    for key, axes in [('center', 'xy'), ('color0', 'rgba'), ('color1', 'rgba'), ('size', 'xy')]:
        result[key] = [round(value[key][k], 7) for k in axes]
    return result


def compose(profiles):
    lighting = dict(ACTOR_DEFAULTS, bloomIntensity=0, bloomThreshold=1, bloomDiffusion=0, saturation=0)
    flares = {}
    for _, weight, kind, profile in sorted(profiles, key=lambda item: item[0]):
        weight = min(1, max(0, weight))
        if not weight or not profile['active']:
            continue
        if kind == 'VLParaffin':
            # Each slot is an independent parameter. A higher-priority None
            # override (type 0) disables only the corresponding lower slot.
            for key, param in profile.items():
                if re.fullmatch(r'flare[0-9]+', key) and param['m_OverrideState']:
                    flares[key] = param['m_Value']
            continue
        for source, key in PROFILE_FIELDS[kind].items():
            param = profile.get(source)
            if not param or not param['m_OverrideState']:
                continue
            if kind == 'VLActorShadow' and 'shadowAngle' not in lighting:
                lighting.update(SHADOW_DEFAULTS)
            target = lighting.setdefault('fog', FOG_DEFAULTS.copy()) if kind == 'VLDensityFogVolume' else lighting
            old = target.get(key, GRADE_DEFAULTS.get(key))
            value = param['m_Value']
            if isinstance(old, list):
                axes = {2: 'xy', 3: 'xyz', 4: 'rgba'}[len(old)]
                target[key] = [round(a + (value[k] - a) * weight, 7) for k, a in zip(axes, old)]
            elif key in ('mainLightSpace', 'shadowMode', 'toneMode'):
                target[key] = value
            elif key == 'bloomDiffusion':
                target[key] = int(old + (value - old) * weight)
            else:
                target[key] = round(old + (value - old) * weight, 7)
    lighting['paraffin'] = [flare_settings(flares[k]) for k in sorted(flares) if flares[k]['type']]
    return lighting


def scene_profiles(env):
    # A bundle may contain unused profiles or post-processing-only volumes.
    # Follow each live volume reference instead of scanning for matching assets.
    for obj in env.objects:
        if obj.type.name != 'MonoBehaviour':
            continue
        volume = obj.read()
        if (not volume.m_Enabled or not volume.m_Script.m_PathID or volume.m_Script.read().m_Name != 'Volume'
                or not volume.isGlobal or volume.weight <= 0
                or not volume.m_GameObject.read().m_IsActive or not volume.sharedProfile.m_PathID):
            continue
        for ref in volume.sharedProfile.read().components:
            if not ref.m_PathID:
                continue
            component = ref.read()
            if not component.m_Script.m_PathID:
                continue
            kind = component.m_Script.read().m_Name
            if component.m_Enabled and (kind in PROFILE_FIELDS or kind == 'VLParaffin'):
                yield volume.priority, volume.weight, kind, ref.deref().read_typetree()


def scene_bundles(source, plan, cache):
    scenes = {p.name: p for p in source.glob('env_adv_[23]d_*') if p.is_file()}
    if plan.is_file():
        for name, asset in json.loads(plan.read_text())['assets'].items():
            if not name.startswith(('env_adv_2d_', 'env_adv_3d_')) or name in scenes:
                continue
            if not re.fullmatch('[0-9a-f]{32}', asset['md5']):
                raise ValueError('Invalid scene digest for ' + name)
            bundle = cache / asset['md5'] / 'source.bundle'
            if bundle.is_file():
                scenes[name] = bundle
    return scenes


def preview_bundles(source, manifest, cache):
    # Only ADV is covered by the normal media plan. Look up the other rooms
    # and the reflection probes in the same local bundle cache.
    names = {*PREVIEW_SCENES, *REFLECTION_MAPS.values(), EYE_SPHERE}
    bundles = {name: source / name for name in names if (source / name).is_file()}
    if manifest.is_file() and names - bundles.keys():
        for row in json.loads(manifest.read_text())['assetBundleList']:
            name = row['name']
            if name not in names or name in bundles or row.get('state') == 4:
                continue
            if not re.fullmatch('[0-9a-f]{32}', row['md5']):
                raise ValueError('Invalid preview digest for ' + name)
            path = cache / row['md5'] / 'source.bundle'
            if path.is_file():
                bundles[name] = path
    return bundles


def export_reflections(bundles, output):
    # Keep the authored HDR mip chain. Unity stores +X, -X, +Y, -Y, +Z, -Z,
    # each with its own contiguous 64x64 .. 1x1 levels, in SetPixelData order.
    face_bytes = 4 * sum((64 >> level)**2 for level in range(7))
    for target, name in REFLECTION_MAPS.items():
        bundle = bundles.get(name)
        if not bundle:
            print('Missing reflection map:', name)
            continue
        env = load_bundle(decrypt_bundle(bundle.read_bytes(), name))
        cube, = (obj.read() for obj in env.objects if obj.type.name == 'Cubemap')
        if (cube.m_Name != name or cube.m_TextureFormat != TextureFormat.RGB9e5Float
                or cube.m_ColorSpace != 0 or cube.m_ImageCount != 6 or cube.m_MipCount != 7
                or cube.m_Width != 64 or cube.m_Height != 64 or cube.m_CompleteImageSize != face_bytes):
            raise ValueError('Unexpected reflection map format: ' + name)
        data = cube.get_image_data()
        if len(data) != face_bytes * 6:
            raise ValueError('Incomplete reflection map: ' + name)
        path = output / 'models' / (target + '.bin')
        path.parent.mkdir(parents=True, exist_ok=True)
        temp = path.with_suffix('.bin.tmp')
        temp.write_bytes(data)
        temp.replace(path)

    bundle = bundles.get(EYE_SPHERE)
    if not bundle:
        print('Missing reflection map:', EYE_SPHERE)
        return
    env = load_bundle(decrypt_bundle(bundle.read_bytes(), EYE_SPHERE))
    sphere, = (obj.read() for obj in env.objects if obj.type.name == 'Texture2D')
    if (sphere.m_Name != EYE_SPHERE or sphere.m_TextureFormat != TextureFormat.ETC2_RGBA8
            or sphere.m_ColorSpace != 1 or sphere.m_LightmapFormat != 5 or sphere.m_MipCount != 10
            or sphere.m_Width != 512 or sphere.m_Height != 512):
        raise ValueError('Unexpected eye sphere format: ' + EYE_SPHERE)
    # Preserve the multiplier in alpha for the eye highlight shader's HDR decode.
    path = output / 'models' / 'eye-sphere.png'
    path.parent.mkdir(parents=True, exist_ok=True)
    temp = path.with_suffix('.png.tmp')
    sphere.image.save(temp, format='PNG')
    temp.replace(path)


def prepare(scenes, output, *, merge=False, label='scene'):
    lighting = output / 'lighting.json'
    result = json.loads(lighting.read_text()) if merge and lighting.is_file() else {}
    count = 0
    with AssetProgress(f'Replay: {label} lighting', len(scenes)) as progress:
        for name in progress.track(sorted(scenes)):
            source = scenes[name]
            env = load_bundle(decrypt_bundle(source.read_bytes(), name))
            profiles = list(scene_profiles(env))
            if any(profile['active'] for _, _, _, profile in profiles):
                result[name] = compose(profiles)
                count += 1
                if name.startswith('env_adv_2d_'):
                    # A few scenes reuse a single texture with a different time
                    # suffix (e.g. chnroom noon uses the morning texture).
                    textures = [obj.read() for obj in env.objects if obj.type.name == 'Texture2D']
                    matches = [tex for tex in textures if tex.m_Name == name] or textures
                    if len(matches) == 1:
                        tex = matches[0]
                        path = output / 'models' / (asset_name(name) + '.png')
                        path.parent.mkdir(parents=True, exist_ok=True)
                        temp = path.with_suffix('.png.tmp')
                        tex.image.save(temp, format='PNG', compress_level=3)
                        temp.replace(path)
                        result[name]['backdrop'] = True
        if not count:
            raise ValueError('No active scene volume profiles found')
        output.mkdir(parents=True, exist_ok=True)
        temp = lighting.with_suffix('.json.tmp')
        temp.write_text(json.dumps(result, separators=(',', ':'), allow_nan=False))
        temp.replace(lighting)
        progress.summary = f'{count} scenes with lighting profiles'


if __name__ == '__main__':
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('source', type=Path)
    parser.add_argument('--plan', type=Path, default=Path('public/data/media-plan.json'))
    parser.add_argument('--cache', type=Path, default=Path('.local/media'))
    parser.add_argument('--manifest', type=Path, default=Path('.local/OctoManifest.json'))
    parser.add_argument('--previews-only', action='store_true', help='Keep the existing ADV scene settings')
    parser.add_argument('--output', type=Path, default=Path('.local/replay'))
    args = parser.parse_args()
    bundles = preview_bundles(args.source, args.manifest, args.cache)
    scenes = {} if args.previews_only else scene_bundles(args.source, args.plan, args.cache)
    scenes.update({name: bundles[name] for name in PREVIEW_SCENES if name in bundles})
    prepare(scenes, args.output, merge=args.previews_only)
    export_reflections(bundles, args.output)
