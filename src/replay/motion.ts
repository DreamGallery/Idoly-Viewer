import type { SpeechTick } from './lips';
import { actionMix, type Actor, type Frame, type RecordedTakes } from './timeline';

export type Sample = {
  rouge?: number;
  hand?: number[];
  handRight?: number[];
  human: number[];
  move: number[];
  weights: Record<string, number>;
};
// Sparse triples per interval: destination index, constant and linear
// coefficients of the residual after factoring out t(1-t).
type Segment = Partial<Record<'human' | 'move' | 'hand' | 'handRight' | 'weights' | 'rouge', number[]>>;
export type Clip = { rate: number; frames: Sample[]; segments?: Segment[] };
type TransformTrack = { rate: number; frames: number[][]; names?: string[]; loop?: boolean };
export type Motion = { body?: Clip; face?: Clip; camera?: TransformTrack; bones?: TransformTrack };

export function transformAt(track: TransformTrack, elapsed: number) {
  const last = track.frames.length - 1,
    phase = Math.max(0, elapsed * track.rate);
  const t = track.loop && last ? phase % last : Math.min(phase, last);
  const i = Math.floor(t);
  const values = blendArray(track.frames[i], track.frames[Math.min(i + 1, last)], t - i);
  for (let j = 3; j + 3 < values.length; j += 10) normalizeRoot(values, j);
  return { names: track.names, values };
}

// A live transition can be interrupted before either layer reaches its
// destination. Sample the complete pose, including additive body motion,
// before applying speech and blinking. The hook stays out of the Unity JSON.
export const mixLivePose = Symbol('mixLivePose');
type LiveActor = Actor & { [mixLivePose]?: (layer: 'body' | 'face', value: Sample) => Sample };

// One unit in the preview is a sample on the ADV animation grid. Clip starts
// and choice boundaries stay in seconds and may lie between two samples.
export const previewRate = 30;
export function gridFrame(time: number) {
  return Math.floor(time * previewRate + 1e-7);
}
export function stepTime(time: number, step: -1 | 1, duration: number) {
  const frame = step === 1 ? gridFrame(time) + 1 : Math.ceil(time * previewRate - 1e-7) - 1;
  return Math.max(0, Math.min(duration, frame / previewRate));
}

// AnimationLayerMixerPlayable uses the start of each additive clip as its
// reference. Body translation is local to that pose, not to the world axes.
function multiplyRotation([x, y, z, w]: number[], [i, j, k, l]: number[]) {
  return [
    w * i + x * l + y * k - z * j,
    w * j - x * k + y * l + z * i,
    w * k + x * j - y * i + z * l,
    w * l - x * i - y * j - z * k,
  ];
}

function applyDelta(base: Sample, rest: number[], current: number[], weight: number) {
  if (base.human.length !== 137 || rest.length !== 137 || current.length !== 137) return base;
  const human = base.human.slice();
  for (let i = 42; i < human.length; i++) human[i] += weight * (current[i] - rest[i]);
  // 0..6 are root motion. 14..41 are IK goals, not body muscles.
  if (current.slice(7, 14).some((v, i) => v !== rest[i + 7])) {
    const q = multiplyRotation(human.slice(10, 14), [-rest[10], -rest[11], -rest[12], rest[13]]);
    const length = Math.hypot(...q);
    if (length > 0) {
      const basis = q.map((v) => v / length);
      const [x, y, z, w] = basis;
      const displacement = [current[7] - rest[7], current[8] - rest[8], current[9] - rest[9], 0];
      const offset = multiplyRotation(multiplyRotation(basis, displacement), [-x, -y, -z, w]);
      for (let i = 0; i < 3; i++) human[i + 7] += weight * offset[i];
      const target = multiplyRotation(basis, current.slice(10, 14));
      for (let i = 0; i < 4; i++) human[i + 10] = target[i];
      blendRoot(base.human, human, human, 10, weight);
      normalizeRoot(human, 10);
    }
  }
  return { ...base, human };
}

export function additivePose(base: Sample, clip: Clip, time: number, weight = 1) {
  const current = sample(clip, time);
  return current ? applyDelta(base, clip.frames[0].human, current.human, weight) : base;
}

export function idlePose(base: Sample, clips: Clip[], slot: number, time: number, weight = 1) {
  if (!clips.length || !weight) return base;
  const clip = clips[slot % clips.length];
  const current = sample(clip, time, true);
  return current ? applyDelta(base, clip.frames[0].human, current.human, weight) : base;
}

function blendArray(a: number[], b: number[], t: number) {
  return b.map((v, i) => v + ((a[i] ?? v) - v) * (1 - t));
}

// The root and body rotations occupy four consecutive humanoid channels.
// Interpolate equivalent q and -q in the same hemisphere to avoid a flip.
function blendRoot(a: number[], b: number[], result: number[], start: number, t: number) {
  let dot = 0;
  for (let i = start; i < start + 4; ++i) dot += a[i] * b[i];
  for (let i = start; i < start + 4; ++i) {
    result[i] = a[i] * (1 - t) + b[i] * t * (dot < 0 ? -1 : 1);
  }
}

function normalizeRoot(result: number[], start: number) {
  const length = Math.hypot(result[start], result[start + 1], result[start + 2], result[start + 3]);
  if (length > 0) for (let i = start; i < start + 4; ++i) result[i] /= length;
}

function correct(values: number[] | Record<number, number>, offsets: number[] | undefined, t: number) {
  if (!offsets) return;
  const scale = t * (1 - t);
  for (let i = 0; i < offsets.length; i += 3) {
    const key = offsets[i];
    values[key] = (values[key] ?? 0) + scale * (offsets[i + 1] + offsets[i + 2] * t);
  }
}

export function blendSample(a: Sample | undefined, b: Sample, t: number, segment?: Segment): Sample {
  if (!a || a.human.length !== b.human.length || t >= 1) return b;
  if (t <= 0) return a;
  const human = blendArray(a.human, b.human, t);
  if (human.length === 137) {
    blendRoot(a.human, b.human, human, 3, t);
    blendRoot(a.human, b.human, human, 10, t);
    correct(human, segment?.human, t);
    normalizeRoot(human, 3);
    normalizeRoot(human, 10);
  }
  const weights: Record<string, number> = {};
  for (const key in a.weights) weights[key] = (1 - t) * a.weights[key];
  for (const key in b.weights) weights[key] = (weights[key] || 0) + t * b.weights[key];
  const gripAt = (key: 'hand' | 'handRight') => {
    const left = a[key],
      right = b[key];
    if (!left || !right) return right;
    const hand = blendArray(left, right, t);
    for (let i = 3; i < 6; i++) {
      const delta = right[i] - left[i];
      hand[i] = left[i] + t * (delta - 360 * Math.round(delta / 360));
    }
    correct(hand, segment?.[key], t);
    return hand;
  };
  const hand = gripAt('hand'),
    handRight = gripAt('handRight');
  const move = blendArray(a.move, b.move, t);
  correct(move, segment?.move, t);
  correct(weights, segment?.weights, t);
  let rouge = a.rouge != null && b.rouge != null ? a.rouge * (1 - t) + b.rouge * t : (b.rouge ?? a.rouge);
  if (segment?.rouge && rouge != null) {
    const [, p, q] = segment.rouge;
    rouge += t * (1 - t) * (p + q * t);
  }
  return { human, weights, hand, ...(handRight ? { handRight } : {}), move, rouge };
}

export function sample(clip: Clip | undefined, t: number, loop = false): Sample | undefined {
  if (!clip?.frames.length) return;
  const { frames, rate } = clip;
  const end = frames.length - 1;
  if (end === 0) return frames[0];
  // The final baked key represents the exact endpoint, not another hold frame.
  const cursor = Math.max(0, t) * rate;
  const index = loop ? cursor % end : Math.min(cursor, end);
  const left = Math.floor(index);
  if (left === end || left === index) return frames[left];
  return blendSample(frames[left], frames[left + 1], index - left, clip.segments?.[left]);
}

// ADV blends consecutive facial clips, including the face packaged with a
// body action. A body-only clip leaves the previous facial clock running.
export function faceSample(
  actor: LiveActor,
  time: number | undefined,
  get: (name: string) => Motion | undefined
) {
  if (!actor.faceCue || time === undefined) {
    const name = actor.expression || actor.motion;
    const face = name ? sample(get(name)?.face, actor.elapsed ?? 0, name.endsWith('_lp')) : undefined;
    return face && actor[mixLivePose] ? actor[mixLivePose]('face', face) : face;
  }
  let current: Sample | undefined;
  let mix = 1;
  for (let cue: Actor['faceCue'] = actor.faceCue; cue; cue = cue.previous) {
    if (cue.start > time) continue;
    const motion = get(cue.motion);
    if (!motion) return current;
    if (!motion.face) continue;
    const elapsed = time - cue.start;
    const value = sample(
      motion.face,
      elapsed * (cue.rate ?? 1) + (cue.offset ?? 0),
      cue.motion.endsWith('_lp')
    );
    if (current) return blendSample(value, current, mix);
    if (!value || elapsed >= cue.duration) return value;
    current = value;
    mix = actionMix(cue.ease, elapsed / cue.duration);
  }
  return current;
}

// Evaluate the same animation layers on both sides of a motion boundary.
export function bodySample(actor: LiveActor, get: (name?: string) => Motion | undefined, idle: Clip[]) {
  const motion = actor.motion ?? actor.heldPose?.motion;
  let pose = sample(get(motion)?.body, actor.heldPose?.elapsed ?? actor.elapsed ?? 0, motion?.endsWith('_lp'));
  if (!pose) return;
  // Generic Euler curves are sampled within each clip. Pass both endpoints
  // to the prop mixer so Unity can blend their rotations in quaternion space.
  const current = pose.hand,
    right = pose.handRight;
  let priorRight: number[] | undefined;
  let prior: number[] | undefined;
  const previous = actor.previous;
  if (previous) {
    const from = sample(get(previous.motion)?.body, previous.elapsed, previous.motion.endsWith('_lp'));
    prior = from?.hand;
    priorRight = from?.handRight;
    pose = blendSample(from, pose, previous.mix);
    if (previous.idleSlot !== undefined) {
      pose = idlePose(pose, idle, previous.idleSlot, previous.elapsed, previous.idleWeight);
    }
  }
  if (actor.idleSlot !== undefined) {
    pose = idlePose(pose, idle, actor.idleSlot, actor.idleElapsed ?? actor.elapsed ?? 0, actor.idleWeight);
  }
  if (actor.additive) {
    const overlay = get(actor.additive.motion)?.body;
    if (overlay) pose = additivePose(pose, overlay, actor.additive.elapsed, actor.additive.weight);
  }
  if (actor[mixLivePose]) pose = actor[mixLivePose]('body', pose);
  return {
    ...pose,
    grip: current && { current, prior, mix: previous?.mix ?? 1 },
    gripRight: right && { current: right, prior: priorRight, mix: previous?.mix ?? 1 },
  };
}

// Each window maps capture timestamps to script seconds. The leading ticks
// before start provide motion history for the first visible pose in a cut.
export type TimingWindow = {
  start: number;
  end: number;
  ticks: number[];
  // Extra evaluations of the rig between presentable frames. These have no
  // video frame ID, presentation timestamp, subtitle, or speech sample.
  extraPoseTicks?: number[];
  // The visible range starts at "first". The previous ticks are consecutive
  // frames from that recording, used to settle the rig before the cut.
  source?: {
    video: number;
    first: number;
    pts: number[];
    takes?: RecordedTakes;
    // Unity can present the same ADV instant multiple times during scene loads.
    // Keep the original frame numbers after collapsing unchanged poses.
    frameIds?: number[];
    speech?: Record<string, { weights: number[]; active: boolean[] }>;
    subtitles?: CaptureSubtitles;
  };
};

export type CaptureSubtitles = { player?: string; spacing?: number };

// Measurements are valid only at an exact recorded instant. Timeline scrubbing
// between samples continues using the audio decoder.
export function recordedSpeech(window: TimingWindow | undefined, time: number) {
  const source = window?.source;
  if (!window || !source?.speech) return;
  const index = window.ticks.indexOf(time);
  if (index < 0 || time < window.start || time >= window.end) return;
  const lead = window.ticks.findIndex((t) => t >= window.start);
  const actors = new Map<string, SpeechTick[]>();
  for (const [actor, { weights, active }] of Object.entries(source.speech)) {
    const ticks: SpeechTick[] = [];
    for (let i = Math.max(index - 30, lead); i <= index; i++) {
      ticks.push({ time: window.ticks[i], weight: weights[i - lead], active: active[i - lead] });
    }
    actors.set(actor, ticks);
  }
  return actors;
}

export function recordingFrames(windows: TimingWindow[], duration: number) {
  const frames: { video: number; index: number; pts: number; time: number }[] = [];
  for (const { source, start, end, ticks } of windows) {
    if (!source) continue;
    let offset = 0;
    for (const time of ticks) {
      if (time < start || time >= end || time > duration) continue;
      frames.push({
        video: source.video,
        index: source.frameIds?.[offset] ?? source.first + offset,
        pts: source.pts[offset],
        time,
      });
      ++offset;
    }
  }
  return frames;
}

export function recordingCursor(frames: ReturnType<typeof recordingFrames>, time: number) {
  let lo = 0,
    hi = frames.length;
  while (lo < hi) {
    const mid = (lo + hi) >>> 1;
    if (frames[mid].time < time) lo = mid + 1;
    else hi = mid;
  }
  const current = frames[lo]?.time === time ? frames[lo] : undefined;
  return { current, previous: frames[lo - 1], next: frames[current ? lo + 1 : lo] };
}

// A single recording frame must have the same animation time when it is
// displayed and when it is replayed to settle a later shot. Keep visible
// ticks untouched. Only interpolate gaps between two known clock readings.
function reconcileHistory(window: TimingWindow, previous?: TimingWindow) {
  if (!window.source || !previous?.source) return window;
  const lead = window.ticks.findIndex((t) => t >= window.start);
  const first = window.source.first;
  const past = previous.source;
  // The number of displayed frames no longer tells us how many motion
  // samples are missing if an explicit Unity ID map is present.
  if (past.frameIds || window.source.frameIds) return window;
  const gap = first - past.first - past.pts.length;
  if (gap < 0 || gap >= lead) return window;
  const previousEnd = previous.ticks.findIndex((t) => t >= previous.start) + past.pts.length;
  const history = previous.ticks.slice(Math.max(0, previousEnd - (lead - gap)), previousEnd);
  const left = history[history.length - 1];
  const right = window.ticks[lead];
  const origin = window.ticks[lead - gap - 1];
  for (let i = lead - gap; i < lead; ++i) {
    const ratio = (window.ticks[i] - origin) / (right - origin);
    history.push(left === origin ? window.ticks[i] : left + ratio * (right - left));
  }
  return { ...window, ticks: [...history, ...window.ticks.slice(lead)] };
}

export function readTiming(input: unknown, chapter: string, takeLines?: ReadonlySet<number>): TimingWindow[] {
  const data = input as { chapter: string; windows: TimingWindow[] };
  if (data?.chapter !== chapter || !Array.isArray(data.windows) || !data.windows.length) throw Error();
  let boundary = 0;
  const selections = new Map<number, Record<number, 0 | 1>>();
  const lastFrames = new Map<number, { index: number; pts: number }>();
  for (const { start, end, ticks, extraPoseTicks, source } of data.windows) {
    if (
      !Number.isFinite(start) ||
      !Number.isFinite(end) ||
      start < boundary ||
      end <= start ||
      !Array.isArray(ticks) ||
      ticks.length < 2 ||
      ticks[0] < 0 ||
      ticks[0] >= end ||
      ticks[ticks.length - 1] < start ||
      ticks.some((v, i) => !Number.isFinite(v) || (i > 0 && v <= ticks[i - 1]))
    )
      throw Error();
    if (extraPoseTicks !== undefined) {
      if (!Array.isArray(extraPoseTicks)) throw Error();
      let i = 0;
      for (const [j, tick] of extraPoseTicks.entries()) {
        if (!Number.isFinite(tick) || tick < start || tick >= end || (j && tick <= extraPoseTicks[j - 1]))
          throw Error();
        while (i < ticks.length && ticks[i] < tick) ++i;
        if (!i || i === ticks.length || ticks[i] === tick || ticks[i - 1] < start || ticks[i] >= end)
          throw Error();
      }
    }
    if (source !== undefined) {
      const { video, first, pts } = source;
      const last = lastFrames.get(video);
      if (
        !Number.isSafeInteger(video) ||
        video < 0 ||
        !Number.isSafeInteger(first) ||
        first < 0 ||
        !Array.isArray(pts) ||
        !pts.length ||
        !Number.isSafeInteger(first + pts.length - 1) ||
        pts.length !== ticks.filter((t) => t >= start && t < end).length ||
        pts.some((t, i) => !Number.isFinite(t) || t < 0 || (i > 0 && t <= pts[i - 1])) ||
        (last && (first <= last.index || pts[0] <= last.pts))
      )
        throw Error();
      // The game draws once per action or utterance. Sharing the selections
      // across cuts also restores the previous action during a crossfade.
      const { takes, frameIds, subtitles, speech } = source;
      if (
        frameIds !== undefined &&
        (!Array.isArray(frameIds) ||
          frameIds.length !== pts.length ||
          frameIds[0] !== first ||
          frameIds.some((id, i) => !Number.isSafeInteger(id) || (i > 0 && id <= frameIds[i - 1])))
      )
        throw Error();
      if (speech !== undefined) {
        if (!speech || typeof speech !== 'object' || Array.isArray(speech)) throw Error();
        for (const [name, track] of Object.entries(speech)) {
          if (
            !/^[a-zA-Z0-9_-]{1,64}$/.test(name) ||
            !track ||
            !Array.isArray(track.weights) ||
            !Array.isArray(track.active) ||
            track.weights.length !== pts.length ||
            track.active.length !== pts.length ||
            track.weights.some((w) => !Number.isFinite(w) || w < 0 || w > 1) ||
            track.active.some((v) => typeof v !== 'boolean')
          )
            throw Error();
        }
      }
      if (subtitles !== undefined) {
        if (!subtitles || typeof subtitles !== 'object' || Array.isArray(subtitles)) throw Error();
        const { player, spacing } = subtitles;
        if (
          player !== undefined &&
          (typeof player !== 'string' || !player.trim() || player.length > 40 || /[\r\n]/.test(player))
        )
          throw Error();
        if (spacing !== undefined && (!Number.isFinite(spacing) || spacing < 0 || spacing > 40))
          throw Error();
      }
      if (takes !== undefined) {
        if (!takes || typeof takes !== 'object' || Array.isArray(takes)) throw Error();
        const slots = selections.get(video) ?? {};
        for (const [key, slot] of Object.entries(takes)) {
          const line = Number(key);
          if (String(line) !== key || !takeLines?.has(line) || (slot !== 0 && slot !== 1)) throw Error();
          if (slots[line] !== undefined && slots[line] !== slot) throw Error();
          slots[line] = slot;
        }
        selections.set(video, slots);
      }
      lastFrames.set(video, {
        index: frameIds?.[pts.length - 1] ?? first + pts.length - 1,
        pts: pts[pts.length - 1],
      });
    }
    boundary = end;
  }
  const history = new Map<number, TimingWindow>();
  return data.windows.map((w) => {
    if (!w.source) return w;
    const { video } = w.source;
    const takes = selections.get(video);
    const aligned = reconcileHistory(w, history.get(video));
    history.set(video, aligned);
    return takes ? { ...aligned, source: { ...w.source, takes } } : aligned;
  });
}

// Use the nearest timestamp as the origin, keeping the requested pose and
// audio at the exact editor time. Never choose a frame by its image content.
// A seek must also settle the free ends of long sleeves. Keep three seconds
// of mechanical steps, independently of the much shorter mouth envelope.
const swingHistorySteps = 180;

function lowerBound(ticks: number[], time: number) {
  let lo = 0,
    hi = ticks.length;
  while (lo < hi) {
    const mid = (lo + hi) >>> 1;
    if (ticks[mid] < time) lo = mid + 1;
    else hi = mid;
  }
  return lo;
}

export function precedingTicks(time: number, windows: TimingWindow[], includePoses = false) {
  const window = windows.find((w) => time >= w.start && time < w.end);
  if (!window) return;
  const { ticks } = window;
  let lo = Math.min(lowerBound(ticks, time), ticks.length - 1);
  if (lo && time - ticks[lo - 1] <= ticks[lo] - time) --lo;
  // Anchor the seek only to a displayed frame. Merge backwards and apply
  // the history cap to the combined stream, leaving the audio clock alone.
  const extra = includePoses ? (window.extraPoseTicks ?? []) : [];
  let j = lowerBound(extra, ticks[lo]) - 1;
  const result: number[] = [];
  for (let i = lo - 1; i >= 0 && result.length < swingHistorySteps;) {
    const tick = j >= 0 && extra[j] > ticks[i] ? extra[j--] : ticks[i--];
    const prior = time - (ticks[lo] - tick);
    if (prior < 0) break;
    result.push(prior);
  }
  return result;
}

// The player advances one fixed mechanical step per animation evaluation.
// At a recorded frame those evaluations may be much farther apart than 1/60 s.
export function motionHistory(frame: Frame, last: number) {
  const { time, sampleAt } = frame;
  if (time === undefined || !sampleAt) return;
  const gap = time - last;
  const seek = !Number.isFinite(last) || gap < -0.001 || gap > 0.18;
  const recorded = frame.recordedPoseTicks ?? frame.recordedTicks;
  // Include every intermediate pose strictly after the last presentation.
  // A 24 Hz gap spans 2.5 ticks. The rig carries the fractional remainder.
  const count = recorded
    ? recorded.length
    : Math.min(Math.floor(time * 60 + 1e-7), seek ? swingHistorySteps : Math.ceil(gap * 60 - 1e-4) - 1);
  if (count <= 0) return;
  const frames: Frame[] = [];
  return <T>(actor: Actor, sampleKey: (past: Actor, frame: Frame) => T | undefined) => {
    const keys: T[] = [];
    for (let i = 1; i <= count; ++i) {
      const tick = recorded?.[i - 1] ?? (time * 60 - i) / 60;
      if (tick < Math.max(actor.rigStart ?? 0, actor.swingStart ?? 0)) break;
      const past = (frames[i] ??= sampleAt(tick));
      const other = past.rigActors?.get(actor.id) ?? past.actors.find((item) => item.id === actor.id);
      // A camera cut can move a live rig or temporarily hide it. The solver
      // carries tip positions and velocities in that rig's reference frame.
      if (
        !other ||
        other.rigStart !== actor.rigStart ||
        other.swingStart !== actor.swingStart ||
        other.body !== actor.body ||
        other.hair !== actor.hair ||
        other.face !== actor.face
      )
        break;
      const key = sampleKey(other, past);
      if (key === undefined) break;
      keys.push(key);
    }
    if (keys.length) return keys.reverse();
  };
}
