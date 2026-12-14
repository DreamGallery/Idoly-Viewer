import type { SpeechTick } from './lips';

type Keys = [time: number, value: number, inSlope: number, outSlope: number][];
type Weights = Record<string, number>;
export type FaceTracks = {
  targets: string[];
  talks: { match: string; value: number; curves: { hash: string; keys: Keys }[] }[];
  blink: { length: number; hash: string; keys: Keys; limits: Weights };
  additive: { bone: 'Head' | 'Neck'; x: Keys; z: Keys }[][];
};

// Unweighted Unity animation curves store slopes in units per second.
export function curveAt(keys: Keys, time: number) {
  const last = keys.length - 1;
  if (time >= keys[last][0]) return keys[last][1];
  if (time <= keys[0][0]) return keys[0][1];
  let right = 1;
  while (keys[right][0] < time) right++;
  const [start, a, , out] = keys[right - 1];
  const [end, b, incoming] = keys[right];
  // Unity uses an infinite tangent for a stepped segment. The preceding
  // value is held right up to, but not including, the next keyframe.
  if (!Number.isFinite(out) || !Number.isFinite(incoming)) return time < end ? a : b;
  const span = end - start,
    u = (time - start) / span,
    v = 1 - u;
  return a + (b - a) * u * u * (3 - 2 * u) + span * u * v * (v * out - u * incoming);
}

export const blinkDuration = 7 / 30;
export const blinkInterval = (random: () => number) => 3 + random() * 3;

export function applyBlink(weights: Weights, phase: number, tracks?: FaceTracks) {
  if (!tracks) {
    weights['1661978518'] = Math.max(weights['1661978518'] || 0, Math.sin(Math.PI * phase));
    return;
  }
  const { limits, keys, hash, length } = tracks.blink;
  // A squint or a closed-eye pose can own the eyelid for the entire clip.
  if (Object.keys(limits).some((k) => (weights[k] ?? 0) >= limits[k])) return;
  weights[hash] = Math.max(weights[hash] || 0, Math.min(1, curveAt(keys, phase * length)));
}

// The source controller compares the entire mouth vector to each rule,
// normalizing its matching channel by the authored target value.
export function speechRule(weights: Weights, tracks: FaceTracks) {
  let best = -1, distance = Infinity;
  for (let i = 0; i < tracks.talks.length; ++i) {
    const rule = tracks.talks[i];
    let error = 0;
    for (const hash of tracks.targets) {
      const value = weights[hash] ?? 0;
      const difference = hash === rule.match ? value / rule.value - 1 : value;
      error += difference * difference;
    }
    if (error < 1e-5) error = 0;
    if (error < distance) {
      best = i;
      distance = error;
      if (!distance) break;
    }
  }
  return best;
}

export function applySpeech(
  weights: Weights,
  time: number,
  strength: number,
  tracks?: FaceTracks,
  ticks?: readonly SpeechTick[],
  pastPose?: (ago: number) => Weights
) {
  if (strength <= 0) return;
  if (!tracks) {
    weights['1869975263'] = Math.max(weights['1869975263'] || 0, strength);
    return;
  }
  if (!tracks.talks.length) return;
  const mix = new Float32Array(tracks.talks.length);
  const last = ticks?.[ticks.length - 1];
  if (ticks && last && pastPose) {
    // Rules crossfade independently. Only rule zero follows the sign of the
    // speech detector, including on frames where the gate is saturated.
    for (let j = 0; j < ticks.length; ++j) {
      const tick = ticks[j];
      const ago = last.time - tick.time;
      const best = speechRule(ago > 0 ? pastPose(ago) : weights, tracks);
      if (!j) {
        mix[best] = best === 0 ? tick.weight : 1;
        continue;
      }
      const step = (tick.time - ticks[j - 1].time) * 5;
      for (let i = 0; i < mix.length; ++i) {
        const rise = i === best && (i !== 0 || tick.active);
        mix[i] = Math.max(0, Math.min(1, mix[i] + (rise ? step : -step)));
      }
    }
  } else {
    const best = speechRule(weights, tracks);
    mix[best] = best === 0 ? strength : 1;
  }
  const gate = Math.min(1, strength);
  for (const hash of tracks.targets) {
    if (hash in weights) weights[hash] *= 1 - gate;
  }
  for (let i = 0; i < mix.length; ++i) {
    if (mix[i] <= 1e-5) continue;
    for (const { hash, keys } of tracks.talks[i].curves) {
      const period = keys[keys.length - 1][0];
      const value = curveAt(keys, period > 0 ? time % period : 0);
      weights[hash] = (weights[hash] ?? 0) + gate * mix[i] * value;
    }
  }
}

// Keep the small local head gestures independent of body motion transitions.
export function speechGesture(tracks: FaceTracks | undefined, offset: number, weight: number, take = 0) {
  if (!tracks?.additive.length || weight <= 0) return;
  const duration = tracks.additive[0][0].x.slice(-1)[0][0];
  const t = offset % duration;
  // A cue keeps its selected looping take, even through pauses in speech.
  // The actor controller doubles the angle before the quaternion blend.
  const rotation = [0, 0, 0, 0, weight];
  for (const channel of tracks.additive[take % tracks.additive.length]) {
    const start = channel.bone === 'Neck' ? 0 : 2;
    rotation[start] = 2 * curveAt(channel.x, t);
    rotation[start + 1] = 2 * curveAt(channel.z, t);
  }
  return rotation;
}
