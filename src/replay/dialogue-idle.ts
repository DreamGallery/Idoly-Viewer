import { blinkDuration, blinkInterval } from './facial';
import { blendSample, mixLivePose, type Sample } from './motion';
import { actionMix, type Actor, type Frame } from './timeline';

type Rest = { actor: Actor; blinkAt: number; body?: Sample };

// Keep script sampling, camera cuts, audio and the presented timestamp on
// the original clock. Only the current action and secondary motion run on.
export function dialogueIdle(random = Math.random) {
  const cast = new Map<string, Rest>();
  let lastTime = 0,
    lastTick = 0,
    offset = 0,
    elapsed = 0,
    resume = 0;
  let waiting = false;
  let lastSeek: number | undefined;
  return (frame: Frame, now: number): Frame => {
    const { time, dialogueWait } = frame;
    if (time === undefined) return frame;
    const gap = time - lastTime;
    lastTime = time;
    // Even a one-frame nudge is a seek in the frame inspector.
    if (lastSeek !== frame.seekId || gap < 0 || gap > 0.18 || frame.recordedTicks || frame.saveCut) {
      lastSeek = frame.seekId;
      cast.clear();
      waiting = false;
      offset = 0;
    }
    if (!dialogueWait) {
      if (waiting) resume = time - gap;
      waiting = false;
      if (!offset) return frame;
      const age = time - resume;
      if (age >= 0.22) cast.clear();
      const actors = !cast.size
        ? frame.actors
        : frame.actors.map((actor) => {
            const rest = cast.get(actor.id);
            if (
              !rest?.body ||
              rest.actor.rigStart !== actor.rigStart ||
              rest.actor.swingStart !== actor.swingStart ||
              rest.actor.body !== actor.body
            )
              return actor;
            return {
              ...actor,
              [mixLivePose]: (layer: 'body' | 'face', value: Sample) =>
                layer === 'body' ? blendSample(rest.body, value, actionMix('InOutSine', age / 0.22)) : value,
            };
          });
      return { ...frame, actors, rigClock: time + offset };
    }

    if (!waiting) {
      cast.clear();
      elapsed = 0;
    }
    const dt = waiting && dialogueWait === 'idle' ? Math.max(0, Math.min(0.1, now - lastTick)) : 0;
    lastTick = now;
    waiting = true;
    elapsed += dt;
    offset += dt;
    const actors = frame.actors.map((actor) => {
      let rest = cast.get(actor.id);
      if (!rest) {
        const blinkAt =
          actor.blinkPhase === undefined ? blinkInterval(random) : -actor.blinkPhase * blinkDuration;
        rest = { actor, blinkAt };
        cast.set(actor.id, rest);
      }
      if (elapsed >= rest.blinkAt + blinkDuration) rest.blinkAt = elapsed + blinkInterval(random);
      const voice = actor.voiceRelease ?? (actor.voice && { ...actor.voice, duration: actor.voice.offset });
      const gesture = actor.gesture;
      return {
        ...actor,
        // bodySample clamps one-shots, loops _lp and samples the authored
        // breathing layer. Never replace a seated or prop pose with standing.
        elapsed: (actor.elapsed ?? 0) + elapsed,
        blinkPhase: elapsed >= rest.blinkAt ? (elapsed - rest.blinkAt) / blinkDuration : undefined,
        voice: undefined,
        voiceRelease: voice && elapsed < 0.2 ? { ...voice, offset: voice.offset + elapsed } : undefined,
        gesture:
          gesture && elapsed < 0.2 ? { ...gesture, weight: gesture.weight * (1 - elapsed / 0.2) } : undefined,
        [mixLivePose](layer: 'body' | 'face', value: Sample) {
          if (layer === 'body') rest.body = value;
          return value;
        },
      };
    });
    return { ...frame, actors, rigClock: time + offset };
  };
}
