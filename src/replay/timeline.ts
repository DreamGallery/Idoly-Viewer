import type { SpeechTick } from './lips';
import type { ModelQuality } from './viewport';
import { curveAt } from './facial';
import type { CsvDataLine } from '../workbench/upstream/csv';

export type Vector = { x: number; y: number; z: number };
export type Pose = { position: Vector; rotation: Vector; scale: Vector };
export type Camera = {
  focalLength: number;
  nearClipPlane?: number;
  farClipPlane?: number;
  quaternion?: number[];
  transform: Pose;
  dofSetting?: { active: boolean; focalPoint: number; fNumber: number; maxBlurSpread: number };
};
export type Backdrop = { position: Vector; scale: Vector; angle: number; useCorrection?: boolean };
export type ForegroundRects = Record<string, Record<'position' | 'scale', Pick<Vector, 'x' | 'y'>>>;
export type Target = {
  type: number;
  actorId?: string;
  bones?: number;
  azimuth: number;
  elevation: number;
  weight: number;
  eyesWeight: number;
  headWeight: number;
  bodyWeight: number;
};
type Transition = { motion: string; elapsed: number; mix: number };
type FaceCue = {
  motion: string;
  start: number;
  offset?: number;
  rate?: number;
  duration: number;
  ease: string;
  explicit: boolean;
  previous?: FaceCue;
};
export type Actor = {
  id: string;
  additive?: { motion: string; elapsed: number; weight?: number };
  idleSlot?: number;
  idleWeight?: number;
  idleElapsed?: number;
  look?: Target & { sampleTime: number; previous?: Target; mix?: number };
  prop?: string;
  extras?: string[];
  hidden?: string[];
  hideProp?: boolean;
  body: string;
  face: string;
  hair: string;
  transform?: Pose;
  motion?: string;
  heldPose?: ActionKey;
  elapsed?: number;
  expression?: string;
  faceCue?: FaceCue;
  blinkPhase?: number;
  rigStart?: number;
  visibleSince?: number;
  swingStart?: number;
  opacity?: number;
  tint?: [number, number, number];
  sweat?: number;
  voice?: { url: string; offset: number };
  voiceRelease?: { url: string; offset: number; duration: number };
  gesture?: { offset: number; weight: number; take: number };
  previous?: Transition & { idleSlot?: number; idleWeight?: number };
};
type ActionKey = { motion: string; elapsed: number };
type Picture = { name: string; layout?: Backdrop; track: number; opacity: number };
type FreeProp = {
  id: string;
  model: string;
  transform?: Pose;
  action?: ActionKey;
  bones?: { names?: string[]; values: number[] };
};
export type LightOverride = { m_OverrideState: boolean; m_Value: unknown };
export type Frame = {
  story?: boolean;
  resident?: string[];
  props?: FreeProp[];
  saveCut?: number;
  backgroundBones?: { names?: string[]; values: number[] };
  cameraAction?: ActionKey & { end: number };
  backgroundAction?: ActionKey;
  pictures?: Picture[];
  crossfade?: { at: number; mix: number };
  effects?: { name: string; key: number; elapsed: number; setting?: unknown }[];
  proFlares?: { name: string; state?: unknown; track: number; prefab?: unknown }[];
  wind?: Record<string, number>;
  flares?: Record<string, { type: number }>;
  grade?: Record<string, unknown>;
  actorLighting?: Record<string, Record<string, LightOverride>>;
  studioGrid?: boolean;
  modelQuality?: ModelQuality;
  // A HomeTalk voice runs on its audio element, independently of the rig.
  audioClock?: boolean;
  // A manual line end holds the script while the cast continues animating.
  dialogueWait?: 'idle' | 'frozen';
  seekId?: number;
  rigClock?: number;
  sampleAt?: (time: number) => Frame;
  recordedTicks?: readonly number[];
  recordedPoseTicks?: readonly number[];
  recordedSpeech?: ReadonlyMap<string, readonly SpeechTick[]>;
  time?: number;
  partial?: boolean;
  actors: Actor[];
  // ActorManager advances a costume's pose even outside the current camera layout.
  rigActors?: ReadonlyMap<string, Actor>;
  camera?: Camera;
  capture?: Camera;
  background?: string;
  lightingProfile?: string;
  layout?: Backdrop;
  shake?: number;
  shakeX?: number;
  fade: number;
  fadeColor?: string;
};
export type Caption = {
  id: string;
  text: string;
  trans: string;
  name: string;
  start: number;
  end: number;
  avatar?: string;
};
export type Sound = {
  start: number;
  end: number;
  url: string;
  actor?: string;
  loop?: boolean;
  volume?: number;
  fade?: number;
  rate?: number;
  offset?: number;
  fadeIn?: number;
  ramps?: { start: number; end: number; from: number; to: number }[];
  synchronized?: boolean;
};
export function soundPosition(clip: Sound, time: number) {
  return (time - clip.start) * (clip.rate ?? 1) + (clip.offset ?? 0);
}
export function soundGain(clip: Sound, time: number) {
  const attack = clip.fadeIn ? (time - clip.start) / clip.fadeIn : 1;
  const release = (clip.end - time) / (clip.fade || 0.05);
  let level = 1;
  for (const r of clip.ramps ?? []) {
    if (time < r.start) break;
    level = interpolate(r.from, r.to, r.end <= time ? 1 : (time - r.start) / (r.end - r.start));
  }
  return Math.max(0, Math.min(1, (clip.volume ?? 1) * level * Math.min(1, attack, release)));
}

export type Movie = {
  key: string;
  line: number;
  start: number;
  end: number;
  offset: number;
  rate: number;
  reveal?: number;
};

export function moviePosition(movie: Movie, time: number) {
  return movie.offset + (Math.max(movie.start, Math.min(time, movie.end)) - movie.start) * movie.rate;
}

export function movieTime(movie: Movie, position: number) {
  return Math.min(movie.end, movie.start + Math.max(0, position - movie.offset) / movie.rate);
}
type Command = { tag: string; raw: string; line: number; start: number; end: number };
type Decision = {
  line: number;
  start: number;
  choices: Caption[];
  ranges: { from: number; to: number; first: number; last: number }[];
};
// Runtime selections are scoped to the original, one-based script lines.
export type RecordedTakes = Readonly<Record<number, 0 | 1>>;
export type Timeline = {
  takeLines: ReadonlySet<number>;
  captions: Caption[];
  sounds: Sound[];
  missingSounds?: boolean;
  movies: Movie[];
  duration: number;
  decision?: Decision;
  frame: (time: number) => Frame;
};
// Timing quantization in a script can leave a one-frame tail after the video.
export function wholeMovie({ movies, duration, decision }: Timeline) {
  return !decision && movies.length === 1 && movies[0].start === 0 && movies[0].end >= duration - 0.05
    ? movies[0]
    : undefined;
}
const field = (s: string, key: string) =>
  new RegExp(' ' + key + '=\\s*(?!\\w+=)([^\\s\\]]+)').exec(s)?.[1] || '';

// Unity JSON uses escaped braces. Only a closing bracket outside that JSON
// ends a layout item, even when its curves contain arrays or quoted text.
function valueEnd(s: string, start: number) {
  let depth = 0;
  let quoted = false;
  for (let i = start; i < s.length; i++) {
    const ch = s[i];
    if (quoted && ch === '\\') i++;
    else if (ch === '"') quoted = !quoted;
    else if (!quoted) {
      if (ch === '{' || ch === '[') depth++;
      else if (ch === '}' || ch === ']') {
        if (!depth) return i;
        depth--;
        if (!depth) return i + 1;
      } else if (!depth && /\s/.test(ch)) return i;
    }
  }
  return s.length;
}

function layoutItems(s: string, tag: string) {
  const prefix = '[' + tag + ' ';
  const items: string[] = [];
  let start = s.indexOf(prefix);
  while (start >= 0) {
    const end = valueEnd(s, start);
    items.push(s.slice(start, end));
    start = s.indexOf(prefix, end);
  }
  return items;
}

function json<T>(s: string, key: string) {
  if (!s.includes(key + '=')) return;
  const fields = /\s(\w+)=/g;
  for (let match; (match = fields.exec(s));) {
    const start = fields.lastIndex;
    // Skip earlier objects as a unit, including strings resembling another key.
    if (match[1] !== key && !['{', '[', '"'].includes(s[start]) && !s.startsWith('\\{', start)) continue;
    const end = valueEnd(s, start);
    fields.lastIndex = end;
    if (match[1] !== key) continue;
    const value = s.slice(start, end);
    if (!value) return;
    if (end < s.length && !/[\s\]]/.test(s[end])) throw new SyntaxError('无效的剧情字段 ' + key);
    return JSON.parse(value.startsWith('\\{') ? value.replace(/\\([{}])/g, '$1') : value) as T;
  }
}
// A negative overlap in the Unity timeline means there is no adjacent clip.
function clipTiming(raw: string) {
  const clip = json<{
    _clipIn?: number;
    _timeScale?: number;
    _easeInDuration?: number;
    _easeOutDuration?: number;
    _blendInDuration?: number;
    _blendOutDuration?: number;
  }>(raw, 'clip');
  const incoming = Math.max(0, clip?._blendInDuration ?? 0);
  const outgoing = Math.max(0, clip?._blendOutDuration ?? 0);
  return {
    offset: clip?._clipIn ?? 0,
    rate: clip?._timeScale ?? 1,
    fadeIn: incoming || clip?._easeInDuration || 0,
    fadeOut: outgoing || clip?._easeOutDuration || 0,
    outgoing,
  };
}
const progress = (cmd: Command, time: number) =>
  Math.min(1, Math.max(0, (time - cmd.start) / (cmd.end - cmd.start || 1)));
function interpolate<T>(a: T, b: T, n: number): T {
  if (typeof a === 'number' && typeof b === 'number') return (a + (b - a) * n) as T;
  if (a && b && typeof a === 'object' && typeof b === 'object') {
    const out = { ...a };
    for (const key in a) out[key] = interpolate(a[key], b[key], n);
    return out;
  }
  return n < 1 ? a : b;
}
// ADV parses HTML colors with white as the default for missing or invalid keys.
function actorColor(value: string) {
  const hex = /^#([0-9a-f]{3,4}|[0-9a-f]{6}|[0-9a-f]{8})$/i.exec(value)?.[1] ?? 'ffffff';
  const rgba = (hex.length < 5 ? hex.replace(/./g, '$&$&') : hex).padEnd(8, 'f');
  const channel = (i: number) => parseInt(rgba.slice(i, i + 2), 16) / 255;
  return { r: channel(0), g: channel(2), b: channel(4), a: channel(6) };
}
function easeAt(kind: string, p: number) {
  switch (kind) {
    case 'InQuad':
      return p * p;
    case 'InOutQuad':
      return p < 0.5 ? 2 * p * p : 1 - 2 * (1 - p) ** 2;
    case 'OutCubic':
      return 1 - (1 - p) ** 3;
    case 'OutQuart':
      return 1 - (1 - p) ** 4;
    case 'OutQuint':
      return 1 - (1 - p) ** 5;
    case 'OutCirc':
      return Math.sqrt(1 - (p - 1) ** 2);
    case 'InOutCirc':
      return p < 0.5 ? (1 - Math.sqrt(1 - 4 * p * p)) / 2 : (1 + Math.sqrt(1 - 4 * (1 - p) ** 2)) / 2;
    case 'InSine':
    case 'OutSine':
    case 'InOutSine':
    case 'OutQuad':
      return actionMix(kind, p);
    default:
      return p;
  }
}

const fields = (s: string, key: string) =>
  Array.from(s.matchAll(new RegExp(' ' + key + '=([^\\s\\]]+)', 'g')), (m) => m[1]);

function easing(c: Command, fallback = 'Linear') {
  const kind = field(c.raw, 'ease') || fallback;
  if (kind.startsWith('AnimationCurve::')) {
    type Key = { time: number; value: number; inSlope: number; outSlope: number };
    const curve = json<{ _curve: { m_Curve: Key[] } }>(
      c.raw.replace(' ease=AnimationCurve::', ' ease='),
      'ease'
    );
    const keys = curve?._curve.m_Curve.map((k): [number, number, number, number] => [
      k.time,
      k.value,
      k.inSlope,
      k.outSlope,
    ]);
    if (keys?.length) return (p: number) => curveAt(keys, p);
  }
  return (p: number) => easeAt(kind, p);
}

const unitPose: Pose = {
  position: { x: 0, y: 0, z: 0 },
  rotation: { x: 0, y: 0, z: 0 },
  scale: { x: 1, y: 1, z: 1 },
};
const unitLayout = { position: { x: 0, y: 0 }, scale: { x: 1, y: 1 }, angle: 0 };
function tween<T>(c: Command) {
  const fallback = (
    c.tag === 'actortween'
      ? unitPose
      : c.tag === 'backgroundtween' || c.tag === 'stilltween'
        ? unitLayout
        : undefined
  ) as T | undefined;
  const from = json<T>(c.raw, 'from') ?? fallback,
    to = json<T>(c.raw, 'to') ?? fallback,
    setting = json<T>(c.raw, 'setting');
  const ease = easing(c);
  return (time: number) => {
    const n = ease(progress(c, time));
    return from && to ? interpolate(from, to, n) : setting;
  };
}

// ActorManager._lookTargetCurve in the supplied ADV and LoveADV players.
const lookCurve: Parameters<typeof curveAt>[0] = [
  [0, 0, 1.82178533, 1.82178533],
  [0.38624468, 0.7640087, 1.27312577, 1.27312577],
  [1, 1, 0, 0],
];

// The player selects one of two clips per body action or voice cue. Seed
// that choice from the script so seeks and branch rebuilds agree.
function commandTake(command: Command, recorded?: RecordedTakes) {
  const slot = recorded?.[command.line];
  if (slot !== undefined) return slot;
  let hash = 2166136261;
  const key = command.line + '/' + command.raw;
  for (let i = 0; i < key.length; i++) hash = Math.imul(hash ^ key.charCodeAt(i), 16777619);
  return hash >>> 31;
}

export function actionMix(ease: string, fraction: number) {
  if (ease === 'Linear') return fraction;
  if (ease === 'InSine') return 1 - Math.cos((fraction * Math.PI) / 2);
  if (ease === 'OutSine') return Math.sin((fraction * Math.PI) / 2);
  if (ease === 'OutQuad') return 1 - (1 - fraction) ** 2;
  return (1 - Math.cos(Math.PI * fraction)) / 2;
}

const headWeight = (look: Actor['look']) => (look?.headWeight ?? 0) * (look?.weight ?? 0);
const zero: Vector = { x: 0, y: 0, z: 0 };
function moved(a: Vector = zero, b: Vector = zero) {
  return (a.x - b.x) ** 2 + (a.y - b.y) ** 2 + (a.z - b.z) ** 2 >= 1e-10;
}

// Match LookPoint in Replay.cs. Eye height cancels between two samples
// of the same rig. Unity evaluates the placement Euler angles in ZXY order.
function directionPoint(target: Target, pose?: Pose): Vector {
  const turn = (u: number, v: number, degrees: number) => {
    const r = (degrees * Math.PI) / 180;
    return [u * Math.cos(r) - v * Math.sin(r), u * Math.sin(r) + v * Math.cos(r)];
  };
  const p = pose?.position ?? zero,
    r = pose?.rotation ?? zero;
  let [z, x] = turn(10, 0, target.azimuth);
  let y = 0;
  [y, z] = turn(y, z, target.elevation);
  [x, y] = turn(x, y, r.z);
  [y, z] = turn(y, z, r.x);
  [z, x] = turn(z, x, r.y);
  return { x: p.x + x, y: p.y + y, z: p.z + z };
}

// The prefab positions the RawImage inside a 1920 × 1080 canvas. The script
// then scales and moves that canvas, including the offset of a corner logo.
function pictureLayout(rect?: ForegroundRects[string], layout?: Backdrop): Backdrop | undefined {
  if (!rect) return layout;
  const sx = layout?.scale.x ?? 1, sy = layout?.scale.y ?? 1;
  const angle = layout?.angle ?? 0, rad = angle * Math.PI / 180;
  const x = sx * rect.position.x, y = sy * rect.position.y;
  return {
    position: {
      x: (layout?.position.x ?? 0) + x * Math.cos(rad) - y * Math.sin(rad),
      y: (layout?.position.y ?? 0) + y * Math.cos(rad) + x * Math.sin(rad),
      z: 0,
    },
    scale: { x: sx * rect.scale.x, y: sy * rect.scale.y, z: 1 },
    angle,
  };
}

function stage(
  commands: Command[],
  recorded?: RecordedTakes,
  chapter = '',
  flares: Record<string, unknown> = {},
  foregrounds: ForegroundRects = {}
) {
  const actors = new Map<string, Actor>(),
    scenes = new Map<string, string>();
  const captures = new Map<string, Camera>();
  const props = new Map<string, string>();
  const propPoses = new Map<string, Pose>();
  const propTracks = new Map<string, { at: number; motion: string; scale: number; offset: number }[]>();
  const captureScenes = new Map<string, string>();
  const sceneFor = (key: string) =>
    scenes.get(key) ||
    (key && [...scenes.values()].find((src) => src === key || src.replace(/^env_adv_[23]d_/, '') === key));
  const faces = new Map<string, FaceCue>();
  const looks = new Map<string, (time: number) => Actor['look']>();
  const placements = new Map<string, { at: number; pose?: Pose }[]>();
  const firstStaging = new Map<string, number>();
  const firstPose = new Map<string, ActionKey>();
  const lastBody = new Map<string, { start: number; end: number; motion: string; offset: number; rate: number }>();
  const lastFace = new Map<string, number>();
  const cameras: { at: number; read: (time: number) => Camera | undefined }[] = [];
  const fixedCuts: (() => void)[] = [];

  function atTime<T extends { at: number }>(track: T[] | undefined, time: number) {
    if (!track) return;
    for (let i = track.length - 1; i >= 0; i--) {
      if (track[i].at <= time) return track[i];
    }
  }

  function changedTarget(id: string, before: Actor['look'], after: Actor['look']) {
    const a = headWeight(before),
      b = headWeight(after);
    if (a !== b && Math.abs(a - b) >= 1e-6 * Math.max(Math.abs(a), Math.abs(b))) return true;
    if (!before || !after || b <= 0) return false;
    if (before.type !== after.type) return true;
    // A moving subject's bone coordinates are only available in Unity.
    if (after.type === 2) {
      return before.actorId !== after.actorId || (before.bones ?? 10) !== (after.bones ?? 10);
    }
    function point(look: NonNullable<Actor['look']>) {
      const pose = atTime(placements.get(id), look.sampleTime)?.pose;
      const resolve = (target: Target) => {
        if (target.type === 0) return directionPoint(target, pose);
        const camera = atTime(cameras, look.sampleTime)?.read(look.sampleTime);
        return interpolate(pose?.position ?? zero, camera?.transform.position ?? zero, 10);
      };
      const mix = look.mix ?? 1;
      if (look.previous && mix < 1) return interpolate(resolve(look.previous), resolve(look), mix);
      return resolve(look);
    }
    return moved(point(before), point(after));
  }

  const changes: { at: number; read: (frame: Frame, cast: Map<string, Actor>, time: number) => void }[] = [];
  // A capture cue may precede its layout declaration at the same cut.
  const order: Record<string, number> = {
    backgroundgroup: -5,
    cameramotion: -4,
    backgroundlayoutgroup: -3,
    propgroup: -2,
    proplayoutgroup: -1,
    actorupdategroup: -1,
    still: -1,
    actortween: 1,
    actorreplace: 2,
    effect: 3,
  };
  const priority = (tag: string) => order[tag] ?? 0;
  for (const c of [...commands].sort((a, b) => a.start - b.start || priority(a.tag) - priority(b.tag))) {
    const { raw, tag, start: at } = c,
      id = field(raw, 'id'),
      motion = field(raw, 'motion');
    // Empty animation markers are zero-duration authoring keys, not
    // instructions to clear the active body or the facial mixer.
    if ((tag === 'actormotion' || tag === 'actorfacialmotion') && !motion) continue;
    if ((tag === 'actormotion' || tag === 'actortween') && !firstStaging.has(id))
      firstStaging.set(id, at);
    if (tag === 'backgroundgroup') {
      for (const [item] of raw.matchAll(/\[background [^\]]+\]/g))
        scenes.set(field(item, 'id'), field(item, 'src'));
    } else if (tag === 'actorgroup' || tag === 'actorupdategroup') {
      const specs = [...raw.matchAll(/\[actor(?:update)? [^\]]+\]/g)].map(([s]) => ({
        id: field(s, 'id'),
        body: field(s, 'body'),
        face: field(s, 'face'),
        hair: field(s, 'hair'),
        prop: field(s, 'others') || undefined,
        extras: fields(s, 'others').slice(1),
      }));
      if (tag === 'actorgroup') for (const spec of specs) actors.set(spec.id, spec);
      else {
        // Wardrobe and animation are independent tracks. A clip may have
        // started during the fade, before the new costume is instantiated.
        const replacements = specs.map((spec) => {
          const key = lastBody.get(spec.id);
          const active = !!key && key.end > at;
          const keepFace = (lastFace.get(spec.id) ?? 0) > at;
          if (!keepFace) faces.delete(spec.id);
          looks.delete(spec.id);
          const heldPose = key && !active ? {
            motion: key.motion, elapsed: key.offset + (at - key.start) * key.rate,
          } : undefined;
          return { spec, active, keepFace, heldPose };
        });
        changes.push({
          at,
          read: (_, cast) => {
            for (const { spec, active, keepFace, heldPose } of replacements) {
              const previous = cast.get(spec.id);
              cast.set(spec.id, {
                ...spec,
                ...(active && previous ? {
                  motion: previous.motion,
                  elapsed: previous.elapsed,
                  idleSlot: previous.idleSlot,
                  idleWeight: previous.idleWeight,
                } : { heldPose }),
                faceCue: keepFace ? previous?.faceCue : undefined,
                opacity: previous?.opacity,
                tint: previous?.tint,
                sweat: previous?.sweat,
                transform: previous?.transform,
                rigStart: at,
              });
            }
          },
        });
      }
    } else if (tag === 'actorlayoutgroup') {
      const layouts = layoutItems(raw, 'actorlayout').map((s) => ({
        id: field(s, 'id'),
        transform: json<Pose>(s, 'transform'),
      }));
      // LayoutUpdater compares Euler angles only while the head follows a target.
      const resets: string[] = [];
      for (const { id, transform } of layouts) {
        if (transform && !firstStaging.has(id)) firstStaging.set(id, at);
        const track = placements.get(id) ?? [];
        const prior = track[track.length - 1]?.pose;
        if (headWeight(looks.get(id)?.(at)) > 0 && moved(prior?.rotation, transform?.rotation))
          resets.push(id);
        track.push({ at, pose: transform });
        placements.set(id, track);
      }
      changes.push({
        at,
        read: (frame, cast, time) => {
          for (const id of resets) {
            const actor = cast.get(id);
            if (actor) actor.swingStart = at;
          }
          const visible = new Set(frame.actors.map((a) => a.id));
          frame.actors = layouts.flatMap(({ id, transform }) => {
            const actor = cast.get(id);
            if (!actor) return [];
            // An ID-only layout may precede an entrance by an entire shot.
            // Keep the voice and rig available, but don't draw an unposed
            // model at world zero before its first placement or body action.
            const entry = Math.max(at, firstStaging.get(id) ?? at);
            if (time < entry) return [];
            if (!visible.has(id)) actor.visibleSince = entry;
            actor.transform = transform;
            return [actor];
          });
        },
      });
    } else if (tag === 'backgroundlayoutgroup') {
      const background = layoutItems(raw, 'backgroundlayout')
        .map((item) => sceneFor(field(item, 'id')))
        .find(Boolean);
      for (const item of layoutItems(raw, 'backgroundcapture')) {
        const camera = json<Camera>(item, 'setting');
        const captureId = field(item, 'id');
        if (camera) {
          captures.set(captureId, camera);
          if (background) captureScenes.set(captureId, background);
        }
      }
      changes.push({
        at,
        read: (f) => {
          f.background = background || f.background;
          f.layout = undefined;
          f.capture = undefined;
        },
      });
    } else if (tag === 'backgroundcapturelayout') {
      const layout = json<Backdrop>(raw, 'setting'),
        camera = field(raw, 'show') === 'false' ? undefined : captures.get(id),
        background = captureScenes.get(id);
      changes.push({
        at,
        read: (f) => {
          if (camera && background) f.background = background;
          f.capture = camera;
          f.layout = camera ? layout : undefined;
        },
      });
    } else if (tag === 'backgroundsetting' || tag === 'backgroundtween') {
      const layout = tween<Backdrop>(c),
        corrected = field(raw, 'useCorrection') === 'true',
        background = sceneFor(id);
      if (!background) continue;
      changes.push({
        at,
        read: (f, _, time) => {
          // A same-room setting can be serialized after the capture at t=0.
          if (f.background === background && f.capture && !background.startsWith('env_adv_2d_')) return;
          f.background = background;
          f.capture = undefined;
          const value = layout(time);
          f.layout = value && corrected ? { ...value, useCorrection: true } : value;
        },
      });
    } else if (tag === 'camerasetting' || tag === 'cameratween') {
      const camera = tween<Camera>(c);
      cameras.push({ at, read: camera });
      changes.push({
        at,
        read: (f, _, time) => {
          if (f.cameraAction && time > f.cameraAction.end && c.end >= f.cameraAction.end)
            f.cameraAction = undefined;
          f.camera = camera(time);
        },
      });
    } else if (tag === 'actortween') {
      const pose = tween<Pose>(c);
      changes.push({
        at,
        read: (_, cast, time) => {
          const actor = cast.get(id);
          if (actor) actor.transform = pose(time) ?? actor.transform;
        },
      });
    } else if (tag === 'actorreplace') {
      const targets = fields(raw, 'targets');
      changes.push({
        at,
        read: (f) => {
          f.resident = targets;
        },
      });
    } else if (tag === 'propgroup') {
      for (const p of layoutItems(raw, 'prop')) props.set(field(p, 'id'), field(p, 'prop'));
    } else if (tag === 'proplayoutgroup') {
      const layouts = layoutItems(raw, 'proplayout');
      const table = new Map<string, string>();
      // Three Rio birthday scripts reuse the office table layout without its propgroup.
      if (
        !props.size &&
        [...scenes.values()].includes('env_adv_3d_office-01-000-noon') &&
        layouts
          .map((l) => field(l, 'id'))
          .sort()
          .join() === '4,c2,tea,tw'
      ) {
        for (const k of ['tea', '4']) table.set(k, 'mdl_prp_papercup-normal-l00_papercup');
        for (const k of ['tw', 'c2']) table.set(k, 'mdl_prp_coffee-normal-r00_coffee');
      }
      const items = layouts.map((l) => {
        const id = field(l, 'id');
        const transform = json<Pose>(l, 'transform') ?? propPoses.get(id) ?? unitPose;
        propPoses.set(id, transform);
        return { id, model: props.get(id) ?? table.get(id) ?? id, transform };
      });
      changes.push({
        at,
        read: (f) => {
          f.props = items;
        },
      });
    } else if (['propmotion', 'cameramotion', 'backgroundmotion', 'effect'].includes(tag)) {
      const clip = json<{ _clipIn?: number; _timeScale?: number }>(raw, 'clip');
      if (tag === 'propmotion') {
        const keys = propTracks.get(id) ?? [];
        keys.push({ at, motion, scale: clip?._timeScale ?? 1, offset: clip?._clipIn ?? 0 });
        propTracks.set(id, keys);
        continue;
      }
      const name = field(raw, 'effect');
      const setting = json(raw, 'setting');
      const background = sceneFor(id);
      changes.push({
        at,
        read: (f, _, time) => {
          const elapsed = (clip?._clipIn ?? 0) + (Math.min(time, c.end) - at) * (clip?._timeScale ?? 1);
          if (tag === 'effect') {
            if (time < c.end) (f.effects ??= []).push({ name, elapsed, setting, key: c.line });
          } else if (tag === 'cameramotion') {
            f.cameraAction = { motion, elapsed, end: c.end };
          } else if (tag === 'backgroundmotion') {
            if (f.background === background && time < c.end) f.backgroundAction = { motion, elapsed };
          }
        },
      });
    } else if (tag === 'still' || tag === 'foreground') {
      const name = field(raw, 'src'),
        track = Number(field(raw, 'track') || 0) + (tag === 'foreground' ? 100 : 0);
      const layout = pictureLayout(foregrounds[name], json<Backdrop>(raw, 'transform'));
      const timing = clipTiming(raw);
      // Unity's overlap paints the incoming picture over the outgoing one.
      // Fading both would let the scene behind two opaque stills show through.
      const fadeIn = timing.fadeIn;
      const fadeOut = timing.outgoing ? 0 : timing.fadeOut;
      changes.push({
        at,
        read: (f, _, time) => {
          if (time >= c.end) return;
          const opacity = Math.min(
            1,
            fadeIn > 0 ? (time - at) / fadeIn : 1,
            fadeOut > 0 ? (c.end - time) / fadeOut : 1
          );
          (f.pictures ??= []).push({ name, layout, track, opacity });
        },
      });
    } else if (tag === 'stilltween') {
      const layout = tween<Backdrop>(c);
      changes.push({
        at,
        read: (f, _, time) => {
          const last = f.pictures?.filter((p) => p.track < 100).pop();
          if (last) last.layout = layout(time);
        },
      });
    } else if (tag === 'crossfade') {
      changes.push({
        at,
        read: (f, _, time) => {
          if (time < c.end) f.crossfade = { at, mix: progress(c, time) };
        },
      });
    } else if (tag === 'proflare') {
      const name = field(raw, 'flare').split('::')[0].toLowerCase();
      const state = tween(c),
        track = Number(field(raw, 'track') || 0);
      changes.push({
        at,
        read: (f, _, time) => {
          if (time < c.end)
            (f.proFlares ??= []).push({ name, state: state(time), track, prefab: flares[name] });
        },
      });
    } else if (tag === 'wind') {
      const wind = json<Record<string, number>>(raw, 'setting');
      if (!wind) continue;
      const { fadeIn, fadeOut, outgoing } = clipTiming(raw);
      const calm = { ...wind, constantPower: 0, wavePower: 0, randomPower: 0 };
      changes.push({
        at,
        read: (f, _, time) => {
          if (c.end > at && time >= c.end) return;
          const start = fadeIn > 0 ? (time - at) / fadeIn : 1;
          // An overlapping successor blends from this field. Only fade to
          // still air for an unpaired ease-out at the end of a gust.
          const end = !outgoing && fadeOut > 0 ? (c.end - time) / fadeOut : 1;
          const weight = Math.max(0, Math.min(1, start, end));
          f.wind = weight === 1 ? wind : interpolate(f.wind ?? calm, wind, weight);
        },
      });
    } else if (tag === 'flare' || tag === 'actorlighting' || tag === 'coloradjustments') {
      const setting = json<Record<string, unknown>>(raw, 'setting');
      const balance = json<Record<string, number>>(raw, 'whiteBalance');
      changes.push({
        at,
        read: (f, _, time) => {
          if (c.end > at && time >= c.end) return;
          if (tag === 'flare') f.flares = (setting ?? {}) as Frame['flares'];
          if (tag === 'actorlighting') f.actorLighting = setting as Frame['actorLighting'];
          if (tag === 'coloradjustments') f.grade = { ...setting, ...balance };
        },
      });
    } else if (tag === 'shake') {
      const {
        strength = 10,
        duration = 0.18,
        interval = 0.05,
        count = 2,
        ease = 1,
      } = json<Record<string, number>>(raw, 'setting') ?? {};
      changes.push({
        at,
        read: (f, _, time) => {
          const t = time - at;
          if (time >= c.end || duration <= 0 || t >= (duration + interval) * count) return;
          const n = Math.max(0, 1 - (t % (duration + interval)) / duration);
          const radius = strength * (ease === 6 ? 1 - (1 - n) ** 2 : n);
          const angle = (Math.floor(t * 60) + c.line) * 2.3999632297;
          f.shake = (radius * Math.sin(angle)) / 10.8;
          f.shakeX = (radius * Math.cos(angle)) / 19.2;
        },
      });
    } else if (tag === 'fade') {
      const ease = easing(c);
      const color = /^#?([a-f\d]{6})(?:[a-f\d]{2})?$/i.exec(field(raw, 'color')),
        from = Number(field(raw, 'from') || 0),
        to = Number(field(raw, 'to') || 1);
      changes.push({
        at,
        read: (f, _, time) => {
          f.fadeColor = color ? '#' + color[1] : undefined;
          f.fade = interpolate(from, to, ease(progress(c, time)));
        },
      });
    } else if (tag === 'actoradditivemotion') {
      const transition = Number(field(raw, 'transition') || 0);
      const ease = easing(c, 'InOutSine');
      changes.push({
        at,
        read: (_, cast, time) => {
          const actor = cast.get(id);
          if (actor && time < c.end && motion) {
            const elapsed = time - at;
            actor.additive = {
              motion,
              elapsed,
              ...(transition > elapsed ? { weight: ease(elapsed / transition) } : {}),
            };
          }
        },
      });
    } else if (tag === 'actorrenderer') {
      const hidden = fields(raw, 'assets');
      changes.push({
        at,
        read: (_, cast) => {
          const actor = cast.get(id);
          if (actor) {
            if (actor.prop) actor.hideProp = hidden.includes(actor.prop);
            actor.hidden = hidden;
          }
        },
      });
    } else if (tag === 'actorlooktarget' || tag === 'actorlooktargettween') {
      const fixed = json<Target>(raw, 'target');
      const from = json<Target>(raw, 'from'),
        to = json<Target>(raw, 'to');
      const sample = (time: number): Actor['look'] => {
        const a = from ?? (to && { ...to, weight: 0 }),
          b = to ?? (from && { ...from, weight: 0 });
        if (tag === 'actorlooktarget' || !a || !b) {
          return fixed && { ...fixed, sampleTime: at };
        }
        const mix = Math.max(0, Math.min(1, curveAt(lookCurve, progress(c, time))));
        const sampleTime = Math.min(c.end, time);
        if (Math.abs(a.weight - b.weight) < 1e-6 * Math.max(1, a.weight, b.weight)) {
          // The mixer interpolates the world-space points, not Euler angles.
          return { ...b, sampleTime, weight: 1, previous: a, mix };
        } else {
          const primary = a.weight > b.weight ? a : b;
          const weight = interpolate(a.weight, b.weight, mix);
          // SolveGaze multiplies every component by weight. Pre-divide
          // InCirc(weight) using its stable rationalized form.
          const eyeRatio = weight / (1 + Math.sqrt(Math.max(0, 1 - weight * weight)));
          return { ...primary, sampleTime, weight, eyesWeight: primary.eyesWeight * eyeRatio };
        }
      };
      let reset = false;
      // A tween drives the pose continuously. Only a fixed target starts a new swing history.
      if (tag === 'actorlooktarget') {
        const previous = looks.get(id);
        fixedCuts.push(() => {
          reset = changedTarget(id, previous?.(at), sample(at));
        });
      }
      looks.set(id, sample);
      changes.push({
        at,
        read: (_, cast, time) => {
          const actor = cast.get(id);
          if (!actor) return;
          if (reset) actor.swingStart = at;
          actor.look = sample(time);
        },
      });
    } else if (tag === 'actorsweat' || tag === 'actorsweattween') {
      const from = Number(field(raw, 'fromWeight') || 0);
      const to = Number(field(raw, tag === 'actorsweat' ? 'weight' : 'toWeight') || 1);
      const animated = tag === 'actorsweattween' && c.end > at;
      changes.push({
        at,
        read: (_, cast, time) => {
          const actor = cast.get(id);
          if (actor) actor.sweat = animated ? interpolate(from, to, progress(c, time)) : to;
        },
      });
    } else if (tag === 'actorcolor' || tag === 'actorcolortween') {
      const from = actorColor(field(raw, 'fromColor'));
      const to = actorColor(field(raw, tag === 'actorcolor' ? 'color' : 'toColor'));
      const ease = field(raw, 'ease') || 'Linear';
      const animated = tag === 'actorcolortween' && c.end > at;
      changes.push({
        at,
        read: (_, cast, time) => {
          const actor = cast.get(id);
          if (!actor) return;
          // Interpolate all four authored channels before Unity converts the material color.
          const { r, g, b, a } = animated ? interpolate(from, to, actionMix(ease, progress(c, time))) : to;
          actor.tint = r === 1 && g === 1 && b === 1 ? undefined : [r, g, b];
          actor.opacity = a;
        },
      });
    } else if (tag === 'actormotion' || tag === 'actorfacialmotion' || tag === 'actoreyeblink') {
      const transition = Number(field(raw, 'transition') || (tag === 'actorfacialmotion' ? 0.22 : 0));
      const { offset, rate } = clipTiming(raw);
      if (tag === 'actormotion') {
        if (!firstPose.has(id)) firstPose.set(id, { motion, elapsed: offset });
        lastBody.set(id, { start: at, end: c.end, motion, offset, rate });
      }
      const faceTransition = Number(field(raw, 'facialTransition') || (transition > 0 ? 0.22 : 0));
      const ease = field(raw, 'ease');
      const blend = easing(c, 'InOutSine');
      const take = tag === 'actormotion' && !motion.endsWith('_lp') ? commandTake(c, recorded) : undefined;
      const weight = Math.min(1, Math.max(0, Number(field(raw, 'additiveWeight') || 1)));
      // ADV compiles one facial mixer per actor. At effectively equal start
      // times, a dedicated expression replaces the body's facial clip.
      let cue = faces.get(id);
      if (tag !== 'actoreyeblink') {
        const explicit = tag === 'actorfacialmotion';
        const a = Math.fround(at),
          b = Math.fround(cue?.start ?? at);
        const same = cue && (a === b || Math.abs(a - b) < 1e-6 * Math.max(Math.abs(a), Math.abs(b)));
        if (!same || (explicit && !cue?.explicit)) {
          cue = {
            motion,
            start: at,
            duration: explicit ? transition : faceTransition,
            ease,
            explicit,
            ...(offset ? { offset } : {}),
            ...(rate !== 1 ? { rate } : {}),
            previous: same ? cue?.previous : cue,
          };
          faces.set(id, cue);
          lastFace.set(id, c.end);
        }
      }
      changes.push({
        at,
        read: (_, cast, time) => {
          const actor = cast.get(id);
          if (!actor) return;
          if (tag === 'actormotion') {
            // A body cut resets dynamic bones while the voice and facial clocks keep running.
            if (transition <= 0) actor.swingStart = at;
            const elapsed = time - at;
            const prior = (duration: number) =>
              actor.motion && elapsed < duration
                ? { motion: actor.motion, elapsed: actor.elapsed ?? 0, mix: blend(elapsed / duration) }
                : undefined;
            const previous = prior(transition);
            // Body and face ease independently. The breathing elements only
            // copy the durations and keep their own linear fade.
            const fade = transition > 0 ? Math.min(1, elapsed / transition) : 1;
            actor.previous = previous && {
              ...previous,
              idleSlot: actor.idleSlot,
              idleWeight: (actor.idleWeight ?? 1) * (1 - fade),
            };
            actor.idleSlot = take;
            actor.idleWeight = weight * fade;
            actor.motion = motion;
            actor.heldPose = undefined;
            actor.elapsed = offset + elapsed * rate;
          }
          if (tag !== 'actoreyeblink') actor.faceCue = cue;
          if (tag === 'actoreyeblink' && time < c.end) actor.blinkPhase = progress(c, time);
        },
      });
    }
  }
  // This chapter stages and animates Rei but omits her model declaration.
  // Reuse her everyday outfit for that cut without inventing template actors.
  if (chapter === 'adv_card_chs_05_03' && !actors.has('rei') && placements.has('rei')) {
    actors.set('rei', {
      id: 'rei',
      body: 'mdl_chr_rei-casl-01_body',
      face: 'mdl_chr_rei-base-00_face',
      hair: 'mdl_chr_rei-base-00_hair',
    });
  }
  // Resolve once, after all camera and layout keys at the same timestamp
  // are known. A seek must not resample an old cut at the current time.
  for (const resolve of fixedCuts) resolve();
  return (time: number) => {
    const frame: Frame = { actors: [], story: true, background: scenes.values().next().value, fade: 0, time };
    const cast = new Map([...actors].map(([id, a]) => [id, { ...a }]));
    for (const change of changes) {
      if (change.at > time) break;
      change.read(frame, cast, time);
    }
    if (frame.props)
      frame.props = frame.props.map((p) => {
        // A looping mascot track often starts before the first visible layout.
        const key = atTime(propTracks.get(p.id), time);
        return key
          ? { ...p, action: { motion: key.motion, elapsed: key.offset + (time - key.at) * key.scale } }
          : p;
      });
    frame.proFlares?.sort((a, b) => a.track - b.track);
    frame.pictures?.sort((a, b) => a.track - b.track);
    frame.rigActors = cast;
    frame.actors = frame.actors.map(({ id }) => {
      const actor = cast.get(id)!;
      // A placed rig can precede its first action. Use the authored entry
      // sample until that action starts, without running its clock early.
      if (!actor.motion && !actor.heldPose) actor.heldPose = firstPose.get(id);
      return actor;
    });
    return frame;
  };
}

// Condition groups use choices from earlier love chapters, outside this timeline.
type ConditionAnswers = readonly (0 | 1)[];
function conditionCuts(lines: Command[], route: ConditionAnswers): Decision['ranges'] {
  const skip: Decision['ranges'] = [];
  let condition = 0;
  for (let i = 0; i < lines.length; i++) {
    const group = lines[i];
    if (group.tag !== 'branchgroup' || field(group.raw, 'type') !== 'Condition') continue;
    const count = Number(field(group.raw, 'groupLength'));
    const selected = route[condition++] ?? 0;
    if (count !== 2 || !Number.isInteger(selected) || selected < 0 || selected >= count)
      throw Error('无效的条件分支');
    let cursor = i + 1;
    const ranges: Decision['ranges'] = [];
    for (let n = 0; n < count; n++) {
      const branch = lines[cursor++];
      const length =
        branch?.raw.trim() === '[branch]' ? 0 : Number(field(branch?.raw || '', 'groupLength') || NaN);
      if (
        branch?.tag !== 'branch' ||
        !Number.isInteger(length) ||
        length < 0 ||
        cursor + length > lines.length
      )
        throw Error('条件分支长度不符');
      const block = lines.slice(cursor, cursor + length);
      if (block.some((c) => c.tag === 'branch' || c.tag === 'branchgroup'))
        throw Error('无法识别嵌套的条件分支');
      const clips = block.filter((c) => c.raw.includes(' clip='));
      if (length && !clips.length) throw Error('缺少条件分支时间');
      ranges.push({
        first: cursor + 1,
        last: cursor + length,
        from: Math.min(...clips.map((c) => c.start)),
        to: Math.max(...clips.map((c) => c.end)),
      });
      cursor += length;
    }
    for (const [n, r] of ranges.entries()) {
      if (selected === n || r.first > r.last) continue;
      // The short cut in 2305_08_03 contains a fade and music only, both
      // beginning on the very first shared frame. They consume no extra time.
      const next = lines
        .slice(cursor)
        .find((c) => c.tag !== 'actoreyeblink' && c.raw.includes(' clip=') && c.start >= r.from);
      const to = Math.max(r.from, Math.min(r.to, next?.start ?? Infinity, ranges[n + 1]?.from ?? Infinity));
      skip.push({ ...r, to });
    }
  }
  return skip;
}

export function compile(
  script: string,
  rows: CsvDataLine[],
  avatars: Map<string, string>,
  voices: Map<string, string>,
  route: ConditionAnswers = [],
  chapter = '',
  flares: Record<string, unknown> = {},
  foregrounds: ForegroundRects = {}
) {
  const lines = script.split(/\r\n?|\n/).map((raw, index): Command => {
    const clip = json<{ _startTime: number; _duration: number }>(raw, 'clip');
    const start = clip?._startTime || 0;
    return {
      raw,
      line: index + 1,
      tag: /^\[(\w+)/.exec(raw)?.[1] || '',
      start,
      end: start + (clip?._duration || 0),
    };
  });
  const byLine = new Map<number, CsvDataLine[]>();
  for (const row of rows) {
    const line = Number(row.id.split(':')[0]);
    byLine.set(line, [...(byLine.get(line) || []), row]);
  }
  const captions = (c: Command) =>
    (byLine.get(c.line) || []).map((row) => ({
      ...row,
      start: c.start,
      end: c.end,
      avatar: avatars.get(row.id),
    }));
  const initialCuts = conditionCuts(lines, route);
  const decisions: Decision[] = [];
  // groupLength counts direct commands. Resolve inner groups first so their
  // branch headers and contents do not count against the enclosing branch.
  const groupEnds = new Map<number, number>();
  for (let i = lines.length - 1; i >= 0; i--) {
    const c = lines[i];
    if (c.tag !== 'choicegroup') continue;
    const choices = captions(c),
      ranges: Decision['ranges'] = [];
    let cursor = i + 2;
    if (
      lines[i + 1]?.tag !== 'branchgroup' ||
      Number(field(lines[i + 1].raw, 'groupLength')) !== choices.length
    )
      throw Error('不支持的选项结构');
    for (let n = 0; n < choices.length; n++) {
      const header = lines[cursor++];
      const count =
        header?.raw.trim() === '[branch]' ? 0 : Number(field(header?.raw || '', 'groupLength') || NaN);
      if (header?.tag !== 'branch' || !Number.isInteger(count) || count < 0 || cursor + count > lines.length)
        throw Error('分支长度不符');
      const first = cursor;
      for (let item = 0; item < count; item++) {
        if (!lines[cursor] || lines[cursor].tag === 'branch') throw Error('分支长度不符');
        cursor = groupEnds.get(cursor) ?? cursor + 1;
      }
      const block = lines.slice(first, cursor).filter((d) => d.raw.includes(' clip='));
      if (count && !block.length) throw Error('缺少分支时间');
      ranges.push({
        from: count ? Math.min(...block.map((d) => d.start)) : c.end,
        to: count ? Math.max(...block.map((d) => d.end)) : c.end,
        first: first + 1,
        last: cursor,
      });
    }
    groupEnds.set(i + 1, cursor);
    decisions.push({ line: c.line, start: c.start, choices, ranges });
  }
  decisions.reverse();
  const inside = (line: number, ranges: Decision['ranges']) =>
    ranges.some((r) => line >= r.first && line <= r.last);
  // Original clips share one clock. Remove mutually exclusive intervals, including
  // asynchronous tracks (e.g. blink) written out of order at the end of a script.
  const takeLines = new Set(
    lines
      .filter(
        (c) => c.tag === 'voice' || (c.tag === 'actormotion' && !field(c.raw, 'motion').endsWith('_lp'))
      )
      .map((c) => c.line)
  );
  return (
    answers: number[],
    recorded?: RecordedTakes,
    visitClip?: (clip: Readonly<Pick<Command, 'tag' | 'start' | 'end'>>) => void,
    includeAllChoices = false
  ): Timeline => {
    const excluded: Decision['ranges'] = [...initialCuts];
    let next: Decision | undefined;
    let index = 0;
    // For preparation use the original authored clock once. Future choices
    // occupy consecutive, disjoint ranges. Prior chapter conditions still apply.
    for (const d of includeAllChoices ? [] : decisions) {
      if (inside(d.line, excluded)) continue;
      if (index === answers.length) {
        next = d;
        break;
      }
      const answer = answers[index++];
      excluded.push(...d.ranges.filter((r, n) => answer !== n && r.first <= r.last));
    }
    const cuts = excluded.map((r) => ({ start: r.from, end: r.to })).sort((a, b) => a.start - b.start);
    const mapTime = (s: number) =>
      s - cuts.reduce((sum, r) => sum + Math.max(0, Math.min(s, r.end) - r.start), 0);
    const decision = next && {
      ...next,
      start: mapTime(next.start),
      ranges: next.ranges.map((r) => {
        let from = r.from;
        if (r.first > r.last) {
          // An empty answer resumes at the next enabled clip after the
          // choice, ignoring asynchronous blinks, or finishes the chapter.
          const disabled = [...excluded, ...next.ranges];
          const shared = lines.filter((c) => c.tag !== 'actoreyeblink' && !inside(c.line, disabled));
          const starts = shared.filter((c) => c.start > from).map((c) => c.start);
          from = starts.length ? Math.min(...starts) : Math.max(from, ...shared.map((c) => c.end));
        }
        const removed = next.ranges.filter((o) => o.to <= from).reduce((sum, o) => sum + o.to - o.from, 0);
        return { ...r, from: mapTime(from) - removed };
      }),
    };
    const active = lines
      .filter(
        (c) =>
          !inside(c.line, excluded) &&
          !(c.tag === 'actoreyeblink' && cuts.some((r) => c.start >= r.start && c.start < r.end))
      )
      .map((c) => ({ ...c, start: mapTime(c.start), end: mapTime(c.end) }))
      .filter((c) => !decision || c.start <= decision.start)
      .sort((a, b) => a.start - b.start || a.line - b.line);
    // Report cut times after branch exclusions, in the same clock used by frame().
    if (visitClip && !decision) active.forEach(visitClip);
    const duration =
      decision?.start ??
      Math.max(0, ...active.filter((c) => !['actoreyeblink', 'bgm'].includes(c.tag)).map((c) => c.end));
    // A movie can be a whole chapter, a cutaway, or footage with separate
    // dialogue. Its asset key and the audio cues come from independent tracks.
    const movies: Movie[] = [];
    for (const c of active) {
      if (c.tag !== 'video' || c.end <= c.start || c.start >= duration) continue;
      const key = field(c.raw, 'video');
      const info = json<{ _clipIn?: number; _timeScale?: number }>(c.raw, 'clip');
      const rate = info?._timeScale ?? 1;
      const offset = info?._clipIn ?? 0;
      if (
        !/^(?:mov_adv_|mov_campaign_|adv_campaign_)[\w-]+$/.test(key) ||
        !Number.isFinite(rate) ||
        rate <= 0 ||
        !Number.isFinite(offset) ||
        offset < 0
      )
        throw Error('无效的剧情视频');
      // A full-length video can be a fraction of one frame shorter than the last voice.
      const coversChapter = c.start === 0 && !active.some((x) => x.tag === 'backgroundgroup');
      const end = c.end >= duration - (coversChapter ? 1 / 30 : 0.000001) ? duration : c.end;
      movies.push({ key, line: c.line, start: c.start, end, rate, offset });
    }
    // Choices contribute glyphs to the preload plan only. Neither they nor
    // captions hidden by a movie should create additional AUTO stops.
    const text = active
      .filter((c) => c.tag === 'message' || c.tag === 'narration' || (includeAllChoices && c.tag === 'choicegroup'))
      .flatMap(captions)
      .filter((c) => !movies.some((m) => c.start >= m.start - 0.001 && c.end <= m.end + 0.001));
    const sounds: Sound[] = [],
      unavailable: Command[] = [];
    const gestures: { start: number; end: number; until: number; id: string; take: number; url: string }[] =
      [];
    const channels = new Map<string, (typeof gestures)[number]>();
    const music = new Map<string, Sound>();
    for (const c of active) {
      const channel = field(c.raw, 'channel') || '0';
      const current = music.get(channel);
      if (c.tag === 'bgmfade' && current) {
        (current.ramps ??= []).push({
          start: c.start,
          end: c.end,
          from: Number(field(c.raw, 'from') || 1),
          to: Number(field(c.raw, 'to') || 1),
        });
      }
      if ((c.tag === 'bgmstop' || c.tag === 'bgmplay') && current) {
        current.fade = Number(field(c.raw, 'fadeTime')) || 0.15;
        current.end = Math.min(current.end, c.start);
        music.delete(channel);
      }
      const bgm = c.tag === 'bgm' || c.tag === 'bgmplay';
      if (!bgm && c.tag !== 'voice' && c.tag !== 'se') continue;
      const name = field(c.raw, bgm ? 'bgm' : c.tag).replace(/\.wav$/i, '');
      if (!name && c.end === c.start) continue;
      const url = voices.get(name);
      if (!url) {
        unavailable.push(c);
        continue;
      }
      const synchronized =
        bgm && field(c.raw, 'sync') === 'true' && movies.some((m) => c.start < m.end && c.end > m.start);
      const timing = clipTiming(c.raw);
      const offset = Number(field(c.raw, 'offsetTime')) || timing.offset;
      const cue: Sound = {
        ...(offset > 0 ? { offset } : {}),
        ...(timing.rate !== 1 ? { rate: timing.rate } : {}),
        ...(timing.fadeIn > 0 ? { fadeIn: timing.fadeIn } : {}),
        ...(timing.fadeOut > 0 ? { fade: timing.fadeOut } : {}),
        start: c.start,
        end: c.tag === 'bgmplay' ? duration : c.end,
        url,
        loop: bgm && !synchronized,
        ...(synchronized ? { synchronized: true } : {}),
        actor: c.tag === 'voice' ? field(c.raw, 'actorId') : undefined,
        volume: Math.max(
          0,
          Math.min(
            1,
            Number(field(c.raw, 'volume') || 1) * (bgm && !synchronized ? 0.24 : c.tag === 'se' ? 0.5 : 1)
          )
        ),
      };
      if (c.tag === 'voice') {
        // Each voice mixer falls back to its most recent cue during release.
        const channel = field(c.raw, 'channel') || cue.actor || '';
        const previous = channels.get(channel);
        if (previous) previous.until = Math.min(previous.until, cue.start);
        if (cue.actor) {
          const gesture = {
            start: cue.start,
            end: cue.end,
            until: cue.end + 0.2,
            id: cue.actor,
            take: commandTake(c, recorded),
            url,
          };
          gestures.push(gesture);
          channels.set(channel, gesture);
        }
      }
      if (bgm) music.set(channel, cue);
      sounds.push(cue);
    }
    if (!duration) throw Error('没有可播放的时间轴');
    const scene = stage(active, recorded, chapter, flares, foregrounds);
    // A cut can leave the outgoing actors on stage behind an opaque fade.
    // Prepare the incoming layout without reloading the old cast for a few frames.
    for (const [i, movie] of movies.entries()) {
      const until = movies[i + 1]?.start ?? duration;
      const reveal = active.find((c) => c.tag === 'fade' && c.start >= movie.end && c.start < until);
      if (!reveal || reveal.start === movie.end) continue;
      const from = scene(movie.end);
      const to = scene(reveal.start);
      if (from.fade === 1 && to.fade === 1 && from.fadeColor === to.fadeColor) movie.reveal = reveal.start;
    }
    const frame = (time: number) => {
      const next = scene(time);
      if (movies.some((movie) => movie.start <= time && time < movie.end)) {
        // A video can contain a dummy layout used only to route a voice.
        // Keep its speaker in rigActors without instantiating a bind pose.
        next.actors = next.actors.filter((actor) => actor.motion || actor.heldPose);
      }
      if (
        unavailable.some(
          (c) => c.start <= time && (time < c.end || (c.tag === 'bgmplay' && time < c.start + 2))
        )
      )
        next.partial = true;
      for (const sound of sounds) {
        if (!sound.actor || time < sound.start || time >= sound.end) continue;
        const speaker = next.rigActors?.get(sound.actor);
        if (speaker) speaker.voice = { url: sound.url, offset: time - sound.start };
      }
      for (const cue of gestures) {
        if (time <= cue.start || time >= cue.until) continue;
        const actor = next.rigActors?.get(cue.id);
        if (!actor || cue.start < (actor.rigStart ?? 0)) continue;
        const offset = time - cue.start;
        // StopTalk detaches the sound immediately. Only the mouth envelope
        // carries over, independently of the weight of the head gesture.
        if (!actor.voice && time >= cue.end) {
          actor.voiceRelease = { url: cue.url, offset, duration: cue.end - cue.start };
        }
        const fade = time <= cue.end ? offset / 0.2 : 1 - (time - cue.end) / 0.2;
        const body = actor.idleSlot === undefined ? 0 : (actor.idleWeight ?? 1);
        const prior = actor.previous?.idleSlot === undefined ? 0 : (actor.previous.idleWeight ?? 1);
        const weight = Math.max(0, Math.min(1, fade, body + prior));
        actor.gesture = { offset, weight, take: cue.take };
      }
      return next;
    };
    return { decision, captions: text, sounds, missingSounds: unavailable.length > 0, movies, duration, frame, takeLines };
  };
}
