"""Prepare local, engine-neutral mesh data from supplied Unity model bundles."""
import argparse
from base64 import b64encode
from collections import deque
import gzip
import hashlib
from io import BytesIO
import json
from pathlib import Path
import re
import struct

from UnityPy.enums import TextureFormat
from UnityPy.helpers.MeshHelper import MeshHandler
from .octo_source import decrypt_bundle
from .unity import load_bundle


def vec(v):
    return [round(getattr(v, k), 7) for k in 'xyz']


def flatten(rows):
    return [round(n, 7) for row in rows for n in row]


def asset_name(key):
    # The two Nagisa casual bundles use an embedded space in texture names.
    # Keep URL/file names unambiguous without relaxing path validation.
    if key.startswith('t_chr_'):
        key = key.replace(' ', '_20_')
    if not re.fullmatch(r'[\w.-]+', key, re.ASCII) or key.startswith('.'):
        raise ValueError('Invalid asset name')
    return key


def shader_names(source, *, path=None):
    path = path or source / 'actor-shader'
    if not path.exists():
        return {}
    shaders = load_bundle(decrypt_bundle(path.read_bytes(), 'actor-shader'))
    return {obj.path_id: obj.read().m_ParsedForm.m_Name.rsplit('/', 1)[-1]
            for obj in shaders.objects if obj.type.name == 'Shader'}


ASTC_BLOCKS = {
    TextureFormat.ASTC_RGB_4x4: 4,
    TextureFormat.ASTC_RGB_6x6: 6,
    TextureFormat.ASTC_RGB_10x10: 10,
}


def write_mipmaps(texture, stream):
    """Wrap the original ASTC blocks in KTX 1 without resampling or transcoding."""
    width, height = texture.m_Width, texture.m_Height
    levels = texture.m_MipCount
    block = ASTC_BLOCKS.get(texture.m_TextureFormat)
    if (not block or not 0 < width <= 8192 or not 0 < height <= 8192 or
            levels != max(width, height).bit_length() or texture.m_ColorSpace not in (0, 1)):
        raise ValueError('Invalid mipmap dimensions, format or color space')
    raw = memoryview(texture.get_image_data())
    # KHR_texture_compression_astc_ldr. RGB and RGBA share the same
    # 128-bit block representation. Linear and sRGB use distinct samplers.
    internal = {4: 0x93B0, 6: 0x93B4, 10: 0x93BB}[block] + (0x20 if texture.m_ColorSpace else 0)
    stream.write(struct.pack('<12s13I', b'\xabKTX 11\xbb\r\n\x1a\n', 0x04030201, 0, 1,
                             0, internal, 0x1908, width, height, 0, 0, 1, levels, 0))
    offset = 0
    for level in range(levels):
        w, h = max(1, width >> level), max(1, height >> level)
        size = ((w + block - 1) // block) * ((h + block - 1) // block) * 16
        if offset + size > len(raw):
            raise ValueError('Truncated ASTC mipmap')
        stream.write(struct.pack('<I', size))
        stream.write(raw[offset:offset + size])
        offset += size
    if offset != len(raw):
        raise ValueError('Unexpected trailing ASTC data')


def mipmap_key(texture, out):
    # Different costumes reuse some Unity texture names with different
    # pixels. Key the complete payload, including color space, dimensions and
    # all mip levels. Actor and environment maps have different wrap modes.
    namespace = 't_chr_' if texture.m_Name.startswith('t_chr_') else 't_env_'
    data = BytesIO()
    write_mipmaps(texture, data)
    pixels = data.getbuffer()
    key = namespace + hashlib.sha256(pixels).hexdigest() + '.ktx'
    path = out / (key + '.gz')
    if not path.exists():
        tmp = path.with_suffix('.tmp')
        try:
            with tmp.open('wb') as file, gzip.GzipFile(
                    filename='', fileobj=file, mode='wb', compresslevel=3, mtime=0) as stream:
                stream.write(pixels)
            tmp.replace(path)
        finally:
            tmp.unlink(missing_ok=True)
    return key


def texture_key(texture, out):
    name = asset_name(texture.m_Name)
    if (re.fullmatch(r't_chr_[\w-]+', name, re.ASCII) and
            texture.m_TextureFormat in ASTC_BLOCKS and texture.m_MipCount > 1):
        return mipmap_key(texture, out)
    path = out / (name + '.png')
    if not path.exists():
        texture.image.save(path)
    return name


def material_data(material, out, shaders):
    props = material.m_SavedProperties
    keywords = set(material.m_ValidKeywords or [])
    data = {'name': material.m_Name, 'program': shaders.get(material.m_Shader.m_PathID, ''),
            'queue': material.m_CustomRenderQueue, 'vertexColor': '_VERTEXCOLOR_ON' in keywords,
            'alphaClip': '_ALPHATEST_ON' in keywords}
    # Manager parts carry their own Solis/Actor/Ghost shaders inside each bundle.
    if material.m_Shader.m_PathID and not material.m_Shader.m_FileID:
        shader = material.m_Shader.read().m_ParsedForm.m_Name
        data['program'] = shader.rsplit('/', 1)[-1]
        if '/Ghost/' in shader:
            data['ghost'] = True
    for key, value in props.m_Colors:
        if key in ('_SpecularThreshold', '_LayerWeight', '_MultiplyColor', '_BaseColor',
                   '_MultiplyOutlineColor', '_OutlineColor', '_EmissionColor', '_ShadeColor'):
            data[key[1:]] = [round(getattr(value, k), 7) for k in 'rgba']
    for key, value in props.m_Floats:
        if key in ('_Cull', '_Cutoff', '_AlphaControl', '_HighLightLevel', '_SpecularAdd',
                   '_EnableLayerMap', '_EnableEmission'):
            data[key[1:]] = round(value, 7)
    for key, slot in material.m_SavedProperties.m_TexEnvs:
        tex = slot.m_Texture
        if key not in ('_BaseMap', '_ShadeMap', '_DefMap', '_LayerMap', '_EmissionMap') or not tex.m_PathID or tex.m_FileID:
            continue
        data[key[1:]] = texture_key(tex.read(), out)
    return data


def surface_streams(mesh):
    # Packed Unity normals can include a fourth padding component. Replay
    # consumes tightly packed XYZ and RGBA regardless of the vertex layout.
    count = len(mesh.m_Vertices)
    def stream(rows, size, *, required=False):
        if not rows and not required:
            return []
        if not rows or len(rows) != count or any(len(row) < size for row in rows):
            raise ValueError('Incomplete mesh vertex stream')
        return [row[:size] for row in rows]

    colors = stream(mesh.m_Colors, 4)
    return {'uv': flatten(stream(mesh.m_UV0, 2, required=True)), 'uv2': flatten(stream(mesh.m_UV1, 2)),
            'normals': flatten(stream(mesh.m_Normals, 3)),
            'colors': b64encode(bytes(int(c) for row in colors for c in row)).decode('ascii')}


def mesh_data(renderer, out, shaders):
    source = renderer.m_Mesh.read()
    mesh = MeshHandler(source)
    mesh.process()
    # Keep Unity coordinates, winding, UVs and sparse blend-shape deltas.
    shapes = []
    for channel in source.m_Shapes.channels:
        shape = source.m_Shapes.shapes[channel.frameIndex]
        offsets = source.m_Shapes.vertices[shape.firstVertex:shape.firstVertex+shape.vertexCount]
        if offsets:
            shapes.append({'name': channel.name, 'hash': str(channel.nameHash),
                           'delta': flatten([[v.index, *vec(v.vertex)] for v in offsets])})
    def four(rows):
        return flatten([(list(row)+[0]*4)[:4] for row in rows])
    # Unity omits the weight stream for rigid, single-influence vertices.
    weights = mesh.m_BoneWeights or []
    if not weights and all(len(j) == 1 for j in mesh.m_BoneIndices):
        weights = [[1]] * len(mesh.m_Vertices)
    if len(weights) != len(mesh.m_Vertices):
        raise ValueError('Incomplete bone weights')
    return {'name': source.m_Name, 'pos': flatten(mesh.m_Vertices), 'shapes': shapes,
            **surface_streams(mesh),
            'joints': four(mesh.m_BoneIndices or []), 'weights': four(weights),
            'bones': [b.read().m_GameObject.read().m_Name for b in renderer.m_Bones],
            'bind': flatten([[getattr(p, f'e{i}{j}') for i in range(4) for j in range(4)]
                             for p in source.m_BindPose]),
            'groups': [{'triangles': flatten(triangles), **material_data(mat.read(), out, shaders)}
                       for triangles, mat in zip(mesh.get_triangles(), renderer.m_Materials, strict=True)]}


def rigid_props(env, out, shaders):
    # A two-handed prop can have two different meshes and two attachment bones.
    transforms, sources = {}, {}
    for obj in env.objects:
        if obj.type.name == 'Transform':
            tr = obj.read()
            transforms[tr.m_GameObject.m_PathID] = tr
        elif obj.type.name == 'MeshFilter':
            mesh = obj.read()
            sources[mesh.m_GameObject.m_PathID] = mesh.m_Mesh
    for obj in env.objects:
        if obj.type.name != 'MeshRenderer' or not (renderer := obj.read()).m_Enabled:
            continue
        key = renderer.m_GameObject.m_PathID
        geo = transforms[key]
        anchor = geo.m_Father.read()
        # Attachments in these bundles have no extra rotation or scaling.
        # Reject new formats instead of silently losing those transforms.
        for tr in (geo, anchor):
            if vec(tr.m_LocalRotation) != [0, 0, 0] or vec(tr.m_LocalScale) != [1, 1, 1]:
                raise ValueError('Unexpected rigid prop transform')
        joint = anchor.m_GameObject.read().m_Name
        if joint != 'Skl_Root':
            joint = joint.rsplit('_', 1)[0]
        if joint not in ('LeftHand1_I', 'RightHand1_I', 'Reference', 'Head', 'Skl_Root'):
            raise ValueError('Unknown prop attachment ' + joint)
        mesh = MeshHandler(sources[key].read())
        mesh.process()
        count = len(mesh.m_Vertices)
        offset = [a + b for a, b in zip(vec(geo.m_LocalPosition), vec(anchor.m_LocalPosition))]
        yield {'name': geo.m_GameObject.read().m_Name, 'prop': True,
               'pos': flatten([[x + d for x, d in zip(v, offset)] for v in mesh.m_Vertices]),
               **surface_streams(mesh),
               'shapes': [], 'joints': [0]*4*count, 'weights': [1, 0, 0, 0]*count,
               'bones': [joint], 'bind': [int(i % 5 == 0) for i in range(16)],
               'groups': [{'triangles': flatten(tri), **material_data(mat.read(), out, shaders)}
                          for tri, mat in zip(mesh.get_triangles(), renderer.m_Materials, strict=True)]}


def furisode_rig(data, transforms):
    # VLActorRigFurisodeBone lives on a controller, separate from the cuff
    # joint that it moves. The two references select upper arm and forearm.
    def joint(key):
        ref = data[key]
        if ref['m_FileID'] or ref['m_PathID'] not in transforms:
            raise ValueError('Missing furisode joint: ' + key)
        return transforms[ref['m_PathID']].read().m_GameObject.read().m_Name

    connections = []
    for key, settings in data.items():
        if key.startswith('_connection'):
            offset = [settings['posOffset'][axis] for axis in 'xyz']
            connections.append(dict(settings, name=key.removeprefix('_connection'), posOffset=offset))
    return dict(target=joint('_target'), arm=joint('_referenceBoneA'),
                forearm=joint('_referenceBoneB'), connections=connections)


def upper_cloth_rig(anchor, data, transforms):
    # ActorSwingBreastBone drives both sides from a single spine anchor.
    # The endpoint references and arm correction curves belong to this rig.
    def joint(key):
        ref = data[key]
        if ref['m_FileID'] or ref['m_PathID'] not in transforms:
            raise ValueError('Missing upper cloth joint: ' + key)
        return transforms[ref['m_PathID']].read().m_GameObject.read().m_Name

    def curve(key):
        fields = ('time', 'value', 'inSlope', 'outSlope', 'inWeight', 'outWeight', 'weightedMode')
        return [{k: frame[k] for k in fields} for frame in data[key]['m_Curve']]

    limit = data['limitInfo']
    axes = [limit['axis' + k] for k in 'XYZ']
    return dict(anchor=anchor, left=joint('leftBreast'), right=joint('rightBreast'),
                leftTip=joint('leftBreastEnd'), rightTip=joint('rightBreastEnd'),
                leftArm=joint('leftLowerArm'), rightArm=joint('rightLowerArm'),
                useArmCorrection=bool(data['useArmCorrection']), weight=data['m_Weight'],
                damping=data['damping'], stiffness=data['stiffness'], spring=data['spring'],
                average=data['average'], low=[float(a['x']) if limit['useLimit'] else -180. for a in axes],
                high=[float(a['y']) if limit['useLimit'] else 180. for a in axes],
                upCurve=curve('upCurve'), sideCurve=curve('sideCurve'))


def order_swing_rows(nodes, parents, referenced, layers, endpoints):
    # SortDynamicBone defers reference-limited joints and their descendants.
    # SortChainLayers then moves the entire authored row if it touches one.
    delayed = set(referenced)
    if delayed:
        children = {}
        for child, parent in parents.items():
            children.setdefault(parent, []).append(child)
        queue = deque(delayed)
        while queue:
            for child in children.get(queue.popleft(), ()):
                if child not in delayed:
                    delayed.add(child)
                    queue.append(child)
        for node in nodes:
            if node['name'] in delayed:
                node['secondary'] = True
    spans = []
    for layer in layers:
        row = [endpoints.get(b['m_PathID']) if not b['m_FileID'] else None for b in layer['bones']]
        deferred = any(name in delayed for name in row)
        # Preserve authored adjacency. A missing endpoint breaks a strand.
        for left, right in zip(row, row[1:]):
            if left and right and left != right and layer['radius'] > 0:
                span = dict(left=left, right=right, radius=layer['radius'])
                if deferred:
                    span['deferred'] = True
                spans.append(span)
    return spans


def secondary_rig(env):
    nodes, drivers, sleeves, layers = [], [], [], []
    upper_cloth = {}
    endpoints = {}
    referenced = set()
    transforms = {obj.path_id: obj for obj in env.objects if obj.type.name == 'Transform'}
    for obj in env.objects:
        if obj.type.name != 'MonoBehaviour':
            continue
        component = obj.read()
        if not component.m_Enabled:
            continue
        data = obj.read_typetree()
        if 'chains' in data and 'rootBones' in data:
            layers.extend(layer for layer in data['chains']['layers'] if layer['active'])
            continue
        if '_connectionRollArmRotX' in data:
            sleeves.append(furisode_rig(data, transforms))
            continue
        if 'breastCollider' in data:
            # Certain jackets have a second, distinct cloth layer on Spine2.
            # Apply both in GameObject component order, not bundle ID order.
            owner = component.m_GameObject.read()
            key = getattr(obj, 'path_id', None)
            if key in upper_cloth:
                raise ValueError('Multiple upper cloth references to the same controller')
            order = next((i for i, part in enumerate(getattr(owner, 'm_Component', ()))
                          if part.component.m_PathID == key), 0)
            upper_cloth[key] = (order, upper_cloth_rig(owner.m_Name, data, transforms))
            continue
        if '_axisData' not in data and 'dynamicCollider' not in data:
            continue
        name = component.m_GameObject.read().m_Name
        if '_axisData' in data:
            if data['_transformType'] != 1 or data['_calcType'] != 0:
                continue
            # Hair binds to a named actor joint. Clothing binds directly to a Transform.
            ref = transforms.get(data['_referenceBone']['m_PathID'])
            source = ref.read().m_GameObject.read().m_Name if ref else data['_referenceActorBoneName']
            if not source:
                continue
            axes = data['_axisData']
            if not data['_useAxisMask']:
                axis = data['_axisType']
                axes = [dict(coefficient=data['_coefficient'] if i == axis else 0,
                             outputAxisType=data['_outputAxisType'] if i == axis and data['_useCustomOutput'] else i,
                             min=data['_min'], max=data['_max']) for i in range(3)]
            # Position outputs (notably Hair_Move) are offsets in metres per
            # degree. A stored output type only applies to custom routing.
            translate = bool(data['_useCustomOutput'] and data['_outputTransformType'] == 0)
            mask = data['_axisMask'] if data['_useAxisMask'] else (1 << data['_axisType'])
            drivers.append(dict(name=name, source=source, rotationOrder=data['_rotationOrder'], translate=translate,
                                mult=[a['coefficient'] if mask & (1 << i) else 0 for i, a in enumerate(axes)],
                                axis=[a['outputAxisType'] for a in axes],
                                low=[a['min'] for a in axes], high=[a['max'] for a in axes]))
        else:
            endpoints[obj.path_id] = name
            # A non-null reference can live in a shared costume bundle.
            if data.get('referenceLimitInfo', {}).get('bone', {}).get('m_PathID'):
                referenced.add(name)
            limit = data['limitInfo']
            axes = [limit['axis'+k] for k in 'XYZ']
            nodes.append(dict(name=name, radius=data['dynamicCollider']['float_A'],
                              mask=data['dynamicCollider']['collisionMask'],
                              damping=data['damping'], spring=data['spring'], stiffness=data['stiffness'],
                              mass=data['mass'], low=[a['x'] if limit['useLimit'] else -180 for a in axes],
                              high=[a['y'] if limit['useLimit'] else 180 for a in axes]))
    rig = dict(swings=nodes, drivers=drivers)
    parents = {}
    if referenced:
        for obj in transforms.values():
            tr = obj.read()
            if tr.m_Father.path_id in transforms:
                parents[tr.m_GameObject.read().m_Name] = tr.m_Father.read().m_GameObject.read().m_Name
    spans = order_swing_rows(nodes, parents, referenced, layers, endpoints)
    if spans:
        rig['spans'] = spans
    if sleeves:
        rig['furisode'] = sleeves
    if upper_cloth:
        layers = [data for _, data in sorted(upper_cloth.values(), key=lambda layer: layer[0])]
        rig['upperCloth'] = layers[0]
        if len(layers) > 1:
            rig['extraCloth'] = layers[1:]
    return rig


def colliders(env):
    # ProcessBones registers static capsules breadth first, with siblings
    # in Transform.GetChild order. Each contact moves the input to the next.
    transforms = {}
    groups = {}
    objects = {}
    for obj in env.objects:
        if obj.type.name == 'Transform':
            transforms[obj.path_id] = obj.read()
            continue
        if obj.type.name != 'MonoBehaviour':
            continue
        component = obj.read()
        if not component.m_Enabled:
            continue
        # The type tree is embedded even when the MonoScript lives in another bundle.
        shape = obj.read_typetree().get('staticCollider')
        if not shape:
            continue
        owner = component.m_GameObject
        if owner.path_id not in groups:
            objects[owner.path_id] = owner.read()
            groups[owner.path_id] = []
        groups[owner.path_id].append((obj.path_id, shape))

    queue = deque(t for t in transforms.values() if not t.m_Father.path_id)
    rank = {}
    while queue:
        tr = queue.popleft()
        rank[tr.m_GameObject.path_id] = len(rank)
        queue.extend(transforms[c.path_id] for c in tr.m_Children if c.path_id in transforms)

    for key in sorted(groups, key=lambda k: rank.get(k, len(rank))):
        entries = groups[key]
        if len(entries) > 1:
            order = {item.component.path_id: i for i, item in enumerate(objects[key].m_Component)}
            entries.sort(key=lambda pair: order.get(pair[0], len(order)))

        for _, shape in entries:
            def point(label):
                return [round(shape['vector3_'+label][axis], 6) for axis in 'xyz']

            yield dict(name=objects[key].m_Name, kind=shape['type'], mask=shape['collisionMask'],
                       a=point('A'), b=point('B'), ra=shape['float_A'], rb=shape['float_B'])


def face_controls(env):
    data = {}
    for obj in env.objects:
        if obj.type.name != 'MonoBehaviour':
            continue
        component = obj.read()
        if not component.m_Enabled or not component.m_Script.m_PathID:
            continue
        kind = component.m_Script.read().m_Name
        if kind == 'VLActorEyeHighlight':
            # Indices include channels without vertex deltas. Resolve to the
            # original hash before the runtime filters empty shapes.
            channels = component.target.read().m_Mesh.read().m_Shapes.channels
            data['eyeHighlights'] = []
            for binding in component.blendShapes:
                if not 0 <= binding.index < len(channels):
                    raise ValueError('Eye highlight channel out of range')
                data['eyeHighlights'].append({'hash': str(channels[binding.index].nameHash),
                                              'value': binding.value})
        elif kind == 'VLActorFaceTargetCorrection':
            curves = obj.read_typetree()['angleCurve']
            if len(curves) != 4 or any(not curve['m_Curve'] for curve in curves):
                raise ValueError('Expected four face angle curves')
            data['angleCurve'] = curves
            data['angleTarget'] = component.target.read().m_GameObject.read().m_Name
    return data


def shadow_bounds(renderers, kind):
    # The controller combines the original local renderer boxes before
    # transforming them into world space. Body bounds come from live bones.
    if kind == 'body' or not renderers:
        return {}
    root = renderers[0].m_RootBone
    if not root.m_PathID:
        return {}
    boxes = [r.m_AABB for r in renderers]
    limits = []
    for sign, op in [(-1, min), (1, max)]:
        for axis in 'xyz':
            limits.append(round(op(getattr(box.m_Center, axis) + sign * getattr(box.m_Extent, axis)
                                   for box in boxes), 7))
    return {'shadowRoot': root.read().m_GameObject.read().m_Name, 'shadowBox': limits}


def export(source, out, shaders=None, *, name=None):
    name = asset_name(name or source.name)
    if shaders is None:
        shaders = shader_names(source.parent)
    env = load_bundle(decrypt_bundle(source.read_bytes(), name))
    nodes, meshes, renderers = [], [], []
    for obj in env.objects:
        if obj.type.name == 'Transform':
            tr = obj.read()
            parent = tr.m_Father.read().m_GameObject.read().m_Name if tr.m_Father.m_PathID else ''
            nodes.append({'name': tr.m_GameObject.read().m_Name, 'parent': parent,
                          'position': vec(tr.m_LocalPosition), 'scale': vec(tr.m_LocalScale),
                          'rotation': [*vec(tr.m_LocalRotation), tr.m_LocalRotation.w]})
        elif obj.type.name == 'SkinnedMeshRenderer' and (renderer := obj.read()).m_Enabled:
            renderers.append(renderer)
            meshes.append(mesh_data(renderer, out, shaders))
    if not meshes and name.startswith(('mdl_prp_', 'mdl_oth_')):
        nodes, meshes = [], sorted(rigid_props(env, out, shaders), key=lambda mesh: mesh['name'])
    if not meshes:
        raise ValueError('No visible skinned meshes')
    file = out / (name + '.json')
    tmp = file.with_suffix('.tmp')
    data = {'nodes': nodes, 'meshes': meshes}
    if name.endswith(('_face', '_hair')):
        data.update(shadow_bounds(renderers, name.rsplit('_', 1)[1]))
    if name.endswith(('_hair', '_body')):
        data.update(secondary_rig(env))
    if name.endswith('_face'):
        data.update(face_controls(env))
    if name.endswith(('_body', '_face')):
        data['colliders'] = list(colliders(env))
    tmp.write_text(json.dumps(data, separators=(',', ':'), allow_nan=False))
    tmp.replace(file)


def main():
    cli = argparse.ArgumentParser(description=__doc__)
    cli.add_argument('source', type=Path)
    cli.add_argument('--output', type=Path, default=Path('.local/replay/models'))
    cli.add_argument('--incremental', action='store_true')
    args = cli.parse_args()
    args.output.mkdir(parents=True, exist_ok=True)
    errors = []
    shaders = shader_names(args.source)
    for source in sorted(args.source.glob('mdl_*')):
        if not source.name.endswith(('_body', '_face', '_hair', '_smartphone')):
            continue
        # Refresh the rigid prop even for existing exports with padded normals.
        if args.incremental and not source.name.endswith('_smartphone'):
            if (args.output / (source.name + '.json')).is_file():
                continue
        try:
            export(source, args.output, shaders)
        except (ValueError, KeyError, AttributeError) as exc:
            errors.append((source.name, str(exc)))
    models = sorted(p.stem for p in args.output.glob('mdl_*.json'))
    (args.output.parent / 'models.json').write_text(json.dumps(models))
    print(len(models), 'model components', errors)
    if errors:
        raise SystemExit(1)


if __name__ == '__main__':
    main()
