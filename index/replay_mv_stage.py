"""Export a live stage, its equipment and lighting for local Unity replay."""
import argparse
from base64 import b64encode
from collections import defaultdict
import json
from pathlib import Path

from UnityPy.enums import TextureFormat
from UnityPy.helpers.MeshHelper import MeshHandler

from . import replay_scene as scene
from .replay_environment import compose, scene_profiles
from .replay_models import asset_name, flatten
from .replay_motion import bundle


ROLES = {'Environment/CanvasMonitor': 'screen', 'Environment/CanvasEmission': 'emissive',
         'Environment/Mirror': 'mirror'}
BEAM_FIELDS = ('color spotAngle coneRadiusStart intensityInside intensityOutside fallOffStart fallOffEnd '
               'depthBlendDistance cameraClippingDistance glareFrontal glareBehind fresnelPow '
               'attenuationEquation attenuationCustomBlending blendingMode noiseMode noiseIntensity')
LASER_FIELDS = 'laserType lightType animationTime color laserCount laserAngle radius length randomSpeed'


def write_json(path, data):
    temp = path.with_suffix('.json.tmp')
    temp.write_text(json.dumps(data, ensure_ascii=False, separators=(',', ':'), allow_nan=False), encoding='utf-8')
    temp.replace(path)


def value(v):
    if isinstance(v, dict):
        axes = 'rgba' if 'r' in v else 'xyzw' if 'w' in v else 'xyz'
        return [round(v[k], 7) for k in axes]
    return round(v, 7) if isinstance(v, float) else v


def fields(row, names):
    return {key: value(row[key]) for key in names.split()}


def pose(transform):
    """World pose for Unity, including the local rest rotation for pan/tilt tracks."""
    point = scene.world_vectors([(0, 0, 0)], transform)[0][0]
    direction = scene.world_vectors([(0, 0, 1)], transform, 'direction')[0][0]
    local = transform.m_LocalRotation
    x, y, z, w = local.x, local.y, local.z, local.w
    while transform.m_Father.m_PathID:
        transform = transform.m_Father.read()
        q = transform.m_LocalRotation
        x, y, z, w = (q.w*x + q.x*w + q.y*z - q.z*y, q.w*y - q.x*z + q.y*w + q.z*x,
                      q.w*z + q.x*y - q.y*x + q.z*w, q.w*w - q.x*x - q.y*y - q.z*z)
    return {'position': flatten([point]), 'direction': flatten([scene.unit(direction)]),
            'rotation': flatten([scene.unit((x, y, z, w))]),
            'localRotation': flatten([(local.x, local.y, local.z, local.w)])}


class Stage:
    def __init__(self, env):
        self.objects = defaultdict(dict)
        for obj in env.objects:
            self.objects[obj.type.name][obj.path_id] = obj
        self.nodes = {key: obj.read() for key, obj in self.objects['Transform'].items()}
        self.transforms = {t.m_GameObject.m_PathID: t for t in self.nodes.values()}
        self.gos = {key: obj.read() for key, obj in self.objects['GameObject'].items()}
        self.renderers = {key: obj.read() for key, obj in self.objects['MeshRenderer'].items()}
        self.parts = {}
        self.emitters = set()
        scripts = {key: obj.read().m_ClassName for key, obj in self.objects['MonoScript'].items()}
        self.components = defaultdict(dict)
        for key, obj in self.objects['MonoBehaviour'].items():
            row = obj.read_typetree()
            self.components[scripts[row['m_Script']['m_PathID']]][key] = row

    def first(self, name):
        return next(iter(self.components[name].values()), {})

    def active(self, tr):
        # A disabled fixture may have enabled children with activeSelf=true.
        while tr:
            if not self.gos[tr.m_GameObject.m_PathID].m_IsActive:
                return False
            tr = self.nodes.get(tr.m_Father.m_PathID)
        return True

    def part(self, tr):
        while tr:
            go = tr.m_GameObject.m_PathID
            if go in self.parts:
                return self.parts[go]
            tr = self.nodes.get(tr.m_Father.m_PathID)
        return -1, '', ''

    def flare(self, ref):
        row = self.components['ProFlare'][ref['m_PathID']]
        return {**pose(self.transforms[row['m_GameObject']['m_PathID']]),
                **fields(row, 'GlobalScale GlobalBrightness GlobalTintColor GlobalMaxDistance maxAngle'),
                'elements': [fields(e, 'SpriteName Scale Brightness position') for e in row['Elements']
                             if e['Visible']]}

    def equipment(self, textures):
        receiver = self.first('LiveEquipmentReceiver')
        registered = {p['m_PathID'] for p in receiver['_equipments']}
        equipment = {'lights': [], 'lasers': []}
        for kind, key, role in [('LiveLightBasic', 'lights', 'fixture'), ('LiveLaser', 'lasers', 'laser')]:
            for oid, row in self.components[kind].items():
                root = row['m_GameObject']['m_PathID']
                tr = self.transforms[root]
                if oid not in registered or not row['m_Enabled'] or not self.active(tr):
                    continue
                num = row['id']
                parent = self.nodes[tr.m_Father.m_PathID]
                item = dict(id=num, master=row['master'], group=num >> 4,
                            groupName=self.gos[parent.m_GameObject.m_PathID].m_Name)
                self.parts[root] = num, role, 'base'
                for pivot, name in [('horizontal', 'arm'), ('vertical', 'body')]:
                    joint = self.nodes[row[pivot]['m_PathID']]
                    self.parts[joint.m_GameObject.m_PathID] = num, role, name
                    item[pivot] = pose(joint)
                if role == 'fixture':
                    beam = self.components['VolumetricLightBeam'][row['beam']['m_PathID']]
                    origin = beam['m_GameObject']['m_PathID']
                    item.update(fields(beam, BEAM_FIELDS))
                    item['flares'] = [self.flare(ptr) for ptr in row['flares'] if ptr['m_PathID']]
                    self.emitters.add(row['renderer']['m_PathID'])
                else:
                    # Laser tubes are generated at runtime. Their initially disabled renderer
                    # provides the transform and shared beam textures, not a static mesh.
                    renderer = self.renderers[row['_renderer']['m_PathID']]
                    origin = renderer.m_GameObject.m_PathID
                    item.update(fields(row, LASER_FIELDS))
                    if 'laserMaterial' not in equipment:
                        mat = renderer.m_Materials[0].read()
                        slots = dict(mat.m_SavedProperties.m_TexEnvs)
                        equipment['laserMaterial'] = {'name': mat.m_Name,
                            'BaseMap': textures.map(slots['_BaseMap']), 'NoiseMap': textures.map(slots['_NoiseMap'])}
                item.update(pose(self.transforms[origin]))
                equipment[key].append(item)
            equipment[key].sort(key=lambda item: item['id'])
        row = self.first('LiveDirectionalLight')
        if row:
            light = self.objects['Light'][row['_light']['m_PathID']].read()
            equipment['directional'] = {**fields(row, 'id master'), **pose(self.transforms[light.m_GameObject.m_PathID]),
                                        'intensity': value(light.m_Intensity), 'color': scene.rgba(light.m_Color)}
        mirror = self.first('MirrorVolume')
        if mirror:
            equipment['mirror'] = fields(mirror, 'upAxis useGlossy bumpScale bumpLimit position rotation scale')
            equipment['mirror']['mask'] = self.objects['Mesh'][mirror['maskMesh']['m_PathID']].read().m_Name
        equipment.update(self.volumes())
        return equipment

    def volumes(self):
        settings = {}
        for row in sorted(self.components['Volume'].values(), key=lambda r: r['priority']):
            if not (row['m_Enabled'] and row['isGlobal'] and row['weight'] > 0
                    and self.active(self.transforms[row['m_GameObject']['m_PathID']])):
                continue
            profile = self.components['VolumeProfile'].get(row['sharedProfile']['m_PathID'], {})
            for ref in profile.get('components', []):
                for script in ('VLLightmapVolume', 'VLDensityFogVolume'):
                    params = self.components[script].get(ref['m_PathID'])
                    if not params or not params['m_Enabled'] or not params['active']:
                        continue
                    opts = {k: value(v['m_Value']) for k, v in params.items()
                            if isinstance(v, dict) and v.get('m_OverrideState')}
                    if script == 'VLDensityFogVolume':
                        settings['fog'] = opts
                    else:
                        settings.update(lightmapColor=opts.get('color', [1]*4), lightmapIntensity=opts.get('intensity', 1))
        return settings

    def audience(self, output):
        row = self.first('LivePsyllium')
        ctl = self.first('PsylliumController')
        if not row or not ctl:
            return {}
        data = self.components['AudienceData'][ctl['_audience']['m_PathID']]
        preset = self.components['PsylliumColorPreset'][ctl['_colorPreset']['m_PathID']]
        pkg = self.components['PsylliumData'][data['data']['m_PathID']]
        sticks = pkg['psyllium']
        animation = self.objects['Texture2D'][sticks['animationTexture']['m_PathID']].read()
        if (animation.m_TextureFormat != TextureFormat.RGBAHalf or animation.m_MipCount != 1
                or sticks['vertexCount'] != 16 or animation.m_Width != 64):
            raise ValueError('Unsupported audience animation layout: ' + animation.m_Name)
        # Four varieties of audience member, each with two eight-vertex light
        # sticks. The rows are authored poses, in GPU order, at the clip FPS.
        motion = {'width': animation.m_Width, 'height': animation.m_Height,
                  'pixels': b64encode(animation.get_image_data()).decode('ascii')}
        seats = [dict(position=value(info['position'])[:3], **fields(info, 'delay intensity priority flags'))
                 for info in data['audienceInfos']]
        write_json(output / 'audience.json', {'seats': seats, 'motion': motion, 'animations': pkg['animations'],
                                            'colors': [{'name': c['name'], 'color': value(c['color'])}
                                                       for c in preset['colors']]})
        return {**fields(row, 'id master'), **fields(ctl, 'speed drawDetailRange fillingRate animationIndex multiplyColor'),
                **pose(self.transforms[ctl['m_GameObject']['m_PathID']]), 'count': len(seats)}


class Textures:
    def __init__(self, shared, output):
        self.output = output
        self.shared = {obj.path_id: obj for obj in shared.objects if obj.type.name == 'Texture2D'}
        self.shaders = {obj.path_id: obj.read().m_ParsedForm.m_Name for obj in shared.objects
                        if obj.type.name == 'Shader'}
        self.names = {}

    def map(self, slot, *, normal=False):
        if not slot or not slot.m_Texture.m_PathID:
            return ''
        ref = slot.m_Texture
        key = ref.m_FileID, ref.m_PathID, normal
        if key not in self.names:
            texture = self.shared[ref.m_PathID].read() if ref.m_FileID else ref.read()
            if (slot.m_Scale.x, slot.m_Scale.y, slot.m_Offset.x, slot.m_Offset.y) != (1, 1, 0, 0):
                raise ValueError('Unsupported stage texture transform: ' + texture.m_Name)
            # Use the authored mip chain for repeating stage textures too.
            # Lightmaps and special LED/laser masks keep their own encoding.
            if (texture.m_TextureFormat in scene.ASTC_BLOCKS and texture.m_MipCount > 1
                    and texture.m_TextureSettings.m_WrapU == texture.m_TextureSettings.m_WrapV == 0
                    and texture.m_Name.startswith('t_env_')):
                if normal and texture.m_ColorSpace != 0:
                    raise ValueError('Nonlinear stage normal: ' + texture.m_Name)
                self.names[key] = scene.mipmap_key(texture, self.output)
                return self.names[key]
            image = texture.image
            if normal:
                if texture.m_ColorSpace != 0:
                    raise ValueError('Nonlinear stage normal: ' + texture.m_Name)
            elif texture.m_ColorSpace == 0:
                image = image.convert('RGBA').point([scene.srgb(i) for i in range(256)] * 3 + list(range(256)))
            self.names[key] = scene.save_map(image, texture.m_Name, self.output)
        return self.names[key]

    def material(self, mat):
        props = mat.m_SavedProperties
        slots, colors, floats = map(dict, (props.m_TexEnvs, props.m_Colors, props.m_Floats))
        shader = self.shaders[mat.m_Shader.m_PathID]
        settings = {'name': mat.m_Name, 'program': shader, 'stageRole': ROLES.get(shader, 'stage'),
                    'alphaClip': '_ALPHATEST_ON' in (mat.m_ValidKeywords or []),
                    'transparent': floats.get('_Surface') == 1,
                    'BaseColor': scene.rgba(colors['_Color']), 'EmissionColor': scene.rgba(colors['_EmissionColor'])}
        for key in ('Cutoff', 'Metallic', 'Smoothness', 'LEDScale'):
            if '_' + key in floats:
                settings[key] = value(floats['_' + key])
        for key in ('BaseMap', 'DefMap', 'BumpMap', 'LEDMap'):
            if '_' + key in slots:
                settings[key] = self.map(slots['_' + key], normal=key == 'BumpMap')
        return settings


def static_meshes(mesh, ranges, materials, volumes, field):
    vertices, uv, light_uv, indices, normals, tangents = scene.geometry(mesh)
    samples, groups = {}, []
    for first, keys in sorted(ranges):
        if first + len(keys) > len(indices):
            raise ValueError('Invalid stage submesh range: ' + mesh.m_Name)
        batch = indices[first:first + len(keys)]
        ids = {i for group in batch for i in group}
        settings = materials[keys[0]]
        reflection = 0
        if field and settings['outdoor']:
            scene.probe_vertices(samples, field, vertices, normals, tangents, ids)
        elif settings['reflective']:
            reflection = scene.reflection_index(volumes, (vertices[i] for i in ids))
            if reflection:
                scene.reflection_frames(samples, normals, tangents, ids)
        groups.extend(dict(materials[key], reflection=reflection, triangles=group)
                      for key, group in zip(keys, batch, strict=True))
    data = {'pos': flatten(vertices), 'uv': uv, 'uv2': flatten(light_uv), 'groups': groups}
    yield from scene.split_mesh(data, samples)


def canvas_coordinates(mesh):
    source = MeshHandler(mesh)
    source.process()
    if not source.m_UV2:
        # Some scenery shares the panel material without a monitor UV.
        # Unity supplies zeroes for missing vertex channels.
        return [None] * len(mesh.m_SubMeshes)
    if len(source.m_UV2) != len(source.m_Vertices):
        raise ValueError('CanvasEmission requires TEXCOORD2: ' + mesh.m_Name)
    return [[source.m_UV2[i] for i in sorted({i for tri in triangles for i in tri})]
            for triangles in source.get_triangles()]


def attach_canvas(mesh):
    # The ADV exporter only carries the UV and lightmap channels. Its static
    # remap and instance offsets preserve ascending vertex order, including
    # when reversing triangle winding for a mirrored object.
    for group in mesh['groups']:
        coordinates = group.pop('_canvas', None)
        if coordinates is None:
            continue
        if 'uv3' not in mesh:
            mesh['uv3'] = [0.] * len(mesh['uv'])
        for i, uv in zip(sorted(set(group['triangles'])), coordinates, strict=True):
            mesh['uv3'][2*i:2*i+2] = [round(uv[0], 7), round(uv[1], 7)]


def batch_materials(groups):
    """Batch opaque draws while retaining each source part's index and vertex range."""
    batches, matches = [], {}
    metadata = ('equipmentId', 'equipmentPart', 'objectName', 'emitter')
    for group in groups:
        # Material, atlas, probe and live shader role must all match. Blended
        # surfaces retain their own draw order. Index ranges are local to the
        # resulting submesh; vertex ranges refer to the parent mesh.
        settings = {k: v for k, v in group.items() if k not in metadata and k != 'triangles'}
        key = json.dumps(settings, sort_keys=True, allow_nan=False)
        if group.get('transparent') or key not in matches:
            batch = dict(settings, equipmentId=-1, equipmentPart='', objectName='', emitter=False,
                         parts=[], triangles=[])
            batches.append(batch)
            matches[key] = batch
        batch = matches[key]
        indices = group['triangles']
        part = {k: group[k] for k in metadata}
        part.update(firstIndex=len(batch['triangles']), indexCount=len(indices))
        vertices = set(indices)
        if len(vertices) == max(vertices) - min(vertices) + 1:
            part.update(firstVertex=min(vertices), vertexCount=len(vertices))
        else:
            # Future batches may interleave vertices with an adjacent object.
            # In that case only the referenced indices define this part.
            part.update(firstVertex=-1, vertexCount=0)
        batch['parts'].append(part)
        batch['triangles'].extend(indices)
    for batch in batches:
        if len(batch['parts']) == 1:
            batch.update({k: batch['parts'][0][k] for k in metadata})
    return batches


def geometry(stage, textures, lighting, mask):
    objects = stage.objects
    filters = {f.m_GameObject.m_PathID: f.m_Mesh for f in (o.read() for o in objects['MeshFilter'].values())}
    light = next(iter(objects['LightmapSettings'].values())).read()
    maps = {i: scene.rgbm_map(row.m_Lightmap.read(), f't_lm_{lighting["name"]}_{i}', textures.output)
            for i, row in enumerate(light.m_Lightmaps) if row.m_Lightmap.m_PathID}
    settings = next(iter(objects['RenderSettings'].values()))
    ambient = settings.read_typetree()['m_AmbientProbe']
    lighting['Ambient'] = [value(ambient[f'sh[{i:2d}]']) for i in (0, 9, 18)]
    sun = scene.directional_lights([o.read() for o in objects['Light'].values()],
                                   stage.transforms, settings.read().m_Sun.m_PathID, lighting)
    field = scene.ProbeField(light.m_LightProbes.deref().read_typetree(), sun) if light.m_LightProbes.m_PathID else None
    probes = [o.read() for o in objects['ReflectionProbe'].values()]
    for probe in probes:
        if probe.m_Mode == 2:
            probe.m_BakedTexture = probe.m_CustomBakedTexture
    volumes = scene.reflection_volumes(probes, stage.transforms)
    # Laser beams and the audience are procedural. Some venues leave their
    # placeholder renderers enabled even though neither is a static surface.
    lasers = {row['_renderer']['m_PathID'] for row in stage.components['LiveLaser'].values()}
    crowds = {row['m_GameObject']['m_PathID'] for row in stage.components['PsylliumController'].values()}
    batches, instances, materials, cache, canvas = defaultdict(list), [], {}, {}, {}
    for oid, renderer in stage.renderers.items():
        go = renderer.m_GameObject.m_PathID
        tr = stage.transforms[go]
        if oid in lasers or go in crowds or not renderer.m_Enabled or not stage.active(tr):
            continue
        name = stage.gos[go].m_Name
        ref = filters[go]
        batch = renderer.m_StaticBatchInfo
        lightmap = maps.get(renderer.m_LightmapIndex, '')
        outdoor = bool(not lightmap and renderer.m_LightProbeUsage and field)
        reflective = bool(volumes and lightmap and renderer.m_ReflectionProbeUsage)
        num, role, part = stage.part(tr)
        keys = []
        for index, ptr in enumerate(renderer.m_Materials):
            material = ptr.m_FileID, ptr.m_PathID
            if material not in cache:
                cache[material] = textures.material(ptr.read())
            key = oid, index
            data = dict(cache[material], Lightmap=lightmap, outdoor=outdoor, reflective=reflective,
                        objectName=name, equipmentId=num, equipmentPart=part, emitter=oid in stage.emitters)
            if name == mask:
                data['stageRole'] = 'mirrorMask'
            elif role:
                data['stageRole'] = role
            if data['stageRole'] == 'emissive':
                if ref.m_PathID not in canvas:
                    canvas[ref.m_PathID] = canvas_coordinates(ref.read())
                data['_canvas'] = canvas[ref.m_PathID][(batch.firstSubMesh if batch.subMeshCount else 0) + index]
            materials[key] = data
            keys.append(key)
        if batch.subMeshCount:
            if batch.subMeshCount != len(keys) or renderer.m_StaticBatchRoot.m_PathID:
                raise ValueError('Unsupported stage batch: ' + name)
            batches[ref.m_PathID].append((batch.firstSubMesh, keys))
        else:
            instances.append((ref, tr, keys, renderer.m_LightmapTilingOffset))
    meshes = []
    for k, ranges in sorted(batches.items()):
        meshes.extend(static_meshes(objects['Mesh'][k].read(), ranges, materials, volumes, field))
    meshes.extend(scene.baked_meshes(instances, materials, field, volumes, allow_large=True))
    if not meshes:
        raise ValueError('Stage has no visible geometry')
    refs = {}
    lighting['reflections'] = []
    for mesh in meshes:
        attach_canvas(mesh)
        for group in mesh['groups']:
            group.pop('reflective', None)
            index = group.get('reflection', 0)
            if not index:
                continue
            if index not in refs:
                probe = volumes[index - 1][2]
                cube = probe.m_BakedTexture.read()
                lighting['reflections'].append({'size': cube.m_Width, 'intensity': value(probe.m_IntensityMultiplier),
                                                'pixels': scene.reflection_pixels(cube)})
                refs[index] = len(lighting['reflections'])
            group['reflection'] = refs[index]
        mesh['groups'] = batch_materials(mesh['groups'])
    return meshes


def screens(meshes):
    for i, mesh in enumerate(meshes):
        for j, group in enumerate(mesh['groups']):
            if group['stageRole'] == 'screen':
                ids = set(group['triangles'])
                axes = list(zip(*(mesh['pos'][v*3:v*3+3] for v in ids)))
                yield {'mesh': i, 'group': j, 'material': group['name'],
                       'boundsMin': list(map(min, axes)), 'boundsMax': list(map(max, axes))}


def export(source, output, shared=None, *, verbose=False):
    name = asset_name(source.name)
    env = bundle(source)
    stage = Stage(env)
    textures = Textures(bundle(shared or source.parent / 'environment-shader'), output)
    output.mkdir(exist_ok=True, parents=True)
    equipment = stage.equipment(textures)
    equipment['audience'] = stage.audience(output)
    data = {'name': name}
    settings = next(iter(stage.objects['RenderSettings'].values())).read()
    if settings.m_SkyboxMaterial.m_FileID > 1:
        data.update(scene.sky_settings(source, settings, output, env))
    meshes = geometry(stage, textures, data, equipment.get('mirror', {}).get('mask'))
    equipment['screens'] = list(screens(meshes))
    write_json(output / 'lighting.json', compose(scene_profiles(env)))
    write_json(output / 'equipment.json', equipment)
    write_json(output / (name + '.json'), dict(data, meshes=meshes))
    if verbose:
        print(name, len(meshes), 'meshes', sum(len(m['groups']) for m in meshes), 'groups',
              len(textures.names), 'maps', len(equipment['screens']), 'screens',
              len(equipment['lights']), 'lights', len(equipment['lasers']), 'lasers')


if __name__ == '__main__':
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('source', type=Path)
    parser.add_argument('--shared', type=Path, help='environment-shader bundle (default: beside the stage)')
    parser.add_argument('--output', type=Path, required=True)
    args = parser.parse_args()
    export(args.source, args.output, args.shared, verbose=True)
