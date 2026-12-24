"""Export ADV geometry, baked lightmaps, sky and materials for the replay camera."""
import argparse
from base64 import b64encode
from collections import defaultdict
import json
import math
import re
from pathlib import Path

from PIL import Image
from UnityPy.enums import TextureFormat
from UnityPy.export.Texture2DConverter import parse_image_data
from UnityPy.helpers.MeshHelper import MeshHandler

from index.replay_models import ASTC_BLOCKS, asset_name, flatten, mipmap_key
from index.octo_source import decrypt_bundle
from index.unity import load_bundle


def rgba(value):
    return [round(getattr(value, key), 7) for key in 'rgba']


def srgb(value):
    linear = value / 255
    return round(255 * (12.92 * linear if linear <= .0031308 else 1.055 * linear**(1 / 2.4) - .055))


def save_map(image, name, output):
    path = output / (asset_name(name) + '.png')
    if path.exists():
        with Image.open(path) as old:
            if old.size != image.size or old.tobytes() != image.tobytes():
                raise ValueError('Conflicting environment texture: ' + name)
    else:
        temp = path.with_suffix('.png.tmp')
        image.save(temp, format='PNG', compress_level=3)
        temp.replace(path)
    return name


def material_map(slot, output, textures, shared, *, raw=False):
    assert (slot.m_Scale.x, slot.m_Scale.y, slot.m_Offset.x, slot.m_Offset.y) == (1, 1, 0, 0)
    ref = slot.m_Texture
    if not ref.m_PathID:
        return ''
    tid = ref.m_FileID, ref.m_PathID, raw
    if tid not in textures:
        tex = shared[ref.m_PathID].read() if ref.m_FileID else ref.read()
        wrap = 1 if tex.m_Name.startswith('t_prp_') else 0
        assert tex.m_TextureSettings.m_WrapU == tex.m_TextureSettings.m_WrapV == wrap
        # Keep the complete authored chains for color, coverage and surface
        # detail. The GPU chooses the level for each shot, including close-ups.
        if (tex.m_StreamingMipmaps and tex.m_MipCount > 2 and tex.m_TextureFormat in ASTC_BLOCKS
                and re.fullmatch(r't_env_[\w-]+_(?:alb|alp|nml|def)', tex.m_Name, re.ASCII)):
            if raw and tex.m_ColorSpace != 0:
                raise ValueError('Expected a linear environment normal map: ' + tex.m_Name)
            textures[tid] = mipmap_key(tex, output)
            return textures[tid]
        image = tex.image
        if raw:
            # The environment shaders unpack XYZ directly from linear RGB.
            if tex.m_ColorSpace != 0:
                raise ValueError('Expected a linear environment normal map: ' + tex.m_Name)
        else:
            # UnityWebRequestTexture creates sRGB textures. Encode linear material
            # channels once for that sampler, retaining the authored smoothness alpha.
            if tex.m_ColorSpace == 0:
                image = image.convert('RGBA').point([srgb(i) for i in range(256)] * 3 + list(range(256)))
        key = 'adv_' + tex.m_Name if wrap else tex.m_Name
        textures[tid] = save_map(image, key, output)
    return textures[tid]


def material_settings(material, output, textures, shared, *, use_probes):
    props = material.m_SavedProperties
    slots, colors, floats = map(dict, (props.m_TexEnvs, props.m_Colors, props.m_Floats))
    data = {'name': material.m_Name, 'Cull': floats.get('_Cull', 2), 'alphaClip': '_ALPHATEST_ON' in (material.m_ValidKeywords or []),
            'transparent': floats.get('_Surface') == 1,
            'BaseColor': rgba(colors['_Color']), 'EmissionColor': rgba(colors['_EmissionColor'])}
    if ((material.m_Name.startswith('m_water_') or material.m_Name in ('Sea', 'SolisWater'))
            and ('_DitherPattern' in slots or '_REFLECTION_PLANARREFLECTION' in (material.m_ValidKeywords or []))):
        # The coast uses a custom planar reflection pass. Approximate it with
        # the scene probe and the water tint on the standard replay shader.
        data.update(Cutoff=floats['_Cutoff'], Smoothness=floats['_Glossiness'], Metallic=0,
                    BaseMap='', DefMap='')
        return data
    for field in ('Cutoff', 'Smoothness', 'Metallic'):
        data[field] = round(floats['_' + field], 7)
    for field in ('BaseMap', 'DefMap'):
        data[field] = material_map(slots['_' + field], output, textures, shared)
    if use_probes and '_BumpMap' in slots:
        data['BumpMap'] = material_map(slots['_BumpMap'], output, textures, shared, raw=True)
    return data


def rgbm_map(texture, name, output):
    if texture.m_ColorSpace != 1 or texture.m_LightmapFormat != 2:
        raise ValueError('Expected a Unity RGBM lightmap: ' + texture.m_Name)
    return save_map(texture.image, name, output)


def embedded_sky(material):
    shader = material.m_Shader.read().m_ParsedForm.m_Name
    props = material.m_SavedProperties
    if shader == 'Skybox/Cubemap':
        # A black tint multiplies every face by zero, including HDR values.
        if not any(rgba(dict(props.m_Colors)['_Tint'])[:3]):
            return {'SkyMode': 'black'}
    if shader == 'Skybox/Procedural' and material.m_Name == 'Default-Skybox':
        return {'SkyMode': 'procedural'}
    raise ValueError('Unsupported embedded skybox: ' + material.m_Name)


def sky_settings(source, settings, output, env):
    ref = settings.m_SkyboxMaterial
    target = ref.m_PathID
    if not target:
        return {}
    # Local PPtr IDs are only unique inside a serialized file. A scene and
    # its sharedAssets can both contain object 28 with different types.
    owner = (Path(ref.assetsfile.externals[ref.m_FileID - 1].path).name
             if ref.m_FileID else ref.assetsfile.name)
    if any(obj.path_id == target and obj.assets_file.name == owner and obj.type.name == 'Material'
           for obj in env.objects):
        return embedded_sky(ref.read())
    for path in sorted(source.parent.glob('m_sky_*')):
        sky = load_bundle(decrypt_bundle(path.read_bytes(), path.name))
        for obj in sky.objects:
            if obj.type.name != 'Material' or obj.path_id != target:
                continue
            props = obj.read().m_SavedProperties
            tex = dict(props.m_TexEnvs)['_MainTex'].m_Texture.read()
            floats = dict(props.m_Floats)
            return {'SkyMap': rgbm_map(tex, tex.m_Name, output),
                    'SkyTint': rgba(dict(props.m_Colors)['_Tint']),
                    'SkyExposure': round(floats['_Exposure'], 7),
                    'SkyRotation': round(floats['_Rotation'], 7)}
    raise ValueError('Unresolved sky material: ' + source.name)


def geometry(src):
    mesh = MeshHandler(src)
    mesh.process()
    if mesh.m_UV1 is None:
        # Non-lightmapped props such as the photo studio gift box have only UV0.
        mesh.m_UV1 = mesh.m_UV0
    assert len(mesh.m_UV0) == len(mesh.m_Vertices) == len(mesh.m_UV1)
    indices = []
    for sub, triangles in zip(src.m_SubMeshes, mesh.get_triangles(), strict=True):
        assert not sub.baseVertex
        group = flatten(triangles)
        assert len(group) == sub.indexCount and len(group) % 3 == 0
        assert sub.firstVertex <= min(group) <= max(group) < sub.firstVertex + sub.vertexCount <= len(mesh.m_Vertices)
        indices.append(group)
    return (mesh.m_Vertices, flatten(mesh.m_UV0), mesh.m_UV1, indices,
            [n[:3] for n in mesh.m_Normals], mesh.m_Tangents)


def unit(vector):
    length = math.hypot(*vector) or 1
    return tuple(v / length for v in vector)


def world_vectors(vertices, transform, mode='point'):
    # Unity applies scale, quaternion rotation and translation at each level.
    # Applying the chain in order also preserves non-uniform parent scaling.
    mirrored = False
    while transform:
        s, q, p = transform.m_LocalScale, transform.m_LocalRotation, transform.m_LocalPosition
        mirrored ^= s.x * s.y * s.z < 0
        px, py, pz = (p.x, p.y, p.z) if mode == 'point' else (0, 0, 0)
        points = []
        for x, y, z in vertices:
            if mode == 'normal':
                # Inverse transpose of each local scale followed by its rotation.
                x, y, z = x / s.x, y / s.y, z / s.z
            elif mode in ('point', 'tangent'):
                x, y, z = x * s.x, y * s.y, z * s.z
            # Rotate v with t = 2 * cross(q.xyz, v), v' = v + q.w * t + cross(q.xyz, t).
            tx, ty, tz = 2*(q.y*z - q.z*y), 2*(q.z*x - q.x*z), 2*(q.x*y - q.y*x)
            points.append((px + x + q.w*tx + q.y*tz - q.z*ty,
                           py + y + q.w*ty + q.z*tx - q.x*tz,
                           pz + z + q.w*tz + q.x*ty - q.y*tx))
        vertices = points
        transform = transform.m_Father.read() if transform.m_Father.m_PathID else None
    return vertices, mirrored


def directional_lights(lights, transforms, sun_id, settings):
    # Lightmaps include the mixed sun, while probe-lit objects use its
    # occlusion channel. A realtime fill light affects both paths.
    sun_index = -1
    for light in lights:
        if not light.m_Enabled or light.m_Type != 1 or light.m_Lightmapping == 2:
            continue
        tr = transforms[light.m_GameObject.m_PathID]
        parent = tr
        while parent and parent.m_GameObject.read().m_IsActive:
            parent = parent.m_Father.read() if parent.m_Father.m_PathID else None
        if parent or light.m_Intensity <= 0:
            continue
        if light.object_reader.path_id == sun_id:
            name = 'Sun'
            sun_index = light.m_BakingOutput.probeOcclusionLightIndex
        elif light.m_Lightmapping == 4:
            name = 'Fill'
        else:
            continue
        direction, _ = world_vectors([(0, 0, -1)], tr, 'direction')
        settings[name + 'Dir'] = [round(v, 7) for v in unit(direction[0])]
        color = rgba(light.m_Color)[:3]
        settings[name + 'Color'] = [
            round(light.m_Intensity * (c / 12.92 if c <= .04045 else ((c + .055) / 1.055)**2.4), 7)
            for c in color]
    return sun_index


def dot(a, b):
    return a[0]*b[0] + a[1]*b[1] + a[2]*b[2]


def difference(a, b):
    return a[0]-b[0], a[1]-b[1], a[2]-b[2]


class ProbeField:
    """Evaluate Unity's baked probe tetrahedra at the original renderer centers."""

    def __init__(self, tree, sun_index):
        data = tree['m_Data']
        mesh = data['m_Tetrahedralization']
        self.points = [tuple(p[k] for k in 'xyz') for p in data['m_Positions']]
        self.rays = [tuple(p[k] for k in 'xyz') for p in mesh['m_HullRays']]
        self.cells = []
        for cell in mesh['m_Tetrahedra']:
            ids = [cell[f'indices[{i}]'] for i in range(4)]
            matrix = [[cell['matrix'][f'e{i}{j}'] for j in range(4)] for i in range(3)]
            self.cells.append((ids, matrix))
        self.coeffs = [[row[f'sh[{k:2d}]'] for k in range(27)] for row in tree['m_BakedCoefficients']]
        for i, row in enumerate(tree['m_BakedLightOcclusion']):
            channels = row['m_ProbeOcclusionLightIndex']
            if sun_index >= 0 and sun_index in channels:
                self.coeffs[i].append(row['m_Occlusion'][channels.index(sun_index)])
        for row in self.coeffs:
            if len(row) == 27:
                row.append(1.)

    def hull_weights(self, p, ids, matrix, *, reverse=False):
        # The outer cells extend their three corners along m_HullRays. Unity
        # stores the plane intersection polynomial with a cubic (-1) or
        # quadratic (-2) leading term. Find the outward distance, then the
        # barycentrics on that expanded triangle.
        c = dot(matrix[2], p) + matrix[2][3]
        if (c > 1e-6) != reverse:
            return None
        a, b = [dot(row, p) + row[3] for row in matrix[:2]]
        cubic = ids[3] == -1

        def plane(t):
            value = (((t if cubic else 0) + a)*t + b)*t + c
            return -value if reverse else value

        lo, hi = 0., 1.
        if reverse and cubic:
            # The outward rays of a narrow hull face can converge before
            # diverging. The first crossing is before the local minimum,
            # even if the cubic has returned above zero at t=1.
            det = a*a - 3*b
            if det <= 0:
                return None
            hi = (math.sqrt(det) - a)/3
            if hi <= 0 or plane(hi) < 0:
                return None
        else:
            while plane(hi) < 0:
                if hi >= 65536:
                    return None
                hi *= 2
        for _ in range(24):
            mid = (lo + hi)*.5
            if plane(mid) < 0:
                lo = mid
            else:
                hi = mid
        v0, v1, v2 = [tuple(x + hi*r for x, r in zip(self.points[i], self.rays[i])) for i in ids[:3]]
        u, v, d = difference(v0, v2), difference(v1, v2), difference(p, v2)
        uu, vv, uv, du, dv = dot(u, u), dot(v, v), dot(u, v), dot(d, u), dot(d, v)
        det = uu*vv - uv*uv
        if det <= 1e-12:
            return None
        x, y = (du*vv - dv*uv)/det, (dv*uu - du*uv)/det
        return x, y, 1-x-y

    def sample(self, p):
        for ids, matrix in self.cells:
            if ids[3] < 0:
                weights = self.hull_weights(p, ids, matrix)
            else:
                delta = difference(p, self.points[ids[3]])
                weights = [dot(row, delta) for row in matrix]
                weights.append(1 - sum(weights))
            if weights and min(weights) >= -1e-5:
                cols = zip(*(self.coeffs[i] for i in ids[:len(weights)]))
                return [sum(w*x for w, x in zip(weights, col)) for col in cols]
        for ids, matrix in self.cells:
            if ids[3] < 0:
                weights = self.hull_weights(p, ids, matrix, reverse=True)
                if weights and min(weights) >= -1e-5:
                    cols = zip(*(self.coeffs[i] for i in ids[:3]))
                    return [sum(w*x for w, x in zip(weights, col)) for col in cols]
        raise ValueError(f'No light probe cell at {p}')


def probe_vertices(samples, field, points, normals, tangents, indices, offset=0):
    center = [(min(axis) + max(axis)) * .5 for axis in zip(*(points[i] for i in indices))]
    sh = field.sample(center)
    visibility = round(min(1., max(0., sh[27])), 6)
    for i in indices:
        x, y, z = normal = unit(normals[i])
        # Serialized SH coefficients already include the normalization factors.
        basis = (1, y, z, x, x*y, y*z, 3*z*z-1, z*x, x*x-y*y)
        rgb = [round(max(0., sum(sh[k+j]*v for j, v in enumerate(basis))), 6) for k in (0, 9, 18)]
        tangent = (*unit(tangents[i][:3]), tangents[i][3]) if tangents else None
        samples[i + offset] = (normal, rgb, visibility, tangent)


def reflection_pixels(cube):
    """Preserve Unity's six face-major, prefiltered RGBM mip chains in GPU row order."""
    size = cube.m_Width
    if (cube.m_TextureFormat != TextureFormat.ETC2_RGBA8 or cube.m_ColorSpace != 1 or
            cube.m_Height != size or not 1 <= size <= 512 or size & (size - 1) or
            cube.m_MipCount != size.bit_length() or cube.m_ImageCount != 6):
        raise ValueError('Unsupported reflection cubemap: ' + cube.m_Name)
    levels = [size >> i for i in range(cube.m_MipCount)]
    face_bytes = sum(((n + 3) // 4)**2 * 16 for n in levels)
    data = cube.get_image_data()
    if cube.m_CompleteImageSize != face_bytes or len(data) != 6 * face_bytes:
        raise ValueError('Incomplete reflection cubemap: ' + cube.m_Name)
    rgba8 = bytearray()
    offset = 0
    reader = cube.object_reader
    for _ in range(6):
        for n in levels:
            count = ((n + 3) // 4)**2 * 16
            image = parse_image_data(data[offset:offset + count], n, n, cube.m_TextureFormat,
                                     reader.version, reader.platform, cube.m_PlatformBlob, flip=False)
            rgba8.extend(image.convert('RGBA').tobytes())
            offset += count
    return b64encode(rgba8).decode('ascii')


def reflection_volumes(probes, transforms):
    volumes = []
    for probe in probes:
        ref = probe.m_BakedTexture
        if not probe.m_Enabled or not ref.m_PathID or probe.m_BoxProjection:
            continue
        tr = transforms[probe.m_GameObject.m_PathID]
        parent = tr
        while parent and parent.m_GameObject.read().m_IsActive:
            parent = parent.m_Father.read() if parent.m_Father.m_PathID else None
        if parent:
            continue
        origin = world_vectors([(0, 0, 0)], tr)[0][0]
        center = [v + getattr(probe.m_BoxOffset, k) for v, k in zip(origin, 'xyz')]
        size = [getattr(probe.m_BoxSize, k) for k in 'xyz']
        bounds = [(v - w / 2, v + w / 2) for v, w in zip(center, size)]
        volumes.append((probe.m_Importance, bounds, probe))
    return volumes


def reflection_index(volumes, points):
    # Environment/Default samples a single cube. Choose per original renderer,
    # before static groups with the same material can be combined.
    if not volumes:
        return 0
    bounds = [(min(axis), max(axis)) for axis in zip(*points)]
    if not bounds:
        return 0
    best, selected = None, 0
    for index, (importance, box, _) in enumerate(volumes, 1):
        overlap = [min(b, hi) - max(a, lo) for (a, b), (lo, hi) in zip(bounds, box)]
        if min(overlap) < 0:
            continue
        # Retain planar meshes in the intersection test.
        rank = (importance, -math.prod(b - a for a, b in box),
                math.prod(max(x, 1e-6) for x in overlap))
        if best is None or rank > best:
            best, selected = rank, index
    return selected


def reflection_frames(samples, normals, tangents, indices, offset=0):
    for i in indices:
        t = (*unit(tangents[i][:3]), tangents[i][3]) if tangents else None
        samples[i + offset] = (unit(normals[i]), None, None, t)


def split_mesh(mesh, samples):
    if not samples:
        yield mesh
        return
    for outdoor in (False, True):
        groups = [g for g in mesh['groups'] if g['outdoor'] == outdoor]
        if not groups:
            continue
        ids = sorted({i for g in groups for i in g['triangles']})
        remap = {index: i for i, index in enumerate(ids)}
        part = {'groups': [dict(g, triangles=[remap[i] for i in g['triangles']]) for g in groups]}
        for key, size in (('pos', 3), ('uv', 2), ('uv2', 2)):
            part[key] = [value for i in ids for value in mesh[key][i*size:i*size+size]]
        if outdoor or any(g.get('reflection') for g in groups):
            # Some non-reflective materials can share a batch with lit ones.
            frame = [samples.get(i, ((0, 1, 0), None, None, (1, 0, 0, 1))) for i in ids]
            part['normals'] = [round(v, 6) for normal, *_ in frame for v in normal]
            if all(t is not None for _, _, _, t in frame):
                part['tangents'] = [round(v, 6) for _, _, _, t in frame for v in t]
            if outdoor and all(item[1] is not None for item in frame):
                part['probe'] = [v for _, rgb, _, _ in frame for v in rgb]
                part['sunVisibility'] = [item[2] for item in frame]
        yield part


def baked_meshes(instances, materials, field, volumes, *, allow_large=False):
    # Decode a shared Mesh once, but bake each renderer's own transform and materials.
    cache = {}
    probes = {}
    pos, uv, uv2, groups = [], [], [], defaultdict(list)
    for ref, transform, keys, st in instances:
        key = (ref.m_FileID, ref.m_PathID)
        if key not in cache:
            cache[key] = geometry(ref.read())
        vertices, texcoords, light_uv, indices, normals, tangents = cache[key]
        if len(vertices) > 65535 and not allow_large:
            raise ValueError('Replay mesh exceeds the Unity 16-bit index limit')
        if pos and len(pos) // 3 + len(vertices) > 65535:
            yield from split_mesh({'pos': pos, 'uv': uv, 'uv2': uv2, 'groups': material_groups(groups, materials)}, probes)
            pos, uv, uv2, groups = [], [], [], defaultdict(list)
            probes = {}
        offset = len(pos) // 3
        points, mirrored = world_vectors(vertices, transform)
        outdoor = field and materials[keys[0]]['outdoor']
        reflection = reflection_index(volumes, points) if materials[keys[0]].get('reflective') else 0
        if outdoor or reflection:
            world_normals, _ = world_vectors(normals, transform, 'normal')
            world_tangents = None
            if tangents:
                # Tangents use the linear object transform, not its inverse
                # transpose. Fold Unity's odd-negative-scale sign into w.
                axes, _ = world_vectors([t[:3] for t in tangents], transform, 'tangent')
                world_tangents = [(*axis, -t[3] if mirrored else t[3])
                                  for axis, t in zip(axes, tangents, strict=True)]
            if outdoor:
                probe_vertices(probes, field, points, world_normals, world_tangents, range(len(vertices)), offset)
            else:
                reflection_frames(probes, world_normals, world_tangents, range(len(vertices)), offset)
        pos.extend(flatten(points))
        uv.extend(texcoords)
        uv2.extend(flatten((u * st.x + st.z, v * st.y + st.w) for u, v in light_uv))
        for name, group in zip(keys, indices, strict=True):
            order = reversed(group) if mirrored else group
            groups[name, reflection].extend(offset + i for i in order)
    if pos:
        yield from split_mesh({'pos': pos, 'uv': uv, 'uv2': uv2, 'groups': material_groups(groups, materials)}, probes)


def material_groups(groups, materials):
    return [{**materials[key], 'triangles': indices, 'reflection': reflection}
            for (key, reflection), indices in groups.items()]


def export(source, output, *, verbose=False):
    env = load_bundle(decrypt_bundle(source.read_bytes(), source.name))
    # Some archives include a separate illustration shoot. Object and lightmap
    # indices are local to each scene and cannot be mixed.
    scene = next((cab for obj in env.objects if obj.type.name == 'AssetBundle'
                  for key, cab in obj.read().m_SceneHashes if key == source.name), None)
    objects = [obj for obj in env.objects if not scene or obj.assets_file.name == scene]
    shared = {}
    shader = source.parent / 'environment-shader'
    if shader.is_file():
        assets = load_bundle(decrypt_bundle(shader.read_bytes(), shader.name))
        shared = {obj.path_id: obj for obj in assets.objects if obj.type.name == 'Texture2D'}
    filters = {}
    transforms = {}
    lightmaps = {}
    sky = {}
    lights, sun_id, probes = [], 0, None
    reflections = []
    for obj in objects:
        if obj.type.name == 'MeshFilter':
            f = obj.read()
            filters[f.m_GameObject.m_PathID] = f.m_Mesh
        elif obj.type.name == 'Transform':
            tr = obj.read()
            transforms[tr.m_GameObject.m_PathID] = tr
        elif obj.type.name == 'ReflectionProbe':
            reflections.append(obj.read())
        elif obj.type.name == 'Light':
            lights.append(obj.read())
        elif obj.type.name == 'LightmapSettings':
            light_settings = obj.read()
            probes = light_settings.m_LightProbes
            for index, row in enumerate(light_settings.m_Lightmaps):
                if row.m_Lightmap.m_PathID:
                    name = f't_lm_{source.name}_{index}'
                    lightmaps[index] = rgbm_map(row.m_Lightmap.read(), name, output)
        elif obj.type.name == 'RenderSettings':
            settings = obj.read()
            sky = sky_settings(source, settings, output, env)
            sun_id = settings.m_Sun.m_PathID
            # Fallback for a scene that has no baked probe field.
            probe = obj.read_typetree()['m_AmbientProbe']
            sky['Ambient'] = [round(probe[f'sh[{i:2d}]'], 7) for i in (0, 9, 18)]
    sun_index = directional_lights(lights, transforms, sun_id, sky)
    field = None
    if probes and probes.m_PathID:
        field = ProbeField(probes.deref().read_typetree(), sun_index)
    volumes = reflection_volumes(reflections, transforms)
    reflection_batches = defaultdict(list)
    probe_batches = defaultdict(list)
    groups = defaultdict(dict)
    textures = {}
    materials = {}
    batches = {}
    instances = []
    original_count = 0
    for obj in objects:
        if obj.type.name != 'MeshRenderer':
            continue
        r = obj.read()
        if not r.m_Enabled or not r.m_GameObject.read().m_IsActive:
            continue
        key = r.m_GameObject.m_PathID
        ref = filters[key]
        if not ref.m_PathID:
            continue  # Empty MeshFilters are legal placeholders.
        lightmap = lightmaps.get(r.m_LightmapIndex, '')
        keys = []
        # Both non-atlased static renderers (0xfffe) and dynamic ones
        # (0xffff, including the sliding door glass) can use baked probes.
        outdoor = (not lightmap and r.m_LightProbeUsage != 0
                   and (r.m_LightmapIndex == 65534 or field is not None))
        reflective = bool(volumes and lightmap and r.m_ReflectionProbeUsage)
        for ptr in r.m_Materials:
            material_key = ptr.m_FileID, ptr.m_PathID, lightmap, outdoor, reflective
            if material_key not in materials:
                settings = material_settings(ptr.read(), output, textures, shared,
                                             use_probes=reflective or (outdoor and field is not None))
                materials[material_key] = dict(settings, Lightmap=lightmap, outdoor=outdoor, reflective=reflective)
            keys.append(material_key)
        batch = r.m_StaticBatchInfo
        if not batch.subMeshCount:
            instances.append((ref, transforms[key], keys, r.m_LightmapTilingOffset))
            continue
        # The combined meshes are already in world space.
        assert not ref.m_FileID and not r.m_StaticBatchRoot.m_PathID
        k = ref.m_PathID
        if k not in batches:
            batches[k] = ref.read()
        assert batches[k].m_Name.startswith('Combined Mesh (root: scene)')
        assert batch.subMeshCount == len(keys)
        if reflective:
            reflection_batches[k].append(range(batch.firstSubMesh, batch.firstSubMesh + batch.subMeshCount))
        if field and outdoor:
            probe_batches[k].append(range(batch.firstSubMesh, batch.firstSubMesh + batch.subMeshCount))
        for j, name in enumerate(keys, batch.firstSubMesh):
            assert j not in groups[k]
            groups[k][j] = name
        original_count += 1
    meshes = []
    for k, src in sorted(batches.items()):
        vertices, uv, light_uv, indices, normals, tangents = geometry(src)
        assert set(groups[k]) == set(range(len(src.m_SubMeshes)))
        parts = [{**materials[groups[k][j]], 'triangles': group} for j, group in enumerate(indices)]
        samples = {}
        for batch in reflection_batches[k]:
            ids = {i for j in batch for i in indices[j]}
            reflection = reflection_index(volumes, (vertices[i] for i in ids))
            if reflection:
                reflection_frames(samples, normals, tangents, ids)
                for j in batch:
                    parts[j]['reflection'] = reflection
        for batch in probe_batches[k]:
            ids = {i for j in batch for i in indices[j]}
            probe_vertices(samples, field, vertices, normals, tangents, ids)
        # Static batching already maps UV1 into each renderer's lightmap atlas.
        meshes.extend(split_mesh({'pos': flatten(vertices), 'uv': uv, 'uv2': flatten(light_uv), 'groups': parts}, samples))
    # Keep animated door leaves in separate batches. Vertices are already in
    # world coordinates, so the viewer rotates them about the original hinge.
    dynamic, fixed = [], []
    for instance in instances:
        tr = instance[1]
        if tr.m_GameObject.read().m_Name in ('Geo_Office_01_Entrance_LeftDoor', 'Geo_Office_01_Entrance_RightDoor'):
            dynamic.append(instance)
        else:
            fixed.append(instance)
    meshes.extend(baked_meshes(fixed, materials, field, volumes))
    for instance in dynamic:
        hinge = instance[1].m_Father.read()
        pivot = world_vectors([(0, 0, 0)], hinge)[0][0]
        for mesh in baked_meshes([instance], materials, field, volumes):
            mesh.update(name=hinge.m_GameObject.read().m_Name, pivot=list(pivot))
            meshes.append(mesh)
    # Embed each used cube once. Zero is reserved for materials with no probe,
    # so a player can read earlier scene exports without a migration.
    used = sorted({g['reflection'] for mesh in meshes for g in mesh['groups'] if g.get('reflection')})
    sky['reflections'] = []
    for key in used:
        probe = volumes[key - 1][2]
        cube = probe.m_BakedTexture.read()
        sky['reflections'].append({'size': cube.m_Width, 'intensity': probe.m_IntensityMultiplier,
                                   'pixels': reflection_pixels(cube)})
    for mesh in meshes:
        for group in mesh['groups']:
            group.pop('reflective', None)
            if group.get('reflection'):
                group['reflection'] = used.index(group['reflection']) + 1
    assert meshes
    path = output / (asset_name(source.name) + '.json')
    temp = path.with_suffix('.json.tmp')
    temp.write_text(json.dumps({'meshes': meshes, **sky},
                               separators=(',', ':'), allow_nan=False))
    temp.replace(path)
    if verbose:
        print(source.name, len(meshes), 'meshes', original_count, 'batched renderers',
              len(instances), 'baked instances', len(set(textures.values())), 'textures',
              len(lightmaps), 'lightmaps', sky.get('SkyMap', ''), flush=True)


if __name__ == '__main__':
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('source', type=Path)
    parser.add_argument('--output', type=Path, default=Path('.local/replay/models'))
    args = parser.parse_args()
    args.output.mkdir(exist_ok=True, parents=True)
    for scene in sorted(args.source.glob('env_adv_3d_*')):
        export(scene, args.output, verbose=True)
