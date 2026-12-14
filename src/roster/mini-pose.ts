// The supplied SD outfits and common roster clips use Spine 3.8 tracks.
// Positions are in the original skeleton coordinate system (positive Y up).
type Key = {
  time?: number;
  angle?: number;
  x?: number;
  y?: number;
  curve?: number | 'stepped';
  c2?: number;
  c3?: number;
  c4?: number;
  name?: string | null;
  rotateMix?: number;
  translateMix?: number;
  scaleMix?: number;
  mix?: number;
  softness?: number;
  bendPositive?: boolean;
  compress?: boolean;
  stretch?: boolean;
  offset?: number;
  vertices?: number[];
};
type Transform = { x?: number; y?: number; rotation?: number; scaleX?: number; scaleY?: number };
type Bone = Transform & { name: string; parent?: string; length?: number; transform?: string };
type Constraint = Transform & {
  name: string;
  target: string;
  bones: string[];
  order?: number;
  local?: boolean;
  mix?: number;
  compress?: boolean;
  stretch?: boolean;
  uniform?: boolean;
  softness?: number;
  bendPositive?: boolean;
  rotateMix?: number;
  translateMix?: number;
  scaleMix?: number;
};
export type Track = {
  bones?: Record<string, { translate?: Key[]; rotate?: Key[]; scale?: Key[] }>;
  slots?: Record<string, { attachment?: Key[] }>;
  events?: Key[];
  transform?: Record<string, Key[]>;
  ik?: Record<string, Key[]>;
  deform?: Record<string, Record<string, Record<string, Key[]>>>;
  drawOrder?: { time?: number; offsets?: { slot: string; offset: number }[] }[];
};
type Attachment = Transform & {
  type?: string;
  name: string;
  path?: string;
  skin?: string;
  parent?: string;
  deform?: boolean;
  width: number;
  height: number;
  uvs: number[];
  vertices: number[];
  triangles: number[];
};
type Skin = { name: string; attachments: Record<string, Record<string, Attachment>> };
type Model = {
  bones: Bone[];
  slots: { name: string; bone: string; attachment?: string; color?: string }[];
  skins: Skin[];
  ik: Constraint[];
  transform: Constraint[];
  animations: Record<string, Track>;
};
type Region = {
  x: number;
  y: number;
  width: number;
  height: number;
  originalWidth: number;
  originalHeight: number;
  offsetX: number;
  offsetY: number;
  rotate: number;
};
export type Costume = { data: Model; regions: Record<string, Region> };
const rad = Math.PI / 180;
const cubic = (t: number, a: number, b: number) => 3 * t * (1 - t) * ((1 - t) * a + t * b) + t ** 3;
function at(keys: Key[] | undefined, t: number) {
  if (!keys?.length || t < (keys[0].time ?? 0)) return;
  const n = keys.findIndex((k) => (k.time ?? 0) > t);
  if (n < 0) return keys[keys.length - 1];
  const a = keys[n - 1],
    b = keys[n];
  if (a.curve === 'stepped' || 'name' in a) return a;
  let f = (t - (a.time ?? 0)) / (b.time! - (a.time ?? 0));
  if (typeof a.curve === 'number') {
    let lo = 0,
      hi = 1;
    for (let i = 0; i < 9; i++) {
      const m = (lo + hi) / 2;
      if (cubic(m, a.curve, a.c3 ?? 1) < f) lo = m;
      else hi = m;
    }
    f = cubic((lo + hi) / 2, a.c2 ?? 0, a.c4 ?? 1);
  }
  return { a, b, f };
}
type Sample = ReturnType<typeof at>;
function value(
  k: Sample,
  prop: 'angle' | 'x' | 'y' | 'rotateMix' | 'translateMix' | 'scaleMix' | 'mix' | 'softness',
  fallback = 0
) {
  if (!k) return fallback;
  if (!('a' in k)) return k[prop] ?? fallback;
  const v = k.a[prop] ?? fallback;
  let delta = (k.b[prop] ?? fallback) - v;
  if (prop === 'angle') delta -= 360 * Math.round(delta / 360);
  return v + k.f * delta;
}
const rotation = (m: DOMMatrix) => Math.atan2(m.b, m.a) / rad;
const norm = (a: number) => a - 360 * Math.round(a / 360);
const sx = (m: DOMMatrix) => Math.hypot(m.a, m.b);
const sy = (m: DOMMatrix) => Math.hypot(m.c, m.d);
function turnBy(m: DOMMatrix, degrees: number) {
  const { e, f } = m;
  m.preMultiplySelf(new DOMMatrix().rotateSelf(degrees));
  m.e = e;
  m.f = f;
}
function matrix(b: Transform, clip?: Track['bones'], name = '', t = 0) {
  const track = clip?.[name];
  const pos = at(track?.translate, t),
    angle = at(track?.rotate, t),
    scale = at(track?.scale, t);
  return new DOMMatrix()
    .translateSelf((b.x ?? 0) + value(pos, 'x'), (b.y ?? 0) + value(pos, 'y'))
    .rotateSelf((b.rotation ?? 0) + value(angle, 'angle'))
    .scaleSelf((b.scaleX ?? 1) * value(scale, 'x', 1), (b.scaleY ?? 1) * value(scale, 'y', 1));
}

function skeleton(data: Model, clip: Track, t: number) {
  const local: Record<string, DOMMatrix> = {},
    world: Record<string, DOMMatrix> = {},
    bones: Record<string, Bone> = {};
  const children: Record<string, string[]> = {};
  const root = new DOMMatrix();
  function compose(name: string, parent: DOMMatrix) {
    const child = local[name];
    const m = parent.multiply(child);
    if (bones[name].transform === 'noScale' && sx(m)) {
      const angle = rotation(m);
      const sign = Math.sign(m.a * m.d - m.b * m.c);
      return new DOMMatrix()
        .translateSelf(m.e, m.f)
        .rotateSelf(angle)
        .scaleSelf(sx(child), sign * sy(child));
    }
    return m;
  }
  for (const bone of data.bones) {
    const { name, parent } = bone;
    bones[name] = bone;
    if (parent) (children[parent] ??= []).push(name);
    local[name] = matrix(bone, clip.bones?.[name] ? clip.bones : data.animations.config?.bones, name, t);
    world[name] = compose(name, parent ? world[parent] : root);
  }
  function refresh(name: string) {
    for (const child of children[name] || []) {
      world[child] = compose(child, world[name]);
      refresh(child);
    }
  }
  const parent = (name: string) => world[bones[name].parent || ''] || root;
  const constraints = [...data.ik, ...data.transform].sort((a, b) => (a.order ?? 0) - (b.order ?? 0));
  for (const c of constraints) {
    const target = world[c.target];
    if (!target) continue;
    if (data.ik.includes(c)) {
      const [first, second] = c.bones;
      const key = at(clip.ik?.[c.name], t);
      const mix = key ? value(key, 'mix', 1) : (c.mix ?? 1);
      if (!mix) continue;
      const flags = key ? ('a' in key ? key.a : key) : c;
      const m = local[first];
      const p = parent(first).inverse().transformPoint({ x: target.e, y: target.f });
      const length = Math.hypot(p.x - m.e, p.y - m.f),
        axis = Math.atan2(p.y - m.f, p.x - m.e);
      const a = (bones[first].length || 1) * sx(m);
      let direction = axis;
      if (second) {
        // Animated thighs scale along their length. The shin tip then traces
        // an ellipse, with a soft approach to full extension and a keyed knee bend.
        const b = (bones[second].length || 1) * sx(local[second]);
        const bx = b * sx(m),
          by = b * sy(m);
        const reach = a + bx;
        const soft = (key ? value(key, 'softness') : (c.softness ?? 0)) * sx(m);
        const d =
          soft && length > reach - soft
            ? reach - soft * Math.max(0, (reach + soft - length) / (2 * soft)) ** 2
            : length;
        const linear = a * bx;
        const constant = a * a + by * by - d * d;
        const root = Math.sqrt(Math.max(0, linear * linear - (bx * bx - by * by) * constant));
        const cosine = -constant / (linear + root);
        const bend = Math.acos(Math.max(-1, Math.min(1, cosine))) * (flags.bendPositive === false ? -1 : 1);
        direction -= Math.atan2(by * Math.sin(bend), a + bx * Math.cos(bend));
        turnBy(local[second], norm(bend / rad - rotation(local[second])) * mix);
      } else if (a > 0 && ((flags.stretch && length > a) || (flags.compress && length < a))) {
        const ratio = 1 + (length / a - 1) * mix;
        m.scaleSelf(ratio, c.uniform ? ratio : 1);
      }
      turnBy(m, norm(direction / rad - rotation(m)) * mix);
      world[first] = compose(first, parent(first));
      refresh(first);
      continue;
    }
    const key = at(clip.transform?.[c.name], t);
    for (const name of c.bones) {
      const dest = c.local ? local[name] : world[name],
        src = c.local ? local[c.target] : target;
      const move = key ? value(key, 'translateMix', 1) : (c.translateMix ?? 1);
      const turn = key ? value(key, 'rotateMix', 1) : (c.rotateMix ?? 1);
      const scale = key ? value(key, 'scaleMix', 1) : (c.scaleMix ?? 1);
      if (move) {
        const point = src.transformPoint({ x: c.x ?? 0, y: c.y ?? 0 });
        dest.e += (point.x - dest.e) * move;
        dest.f += (point.y - dest.f) * move;
      }
      if (turn) {
        const sign = Math.sign(src.a * src.d - src.b * src.c);
        const angle = norm(rotation(src) - rotation(dest) + sign * (c.rotation ?? 0)) * turn;
        turnBy(dest, angle);
      }
      if (scale && sx(dest) && sy(dest))
        dest.scaleSelf(1 + (sx(src) / sx(dest) - 1) * scale, 1 + (sy(src) / sy(dest) - 1) * scale);
      if (c.local) world[name] = compose(name, parent(name));
      else local[name] = parent(name).inverse().multiply(dest);
      refresh(name);
    }
  }
  return world;
}

function uv(region: Region, u: number, v: number) {
  const { width: w, height: h, x, y, offsetX, offsetY, originalWidth, originalHeight } = region;
  const a = u * originalWidth - offsetX,
    b = h + offsetY - (1 - v) * originalHeight;
  switch (region.rotate) {
    case 90:
      return [x + b, y + w - a];
    case 180:
      return [x + w - a, y + h - b];
    case 270:
      return [x + h - b, y + a];
    default:
      return [x + a, y + b];
  }
}
const corners = [0, 0, 1, 0, 1, 1, 0, 1],
  quad = [0, 1, 2, 2, 3, 0];

function orderedSlots(slots: Model['slots'], frames: Track['drawOrder'], time: number) {
  if (!frames) return slots;
  let offsets: (typeof frames)[number]['offsets'];
  for (const frame of frames) {
    if ((frame.time ?? 0) > time) break;
    offsets = frame.offsets;
  }
  if (!offsets?.length) return slots;
  // Offsets refer to the setup order, even when several slots move at once.
  const moves = new Map(offsets.map(({ slot, offset }) => [slot, offset]));
  const moved: Model['slots'] = [];
  const unchanged = slots.filter((slot, index) => {
    const offset = moves.get(slot.name);
    if (offset === undefined) return true;
    moved[index + offset] = slot;
    return false;
  });
  let cursor = 0;
  return slots.map((_, i) => moved[i] ?? unchanged[cursor++]);
}

function displacement(frame: Key, i: number) {
  return frame.vertices?.[i - (frame.offset ?? 0)] ?? 0;
}
function delta(frame: Sample, i: number) {
  if (!frame) return 0;
  if (!('a' in frame)) return displacement(frame, i);
  const a = displacement(frame.a, i);
  return a + (displacement(frame.b, i) - a) * frame.f;
}

export function geometry({ data, regions }: Costume, clip: Track, time: number, mirrored = false) {
  const bones = skeleton(data, clip, time);
  // Older outfits omit the default FL event for one or both parts.
  const active: Record<string, string> = { body: 'body_FL', head: 'head_FL', shadow: 'shadow' };
  for (const frame of clip.events || []) {
    if ((frame.time ?? 0) > time || !frame.name?.startsWith('flip_')) continue;
    active[frame.name.split('_')[1]] = frame.name.slice(5);
  }
  // The player mirrors the whole canvas to walk right. Swap the matching
  // skins so asymmetric parts (e.g. a flower in the hair) stay on their side.
  const names = Object.values(active).map((name) =>
    mirrored ? name.replace(/_F([LR])$/, (_, side) => (side === 'L' ? '_FR' : '_FL')) : name
  );
  const skins = data.skins.filter((s) => names.includes(s.name));
  const transforms = data.bones.map((b) => bones[b.name]);
  const result: number[] = [];
  for (const slot of orderedSlots(data.slots, clip.drawOrder, time)) {
    const key = at(clip.slots?.[slot.name]?.attachment, time);
    const id = key && 'name' in key ? key.name : slot.attachment;
    if (!id) continue;
    const skin = skins.find((s) => s.attachments[slot.name]?.[id]);
    if (!skin) continue;
    const att = skin.attachments[slot.name][id];
    const region = regions[att.path || att.name || id];
    if (!region || region.width <= 1 || region.height <= 1) continue;
    const mesh =
      att.type === 'linkedmesh'
        ? data.skins.find((s) => s.name === att.skin)?.attachments[slot.name]?.[att.parent!]
        : att;
    if (!mesh) continue;
    const inherit = mesh !== att && att.deform !== false;
    const deform = at(
      clip.deform?.[inherit ? att.skin! : skin.name]?.[slot.name]?.[inherit ? att.parent! : id],
      time
    );
    const bone = bones[slot.bone];
    const xy = mesh.vertices,
      tex = mesh.uvs || corners;
    const rect = xy ? bone : bone.multiply(matrix(att));
    const opacity = slot.color ? parseInt(slot.color.slice(-2), 16) / 255 : 1;
    // The browser composites the black ground shadow over the profile in sRGB.
    // Match its linear attenuation over the light floor of the original roster.
    const alpha = skin.name === 'shadow' ? 1 - (1 - opacity) ** (1 / 2.2) : opacity;
    const points: number[][] = [];
    let cursor = 0;
    let influence = 0;
    for (let i = 0; i < tex.length; i += 2) {
      const u = tex[i],
        v = tex[i + 1];
      let x = 0,
        y = 0;
      if (xy && xy.length !== tex.length) {
        // Weighted meshes store one XY deformation per bone influence.
        const count = xy[cursor++];
        for (let j = 0; j < count; j++) {
          const m = transforms[xy[cursor++]],
            a = xy[cursor++] + delta(deform, influence++),
            b = xy[cursor++] + delta(deform, influence++),
            weight = xy[cursor++];
          x += (m.a * a + m.c * b + m.e) * weight;
          y += (m.b * a + m.d * b + m.f) * weight;
        }
      } else {
        const a = xy ? xy[i] + delta(deform, i) : (u - 0.5) * att.width,
          b = xy ? xy[i + 1] + delta(deform, i + 1) : (0.5 - v) * att.height;
        x = rect.a * a + rect.c * b + rect.e;
        y = rect.b * a + rect.d * b + rect.f;
      }
      points.push([x, y, ...uv(region, u, v), alpha]);
    }
    for (const index of mesh.triangles || quad) result.push(...points[index]);
  }
  return new Float32Array(result);
}

export function duration(clip: Track) {
  let end = 0;
  function include(keys?: { time?: number }[]) {
    if (keys?.length) end = Math.max(end, keys[keys.length - 1].time ?? 0);
  }
  include(clip.events);
  include(clip.drawOrder);
  for (const tracks of Object.values(clip.bones || {}))
    for (const keys of Object.values(tracks)) include(keys);
  for (const slot of Object.values(clip.slots || {})) include(slot.attachment);
  for (const keys of Object.values(clip.ik || {})) include(keys);
  for (const keys of Object.values(clip.transform || {})) include(keys);
  for (const skin of Object.values(clip.deform || {}))
    for (const slot of Object.values(skin)) for (const keys of Object.values(slot)) include(keys);
  return end || 1;
}
