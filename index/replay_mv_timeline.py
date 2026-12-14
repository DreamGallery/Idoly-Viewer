"""Export a supplied LIVE timeline and stage as seekable camera, layout, lighting and audio data."""
import argparse
import json
import math
from pathlib import Path
import re
from zlib import crc32

from .replay_motion import bundle, sample, unpack_curves


# Game3DManager is a vertical-fit physical camera. The Monitor camera in the song
# bundle is orthographic and only renders the screens on stage.
SENSOR_HEIGHT_MM = 24
REFERENCE_HUMAN_SCALE = .8981165289878845
TRANSFORM_BINDINGS = {1: ('position', 3), 2: ('rotation', 4), 3: ('scale', 3), 4: ('euler', 3)}
PROPERTIES = {crc32(key.encode()): key for key in (
    'm_Lens.FocalLength', 'm_FocalLength', 'm_Intensity', 'm_Color.r', 'm_Color.g', 'm_Color.b',
    'm_Color.a', 'm_Range', 'm_SpotAngle', 'm_InnerSpotAngle', 'weight',
)}


def ref(value):
    return value['m_PathID'] if isinstance(value, dict) else value


def vector(value):
    return list(value.values())


class Objects:
    """Scene IDs and shared-asset IDs overlap. Resolve each reference in its own file."""

    def __init__(self, objects, scripts, aliases=None):
        aliases = aliases or {}
        self.objects = {aliases.get((obj.assets_file.name, obj.path_id), obj.path_id): obj for obj in objects}
        self.data = {}
        self.kinds = {}
        for key, obj in self.objects.items():
            kind = obj.type.name
            if kind in ('GameObject', 'Transform', 'MonoBehaviour', 'PlayableDirector', 'Animator', 'Light'):
                self.data[key] = obj.read_typetree()
                if aliases:
                    remap_references(self.data[key], obj.assets_file, aliases)
                if kind == 'MonoBehaviour':
                    kind = scripts[ref(self.data[key]['m_Script'])]
            self.kinds[key] = kind

    def __getitem__(self, key):
        return self.data[ref(key)]

    def kind(self, key):
        return self.kinds[ref(key)]

    def name(self, key):
        item = self[key]
        return item.get('m_Name') or self[item['m_GameObject']]['m_Name']

    def of(self, *kinds):
        for key, value in self.data.items():
            if self.kind(key) in kinds:
                yield key, value

    def components(self, game_object):
        return {self.kind(x['component']): ref(x['component']) for x in self[game_object]['m_Component']}

    def focus(self, target):
        for _, actor in self.of('SolisVirtualActorController'):
            for binding in actor['_binds']:
                if ref(binding['transform']) == ref(target):
                    return {'actor': actor['index'], 'bone': binding['name']}
        return None


def remap_references(row, owner, aliases):
    """Give PPtrs into different .sharedAssets files distinct local IDs."""
    if isinstance(row, dict):
        if 'm_PathID' in row:
            file_id = row['m_FileID']
            name = owner.externals[file_id - 1].path.split('/')[-1] if file_id else owner.name
            row['m_PathID'] = aliases.get((name, row['m_PathID']), row['m_PathID'])
        else:
            for value in row.values():
                remap_references(value, owner, aliases)
    elif isinstance(row, (list, tuple)):
        for value in row:
            remap_references(value, owner, aliases)


def scene_files(path, dependencies=()):
    env = bundle(path)
    objects = list(env.objects)
    song = path.name.removeprefix('tln_live_')
    external = []
    if path.name.startswith('tln_live_'):
        camera_track = path.with_name('mot_live_' + song + '_in_cam')
        if camera_track.is_file():
            external.extend(bundle(camera_track).objects)
        for name in dependencies:
            if name.startswith(song.removesuffix('-small') + '_') and re.fullmatch(r'[a-z0-9_-]+', name):
                external.extend(bundle(path.with_name(name)).objects)
    scripts = {obj.path_id: obj.read().m_ClassName for obj in objects + external if obj.type.name == 'MonoScript'}
    scene, shared = [], []
    for obj in objects:
        (shared if obj.assets_file.name.endswith('.sharedAssets') else scene).append(obj)
    multi = len({obj.assets_file.name for obj in shared}) > 1
    if multi:
        # Photography and promotional scenes can share tracks with the live
        # performance, but each scene has its own directors and local path IDs.
        primary, = [obj.assets_file.name for obj in shared if obj.type.name == 'MonoBehaviour'
                    and obj.read_typetree()['m_Name'] == song + '_Master']
        scene = [obj for obj in scene if obj.assets_file.name + '.sharedAssets' == primary]
    shared.extend(obj for obj in external if obj.type.name in ('AnimationClip', 'MonoBehaviour'))
    aliases = {(obj.assets_file.name, obj.path_id): i for i, obj in enumerate(shared, 1)} if multi or external else {}
    return Objects(scene, scripts, aliases), Objects(shared, scripts, aliases)


class Timeline:
    def __init__(self, path, dependencies=()):
        self.scene, self.shared = scene_files(path, dependencies)
        self.directors = {}
        self.bindings = {}
        self.references = {}
        for _, director in self.scene.of('PlayableDirector'):
            root = self.shared[director['m_PlayableAsset']]
            name = root['m_Name'].rsplit('_', 1)[-1]
            self.directors[name] = root
            for item in director['m_SceneBindings']:
                self.bindings[ref(item['key'])] = ref(item['value'])
            self.references[name] = dict(director['m_ExposedReferences']['m_References'])
        self.fps = self.directors['Master']['m_EditorSettings']['m_Framerate']
        self.frames = 0
        for _, clip, _ in self.clips('Master'):
            if clip['m_Start'] or clip['m_ClipIn'] or clip['m_TimeScale'] != 1:
                raise ValueError('Master uses a shifted director clock')
            self.frames = max(self.frames, round(clip['m_Duration'] * self.fps))
        self.clock = {'fps': self.fps, 'duration': self.frames / self.fps}

    def tracks(self, director):
        def visit(track, binding):
            row = self.shared[track]
            if row['m_Muted']:
                return
            binding = self.bindings.get(ref(track)) or binding
            yield ref(track), row, binding
            for child in row['m_Children']:
                yield from visit(child, binding)

        for track in self.directors[director]['m_Tracks']:
            yield from visit(track, None)

    def clips(self, director):
        for key, track, _ in self.tracks(director):
            for clip in sorted(track['m_Clips'], key=lambda row: row['m_Start']):
                yield key, clip, self.shared[clip['m_Asset']]

    def resolve(self, director, pointer):
        return ref(self.references[director].get(pointer['exposedName'], pointer['defaultValue']))


def clip_time(clip):
    return {'name': clip['m_DisplayName'], 'start': clip['m_Start'], 'duration': clip['m_Duration'],
            'clipIn': clip['m_ClipIn'], 'speed': clip['m_TimeScale']}


def channels(bindings):
    # Streamed channels precede constants. A constant rotation or animated focal
    # length changes the position of every subsequent binding in the stream.
    result = {}
    start = 0
    for binding in bindings:
        if binding.typeID == 4:
            prop, size = TRANSFORM_BINDINGS[binding.attribute]
        else:
            prop, size = PROPERTIES.get(binding.attribute, str(binding.attribute)), 1
        key = binding.path, prop
        if key in result and binding.typeID == 95 and not binding.customType:
            # Extra unnamed animator properties can repeat on imported lights.
            # They have distinct slots and do not move any light transforms.
            key = binding.path, f'{prop}_{start}'
        if key in result:
            raise ValueError('Ambiguous animation property ' + prop)
        result[key] = slice(start, start + size)
        start += size
    return result, start


def sampler(clip):
    muscle = clip.m_MuscleClip
    data = muscle.m_Clip.data
    curves = unpack_curves(data.m_StreamedClip)
    constants = data.m_ConstantClip.data
    bindings, size = channels(clip.m_ClipBindingConstant.genericBindings)
    if data.m_DenseClip.m_CurveCount or size != len(curves) + len(constants):
        raise ValueError('Unsupported LIVE animation encoding in ' + clip.m_Name)

    def at(seconds):
        values = sample(curves, constants, min(muscle.m_StopTime, max(seconds, muscle.m_StartTime)))
        return {key: values[span] for key, span in bindings.items()}

    return at


def rounded(values):
    return [round(x, 8) for x in values]


def camera_frame(values, previous):
    rotation = values[0, 'rotation']
    length = math.sqrt(sum(q * q for q in rotation))
    focal = values[0, 'm_Lens.FocalLength'][0]
    if not length or focal <= 0:
        raise ValueError('Invalid camera rotation or focal length')
    if previous and sum(q * p for q, p in zip(rotation, previous[3:7])) < 0:
        length = -length
    return rounded([*values[0, 'position'], *(q / length for q in rotation), focal])


def check_shots(shots, frames):
    end = 0
    for shot in shots:
        if shot['startFrame'] != end or shot['count'] <= 0:
            raise ValueError('Camera gap or overlap at frame ' + str(end))
        end += shot['count']
    if end != frames:
        raise ValueError('Camera does not cover the master timeline')


def camera(timeline):
    scene, shared = timeline.scene, timeline.shared
    animations = {}
    for key, clip, asset in timeline.clips('Camera'):
        if shared.kind(key) == 'AnimationTrack':
            game_object = ref(scene[timeline.bindings[key]]['m_GameObject'])
            animations[game_object, round(clip['m_Start'] * timeline.fps)] = clip, asset
    shots = []
    for key, clip, asset in timeline.clips('Camera'):
        if shared.kind(key) != 'CinemachineTrack':
            continue
        virtual = scene[timeline.resolve('Camera', asset['VirtualCamera'])]
        go = ref(virtual['m_GameObject'])
        parts = scene.components(go)
        parent = scene[scene[parts['Transform']]['m_Father']]
        if (ref(parent['m_Father']) or vector(parent['m_LocalPosition']) != [0, 0, 0]
                or vector(parent['m_LocalRotation']) != [0, 0, 0, 1]
                or vector(parent['m_LocalScale']) != [1, 1, 1]):
            raise ValueError('Unsupported transformed camera root')
        start = round(clip['m_Start'] * timeline.fps)
        count = round((clip['m_Start'] + clip['m_Duration']) * timeline.fps) - start
        # A 30 Hz final key can differ by a single sample from the 60 Hz
        # master. Trim or hold only at the master endpoint, never at a cut.
        if abs(start + count - timeline.frames) <= 2:
            count = timeline.frames - start
        timing, animation = animations[go, start]
        source = shared.objects[ref(animation['m_Clip'])].read()
        at = sampler(source)
        focus = scene[parts['VLCinemachineFocusPoint']]
        height = parts.get('SolisCinemachineHeightController') or parts.get('SolisCinemachineHeightControllerWithWeight')
        controller = scene[height] if height and scene[height]['m_Enabled'] else {}
        actor = ref(controller.get('_virtualActorController'))
        frames = []
        for frame in range(count):
            local = (start + frame) / timeline.fps - timing['m_Start']
            values = at(local * timing['m_TimeScale'] + timing['m_ClipIn'])
            frames.append(camera_frame(values, frames[-1] if frames else None))
        shots.append(dict(clip_time(clip), startFrame=start, count=count, frames=frames,
                          sourceFPS=source.m_SampleRate, sourceEnd=source.m_MuscleClip.m_StopTime,
                          heightActor=scene[actor]['index'] if actor else None,
                          heightWeight=controller.get('_weight', 1) if actor else 0,
                          focus=scene.focus(focus['target']), focusOffset=focus['offset'],
                          near=virtual['m_Lens']['NearClipPlane'], far=virtual['m_Lens']['FarClipPlane']))
    shots.sort(key=lambda shot: shot['startFrame'])
    check_shots(shots, timeline.frames)
    return dict(timeline.clock, sensorHeight=SENSOR_HEIGHT_MM, referenceHumanScale=REFERENCE_HUMAN_SCALE, shots=shots)


def layout(timeline, path, actors):
    motion = next(obj.read() for obj in bundle(path).objects if obj.type.name == 'AnimationClip')
    at = sampler(motion)
    tracks = {}
    for key, clip, _ in timeline.clips('Actor'):
        tracks.setdefault(timeline.shared.name(key), clip_time(clip))
    timing = tracks.pop('ActorLayout')
    # Solo songs can still ship all five slots. Use Music.displayCharacterAmount.
    slots = sorted(name for name in tracks if re.fullmatch(r'Actor_\d+', name))
    if actors is not None:
        if not 1 <= actors <= len(slots):
            raise ValueError('Actor count exceeds supplied motion slots')
        slots = slots[:actors]
    for name in slots:
        if tracks[name]['name'] == 'VLAnimationClipPlayerTimelineAsset':
            song = path.name.removeprefix('mot_live_').removesuffix('_in_layout')
            tracks[name]['name'] = 'mot_live_chr_cmn_' + song + '_' + name.removeprefix('Actor_') + '_in'
    paths = [crc32(name.encode()) for name in slots]
    frames = []
    for frame in range(timeline.frames):
        values = at((frame / timeline.fps - timing['start']) * timing['speed'] + timing['clipIn'])
        if any(abs(x) > 1e-7 for field in ('position', 'euler') for x in values.get((0, field), [])):
            raise ValueError('Actor layout has an animated parent')
        frames.append([rounded(values[key, 'position'] + values[key, 'euler']) for key in paths])
    return dict(timeline.clock, channels=['x', 'y', 'z', 'rx', 'ry', 'rz'], frames=frames,
                actors=[dict(tracks[name], slot=name) for name in slots])


def audio(timeline, song, sources=None):
    tracks = []
    for key, track, _ in timeline.tracks('Audio'):
        if timeline.shared.kind(key) != 'AudioTrack':
            continue
        name = timeline.shared.name(key)
        curves = ref(track['m_Curves'])
        rows = []
        for clip in sorted(track['m_Clips'], key=lambda c: c['m_Start']):
            asset = timeline.shared[clip['m_Asset']]
            row = dict(clip_time(clip), loop=asset['m_Loop'], properties=asset['m_ClipProperties'])
            if sources is not None:
                # Small venues retain the large venue's display names even
                # when the AudioClip pointers select different crowd sounds.
                row['name'] = sources[ref(asset['m_Clip'])]
            elif name == 'BGM' and row['name'] == 'AudioPlayableAsset':
                row['name'] = 'sud_music_short_' + song
            rows.append(row)
        tracks.append({'name': name, 'properties': track['m_TrackProperties'], 'clips': rows,
                       'curves': timeline.shared.objects[curves].read_typetree()['m_FloatCurves'] if curves else []})
    return dict(timeline.clock, tracks=tracks)


def value(item):
    if isinstance(item, dict):
        if 'm_PathID' in item:
            # Path IDs are 64-bit. Keep JSON consumers from rounding references.
            return {'file': item['m_FileID'], 'id': str(item['m_PathID'])}
        for axes in ('rgba', 'xyzw', 'xyz', 'xy'):
            if set(item) == set(axes):
                return [item[k] for k in axes]
        return {k: value(v) for k, v in item.items()}
    if isinstance(item, list):
        return [value(v) for v in item]
    if isinstance(item, float) and math.isinf(item):
        # Unity uses infinite slopes for stepped segments.
        return 'Infinity' if item > 0 else '-Infinity'
    return item


def profile(scene, shared, key):
    volume = scene[key]
    components = {}
    if scene.kind(key) == 'LightVolume':
        components['LightVolume'] = {k: value(v) for k, v in volume.items()
                                     if k.startswith(('actor', 'environment'))}
    elif ref(volume['sharedProfile']):
        for item in shared[volume['sharedProfile']]['components']:
            if not ref(item) or not shared[item]['active'] or not shared[item]['m_Enabled']:
                continue
            fields = {k: value(v['m_Value']) for k, v in shared[item].items()
                      if isinstance(v, dict) and v.get('m_OverrideState')}
            if fields:
                components[shared.kind(item)] = fields
    return {'name': scene.name(key), 'priority': volume['priority'], 'weight': volume['weight'],
            'active': bool(volume['m_Enabled'] and scene[volume['m_GameObject']]['m_IsActive']),
            'components': components}


def timing(clip):
    row = clip_time(clip)
    for side in ('In', 'Out'):
        blend = clip['m_Blend' + side + 'Duration']
        row['fade' + side] = blend if blend >= 0 else clip['m_Ease' + side + 'Duration']
        keys = clip['m_Mix' + side + 'Curve']['m_Curve']
        if keys and clip['m_Blend' + side + 'CurveMode']:
            row['mix' + side] = keys
    return row


def pose(scene, transform):
    result = []
    while transform:
        tr = scene[transform]
        result.append({'name': scene.name(transform), 'position': vector(tr['m_LocalPosition']),
                       'rotation': vector(tr['m_LocalRotation']), 'scale': vector(tr['m_LocalScale'])})
        transform = ref(tr['m_Father'])
    return result[::-1]


def fixture_ids(mask):
    # Four signed Int64 masks, including the high bit in each word.
    return [word * 64 + bit for word in range(4) for bit in range(64) if mask['id' + str(word)] & (1 << bit)]


def equipment(timeline):
    rows = []
    looping = {}
    for key, track, binding in timeline.tracks('Equipment'):
        if not track['m_Clips']:
            continue
        control = timeline.scene[binding]
        row = {'name': timeline.scene.name(binding), 'type': timeline.shared.kind(key),
               'track': track['m_Name'], 'ids': fixture_ids(control['id']),
               'reverse': track.get('_reverseFlags'), 'target': timeline.scene.focus(control['targetTransform']),
               'clips': []}
        for clip in sorted(track['m_Clips'], key=lambda c: c['m_Start']):
            asset = timeline.shared[clip['m_Asset']]
            fields = {k.lstrip('_'): v for k, v in asset.items()
                      if not k.startswith('m_') and k not in ('track', 'curves')}
            fields['loop'] = asset['m_Loop']
            source = ref(asset['m_Clip'])
            if source and source not in looping:
                looping[source] = timeline.shared.objects[source].read().m_MuscleClip.m_LoopTime
            fields['useLoop'] = fields['loop'] == 1 or (fields['loop'] == 0 and looping.get(source, False))
            fields['curves'] = {k: v['m_Curve'] for k, v in asset['curves'].items()
                                if isinstance(v, dict) and v.get('m_Curve')}
            fields['curveDuration'] = asset['curves']['duration']
            row['clips'].append(dict(timing(clip), **fields))
        rows.append(row)
    return rows


def light_tracks(timeline, profiles):
    volumes, tracks, controls = [], [], []
    animations = {}

    def animation(key):
        if key not in animations:
            clip = timeline.shared.objects[key].read()
            at = sampler(clip)
            fps = clip.m_SampleRate
            duration = clip.m_MuscleClip.m_StopTime
            samples = [at(i / fps) for i in range(round(duration * fps) + 1)]
            channels = []
            for path, name in samples[0]:
                series = [rounded(frame[path, name]) for frame in samples]
                if all(frame == series[0] for frame in series):
                    series = series[:1]
                channels.append({'path': path, 'property': name, 'samples': series})
            animations[key] = {'name': clip.m_Name, 'fps': fps, 'duration': duration, 'channels': channels}
        return key

    for director in ('Light', 'Gobo', 'Monitor'):
        if director not in timeline.directors:
            continue
        for key, track, binding in timeline.tracks(director):
            kind = timeline.shared.kind(key)
            if director == 'Monitor' and (kind != 'AnimationTrack' or not binding
                                          or timeline.scene.name(binding) != 'Front_Main'
                                          or track['m_Name'] not in ('col', 'alp', 'img')):
                continue
            row = {'name': timeline.scene.name(binding) if binding else '', 'track': track['m_Name'],
                   'director': director, 'clips': []}
            infinite = ref(track.get('m_InfiniteClip'))
            if infinite:
                row.update(animation=animation(infinite), offset=vector(track['m_InfiniteClipOffsetPosition']),
                           euler=vector(track['m_InfiniteClipOffsetEulerAngles']), timeOffset=track['m_InfiniteClipTimeOffset'])
            for clip in sorted(track['m_Clips'], key=lambda c: c['m_Start']):
                entry = timing(clip)
                asset = timeline.shared[clip['m_Asset']]
                if kind == 'SolisVolumeTimelineTrack':
                    target = timeline.resolve(director, asset['volume'])
                    if target:
                        volumes.append(dict(entry, track=row['track'], profile=profiles[target]))
                elif kind == 'AnimationTrack':
                    row['clips'].append(dict(entry, animation=animation(ref(asset['m_Clip'])), loop=asset['m_Loop']))
                elif kind == 'ControlTrack':
                    target = timeline.resolve(director, asset['sourceGameObject'])
                    controls.append(dict(entry, track=row['track'], target=timeline.scene.name(target) if target else ''))
            if row['clips'] or infinite:
                tracks.append(row)
    return {'volumes': volumes, 'tracks': tracks, 'animations': animations, 'controls': controls}


def lighting(timeline, stage):
    scene, shared = scene_files(stage)
    profiles = [profile(scene, shared, key) for key, _ in scene.of('Volume', 'LightVolume')]
    stage_profile_count = len(profiles)
    indices = {}
    for key, _ in timeline.scene.of('Volume', 'LightVolume'):
        indices[key] = len(profiles)
        profiles.append(profile(timeline.scene, timeline.shared, key))
    fixtures = []
    for key, item in scene.of('LiveLightBasic', 'LiveDirectionalLight', 'LiveLaser', 'LivePsyllium'):
        transform = scene.components(item['m_GameObject'])['Transform']
        fixtures.append({'id': item['id'], 'type': scene.kind(key), 'master': item['master'],
                         'pose': pose(scene, transform)})
    lights = []
    for key, light in timeline.scene.of('Light'):
        parts = timeline.scene.components(light['m_GameObject'])
        transform = parts['Transform']
        target = None
        if 'LookAtConstraint' in parts:
            constraint = timeline.scene.objects[parts['LookAtConstraint']].read_typetree()
            sources = constraint['m_Sources']
            if constraint['m_Active'] and constraint['m_Enabled'] and len(sources) == 1:
                target = timeline.scene.name(sources[0]['sourceTransform'])
        lights.append({'name': timeline.scene.name(key), 'type': light['m_Type'], 'pose': pose(timeline.scene, transform),
                       'enabled': bool(light['m_Enabled']), 'lookAt': target,
                       'color': vector(light['m_Color']), 'intensity': light['m_Intensity'], 'range': light['m_Range'],
                       'spotAngle': light['m_SpotAngle'], 'innerSpotAngle': light['m_InnerSpotAngle']})
    return dict(timeline.clock, stage=stage.name, profiles=profiles, stageProfileCount=stage_profile_count,
                lights=lights, fixtures=fixtures,
                equipment=equipment(timeline), **light_tracks(timeline, indices))


def export(source, song, stage, output, actors=None):
    if not re.fullmatch(r'[a-zA-Z0-9_-]+', song):
        raise ValueError('Expected a music asset ID')
    timeline = Timeline(source / ('tln_live_' + song))
    documents = {'camera': camera(timeline),
                 'layout': layout(timeline, source / ('mot_live_' + song + '_in_layout'), actors),
                 'lighting': lighting(timeline, stage), 'audio': audio(timeline, song)}
    dest = output / song
    dest.mkdir(parents=True, exist_ok=True)
    for name, doc in documents.items():
        path = dest / (name + '.json')
        tmp = path.with_suffix('.json.tmp')
        tmp.write_text(json.dumps(value(doc), allow_nan=False, ensure_ascii=False, separators=(',', ':')), encoding='utf-8')
        tmp.replace(path)
    print(song, timeline.frames, 'frames,', len(documents['camera']['shots']), 'shots,',
          len(documents['layout']['actors']), 'actors,', len(documents['lighting']['volumes']), 'volume clips')


if __name__ == '__main__':
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('source', type=Path, help='Directory containing the LIVE timeline and motion bundles')
    parser.add_argument('song', help='Music asset ID')
    parser.add_argument('--stage', required=True, type=Path, help='Stage scene bundle')
    parser.add_argument('--actors', type=int, help='Music.displayCharacterAmount, defaults to all authored slots')
    parser.add_argument('--output', type=Path, default=Path('.local/replay/mv'))
    args = parser.parse_args()
    export(args.source, args.song, args.stage, args.output, args.actors)
