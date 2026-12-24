import { curveAt } from '../replay/facial';

type Keys = Parameters<typeof curveAt>[0];
type Key = { time: number; value: number; inSlope: number; outSlope: number };
type Flare = { type: number; center: number[]; color0: number[]; color1: number[]; size: number[] };
const defaults = {
  contrast: 0,
  postExposure: 0,
  toneMode: 0,
  highlights: [1, 1, 1, 0],
  highlightsStart: 0.55,
  highlightsEnd: 1,
  splitShadows: [0.5, 0.5, 0.5, 1],
  splitHighlights: [0.5, 0.5, 0.5, 1],
  splitBalance: 0,
  fNumber: 0,
  maxBlurSpread: 0.5,
  vignetteCenter: [0.5, 0.5],
  vignetteColor: [0, 0, 0, 1],
  vignetteIntensity: 0,
  vignetteSmoothness: 0.2,
  lightColor: [1, 1, 1, 1],
  mainLightSpace: 0,
  mainLightAngle: [-15, 15],
  shadowStrength: 1,
  shadowOffset: 1,
  shadowMode: 0,
  shadowAngle: [-7, 7],
  matCapOffset: 0.3,
  matCapSmoothScale: 1,
  shadeColorMultiply: [1, 1, 1, 1],
  shadeApplyRatio: 1,
  rimAngle: [0, 0],
  rimColor: [0, 0, 0, 1],
  rimPower: 8,
  rimAdditive: 1,
  giScale: 1,
  additiveLightScale: 1,
  reflectionColor: [1, 1, 1, 1],
  eyeReflectionColor: [1, 1, 1, 1],
  bloomIntensity: 0,
  bloomThreshold: 1,
  bloomDiffusion: 0,
  saturation: 0,
  paraffin: [] as Flare[],
};
export type ReplayLighting = typeof defaults;
export type Effects = Partial<Record<
  'beams' | 'lasers' | 'stageLights' | 'rim' | 'bloom' | 'flare' | 'vignette' | 'dof', boolean
>>;

// Apply user overrides after volume blending. Do not mutate a stage's
// shared defaults when the lighting timeline is switched off.
export function applyEffects(base: ReplayLighting, effects: Effects) {
  const lighting = { ...base };
  if (effects.bloom === false) lighting.bloomIntensity = 0;
  if (effects.flare === false) lighting.paraffin = [];
  if (effects.vignette === false) lighting.vignetteIntensity = 0;
  if (effects.dof === false) lighting.fNumber = 0;
  if (effects.rim === false) {
    lighting.rimColor = [0, 0, 0, 1];
    lighting.rimAdditive = 1;
  }
  return lighting;
}
type Clip = {
  start: number;
  duration: number;
  clipIn?: number;
  speed?: number;
  fadeIn?: number;
  fadeOut?: number;
  mixIn?: Key[];
  mixOut?: Key[];
};
type Components = {
  VLActorParameter?: Partial<ReplayLighting>;
  VLActorShadow?: {
    shadowStrength?: number;
    useOffset?: number;
    directionalType?: number;
    lightDirectional?: number[];
  };
  LightVolume?: {
    actorLightColor: number[];
    actorIntensity: number;
    actorGIScale: number;
    environmentColor: number[];
    environmentIntensity: number;
  };
  VLLightmapVolume?: { color?: number[]; intensity?: number };
  VLBloom?: { intensity?: number; threshold?: number; diffusion?: number };
  VLParaffin?: Record<string, Flare>;
  ColorAdjustments?: { saturation?: number; postExposure?: number; contrast?: number };
  ShadowsMidtonesHighlights?: { highlights?: number[]; highlightsStart?: number; highlightsEnd?: number };
  SplitToning?: { shadows?: number[]; highlights?: number[]; balance?: number };
  Tonemapping?: { mode?: number };
  VLDOF?: { fNumber?: number; maxBlurSpread?: number };
  Vignette?: { color?: number[]; center?: number[]; intensity?: number; smoothness?: number };
};
type Profile = { name: string; priority: number; weight: number; active: boolean; components: Components };
type EquipmentClip = Clip & {
  curves: Record<string, Key[]>;
  curveDuration?: number;
  useLoop?: boolean;
  fireType?: number;
  delayInterval?: number;
  delayOffset?: number;
  bpm?: number;
  beat?: number;
  beatOffset?: number;
  beatRangeMin?: number;
  beatRangeMax?: number;
  isSubTrack?: number;
  spotAngle?: number;
  mainColor?: number[];
  useDefaultPsylliumColor?: number;
  animationIndex?: number;
  laserType?: number;
  laserCount?: number;
  laserLength?: number;
  laserRadius?: number;
  lightType?: number;
  lightOnTime?: number;
  lightOffTime?: number;
  lightDelay?: number;
};
type EquipmentTrack = {
  ids: number[];
  clips: EquipmentClip[];
  target?: { actor: number; bone: string } | null;
};
type AnimationTrack = {
  director: string;
  name: string;
  clips: (Clip & { animation: number })[];
  animation?: number;
  offset?: number[];
  euler?: number[];
  timeOffset?: number;
};
type Pose = { name: string; position: number[]; rotation: number[]; scale: number[] };
type LightSource = {
  name: string;
  type: number;
  pose: Pose[];
  enabled?: boolean;
  lookAt?: string | null;
  color: number[];
  intensity: number;
  range: number;
  spotAngle: number;
  innerSpotAngle: number;
};
export type RealLight = {
  name: string;
  type: number;
  position: number[];
  direction: number[];
  color: number[];
  intensity: number;
  range: number;
  angle: number;
  innerAngle: number;
};
export type LightingTimeline = {
  stageProfileCount?: number;
  duration: number;
  profiles: Profile[];
  volumes: (Clip & { track: string; profile: number })[];
  equipment: EquipmentTrack[];
  tracks?: AnimationTrack[];
  lights?: LightSource[];
  animations?: Record<string, { fps: number; channels: { property: string; samples: number[][] }[] }>;
};
type Pivot = { rotation: number[]; localRotation: number[]; position: number[] };
type FixtureRig = { id: number; horizontal: Pivot; vertical: Pivot; color: number[] };
type Fixture = FixtureRig & { spotAngle: number };
type Laser = FixtureRig & {
  laserType?: number;
  laserCount?: number;
  laserAngle?: number;
  lightType?: number;
  radius?: number;
  length?: number;
};
export type StageEquipment = {
  lights: Fixture[];
  lasers?: Laser[];
  lightmapColor?: number[];
  lightmapIntensity?: number;
  fog?: {
    density?: number;
    maxAmount?: number;
    color?: number[];
    spherePosition?: number[];
    sphereRadius?: number;
    sphereMaxAmount?: number;
    sphereColor?: number[];
  };
  audience?: { id: number; multiplyColor: number[] };
};
export type Beam = {
  id: number;
  direction: number[];
  color: number[];
  intensity: number;
  angle: number;
  length?: number;
  radius?: number;
};
export type LightTarget = (actor: number, bone: string) => number[] | undefined;

const mix = (a: number, b: number, weight: number) => (weight === 1 ? b : a + (b - a) * weight);
const lerp = (a: number[], b: number[], weight: number) => a.map((x, i) => mix(x, b[i] ?? x, weight));
const clamp = (x: number) => Math.max(0, Math.min(1, x));
const visible = (x: number) => (x > 0.004 ? x : 0);
const rgb = (a: number[], intensity = 1) => a.slice(0, 3).map((v) => v * intensity);
const keys = (curve: Key[]): Keys => curve.map((k) => [k.time, k.value, k.inSlope, k.outSlope]);
const localTime = (clip: Clip, time: number) => (time - clip.start) * (clip.speed ?? 1) + (clip.clipIn ?? 0);

function weight(clip: Clip, time: number) {
  const t = time - clip.start;
  if (t < -1e-9 || t >= clip.duration - 1e-9) return 0;
  if (clip.fadeIn && t < clip.fadeIn) {
    const x = clamp(t / clip.fadeIn);
    return clip.mixIn ? curveAt(keys(clip.mixIn), x) : x * x * (3 - 2 * x);
  }
  if (clip.fadeOut && clip.duration - t < clip.fadeOut) {
    const x = clamp((clip.duration - t) / clip.fadeOut);
    return clip.mixOut ? curveAt(keys(clip.mixOut), 1 - x) : x * x * (3 - 2 * x);
  }
  return 1;
}

// Song volume clips refer to profiles after the venue defaults in the exported table.
export function withStage(timeline: LightingTimeline, profiles: Profile[]): LightingTimeline {
  const count = timeline.stageProfileCount ?? 3;
  return {
    ...timeline,
    stageProfileCount: profiles.length,
    profiles: [...profiles, ...timeline.profiles.slice(count)],
    volumes: timeline.volumes.map((clip) => ({ ...clip, profile: clip.profile - count + profiles.length })),
  };
}

function volumes(timeline: LightingTimeline, base: Partial<ReplayLighting>, stage: StageEquipment) {
  const fog = stage.fog && { maxAmount: 1, sphereMaxAmount: 1, ...stage.fog };
  const grouped = new Map<string, LightingTimeline['volumes']>();
  for (const clip of timeline.volumes) {
    if (!grouped.has(clip.track)) grouped.set(clip.track, []);
    grouped.get(clip.track)!.push(clip);
  }
  const fixed = timeline.profiles
    .filter((p) => p.active)
    .map((p) => ({
      priority: p.priority,
      weight: p.weight,
      components: p.components,
    }));
  return (time: number) => {
    const layers = fixed.slice();
    for (const clips of grouped.values()) {
      // SolisVolumeTimelineMixer holds the outgoing volume at full strength
      // and raises the incoming volume's priority by one during a crossfade.
      const active = clips.filter((c) => weight(c, time) > 0);
      active.forEach((clip, i) => {
        const p = timeline.profiles[clip.profile];
        layers.push({
          priority: p.priority + (i ? 1 : 0),
          components: p.components,
          weight: i === 0 && active.length > 1 ? 1 : weight(clip, time),
        });
      });
    }
    const lighting = { ...defaults, ...base, fog };
    let environment = stage.lightmapColor ?? [1, 1, 1, 1];
    let intensity = stage.lightmapIntensity ?? 1;
    const flares = new Map<string, Flare>();
    lighting.paraffin.forEach((f, i) => flares.set('flare' + i, f));
    for (const layer of layers.sort((a, b) => a.priority - b.priority)) {
      const w = clamp(layer.weight);
      if (!w) continue;
      const c = layer.components;
      const light = c.LightVolume;
      if (light) {
        lighting.lightColor = lerp(
          lighting.lightColor,
          light.actorLightColor.map((x) => x * light.actorIntensity),
          w
        );
        lighting.giScale = mix(lighting.giScale, light.actorGIScale, w);
      }
      const tint = light?.environmentColor ?? c.VLLightmapVolume?.color;
      if (tint) environment = lerp(environment, tint, w);
      intensity = mix(
        intensity,
        light?.environmentIntensity ?? c.VLLightmapVolume?.intensity ?? intensity,
        w
      );
      const data = {
        ...c.VLActorParameter,
        shadowStrength: c.VLActorShadow?.shadowStrength,
        shadowOffset: c.VLActorShadow?.useOffset,
        shadowMode: c.VLActorShadow?.directionalType,
        shadowAngle: c.VLActorShadow?.lightDirectional,
        bloomIntensity: c.VLBloom?.intensity,
        bloomThreshold: c.VLBloom?.threshold,
        bloomDiffusion: c.VLBloom?.diffusion,
        toneMode: c.Tonemapping?.mode,
        contrast: c.ColorAdjustments?.contrast,
        postExposure: c.ColorAdjustments?.postExposure,
        saturation: c.ColorAdjustments?.saturation,
        // Unity blends the raw volume parameters before preparing the LUT.
        highlights: c.ShadowsMidtonesHighlights?.highlights,
        highlightsStart: c.ShadowsMidtonesHighlights?.highlightsStart,
        highlightsEnd: c.ShadowsMidtonesHighlights?.highlightsEnd,
        splitShadows: c.SplitToning?.shadows,
        splitHighlights: c.SplitToning?.highlights,
        splitBalance: c.SplitToning?.balance,
        vignetteCenter: c.Vignette?.center,
        vignetteColor: c.Vignette?.color,
        vignetteIntensity: c.Vignette?.intensity,
        vignetteSmoothness: c.Vignette?.smoothness,
        fNumber: c.VLDOF?.fNumber,
        maxBlurSpread: c.VLDOF?.maxBlurSpread,
      };
      for (const key of Object.keys(data) as (keyof ReplayLighting)[]) {
        if (key === 'paraffin') continue;
        const current = lighting[key],
          next = data[key];
        if (typeof next === 'number' && typeof current === 'number') {
          const discrete = key === 'mainLightSpace' || key === 'toneMode' || key === 'shadowMode';
          const result = discrete ? next : mix(current, next, w);
          Object.assign(lighting, { [key]: key === 'bloomDiffusion' ? Math.trunc(result) : result });
        } else if (Array.isArray(current) && Array.isArray(next)) {
          Object.assign(lighting, { [key]: lerp(current, next, w) });
        }
      }
      for (const [slot, flare] of Object.entries(c.VLParaffin ?? {})) flares.set(slot, flare);
    }
    lighting.paraffin = [...flares.keys()]
      .sort()
      .map((k) => flares.get(k)!)
      .filter((f) => f.type);
    return { lighting, environment: rgb(environment, intensity) };
  };
}

type Channels = Record<string, number[]>;
function sampleTracks(timeline: LightingTimeline, tracks: AnimationTrack[], time: number) {
  const result: Channels = {};
  function apply(animation: number, seconds: number, gain: number) {
    const clip = timeline.animations?.[animation];
    if (!clip) return;
    for (const { property, samples } of clip.channels) {
      const x = Math.max(0, Math.min(samples.length - 1, seconds * clip.fps));
      const a = samples[Math.floor(x)],
        b = samples[Math.ceil(x)];
      const sum = result[property] ?? (result[property] = a.map(() => 0));
      for (let i = 0; i < a.length; i++) sum[i] += gain * mix(a[i], b[i], x % 1);
    }
  }
  for (const track of tracks) {
    if (track.animation) apply(track.animation, time + (track.timeOffset ?? 0), 1);
    for (const clip of track.clips) {
      const w = weight(clip, time);
      if (w > 0) apply(clip.animation, localTime(clip, time), w);
    }
  }
  return result;
}

function monitor(timeline: LightingTimeline, playback?: { frames: number; rate: number }) {
  const tracks = timeline.tracks?.filter((t) => t.director === 'Monitor' && t.name === 'Front_Main') ?? [];
  if (!tracks.length) return () => ({ screen: 1, decodeScreen: true });
  const level = (time: number) => {
    const sampled = sampleTracks(timeline, tracks, time);
    const [r, g, b, a] = ['r', 'g', 'b', 'a'].map((k) => sampled['m_Color.' + k]?.[0] ?? 1);
    return (a * (r + g + b)) / 3;
  };
  if (!playback) return (time: number) => ({ screen: level(time), decodeScreen: true });
  // Sample once while preparing the song. Wake the video decoder before
  // the first bright frame and bridge short black cuts without extra seeks.
  const { frames, rate } = playback;
  const gain = new Float32Array(frames);
  const active = new Uint8Array(frames);
  let next = Infinity;
  for (let i = frames - 1; i >= 0; i--) {
    gain[i] = level(i / rate);
    if (gain[i] > 0) next = i;
    if (next - i <= rate * 0.75) active[i] = 1;
  }
  return (time: number) => {
    const frame = Math.max(0, Math.min(frames - 1, Math.round(time * rate)));
    return { screen: gain[frame], decodeScreen: !!active[frame] };
  };
}

// Unity Quaternion.Euler applies rotations around Z, X and then Y.
function euler([x, y, z]: number[], v: number[]) {
  const k = Math.PI / 360;
  const a = rotate([0, 0, Math.sin(z * k), Math.cos(z * k)], v);
  const b = rotate([Math.sin(x * k), 0, 0, Math.cos(x * k)], a);
  return rotate([0, Math.sin(y * k), 0, Math.cos(y * k)], b);
}

const add = (a: number[], b: number[]) => a.map((x, i) => x + b[i]);
const linear = (x: number) => (x <= 0.04045 ? x / 12.92 : ((x + 0.055) / 1.055) ** 2.4);

function lightSources(timeline: LightingTimeline) {
  const tracks = timeline.tracks?.filter((t) => t.director === 'Light') ?? [];
  const sources = (timeline.lights ?? []).filter(
    (l) => l.enabled !== false && l.pose[0].name === 'RealLight'
  );
  const byName = new Map<string, AnimationTrack[]>();
  for (const track of tracks) {
    if (!byName.has(track.name)) byName.set(track.name, []);
    byName.get(track.name)!.push(track);
  }
  return (time: number): RealLight[] =>
    sources.map((source) => {
      const bound = byName.get(source.name) ?? [];
      const data = sampleTracks(timeline, bound, time);
      const anim = bound.find((t) => t.animation);
      const tr = source.pose[source.pose.length - 1];
      let position = tr.position;
      let direction = rotate(tr.rotation, [0, 0, 1]);
      if (anim?.offset && anim.euler && data.position) {
        position = add(anim.offset, euler(anim.euler, data.position));
        if (data.euler) direction = euler(anim.euler, euler(data.euler, [0, 0, 1]));
      }
      for (let i = source.pose.length - 2; i >= 0; i--) {
        const parent = source.pose[i];
        position = add(
          parent.position,
          rotate(
            parent.rotation,
            position.map((x, j) => x * parent.scale[j])
          )
        );
        direction = rotate(parent.rotation, direction);
      }
      if (source.lookAt) {
        const controller = byName.get(source.lookAt) ?? [];
        const target = controller.find((t) => t.animation);
        const offset = sampleTracks(timeline, controller, time).position;
        if (target?.offset && target.euler && offset) {
          const point = add(target.offset, euler(target.euler, offset));
          direction = point.map((x, i) => x - position[i]);
        }
      }
      // Engine Light.color is authored in sRGB. With linear light intensity
      // enabled, decode the tint before applying the independent HDR intensity.
      const color = ['r', 'g', 'b'].map((k, i) => linear(data['m_Color.' + k]?.[0] ?? source.color[i]));
      return {
        name: source.name,
        type: source.type,
        position,
        direction: unit(direction),
        color,
        intensity: data.m_Intensity?.[0] ?? source.intensity,
        range: data.m_Range?.[0] ?? source.range,
        angle: data.m_SpotAngle?.[0] ?? source.spotAngle,
        innerAngle: data.m_InnerSpotAngle?.[0] ?? source.innerSpotAngle,
      };
    });
}

function rotate([x, y, z, w]: number[], [a, b, c]: number[]) {
  const u = 2 * (y * c - z * b),
    v = 2 * (z * a - x * c),
    t = 2 * (x * b - y * a);
  return [a + w * u + y * t - z * v, b + w * v + z * u - x * t, c + w * t + x * v - y * u];
}

function unit(v: number[]) {
  const length = Math.hypot(...v) || 1;
  return v.map((x) => x / length);
}

type Values = Record<string, number>;
function direction(f: FixtureRig, values: Values, aim?: number[], axis = [0, 1, 0]) {
  // v0 and v1 are local pan and tilt in quarter turns. Remove the arm's
  // rest rotation once when returning to the stage's world coordinates.
  const pan = (values.v0 * Math.PI) / 4,
    tilt = (-values.v1 * Math.PI) / 4;
  const h = values.v0 === undefined ? f.horizontal.localRotation : [0, Math.sin(pan), 0, Math.cos(pan)];
  const v = values.v1 === undefined ? f.vertical.localRotation : [Math.sin(tilt), 0, 0, Math.cos(tilt)];
  const [x, y, z, w] = f.horizontal.localRotation;
  // Both beam and laser meshes point along the tilt joint’s local +Y.
  const local = rotate(h, rotate(v, axis));
  const forward = unit(rotate(f.horizontal.rotation, rotate([-x, -y, -z, w], local)));
  if (!aim || !values.v3) return forward;
  const target = unit(aim.map((p, i) => p - f.horizontal.position[i]));
  return unit(lerp(forward, target, clamp(values.v3)));
}

function beatTime(c: EquipmentClip, seconds: number) {
  const rate = c.bpm && c.beat ? c.bpm / (60 * c.beat) : 1;
  return seconds * rate + (c.bpm ? (60 / c.bpm) * (c.beatOffset ?? 0) : 0);
}

function equipmentTime(c: EquipmentClip, time: number, index: number, count: number) {
  const offset = c.fireType === 2 ? count - 1 - index : index;
  const delay = c.fireType ? (c.delayOffset ?? 0) - offset * (c.delayInterval ?? 0) : 0;
  const seconds = Math.max(0, localTime(c, time) + delay);
  const phase = beatTime(c, seconds);
  return c.useLoop && c.curveDuration ? phase % c.curveDuration : phase;
}

function laserOn(c: EquipmentClip, mode: number, clock: number, index: number, count: number) {
  const on = c.lightOnTime ?? 0,
    off = c.lightOffTime ?? 0;
  if (!mode || on + off <= 0) return true;
  const center = Math.floor(count / 2),
    distance = Math.abs(index - center);
  const order =
    mode === 1
      ? index
      : mode === 2
        ? count - index - 1
        : mode === 3
          ? distance
          : mode === 4
            ? center - distance
            : 0;
  return Math.max(0, clock - order * (c.lightDelay ?? 0)) % (on + off) >= off;
}

function appendLaser(beams: Beam[], f: Laser, data: Values, clip: EquipmentClip, phase: number) {
  // LiveLaser creates up to 16 rays per emitter. The length is in metres,
  // the authored radius in millimetres and v3 is the full opening in degrees.
  const count = Math.min(16, Math.trunc(clip.laserCount ?? f.laserCount ?? 0));
  const length = clip.laserLength ?? f.length ?? 0;
  if (count < 1 || length <= 0) return;
  const radius = clip.laserRadius == null ? f.radius : clip.laserRadius * 0.001;
  const intensity = visible(data.intensity ?? 1);
  const color = ['colorR', 'colorG', 'colorB'].map((k) => data[k] ?? 1);
  if (!color.some((x) => visible(x * intensity))) return;
  const spread = count === 1 ? 0 : (Math.trunc(data.v3 ?? f.laserAngle ?? 0) * Math.PI) / 180;
  const roll = (data.v2 ?? 0) * 2 * Math.PI;
  const cone = (clip.laserType ?? f.laserType ?? 0) !== 0;
  const mode = clip.lightType ?? f.lightType ?? 0;
  for (let i = 0; i < count; i++) {
    if (!laserOn(clip, mode, data.bpm ?? phase, i, count)) continue;
    const azimuth = roll + (cone ? (i * 2 * Math.PI) / count : 0);
    const theta = cone ? 0.5 * spread : (i / Math.max(1, count - 1) - 0.5) * spread;
    // Local Z of the beam mesh is local Y of the tilt joint.
    const axis = [Math.sin(theta) * Math.cos(azimuth), Math.cos(theta), -Math.sin(theta) * Math.sin(azimuth)];
    beams.push({
      id: f.id,
      direction: direction(f, data, undefined, axis),
      color,
      intensity,
      length,
      radius,
      angle: 0,
    });
  }
}

export function createLighting(
  timeline: LightingTimeline,
  stage: StageEquipment,
  base: Partial<ReplayLighting>,
  playback?: { frames: number; rate: number }
) {
  const sampleVolumes = volumes(timeline, base, stage);
  const screen = monitor(timeline, playback);
  const realLights = lightSources(timeline);
  const fixtures = new Map(stage.lights.map((f) => [f.id, f]));
  const lasers = new Map(stage.lasers?.map((f) => [f.id, f]));
  const tracks = timeline.equipment
    .map((track) => ({
      target: track.target,
      slots: track.ids
        .map((id, index) => ({ id, index }))
        .filter(({ id }) => fixtures.has(id) || lasers.has(id) || id === stage.audience?.id),
      count: track.ids.length,
      clips: track.clips.map((c) => ({
        c,
        curves: Object.entries(c.curves).map(([name, curve]) => ({ name, keys: keys(curve) })),
      })),
    }))
    .filter((track) => track.slots.length);
  return (seconds: number, target?: LightTarget, effects: Effects = {}) => {
    const time = Math.max(0, Math.min(timeline.duration - 1e-6, seconds));
    const values = new Map<number, Values>();
    const aims = new Map<number, number[]>();
    const activeLasers = new Map<number, { clip: EquipmentClip; phase: number }>();
    let audience = rgb(stage.audience?.multiplyColor ?? [1, 1, 1]);
    for (const track of tracks) {
      for (const { c, curves } of track.clips) {
        const w = weight(c, time);
        if (!w) continue;
        for (const { id, index } of track.slots) {
          if (id === stage.audience?.id) {
            if (c.mainColor && !c.useDefaultPsylliumColor) audience = rgb(c.mainColor);
            // LivePsyllium.OnApply advances the VAT clock at 2/3 of its beat
            // clock. Preserve the RGB-only payload for timelines without a clip.
            if (c.animationIndex !== undefined)
              audience = [
                ...audience.slice(0, 3),
                c.animationIndex,
                (beatTime(c, localTime(c, time)) * 2) / 3,
              ];
            continue;
          }
          const data = values.get(id) ?? {};
          values.set(id, data);
          const phase = equipmentTime(c, time, index, track.count);
          for (const curve of curves) {
            const v = mix(c.beatRangeMin ?? 0, c.beatRangeMax ?? 1, curveAt(curve.keys, phase));
            data[curve.name] = (data[curve.name] ?? 0) + w * v;
          }
          if (lasers.has(id)) {
            if (!c.isSubTrack) activeLasers.set(id, { clip: c, phase });
            continue;
          }
          if (!c.isSubTrack)
            data.angle = (data.angle ?? 0) + w * (c.spotAngle || fixtures.get(id)!.spotAngle);
          if (track.target && data.v3 && target && !aims.has(id)) {
            const point = target(track.target.actor, track.target.bone);
            if (point) aims.set(id, point);
          }
        }
      }
    }
    // Ordinary fixtures are indexed in rig order. Lasers use channel IDs,
    // so their rays can be emitted with or without the ordinary fixtures.
    const beams: Beam[] = (effects.beams === false ? [] : stage.lights).map((f) => {
      const data = values.get(f.id) ?? {};
      const color = ['colorR', 'colorG', 'colorB'].map((k, i) => visible(data[k] ?? f.color[i]));
      return {
        id: f.id,
        direction: direction(f, data, aims.get(f.id)),
        color,
        intensity: visible(data.intensity ?? (values.has(f.id) ? 1 : 0)),
        angle: data.angle || f.spotAngle,
      };
    });
    if (effects.lasers !== false) {
      for (const [id, { clip, phase }] of activeLasers)
        appendLaser(beams, lasers.get(id)!, values.get(id)!, clip, phase);
    }
    return {
      ...sampleVolumes(time), beams, audience, ...screen(time),
      realLights: effects.stageLights === false ? [] : realLights(time),
    };
  };
}
