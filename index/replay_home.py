"""Export the HomeTalk dormitory, camera and choice button from local game assets."""
import argparse
import math
from pathlib import Path
import re
from tempfile import TemporaryDirectory
from zipfile import ZipFile
from zlib import crc32

import UnityPy

from .progress import AssetProgress
from .local_resources import check
from .message_index import read, save
from .replay_apk import read_asset
from .replay_environment import prepare
from .replay_motion import bundle, sample, unpack_curves
from .replay_scene import export


TIMES = ('noon', 'evening', 'night')
CHOICE_SPRITE = 'f58d0cfc61d8a4fb0ba6074aa9097735'


def choice_button(apk, output):
    # The 6.1.1 HomeTalkScreen references talk_selection in CommonAtlas.
    env = UnityPy.Environment()
    with ZipFile(apk) as archive:
        def load(key):
            return env.load_file(read_asset(archive, key), name=key)

        resource = load(CHOICE_SPRITE)
        sprite = resource.objects[1].read()
        ref = sprite.m_SpriteAtlas
        atlas = load(resource.externals[ref.m_FileID - 1].name)
        data = atlas.objects[ref.m_PathID].read()
        if (sprite.m_Name, data.m_Name) != ('talk_selection', 'CommonAtlas'):
            raise ValueError('Unexpected HomeTalk choice atlas')
        texture, = [v.texture for k, v in data.m_RenderDataMap if k == sprite.m_RenderDataKey]
        load(atlas.externals[texture.m_FileID - 1].name)
        image = sprite.image
        if image.size != (286, 270):
            raise ValueError('Unexpected HomeTalk choice bounds')
        output.mkdir(parents=True, exist_ok=True)
        image.save(output / 'talk_selection.png')


def camera(path):
    clip, = [o.read() for o in bundle(path).objects if o.type.name == 'AnimationClip']
    muscle = clip.m_MuscleClip
    data = muscle.m_Clip.data
    curves = unpack_curves(data.m_StreamedClip)
    constants = data.m_ConstantClip.data
    bindings = [(b.typeID, b.attribute) for b in clip.m_ClipBindingConstant.genericBindings]
    # Only rotation is animated. The lens appears on both the native camera and its driver.
    if (bindings[:4] != [(4, 2), (4, 1), (4, 3), (20, crc32(b'm_FocalLength'))]
            or len(curves) != 4 or data.m_DenseClip.m_CurveCount or len(constants) != 8
            or constants[6] != constants[7] or constants[6] <= 0):
        raise ValueError('Unsupported HomeTalk camera tracks')
    rate = clip.m_SampleRate
    count = round((muscle.m_StopTime - muscle.m_StartTime) * rate) + 1
    pitch = []
    for i in range(count):
        x, y, z, w = sample(curves, (), muscle.m_StartTime + i / rate)
        # Unity ZXY Euler order, with constant yaw and no roll on this clip.
        angle = math.degrees(math.atan2(2 * (w*y + x*z), 1 - 2 * (x*x + y*y))) % 360
        if i == 0:
            yaw = angle
        if abs(angle - yaw) > .001 or abs(w*z + x*y) > .00001:
            raise ValueError('Unexpected HomeTalk camera yaw or roll')
        pitch.append(round(math.degrees(math.asin(2 * (w*x - y*z))), 6))
    return dict(rate=rate, pitch=pitch, position=constants[:3], yaw=round(yaw, 6),
                focalLength=constants[6])


def body_scales(master, models):
    scales = {}
    for code in sorted({r['characterId'].removeprefix('char-') for r in read(master / 'HomeTalk.json')}):
        if not re.fullmatch('[a-z0-9]+', code):
            raise ValueError('Invalid HomeTalk actor')
        body = read(models / f'mdl_chr_{code}-casl-00_body.json')
        # BodyScaleRatio_DIS stores the uniform body scale as a scaled 10 cm marker.
        marker, = [n for n in body['nodes'] if n['name'] == 'BodyScaleRatio_DIS']
        scales[code] = round(marker['position'][1] * 10, 6)
    return scales


def generate(master, manifest, cache, output, times, models=None):
    rooms = {r['homeBackgroundId']: r for r in read(master / 'HomeBackground.json')}
    selected = [rooms['new-home-bg-living_01-' + time] for time in times]
    room = selected[0]
    if any(r[key] != room[key] for r in selected for key in ('positions', 'angles', 'cameraAssetId')):
        raise ValueError('HomeTalk rooms use different camera setups')
    assets = {r['id']: r for r in read(manifest)['assetBundleList'] if r.get('state') != 4}
    by_name = {r['name']: r for r in assets.values()}

    def source(entry, folder):
        name, key = entry['name'], entry['md5']
        if not re.fullmatch(r'[a-zA-Z0-9_-]+', name) or not re.fullmatch('[0-9a-f]{32}', key):
            raise ValueError('Invalid HomeTalk bundle')
        raw = cache / key / 'source.bundle'
        if not check(raw, entry):
            raise FileNotFoundError(name)
        # Existing exporters use the original bundle names to decode and resolve dependencies.
        path = folder / name
        path.symlink_to(raw.resolve())
        return path

    scales = body_scales(master, models or output / 'models')
    target = output / 'models'
    target.mkdir(parents=True, exist_ok=True)
    with TemporaryDirectory(dir=output, prefix='.home-') as temp:
        folder = Path(temp)
        lens = camera(source(by_name[room['cameraAssetId']], folder))
        lens.update(actorPosition=room['positions'], actorYaw=room['angles'][1], scale=scales)
        scenes = {}
        for time, row in zip(times, selected, strict=True):
            name = row['backgroundAssetId']
            if name != 'env_home_living-01-000-' + time:
                raise ValueError('Unexpected HomeTalk scene: ' + name)
            directory = folder / time
            directory.mkdir()
            record = by_name[name]
            scenes[name] = source(record, directory)
            for dep in record['dependencie']:
                item = assets[dep]
                if item['name'] == 'environment-shader' or item['name'].startswith('m_sky_'):
                    source(item, directory)
        with AssetProgress('Replay: HomeTalk rooms', len(scenes)) as progress:
            for name in progress.track(scenes):
                export(scenes[name], target)
        prepare(scenes, output, merge=True, label='HomeTalk')
    save(output / 'home-camera.json', lens)


if __name__ == '__main__':
    cli = argparse.ArgumentParser(description=__doc__)
    cli.add_argument('--master', required=True, type=Path, help='Decoded MasterDB directory')
    cli.add_argument('--manifest', type=Path, default=Path('.local/OctoManifest.json'))
    cli.add_argument('--cache', type=Path, default=Path('.local/media'))
    cli.add_argument('--output', type=Path, default=Path('.local/replay'))
    cli.add_argument('--models', type=Path, help='Existing rig directory, defaults to OUTPUT/models')
    cli.add_argument('--times', nargs='+', choices=TIMES, default=['night'])
    cli.add_argument('--apk', type=Path, help='Also extract the HomeTalk choice sprite from the base APK')
    args = cli.parse_args()
    generate(args.master, args.manifest, args.cache, args.output, list(dict.fromkeys(args.times)), args.models)
    if args.apk:
        choice_button(args.apk, args.output / 'ui')
