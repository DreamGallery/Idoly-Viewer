import { actionMix, type Actor, type Frame } from './timeline';
import { blinkDuration, blinkInterval } from './facial';
import { blendSample, mixLivePose, sample, type Clip, type Sample } from './motion';

export function homePose(names: readonly string[], id: string) {
  const adv = 'mot_adv_chr_' + id + '_idle-001';
  return ['mot_all_chr_' + id + '_idle-001_pose', adv + '_pose', adv + '-start_in'].find((name) =>
    names.includes(name)
  );
}

type Line = { id: string; motion: string; face: string; manager: boolean };

// Empty cues leave both layers running, including when seeking directly to a manager's line.
export function talkAction(names: readonly string[], actor: string, lines: Line[], index: number) {
  const standby = homePose(names, actor);
  let partial = false;
  for (let i = index; i >= 0; i--) {
    const line = lines[i];
    if (line.manager) continue;
    const arrival = line.id === 'characterArrivalText';
    const motion = line.motion || (arrival ? 'mot_adv_chr_' + actor + '_appr-001_in' : '');
    if (!motion) continue;
    if (!names.includes(motion)) {
      if (!arrival) partial = true;
      continue;
    }
    const expression = line.face && names.includes(line.face) ? line.face : undefined;
    return { motion, expression, arrival, standby, source: i, partial: partial || (!!line.face && !expression) };
  }
  return { motion: standby, standby, source: -1, partial };
}

type Playback = {
  key: string;
  running: boolean;
  arrival?: boolean;
  settled?: boolean;
  still?: boolean;
  additiveBase?: string;
  voiceTime?: number;
  transition?: number;
  onEnd?: () => void;
};
type Pose = { body?: Sample; face?: Sample };

// Both fitting and HomeTalk can be interrupted while the previous two clips
// are still blending. Capture the pose actually sent to the rig, including
// fingers, additive gestures and the separate face clock. Never chain clips.
export function homePlayer(random = Math.random) {
  const lead = 30 / 60;
  let actorId = '', key = '', motion = '';
  let clock = lead, start = lead, offset = 0;
  let last: Pose = {}, from: Pose | undefined;
  let weight = 0, idleTime = 0, slot = 0;
  let untilBlink = blinkInterval(random), blink = blinkDuration;
  let ended = false;
  return (frame: Frame, clip: Clip, delta: number, playback: Playback): Frame => {
    const actor = frame.actors[0];
    if (!actor.motion) return frame;
    const duration = (clip.frames.length - 1) / clip.rate;
    const changed = actorId !== actor.id || key !== playback.key || motion !== actor.motion;
    const reset = actorId !== actor.id || (changed && playback.arrival);
    if (changed) {
      actorId = actor.id;
      key = playback.key;
      motion = actor.motion;
      if (reset) {
        clock = lead;
        weight = idleTime = 0;
        blink = blinkDuration;
        last = {};
      }
      start = clock;
      offset = playback.settled ? duration : 0;
      from = reset || playback.still ? undefined : last;
      ended = false;
    }
    // Audio may buffer or jump after a stall. The rig clock must stay
    // continuous to avoid resetting the hair and sleeve simulations.
    const buffering = !playback.arrival && playback.voiceTime === 0;
    const dt = playback.running && !playback.still && !changed && !buffering ? delta : 0;
    clock += dt;
    const age = clock - start;
    const elapsed = age + offset;
    const loop = motion.endsWith('_lp');
    const finished = !loop && elapsed >= duration - 1e-7;
    if (finished && playback.onEnd && !ended && playback.running) {
      ended = true;
      playback.onEnd();
    }
    if (finished && !weight && dt > 0) {
      slot = random() < 0.5 ? 0 : 1;
      idleTime = 0;
    }
    weight = Math.max(0, Math.min(1, weight + (finished ? dt : -dt) / 0.3));
    if (weight) idleTime += dt;
    if (blink < blinkDuration) blink += dt;
    else if (finished && (untilBlink -= dt) <= 0) {
      blink = 0;
      untilBlink = blinkInterval(random);
    }

    // A manually chosen action holds its final key and keeps breathing.
    // Only touch reactions request a return to the fitting room idle.
    const animated: Actor = {
      ...actor,
      motion: playback.additiveBase ?? motion,
      elapsed,
      idleSlot: weight && !playback.still ? slot : undefined,
      idleElapsed: idleTime,
      idleWeight: playback.still ? 0 : weight,
      blinkPhase: !playback.still && blink < blinkDuration ? blink / blinkDuration : undefined,
    };
    if (playback.additiveBase) animated.additive = { motion, elapsed };
    if (actor.prop) {
      const grip = sample(clip, elapsed, loop)?.hand;
      animated.hideProp = !grip || Math.hypot(...grip.slice(0, 3)) >= 0.12;
    }
    const transition = playback.transition ?? 0.5;
    if (age >= transition) from = undefined;
    const source = from;
    const pose: Pose = { ...last };
    last = pose;
    const live = {
      ...animated,
      [mixLivePose](layer: keyof Pose, value: Sample) {
        const seconds = layer === 'body' ? transition : 0.22;
        const mix = actionMix('OutQuad', Math.min(1, age / seconds));
        const result = blendSample(source?.[layer], value, mix);
        pose[layer] = result;
        return result;
      },
    };
    // Warm the spring simulation on the frozen first pose, without
    // advancing the gesture or audio during model loading.
    const sampleAt = clock === lead ? (time: number) => ({ ...frame, time, actors: [animated] }) : undefined;
    return { ...frame, time: clock, actors: [live], sampleAt };
  };
}
