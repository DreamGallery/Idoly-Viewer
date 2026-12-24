import assert from 'node:assert/strict';
import test from 'node:test';
import { homePlayer, homePose, talkAction } from './home-motion';
import { bodySample, faceSample, mixLivePose, motionHistory, type Clip } from './motion';
import type { Frame } from './timeline';
import { availableModels, modelOptions, outfitKey, outfitLabel } from '../roster/model-library';
import { cameraFor, constrain, fit, follow, framing, nextReaction } from '../roster/fitting';

test('the photography cast controls both model pickers without changing the card roster', () => {
  const person = (id: string) => ({
    id,
    name: id,
    originalName: id,
    enName: id,
    group: '',
    image: id + '.png',
    color: '#fff',
  });
  const item = (id: string) => ({
    body: 'mdl_chr_' + id + '-idol-01_body',
    face: 'mdl_chr_' + id + '-base-00_face',
    hair: 'mdl_chr_' + id + '-base-00_hair',
  });
  const cards = [person('ktn'), person('koh')];
  const cast = [person('stm'), { ...person('ktn'), image: 'photo.png' }, person('chn')];
  const wardrobe = [item('ktn'), item('stm'), item('koh'), { ...item('chn'), face: item('ktn').face }];
  const parts = wardrobe.flatMap((o) => [o.body, o.hair, o.face]);
  const models = availableModels(cards, wardrobe, parts, cast);
  assert.deepEqual(
    models.map((m) => m.character.id),
    ['stm', 'ktn']
  );
  assert.equal(models[1].character.image, 'photo.png');
  assert.equal(cards[0].image, 'ktn.png');
  assert.equal(
    availableModels(
      cards,
      wardrobe,
      parts.filter((p) => p !== item('stm').hair),
      cast
    ).length,
    1
  );
  assert.equal(availableModels(cards, wardrobe, parts)[0].character.image, 'ktn.png');
});

test('hairstyles sharing a body have distinct values and readable labels', () => {
  const first = {
    body: 'mdl_chr_stm-idol-02_body',
    face: 'mdl_chr_stm-base-00_face',
    hair: 'mdl_chr_stm-base-00_hair',
    variant: 1,
  };
  const other = { ...first, hair: 'mdl_chr_stm-hair-03_hair', variant: 5 };
  assert.notEqual(outfitKey(first), outfitKey(other));
  assert.equal(
    outfitLabel(other, (x) => x),
    '演出服 · 05'
  );
  assert.equal(outfitKey({ ...first, variant: undefined }), first.body);
  assert.equal(
    outfitLabel({ ...first, variant: 'お団子ヘア' }, (x) => x),
    '演出服 · お団子ヘア'
  );
});

const pose = 'mot_all_chr_ktn_idle-001_pose';
const alternate = 'mot_adv_chr_ktn_idle-001_pose';
const start = 'mot_adv_chr_ktn_idle-001-start_in';
const arrival = 'mot_adv_chr_ktn_appr-001_in';
const talk = 'mot_adv_chr_cmn_talk-019_in';
const face = 'mot_all_chr_cmn_facial-010_in';
const names = [start, alternate, pose, talk, face];
const line = (id: string, motion = '', face = '') => ({
  id,
  motion,
  face,
  manager: id.startsWith('manager'),
});
const lines = [
  line('managerCallText'),
  line('characterArrivalText'),
  line('managerText'),
  line('talk', talk, face),
  line('empty'),
  line('missing', 'unknown'),
];
function key(hand: number, neck = 0) {
  const human = Array(137).fill(0);
  human[6] = human[13] = 1;
  human[54] = neck;
  human.fill(hand, 97);
  return { human, move: [0, 0, 0], weights: { smile: hand } };
}
const body: Clip = { rate: 1, frames: [key(0.1), key(0.8)] };
const idle: Clip = { rate: 1, frames: [key(0, 0), key(0, 1), key(0, 0)] };
const scene = (motion: string, id = 'ktn'): Frame => ({
  fade: 0,
  actors: [{ id, body: 'body', hair: 'hair', face: 'face', motion }],
});
const noMix = { [mixLivePose]: undefined };
const run = { key: 'first', running: true };
const close = (a: number, b: number) => assert(Math.abs(a - b) < 1e-6, a + ' vs ' + b);

test('costumes keep compatible hair, while an ornament replaces the matching head only', () => {
  const base = { id: 'one', body: 'dress', hair: 'standard', face: 'face' };
  const decorated = { id: 'bow', hair: 'bow-braid', face: 'face-b', deny: ['two'] };
  const braid = {
    id: 'braid',
    hair: 'plain-braid',
    face: 'face-b',
    allow: ['one', 'two'],
    ornaments: [decorated],
  };
  const room = {
    outfits: [base, { ...base, id: 'two' }, { ...base, id: 'three' }],
    styles: [braid],
    reactions: [],
  };
  const pick = { style: 'braid', ornament: 'bow' };
  assert.equal(fit(room, pick).outfit.hair, 'bow-braid');
  assert.equal(fit(room, pick).outfit.face, 'face-b');
  assert.equal(fit(room, { ...pick, body: 'two' }).outfit.hair, 'plain-braid');
  assert.equal(fit(room, { ...pick, body: 'three' }).outfit.hair, 'standard');
  assert.equal(fit(room, { ornament: 'bow' }).outfit.hair, 'standard');
});

test('a fitting reaction skips the previous take and starts returning at the last key', () => {
  const list = [{ motion: 'a' }, { motion: 'b' }];
  assert.equal(nextReaction([], undefined), undefined);
  assert.equal(nextReaction(list, undefined, () => 0.8)?.motion, 'b');
  assert.equal(nextReaction(list, 'b', () => 0.8)?.motion, 'a');
  assert.equal(nextReaction(list.slice(0, 1), 'a')?.motion, 'a');
  let ends = 0;
  const tick = talkRig();
  tick(pose, 0, { settled: true });
  const action = { transition: 0.6, onEnd: () => ends++ };
  tick(talk, 0, action);
  tick(talk, 0.9, action);
  assert.equal(ends, 0);
  const end = tick(talk, 0.1, action);
  assert.equal(ends, 1);
  tick(talk, 0.05, action);
  assert.equal(ends, 1);
  const home = { settled: true, transition: 0.6 };
  close(tick(pose, 0, home).hand, end.hand);
  close(tick(pose, 0.3, home).hand, 0.9 * 0.25 + 0.2 * 0.75);
  close(tick(pose, 0.3, home).hand, 0.2);
});

test('orbit bounds, shortest rotation, lens range and roll are independent', () => {
  const initial = framing('全身', 1.6);
  const clipped = constrain({ ...initial, pitch: -55, yaw: -1, roll: 90, x: -1, y: -1, focal: 5 }, 1.6);
  assert.deepEqual(clipped, { ...initial, pitch: -15, yaw: 359, roll: 30, x: -0.3, y: 0.2, focal: 22 });
  const high = constrain({ ...initial, pitch: 110, yaw: 721, roll: -90, x: 1, y: 5, focal: 120 }, 1.6);
  const { y, ...other } = high;
  close(y, 1.55);
  assert.deepEqual(other, { shot: '全身', pitch: 85, yaw: 1, roll: -30, x: 0.3, focal: 95 });
  close(follow(clipped, high, 1 / 30).yaw, 359.6);
  close(cameraFor({ ...high, focal: 22 }, 1.6).transform.position.y, 3.4);
  close(cameraFor(clipped, 1.6).transform.position.y, 0.1);
  const view = cameraFor(initial, 1.6);
  assert.equal(view.focalLength, 33);
  assert.deepEqual(cameraFor({ ...initial, roll: 21 }, 1.6).transform.position, view.transform.position);
  close(view.transform.position.y, 0.82 + 3 * Math.sin(Math.PI / 18));
});

test('Home idle prefers the supplied home rig and exposes one static pose per role', () => {
  assert.equal(homePose(names, 'ktn'), pose);
  assert.equal(homePose([start, alternate], 'ktn'), alternate);
  assert.equal(homePose([start], 'ktn'), start);
  assert.equal(homePose(names, 'rei'), undefined);
  const options = modelOptions(names, 'ktn');
  assert.equal(options.standby, pose);
  assert.deepEqual(
    options.motions
      .flatMap((g) => g.choices)
      .filter((c) => c.kind === 'pose')
      .map((c) => c.name),
    [pose]
  );
});

test('model choices keep original numbers, compatible variants, holds and expression loops', () => {
  const motions = [
    ...names,
    'mot_adv_chr_cmn_bow-003_in',
    'mot_adv_chr_cmn_bow-011_in',
    'mot_adv_chr_cmn_00-00-03_in',
    'mot_adv_chr_cmn_talk-012_pose',
    'mot_adv_chr_cmn_phonetalk-004_lp',
    'mot_adv_chr_mna_etc-007_in',
    'mot_all_chr_cmn_facial-065_lp',
    'mot_photo_chr_cmn_pattern-002-1-bc_lp',
    'mot_photo_chr_cmn_pattern-002-1-de_lp',
    'mot_photo_chr_cmn_pose-034_in',
    'mot_home_chr_cmn_sidereact-04-de_in',
    'mot_live_chr_cmn_bow-111_in',
  ];
  const options = modelOptions(motions, 'ktn', 'phone', { personality: 'd', separateIdle: true });
  const rows = options.motions.flatMap((group) => group.choices);
  assert.deepEqual(options.motions.find((g) => g.label === '鞠躬')?.choices.map((c) => c.number), ['03', '11']);
  assert.equal(rows.find((c) => c.name.includes('_00-00-03'))?.number, '00-00-03');
  assert.equal(rows.find((c) => c.name.includes('_phonetalk-'))?.prop, 'phone');
  assert.equal(rows.find((c) => c.name.includes('_talk-012'))?.kind, 'pose');
  assert.equal(rows.find((c) => c.name.includes('_pose-034'))?.kind, 'hold');
  assert.equal(rows.find((c) => c.name.includes('_sidereact-'))?.kind, 'pose');
  assert.equal(rows.filter((c) => c.name.endsWith('_idle-001_pose')).length, 2);
  assert.ok(rows.some((c) => c.name.endsWith('1-de_lp')));
  assert.ok(!rows.some((c) => /1-bc_lp|_mna_|mot_live/.test(c.name)));
  assert.ok(options.expressions.find((c) => c.number === '65')?.loop);
});

test('a nod uses the idle body while advancing the overlay on its own clock', () => {
  const advance = homePlayer();
  const nod = 'mot_all_chr_cmn_yes-002-add_in';
  const playback = { ...run, additiveBase: pose };
  advance(scene(nod), idle, 0, playback);
  const actor = advance(scene(nod), idle, 0.5, playback).actors[0];
  assert.equal(actor.motion, pose);
  assert.deepEqual(actor.additive, { motion: nod, elapsed: 0.5 });
  const sample = bodySample(actor, (name) => ({ body: name === nod ? idle : body }), []);
  close(sample!.human[54], 0.5);
  close(sample!.human[97], 0.45);
});

test('HomeTalk resolves arrivals and retains the last performed gesture on empty rows', () => {
  for (const i of [0, 1, 2]) assert.equal(talkAction(names, 'ktn', lines, i).motion, pose);
  const full = [...names, arrival];
  assert.equal(talkAction(full, 'ktn', lines, 1).motion, arrival);
  assert.equal(talkAction(full, 'ktn', lines, 1).standby, pose);
  assert.equal(talkAction(full, 'ktn', lines, 2).source, 1);
  assert.equal(talkAction(full, 'ktn', lines, 4).source, 3);
  assert.equal(talkAction(full, 'ktn', lines, 5).motion, talk);
  assert.equal(talkAction(full, 'ktn', lines, 5).expression, face);
  assert.equal(talkAction(full, 'ktn', lines, 5).partial, true);
});

test('a one-shot reaches its last key exactly once and then breathes without changing fingers', () => {
  let ends = 0;
  const advance = homePlayer(() => 0);
  const action = { ...run, onEnd: () => ends++ };
  const tick = (dt: number) => advance(scene(talk), body, dt, action).actors[0];
  tick(0);
  assert.equal(tick(0.9).idleWeight, 0);
  const tail = tick(0.1);
  close(tail.idleWeight!, 1 / 3);
  const hold = tick(0.2);
  close(hold.idleWeight!, 1);
  const rest = tick(2.25);
  assert.equal(ends, 1);
  const value = bodySample(rest, () => ({ body }), [idle])!;
  close(value.human[54], 0.55);
  assert.deepEqual(value.human.slice(97), body.frames[1].human.slice(97));
});

test('buffering, pause and voice end preserve the body clock, idle phase and blink', () => {
  const advance = homePlayer(() => 0);
  const tick = (dt: number, controls: Partial<Parameters<typeof advance>[3]> = {}) =>
    advance(scene(talk), body, dt, { ...run, ...controls });
  tick(0);
  assert.equal(tick(0.4, { voiceTime: 0 }).time, 0.5);
  close(tick(0.1, { voiceTime: 0.75 }).time!, 0.6);
  tick(0.65);
  const hold = tick(0.3);
  assert(hold.actors[0].idleWeight! > 0);
  assert.deepEqual({ ...tick(5, { running: false }).actors[0], ...noMix }, { ...hold.actors[0], ...noMix });
  tick(2.75);
  const mid = tick(0.1);
  assert(mid.actors[0].blinkPhase! > 0);
  assert.deepEqual({ ...tick(7, { running: false }).actors[0], ...noMix }, { ...mid.actors[0], ...noMix });
  assert.equal(tick(0.2).actors[0].blinkPhase, undefined);
});

test('body and facial transitions use separate OutQuad fades and start poses keep their last key', () => {
  const advance = homePlayer(() => 0);
  const tick = (motion: string, dt: number) => {
    const f = advance(scene(motion), body, dt, { ...run, settled: motion === start });
    return {
      hand: bodySample(f.actors[0], () => ({ body }), [])!.human[97],
      smile: faceSample(f.actors[0], f.time, () => ({ face: body }))!.weights.smile,
    };
  };
  tick(talk, 0);
  const displayed = tick(talk, 0.25);
  close(tick(start, 0).hand, displayed.hand);
  const mid = tick(start, 0.11);
  close(mid.hand, 0.8 + (displayed.hand - 0.8) * 0.78 ** 2);
  close(mid.smile, displayed.smile * 0.25 + 0.8 * 0.75);
  close(tick(start, 0.14).smile, 0.8);
  close(tick(start, 0).hand, displayed.hand * 0.25 + 0.8 * 0.75);
  close(tick(start, 0.26).hand, 0.8);
});

test('an arrival keeps running through the manager line, a different actor never inherits its arms', () => {
  const advance = homePlayer(() => 0);
  advance(scene(arrival), body, 0, { ...run, arrival: true });
  advance(scene(arrival), body, 0.25, { ...run, arrival: true });
  const manager = advance(scene(arrival), body, 0.3, { ...run, settled: true });
  close(manager.actors[0].elapsed!, 0.55);
  const next = advance(scene('rei_pose', 'rei'), body, 0.1, { ...run, settled: true });
  assert.equal(next.actors[0].previous, undefined);
  assert.equal(next.actors[0].elapsed, 1);
});

test('only explicitly looping actions wrap and static poses stay fixed', () => {
  const advance = homePlayer(() => 0);
  const loop = scene('tired_lp');
  const controls = { ...run, onEnd: () => assert.fail('loop cannot end') };
  advance(loop, body, 0, controls);
  const actor = advance(loop, body, 3.5, controls).actors[0];
  close(bodySample(actor, () => ({ body }), [idle])!.human[97], 0.45);
  assert.equal(actor.idleWeight, 0);
  const fixed = () => advance(scene(pose), body, 0.5, { ...run, still: true });
  assert.deepEqual({ ...fixed().actors[0], ...noMix }, { ...fixed().actors[0], ...noMix });
});

test('HomeTalk settles the opening rig before display and advances through manager responses', () => {
  const advance = homePlayer(() => 0);
  const cue = { ...run, arrival: true };
  const entry = advance(scene(arrival), body, 0.1, { ...cue, running: false });
  const steps = motionHistory(entry, NaN)!(entry.actors[0], (actor) => actor.elapsed);
  assert.equal(steps?.length, 30);
  assert(steps?.every((elapsed) => elapsed === 0));
  assert.equal(motionHistory(entry, entry.time!), undefined);
  const visible = advance(scene(arrival), body, 0.08, cue);
  assert.equal(visible.sampleAt, undefined);
  close(visible.actors[0].elapsed!, 0.08);
  const answer = advance(scene(arrival), body, 0.1, { ...cue, settled: true });
  close(answer.actors[0].elapsed!, 0.18);
  const other = advance(scene(arrival, 'rei'), body, 0.1, cue);
  assert.equal(other.actors[0].elapsed, 0);
  assert.equal(motionHistory(other, NaN)!(other.actors[0], () => true)?.length, 30);
});

function talkRig() {
  const advance = homePlayer(() => 0);
  const clip = (hand: number): Clip => ({ rate: 1, frames: [key(hand), key(hand)] });
  const clips = new Map([[pose, clip(0.2)], [talk, clip(0.9)], [face, clip(0.55)], [arrival, clip(0.1)]]);
  const get = (motion?: string) => ({ body: clips.get(motion!), face: clips.get(motion!) });
  return (motion: string, dt: number, controls: Partial<Parameters<typeof advance>[3]> = {}) => {
    const frame = advance(scene(motion), clips.get(motion)!, dt, {
      key: motion,
      running: true,
      ...controls,
    });
    const actor = frame.actors[0];
    const sample = bodySample(actor, get, [idle])!;
    const facial = faceSample(actor, frame.time, get)!;
    return { actor, time: frame.time!, hand: sample.human[97], neck: sample.human[54], smile: facial.weights.smile };
  };
}

test('HomeTalk interrupts the displayed blend, including the independent face and breathing layers', () => {
  const tick = talkRig();
  tick(pose, 0, { settled: true });
  let last = tick(pose, 0.1);
  for (let i = 0; i < 10; i++) {
    const motion = i % 2 ? face : talk;
    const start = tick(motion, 0.05);
    close(start.hand, last.hand);
    close(start.neck, last.neck);
    close(start.smile, last.smile);
    last = tick(motion, 0.08);
    if (!i) {
      close(last.hand, 0.9 - 0.7 * (1 - 0.08 / 0.5) ** 2);
      close(last.smile, 0.9 - 0.7 * (1 - 0.08 / 0.22) ** 2);
    }
  }
  for (let i = 0; i < 5; i++) last = tick(face, 0.1);
  close(last.hand, 0.55);
  close(last.smile, 0.55);
});

test('HomeTalk buffers without jumping the rig, keeps the authored last pose and breathes between lines', () => {
  const tick = talkRig();
  const start = tick(talk, 0.1);
  close(tick(talk, 0.1, { voiceTime: 0 }).time, start.time);
  const resumed = tick(talk, 0.02, { voiceTime: 0.8 });
  close(resumed.time - start.time, 0.02);
  let speaking = resumed;
  for (let i = 0; i < 14; ++i) speaking = tick(talk, 0.1, { voiceTime: 0.9 + i / 10 });
  assert.equal(speaking.actor.motion, talk);
  assert(speaking.neck > 0);
  const paused = tick(talk, 0.1, { running: false });
  close(paused.time, speaking.time);
  close(paused.neck, speaking.neck);
  let rest = speaking;
  for (let i = 0; i < 72; ++i) rest = tick(talk, 0.1);
  assert.equal(rest.actor.motion, talk);
  close(rest.hand, 0.9);
  close(rest.smile, speaking.smile);
  const breathing = tick(talk, 0.1);
  assert.notEqual(rest.neck, breathing.neck);
  const next = tick(face, 0.1);
  close(next.neck, breathing.neck);
  close(next.hand, rest.hand);
  close(next.smile, rest.smile);
});
