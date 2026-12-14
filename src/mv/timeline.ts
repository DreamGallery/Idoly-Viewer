import type { ModelQuality } from '../replay/viewport';
import type { Choice } from '../roster/fitting';
import type { Outfit } from '../roster/model-library';
import type { Venue } from './catalog';
import type { Effects } from './lighting';

export type Member = Outfit & { choice?: Choice };
export type Settings = {
  venue: Venue;
  cameraMode: 'auto' | 'manual' | 'follow';
  followSlot: number;
  followAngle: number;
  framing: 'full' | 'half' | 'close';
  solo: boolean;
  effects: Effects;
  x: number;
  y: number;
  z: number;
  focal: number;
  yaw: number;
  pitch: number;
  lights: boolean;
  monitor: boolean;
  audience: boolean;
  cast: Member[];
  resolution: number;
  outputWidth?: number;
  aa?: ModelQuality['aa'];
  quiet?: boolean;
};
export const defaultCamera = {
  x: 0, y: 1.25, z: 6, focal: 32, yaw: 180, pitch: 3,
  cameraMode: 'auto', followSlot: 0, followAngle: 0, framing: 'half', solo: false,
} as const;
export type Shot = {
  startFrame: number;
  count: number;
  frames: number[][];
  near: number;
  far: number;
  heightWeight: number;
  heightActor: number | null;
  focus?: { actor: number; bone: string } | null;
  focusOffset?: number;
};
export type Camera = { referenceHumanScale: number; fps: number; shots: Shot[] };
export type Motion = {
  ik?: { actor: number; target: string; start: number; frames: number[][] }[];
  actors: number;
  rate: number;
  frames: number;
  duration: number;
  stride: number;
  hashes: string[];
};
export type Layout = { frames: number[][][] };
const vec = (a: number[], i = 0) => ({ x: a[i], y: a[i + 1], z: a[i + 2] });

export function cameraAt(camera: Camera, frame: number, options: Omit<Settings, 'venue'>, targetY?: number) {
  const index = camera.shots.findIndex((s) => frame >= s.startFrame && frame < s.startFrame + s.count);
  const shot = camera.shots[index];
  if (!shot) throw Error('Camera gap');
  const { x, y, z, focal, yaw, pitch, cameraMode, framing, followSlot } = options;
  // Some formations (e.g. hsm-005) park performers below the stage.
  // Use the authored shot until the selected performer returns.
  const follow = cameraMode === 'follow' && targetY !== undefined && targetY > -1.2;
  const automatic = cameraMode !== 'manual' && !follow;
  const ry = ((follow ? 180 + options.followAngle : yaw) * Math.PI) / 360,
    rx = ((follow ? (framing === 'full' ? 4 : 0) : pitch) * Math.PI) / 360;
  const row = automatic
    ? shot.frames[frame - shot.startFrame]
    : [
        x,
        y,
        z,
        Math.cos(ry) * Math.sin(rx),
        Math.sin(ry) * Math.cos(rx),
        -Math.sin(ry) * Math.sin(rx),
        Math.cos(ry) * Math.cos(rx),
        follow ? { full: 38, half: 50, close: 62 }[framing] : focal,
      ];
  return {
    index,
    camera: { transform: { position: vec(row) }, focalLength: row[7] },
    concert: {
      rotation: row.slice(3, 7),
      near: automatic ? shot.near : 0.05,
      far: follow ? 1000 : shot.far,
      heightActor: automatic ? (shot.heightActor ?? -1) : -1,
      focusActor: follow ? followSlot : automatic ? (shot.focus?.actor ?? -1) : -1,
      focusBone: follow ? 'FocusedEye' : shot.focus?.bone,
      focusOffset: follow ? 0 : shot.focusOffset,
      followFraming: follow ? { full: 1, half: 2, close: 3 }[framing] : 0,
      solo: follow && options.solo,
      heightWeight: shot.heightWeight,
      referenceHumanScale: camera.referenceHumanScale,
    },
  };
}

const targets = ['IKBody', 'IKGoal_LeftFoot', 'IKGoal_RightFoot', 'IKGoal_LeftHand', 'IKGoal_RightHand'];
export function ikAt(runs: Motion['ik'], frame: number, actor: number) {
  let buffer: number[] | undefined;
  for (const run of runs ?? []) {
    if (run.actor !== actor || frame < run.start || frame >= run.start + run.frames.length) continue;
    const slot = targets.indexOf(run.target);
    if (slot < 0) continue;
    const row = run.frames[frame - run.start];
    buffer ??= new Array<number>(45).fill(0);
    for (let j = 0; j < 9; ++j) buffer[9 * slot + j] = row[j];
  }
  return buffer;
}
export function poses(m: Motion, layout: Layout, data: Float32Array) {
  if (
    m.stride !== 141 + m.hashes.length ||
    data.length !== m.frames * m.actors * m.stride ||
    m.frames !== layout.frames.length ||
    m.actors !== layout.frames[0].length
  )
    throw Error('Motion size');
  return (frame: number, cast: Outfit[], last: number) => {
    const seek = last < 0 || frame < last || frame - last > 10;
    const start = seek ? Math.max(0, frame - 6) : last + 1;
    function sample(f: number, i: number) {
      const transform = layout.frames[f][i],
        k = (f * m.actors + i) * m.stride;
      return {
        ik: ikAt(m.ik, f, i),
        human: Array.from(data.subarray(k, k + 137)),
        move: Array.from(data.subarray(k + 137, k + 140)),
        placement: { position: vec(transform), rotation: vec(transform, 3), scale: { x: 1, y: 1, z: 1 } },
      };
    }
    return cast.map(({ body, hair, face }, i) => {
      const { ik, human, move, placement } = sample(frame, i);
      const k = (frame * m.actors + i) * m.stride;
      const history = [];
      for (let f = start; f < frame; f++) history.push({ hasPlacement: true, ...sample(f, i) });
      return {
        id: 'slot' + i,
        ik,
        body,
        hair,
        face,
        move,
        human,
        transform: placement,
        opacity: 1,
        rouge: data[k + 140],
        hashes: m.hashes,
        values: Array.from(data.subarray(k + 141, k + m.stride)),
        restartSwing: seek,
        history,
      };
    });
  };
}

export type AudioClip = {
  name: string;
  start: number;
  duration: number;
  clipIn: number;
  speed: number;
  properties: { volume: number };
};
// All offsets are relative to the master Timeline, including silent lead-in
// and applause after the end of the song.
export function cueAt(clip: AudioClip, time: number, rate = 1) {
  const offset = Math.max(time - clip.start, 0);
  if (offset >= clip.duration) return;
  return {
    // Only the scheduled delay is in wall time. Buffer offsets and lengths are source seconds.
    delay: Math.max(0, clip.start - time) / rate,
    offset: clip.clipIn + offset * clip.speed,
    length: (clip.duration - offset) * clip.speed,
  };
}
