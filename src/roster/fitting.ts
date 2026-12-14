import type { Camera } from '../replay/timeline';
import type { Outfit, shots } from './model-library';

export type Garment = Outfit & { id: string; icon?: string; hairIcon?: string };
type Hair = Pick<Garment, 'id' | 'name' | 'icon' | 'hair' | 'face'> & { allow?: string[]; deny?: string[] };
type Style = Hair & { ornaments?: Hair[] };
export type Reaction = { motion: string; voice?: string; voiceUrl?: string };
export type Fitting = {
  outfits: Garment[];
  styles: Style[];
  reactions: Reaction[];
  personality?: string;
  separateIdle?: boolean;
};
export type Choice = { body?: string; style?: string; ornament?: string };

export function fit(room: Fitting, choice: Choice) {
  const clothing = room.outfits.find((o) => o.id === choice.body) ?? room.outfits[0];
  const compatible = (item: Hair) =>
    (!item.allow?.length || item.allow.includes(clothing.id)) && !item.deny?.includes(clothing.id);
  const styles = room.styles.filter(compatible);
  const style = styles.find((s) => s.id === choice.style);
  const ornaments = styles.flatMap((s) =>
    (s.ornaments ?? []).filter(compatible).map((part) => ({ ...part, style: s }))
  );
  const ornament = ornaments.find((o) => o.style === style && o.id === choice.ornament);
  const part = ornament ?? style ?? clothing;
  const outfit = { ...clothing, hair: part.hair, face: part.face };
  const selected: Choice = { body: clothing.id, style: style?.id, ornament: ornament?.id };
  return { clothing, styles, style, ornaments, ornament, outfit, selected };
}

export function nextReaction(list: Reaction[], previous?: string, random = Math.random) {
  if (!list.length) return undefined;
  const options = list.length > 1 ? list.filter((r) => r.motion !== previous) : list;
  return options[Math.floor(random() * options.length)];
}

export type View = {
  shot: (typeof shots)[number];
  yaw: number;
  pitch: number;
  roll: number;
  focal: number;
  x: number;
  y: number;
};
const clamp = (n: number, min: number, max: number) => Math.min(max, Math.max(min, n));
const radians = Math.PI / 180;
export const limits = { yaw: [0, 360], pitch: [-15, 85], roll: [-30, 30], focal: [22, 95] } as const;

export function framing(shot: View['shot'], height: number, yaw = 0): View {
  const scale = height / 1.6;
  const full = shot === '全身',
    half = shot === '半身';
  return {
    shot,
    yaw,
    pitch: full ? 10 : 0,
    roll: 0,
    x: 0,
    y: full ? 0.82 * scale : half ? 0.82 + 0.53 * scale * scale : height - 0.125,
    focal: full ? 33 : half ? 61.6 : 69,
  };
}

// The orbit pivots around the character. Z roll is a viewer control, so
// it rotates the image without changing the camera's height or distance.
export function constrain(view: View, height: number): View {
  const wrap = view.yaw < 0 || view.yaw > 360 ? ((view.yaw % 360) + 360) % 360 : view.yaw;
  return {
    ...view,
    yaw: wrap,
    pitch: clamp(view.pitch, ...limits.pitch),
    roll: clamp(view.roll, ...limits.roll),
    x: clamp(view.x, -0.3, 0.3),
    y: clamp(view.y, 0.2, (1.55 * height) / 1.6),
    focal: clamp(view.focal, ...limits.focal),
  };
}

// Follow the shortest arc across 0/360. Match the 0.3 easing at 30 Hz,
// independent of browser refresh rate and the character's pause state.
export function follow(from: View, to: View, dt: number): View {
  if (from === to || dt <= 0) return to;
  const factor = 1 - Math.pow(0.7, 30 * dt);
  const value = (a: number, b: number) => (Math.abs(b - a) < 0.0001 ? b : a + (b - a) * factor);
  const turn = ((to.yaw - from.yaw + 540) % 360) - 180;
  return {
    ...to,
    yaw: (value(from.yaw, from.yaw + turn) + 360) % 360,
    pitch: value(from.pitch, to.pitch),
    roll: value(from.roll, to.roll),
    x: value(from.x, to.x),
    y: value(from.y, to.y),
    focal: value(from.focal, to.focal),
  };
}

export function cameraFor(view: View, height: number): Camera {
  const v = constrain(view, height);
  const p = v.pitch * radians,
    a = v.yaw * radians;
  const dy = Math.sin(p);
  const distance = clamp((95 - v.focal) / 20, 0.5, 3);
  const ceiling = dy > 0 ? (3.4 - v.y) / dy : dy < 0 ? (0.1 - v.y) / dy : Infinity;
  const d = Math.max(0.5, Math.min(distance, ceiling));
  const radius = d * Math.cos(p);
  return {
    focalLength: d < distance ? 95 - 20 * d : v.focal,
    transform: {
      position: {
        x: Math.sin(a) * radius - Math.cos(a) * v.x,
        y: clamp(v.y + dy * d, 0.1, 3.4),
        z: Math.cos(a) * radius + Math.sin(a) * v.x,
      },
      rotation: { x: v.pitch, y: 180 + v.yaw, z: v.roll },
      scale: { x: 1, y: 1, z: 1 },
    },
  };
}
