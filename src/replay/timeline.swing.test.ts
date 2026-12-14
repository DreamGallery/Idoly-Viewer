import assert from 'node:assert/strict';
import test from 'node:test';
import { motionHistory } from './motion';
import { compile, type Target } from './timeline';

const field = (value: object) => JSON.stringify(value).replace(/[{}]/g, '\\$&');
const clip = (start: number, command: string, duration = 0) =>
  `[${command} clip=${field({ _startTime: start, _duration: duration })}]`;
const pose = (y: number, x = 0) => ({
  position: { x, y: 0, z: 0 },
  rotation: { x: 0, y, z: 0 },
  scale: { x: 1, y: 1, z: 1 },
});
const layout = (at: number, y: number, x = 0) =>
  clip(at, `actorlayoutgroup layouts=[actorlayout id=a transform=${field(pose(y, x))}] layouts=[actorlayout id=b]`);
const head: Target = { type: 0, azimuth: 0, elevation: 15, weight: 1, headWeight: 0.6, eyesWeight: 0.3, bodyWeight: 0.1 };
const fixed = (at: number, target: Target) => clip(at, 'actorlooktarget id=a target=' + field(target));
function scene(...clips: string[]) {
  const script = [
    '[actorgroup actors=[actor id=a body=b1 face=f1 hair=h1] actors=[actor id=b body=b2 face=f2 hair=h2]]',
    layout(0, 24),
    clip(0, 'actormotion id=a motion=enter', 6),
    clip(0, 'actormotion id=b motion=enter', 6),
    clip(0, 'voice voice=line actorId=a', 6),
    ...clips,
  ].join('\n');
  return compile(script, [], new Map(), new Map([['line', '/voice']]))([]).frame;
}

test('a fixed head cut truncates only its own swing history and keeps the ongoing voice and body', () => {
  const sampleAt = scene(fixed(1, head), clip(1.25, 'actormotion id=a motion=stop'));
  const frame = { ...sampleAt(1.125), sampleAt, recordedTicks: [1.0625, 1, 0.9375] };
  const [a, b] = frame.actors;
  const history = motionHistory(frame, NaN)!;
  assert.deepEqual(history(a, (_, f) => f.time), [1, 1.0625]);
  assert.deepEqual(history(b, (_, f) => f.time), [0.9375, 1, 1.0625]);
  assert.equal(a.elapsed, 1.125);
  assert.equal(a.gesture?.offset, 1.125);
  assert.equal(sampleAt(1.25).actors[0].swingStart, 1.25);
  assert.equal(sampleAt(1).actors[0].swingStart, 1);
  assert.equal(sampleAt(0.9).actors[0].swingStart, 0);
});

test('fixed changes use effective head weight and world target, ignoring eye-only changes and roundoff', () => {
  const frame = scene(
    fixed(1, head),
    fixed(2, { ...head, weight: 0.75, headWeight: 0.8, eyesWeight: 0, azimuth: 0.00001 }),
    fixed(3, { ...head, azimuth: 30 }),
    clip(4, 'actorlooktarget id=a'),
    fixed(5, { ...head, headWeight: 0, azimuth: -35 })
  );
  assert.deepEqual([1, 2, 3, 4, 5].map((t) => frame(t).actors[0].swingStart), [1, 1, 3, 4, 4]);
});

test('only a changed layout rotation with active head tracking resets swing', () => {
  const frame = scene(
    layout(0.5, -24),
    clip(1, 'actorlooktargettween id=a to=' + field(head), 1),
    layout(1.2, -24, 2),
    layout(1.3, -24.000001, 2),
    layout(1.5, 24),
    layout(2, 24),
    fixed(3, head)
  );
  assert.deepEqual([0.5, 1, 1.2, 1.3, 1.5, 2, 3].map((t) => frame(t).actors[0].swingStart),
    [0, 0, 0, 0, 1.5, 1.5, 1.5]);
  assert.equal(frame(1.5).actors[1].swingStart, 0);
});

test('a fixed cut samples an interrupted tween at the boundary, independently of the later seek time', () => {
  const frame = scene(clip(1, 'actorlooktargettween id=a to=' + field(head), 3), fixed(2, head));
  for (const t of [5, 1.5, 2, 4, 2.1]) assert.equal(frame(t).actors[0].swingStart, t >= 2 ? 2 : 0);
});

test('a fixed camera target uses camera positions at the two cuts, including a later line at the same time', () => {
  const camera = (at: number, x: number) => clip(at, 'camerasetting setting=' + field({ transform: pose(0, x) }));
  const gaze = { ...head, type: 1 };
  const frame = scene(camera(0, 1), fixed(1, gaze), fixed(2, gaze), camera(2, 1), fixed(3, gaze), camera(3, 2));
  assert.deepEqual([1, 2, 3].map((t) => frame(t).actors[0].swingStart), [1, 1, 3]);
});

test('a costume replacement drops head state and its previous swing cut', () => {
  const frame = scene(
    fixed(1, head),
    clip(2, 'actorupdategroup updates=[actorupdate id=a body=b3 face=f1 hair=h1]'),
    layout(2, 30),
    fixed(3, head)
  );
  assert.equal(frame(2).actors[0].swingStart, undefined);
  assert.equal(frame(3).actors[0].swingStart, 3);
});

test('an actor target changes only with the chosen actor or bone, using the default Head bone', () => {
  const gaze = { ...head, type: 2, actorId: 'b' };
  const frame = scene(fixed(1, gaze), fixed(2, { ...gaze, bones: 10 }), fixed(3, { ...gaze, bones: 9 }));
  assert.deepEqual([1, 2, 3].map((t) => frame(t).actors[0].swingStart), [1, 1, 3]);
});

test('a hidden rig keeps its placement, action and gesture across an intervening camera cut', () => {
  const sampleAt = scene(
    clip(0.5, 'actorlayoutgroup layouts=[actorlayout id=b]'),
    layout(1.25, -16, 2)
  );
  const hidden = sampleAt(0.75);
  assert.deepEqual(hidden.actors.map((a) => a.id), ['b']);
  assert.equal(hidden.rigActors?.get('a')?.gesture?.offset, 0.75);
  const frame = { ...sampleAt(1.5), sampleAt, recordedTicks: [1.375, 1, 0.25] };
  const [a, b] = frame.actors;
  assert.equal(a.visibleSince, 1.25);
  assert.equal(b.visibleSince, 0);
  const history = motionHistory(frame, NaN)!(a, (other) => [other.elapsed, other.transform?.rotation.y]);
  assert.deepEqual(history, [[0.25, 24], [1, 24], [1.375, -16]]);
  assert.equal(sampleAt(0.25).actors[0].transform?.rotation.y, 24);
});

test('offstage history starts with the new rig and ends at the last real motion reset', () => {
  const sampleAt = scene(
    clip(0.25, 'actorlayoutgroup layouts=[actorlayout id=b]'),
    clip(0.5, 'actorupdategroup updates=[actorupdate id=a body=b3 face=f3 hair=h3]'),
    clip(0.5, 'actormotion id=a motion=first', 1),
    clip(1, 'actormotion id=a motion=second', 1),
    layout(1.5, 20)
  );
  const frame = { ...sampleAt(1.75), sampleAt, recordedTicks: [1.625, 1.375, 1, 0.875, 0.125] };
  const actor = frame.actors[0];
  assert.equal(actor.body, 'b3');
  assert.deepEqual(motionHistory(frame, NaN)!(actor, (_, past) => past.time), [1, 1.375, 1.625]);
});
