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
  hold?: number;
  onEnd?: () => void;
};
type Cue = { id: string; key: string; motion: string; expression?: string; start: number; offset: number };
function facial(cue: Cue, duration: number) {
  return {
    motion: cue.expression || cue.motion,
    explicit: !!cue.expression,
    start: cue.start,
    offset: cue.offset,
    duration,
    ease: 'OutQuad',
  };
}

// The non-ADV actor controller keeps separate clocks for the rig, current
// action, baseAdditive and blink. None of them is the voice playback head.
export function homePlayer(random = Math.random) {
  let time = 0;
  let current: Cue | undefined, previous: Cue | undefined;
  let weight = 0,
    idleTime = 0,
    slot = 0;
  let untilBlink = blinkInterval(random),
    blink = blinkDuration;
  let ended = false;
  return (frame: Frame, clip: Clip, delta: number, playback: Playback): Frame => {
    const actor = frame.actors[0];
    // The gesture clip supplies duration and progress, while the base pose
    // supplies the rig and both endpoints of the ordinary motion blend.
    const motion = playback.additiveBase ?? actor.motion;
    if (!motion) return frame;
    const loop = motion.endsWith('_lp');
    const duration = (clip.frames.length - 1) / clip.rate;
    let dt = playback.running && !playback.still ? delta : 0;
    if (!current || current.id !== actor.id || current.key !== playback.key || current.motion !== motion) {
      const cut = playback.arrival || playback.still || !playback.running || current?.id !== actor.id;
      previous = cut ? undefined : current;
      current = {
        id: actor.id,
        key: playback.key,
        motion,
        start: time,
        offset: playback.settled ? duration : 0,
      };
      if (!previous) {
        weight = 0;
        blink = blinkDuration;
        if (cut) idleTime = 0;
      }
      ended = false;
      dt = 0;
    }
    const cue = current;
    cue.expression = actor.expression;
    // Buffering a voice must not consume the accompanying gesture. Once
    // speech stops, continue on the rig clock even if the clip is longer.
    if (playback.running && playback.voiceTime !== undefined && !playback.arrival) {
      dt = Math.max(0, playback.voiceTime - (time - cue.start));
    }
    time += dt;
    const since = time - cue.start;
    const elapsed = since + cue.offset;
    const finished = !loop && elapsed >= Math.max(duration, playback.hold ?? 0) - 1e-7;
    if (finished && playback.onEnd && !ended) {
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
    const transition = playback.transition ?? 0.5;
    if (since >= transition) previous = undefined;
    const animated: Actor = {
      ...actor,
      motion,
      elapsed,
      previous: previous && {
        motion: previous.motion,
        elapsed: time - previous.start + previous.offset,
        mix: actionMix('OutQuad', Math.max(0, since) / transition),
      },
      idleSlot: weight ? slot : undefined,
      idleElapsed: idleTime,
      idleWeight: weight,
      blinkPhase: blink < blinkDuration ? blink / blinkDuration : undefined,
    };
    if (playback.additiveBase && actor.motion) animated.additive = { motion: actor.motion, elapsed };
    if (previous && since < 0.22) {
      // The target can be the last key of a start clip. Keep the fade on
      // the transition clock, independent of its offset in that clip.
      animated.faceCue = { ...facial(cue, 0.22), previous: facial(previous, 0) };
    }
    if (actor.prop) {
      // Detached phone keys park the grip far outside the portrait.
      const grip = sample(clip, elapsed, loop)?.hand;
      animated.hideProp = !grip || Math.hypot(...grip.slice(0, 3)) >= 0.12;
    }
    return { ...frame, time, actors: [animated] };
  };
}

type TalkPlayback = Pick<Playback, 'key' | 'running' | 'arrival' | 'settled' | 'voiceTime'> & {
  standby?: string;
};
type TalkPose = { body?: Sample; face?: Sample };

// HomeTalk permits the next page while a previous gesture is still blending.
// Keep just the two sampled layers at the interruption, never a chain of clips.
export function talkPlayer(random = Math.random) {
  const advance = homePlayer(random);
  const lead = 30 / 60;
  let actorId = '',
    key = '',
    clock = lead,
    start = lead;
  let resting = false;
  let last: TalkPose = {},
    from: TalkPose | undefined;
  return (frame: Frame, clip: Clip, delta: number, playback: TalkPlayback): Frame => {
    const actor = frame.actors[0];
    if (!actor.motion) return frame;
    const changed = actorId !== actor.id || key !== playback.key;
    const reset = actorId !== actor.id || (changed && playback.arrival);
    // Audio can start late or jump ahead after a stall. The rig must advance
    // continuously, or its time discontinuity will reset hair and sleeve springs.
    const buffering = !playback.arrival && playback.voiceTime === 0;
    const dt = playback.running && !changed && !buffering ? Math.min(0.1, delta) : 0;
    clock = reset ? lead : clock + dt;
    const animated = advance(frame, clip, dt, { ...playback, transition: 0, voiceTime: undefined }).actors[0];
    if (changed) {
      actorId = actor.id;
      key = playback.key;
      resting = false;
      start = clock;
      from = reset ? undefined : last;
    }
    // During a long line the last gesture keeps breathing. Once the voice
    // and action both finish, ease the body home without erasing the expression.
    const { standby } = playback;
    if (standby && standby !== actor.motion) {
      const finished = (animated.elapsed ?? 0) >= (clip.frames.length - 1) / clip.rate - 1e-7;
      if (!resting && finished && dt > 0 && playback.voiceTime === undefined) {
        resting = true;
        start = clock;
        from = last;
      }
      if (resting) {
        animated.expression ??= actor.motion;
        animated.motion = standby;
      }
    }
    const age = clock - start;
    if (age >= 0.5) from = undefined;
    const source = from;
    const ease = resting ? 'InOutSine' : 'OutQuad';
    const pose: TalkPose = reset ? {} : { ...last };
    last = pose;
    const live = {
      ...animated,
      [mixLivePose](layer: keyof TalkPose, value: Sample) {
        const duration = layer === 'body' ? 0.5 : 0.22;
        const mix = actionMix(ease, Math.min(1, age / duration));
        const result = blendSample(source?.[layer], value, mix);
        pose[layer] = result;
        return result;
      },
    };
    // Reuse motionHistory's seek handling for a half-second of frozen opening
    // pose. Once presented, identical timestamps produce zero further substeps.
    const sampleAt = clock === lead ? (time: number) => ({ ...frame, time, actors: [animated] }) : undefined;
    return { ...frame, time: clock, actors: [live], sampleAt };
  };
}
