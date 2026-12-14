import assert from 'node:assert/strict';
import test from 'node:test';
import { dialogueIdle } from './dialogue-idle';
import { bodySample, type Clip } from './motion';
import type { Actor, Frame } from './timeline';

const actor: Actor = {
  id: 'ngs',
  body: 'dress',
  hair: 'hair',
  face: 'face',
  motion: 'glad_in',
  elapsed: 1,
  idleSlot: 0,
  idleWeight: 1,
  blinkPhase: 0.5,
  gesture: { offset: 1, weight: 1, take: 0 },
  voice: { url: 'clip', offset: 1 },
};
const frame: Frame = { story: true, time: 11, actors: [actor], fade: 0 };
const waiting: Frame = { ...frame, dialogueWait: 'idle' };
const clip = (...keys: number[]): Clip => ({
  rate: 1,
  frames: keys.map((value) => {
    const human = Array(137).fill(0);
    human[54] = value;
    return { human, move: [], weights: {} };
  }),
});
const pose = (a: Actor) => bodySample(a, () => ({ body: clip(0, 1) }), [clip(0, 1, 0)])!.human[54];

test('manual line ends release speech and complete a blink without advancing the story', () => {
  const advance = dialogueIdle(() => 0);
  assert.equal(advance(frame, 0), frame);
  const start = advance(waiting, 1);
  assert.equal(start.actors[0].blinkPhase, 0.5);
  const release = advance(waiting, 1.1).actors[0];
  assert.equal(release.voice, undefined);
  assert.equal(release.voiceRelease?.duration, 1);
  assert.ok(Math.abs(release.gesture!.weight - 0.5) < 1e-6);
  let end = start;
  for (let i = 2; i <= 10; i++) end = advance(waiting, 1 + i / 10);
  assert.equal(end.time, frame.time);
  assert.equal(end.actors[0].blinkPhase, undefined);
  assert.equal(end.actors[0].gesture, undefined);
  assert.equal(end.actors[0].voiceRelease, undefined);
  assert.ok(Math.abs(end.rigClock! - 12) < 1e-6);
  assert.ok(pose(end.actors[0]) < pose(start.actors[0]) - 0.9);
  assert.equal(actor.elapsed, 1);
  assert.equal(actor.voice?.offset, 1);
});

test('each actor blinks independently and history freezes the whole cast', () => {
  const values = [1, 0];
  const advance = dialogueIdle(() => values.pop() ?? 1);
  const cast = { ...waiting, actors: ['a', 'b'].map((id) => ({ ...actor, id, blinkPhase: undefined })) };
  let result = advance(cast, 0);
  for (let i = 1; i <= 31; ++i) result = advance(cast, i / 10);
  assert.ok(result.actors[0].blinkPhase! > 0);
  assert.equal(result.actors[1].blinkPhase, undefined);
  const frozen = advance({ ...cast, dialogueWait: 'frozen' }, 30);
  assert.equal(frozen.rigClock, result.rigClock);
  assert.equal(frozen.actors[0].blinkPhase, result.actors[0].blinkPhase);
  assert.equal(frozen.actors[1].elapsed, result.actors[1].elapsed);
});

test('resume eases from the last pose while seeking and frame inspection return to the script', () => {
  const advance = dialogueIdle();
  let result = advance(waiting, 0);
  for (let i = 1; i <= 10; ++i) result = advance(waiting, i / 10);
  const held = pose(result.actors[0]);
  const resumed = advance(frame, 1.1);
  assert.equal(pose(resumed.actors[0]), held);
  assert.equal(resumed.rigClock, result.rigClock);
  const mid = advance({ ...frame, time: 11.11 }, 1.21);
  assert.ok(Math.abs(pose(mid.actors[0]) - (held + pose(actor)) / 2) < 1e-6);
  assert.equal(pose(advance({ ...frame, time: 11.23 }, 1.33).actors[0]), pose(actor));
  assert.equal(advance(frame, 9), frame);
  assert.equal(advance(frame, 15), frame);
});

test('a single forward frame step discards the idle pose and its physics clock', () => {
  const advance = dialogueIdle();
  const line = { ...waiting, seekId: 0 };
  advance(line, 0);
  pose(advance(line, 0.1).actors[0]);
  const step = { ...frame, time: 11 + 1 / 60, seekId: 1 };
  assert.equal(advance(step, 0.2), step);
  assert.equal(advance(step, 3), step);
});
