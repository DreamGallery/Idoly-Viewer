import assert from 'node:assert/strict';
import test from 'node:test';
import { applyBlink, applySpeech, speechRule, curveAt, speechGesture, type FaceTracks } from './facial';
import { mouthTrack, recordedMouth, speechTicks, type SpeechTick } from './lips';
import { dialogue, playerInitial, subtitleLines } from './dialogue';
import { fullscreenFrames, openingTurn } from './opening-turn';
import { adjacentCue, tapSide } from './navigation';
import { endingTitle, type LoveEnding } from './love-route';
import { parseSettings, presets, tiers } from '../shared/site-settings';

import {
  displaySize,
  modelBuffer,
  modelOutput,
  openingTitleSize,
  renderSize,
  storyQuality,
  storyResolutions,
  storyViewport,
  supportsStoryResolution,
} from './viewport';
import {
  additivePose,
  bodySample,
  faceSample,
  gridFrame,
  idlePose,
  motionHistory,
  precedingTicks,
  previewRate,
  readTiming,
  recordedSpeech,
  recordingCursor,
  recordingFrames,
  sample,
  stepTime,
  type Sample,
} from './motion';
import { sceneCamera, sceneLayout, sceneLighting } from './scene';
import { compile, moviePosition, movieTime, soundGain, soundPosition, type Pose } from './timeline';
import { episodePlan, planScript } from './episode-plan';
import type { CsvDataLine } from '../workbench/upstream/csv';

test('love endings require matching answers and retain the authored fallback order', () => {
  const options: LoveEnding[] = [
    { name: 'A', choices: [[0, 2], [1, 1]] },
    { name: 'B', choices: [[0, 0]] },
  ];
  assert.equal(endingTitle(undefined, [0]), undefined);
  assert.equal(endingTitle(options, [2]), undefined);
  assert.equal(endingTitle(options, [2, 1]), 'A');
  assert.equal(endingTitle(options, [0]), 'B');
  const all = [...options, { name: 'C', choices: [] }];
  assert.equal(endingTitle(all, [0]), 'B');
  assert.equal(endingTitle(all, []), 'C');
});

test('story speaker, body and choices use one display name without editing the script', () => {
  for (const format of ['wide', 'love', 'choice'] as const) {
    const source = '入りました{user}です！';
    const trans = '来打工的{user}！';
    const jp = subtitleLines(format, 'original', source, trans, '小林');
    const fallbackName = format === 'wide' ? 'マネージャー' : '牧野航平';
    assert.equal(subtitleLines(format, 'original', source, trans).player, fallbackName);
    const originalName = format === 'wide' ? 'マネージャー' : '小林';
    assert.equal(jp.text, '入りました' + originalName + 'です！');
    assert.equal(dialogue('{user}', jp.player), originalName);
    for (const mode of ['translation', 'bilingual'] as const) {
      const line = subtitleLines(format, mode, source, trans, ' 小林$& ');
      assert.equal(line.text, '来打工的小林$&！');
      assert.equal(dialogue('{user}？', line.player), '小林$&？');
      assert.equal(line.original, mode === 'bilingual' ? '入りました小林$&です！' : '');
      assert.equal(subtitleLines(format, mode, source, trans, '  ').text, '来打工的' + fallbackName + '！');
      assert.equal(subtitleLines(format, mode, source, '译者直译', '小林').text, '译者直译');
      const fallback = subtitleLines(format, mode, source, '', '小林');
      assert.equal(fallback.text, '入りました小林です！');
      assert.equal(fallback.original, '');
      assert.equal(fallback.player, '小林');
    }
  }
});

test('love history uses the first displayed character of the player name', () => {
  assert.equal(playerInitial(subtitleLines('love', 'original', '', '').player), '牧');
  assert.equal(playerInitial(subtitleLines('love', 'original', '', '', '小林').player), '小');
  assert.equal(playerInitial(subtitleLines('love', 'translation', '', '', ' 小林 ').player), '小');
  assert.equal(playerInitial(subtitleLines('love', 'bilingual', '', '', 'Player').player), 'P');
  assert.equal(playerInitial('  '), '牧');
  assert.equal(playerInitial('𠮷田'), '𠮷');
  assert.equal(playerInitial('か\u3099く'), 'か\u3099');
});

test('opening titles fit all authored rows while keeping ordinary title sizes', () => {
  assert.equal(openingTitleSize('从那之后三年'), 11.25);
  assert.equal(openingTitleSize('マネージャー\nさん、\nおねがい♪'), 11.25);
  assert.equal(openingTitleSize('一二三四五六七八九十'), 8);
  for (const title of ['美味しい\n山ご飯を\nご馳走\nするから', '我会请\r\n你吃美味\r\n的山间\r\n料理']) {
    const size = openingTitleSize(title);
    assert.ok(size >= 8 && size * 1.315 * 4 <= 45);
  }
});

test('fullscreen keeps the picture inside portrait phones and reverses the same path', () => {
  for (const [width, height] of [[320, 568], [390, 844], [768, 1024]]) {
    const inline = { x: width / 2, y: 120 + (width - 20) * 9 / 32, width: width - 20, turned: false };
    const full = { x: width / 2, y: height / 2, width: Math.min(height, width * 16 / 9), turned: true };
    const enter = fullscreenFrames(inline, full);
    const exit = fullscreenFrames(full, inline).reverse();
    const position = (frame: Keyframe, destination: typeof full) => {
      const [dx, dy, angle, scale] = String(frame.transform).match(/-?[.\d]+(?:e[+-]?\d+)?/g)!.map(Number);
      const radians = angle * Math.PI / 180;
      const w = destination.width * scale;
      const x = destination.x + dx, y = destination.y + dy;
      const halfW = w * (Math.cos(radians) + Math.sin(radians) * 9 / 16) / 2;
      const halfH = w * (Math.sin(radians) + Math.cos(radians) * 9 / 16) / 2;
      assert.ok(x - halfW >= -0.01 && x + halfW <= width + 0.01);
      assert.ok(y - halfH >= -0.01 && y + halfH <= height + 0.01);
      return [x, y, w, angle].map(Math.round);
    };
    assert.deepEqual(position(enter[0], full), [inline.x, inline.y, inline.width, 0].map(Math.round));
    assert.deepEqual(position(enter[enter.length - 1], full), [full.x, full.y, full.width, 90].map(Math.round));
    enter.forEach((frame, index) => assert.deepEqual(position(frame, full), position(exit[index], inline)));
    assert.equal(fullscreenFrames(inline, { ...full, turned: false }).length, 2);
  }
});

test('the opening card and first frame stay aligned through a landscape turn', () => {
  const surface = (frame: Keyframe, box: { left: number; top: number; width: number; height: number }) => {
    const [x, y, angle, scaleX, scaleY] = String(frame.transform)
      .match(/-?[\d.]+(?:e[+-]?\d+)?/g)!
      .map(Number);
    return {
      x: box.left + box.width / 2 + x,
      y: box.top + box.height / 2 + y,
      angle,
      width: box.width * scaleX,
      height: box.height * scaleY,
    };
  };
  const close = (a: number, b: number) => assert.ok(Math.abs(a - b) < 1e-6);
  for (const [width, height, w, h, top] of [
    [390, 844, 370, 208, 281],
    [1280, 720, 1074, 604, 20],
    [740, 355, 498, 280, 6],
  ]) {
    const bounds = { left: 0, top: 0, width, height };
    const cw = Math.min(width, (height * 9) / 16);
    const card = { left: (width - cw) / 2, top: 0, width: cw, height };
    const stage = { left: (width - w) / 2, top, width: w, height: h };
    const { front, back } = openingTurn(card, stage, bounds);
    close(surface(front[0], card).height, height);
    close(surface(back[back.length - 1], stage).width, w);
    close(surface(back[back.length - 1], stage).angle, 0);
    for (const [i, frame] of front.entries()) {
      const a = surface(frame, card),
        b = surface(back[i], stage);
      close(a.x, b.x);
      close(a.y, b.y);
      close(a.angle - b.angle, 90);
      close(a.width, b.height);
      close(a.height, b.width);
      assert.ok(frame.opacity === 1 || back[i].opacity === 1);
      const r = (a.angle * Math.PI) / 180;
      assert.ok(a.width * Math.cos(r) + a.height * Math.sin(r) <= 2 * Math.min(a.x, width - a.x) + 1e-6);
      assert.ok(a.height * Math.cos(r) + a.width * Math.sin(r) <= 2 * Math.min(a.y, height - a.y) + 1e-6);
    }
  }
});

test('the model studio matches physical display pixels and doubles both axes for SSAA', () => {
  const desktop = { width: 399.375 * 2, height: 710 * 2 };
  assert.deepEqual(modelOutput(desktop, 'auto'), { width: 799, height: 1420 });
  for (const aa of ['ssaa', 'ssaa-fxaa'] as const) {
    assert.deepEqual(modelBuffer(desktop, { resolution: 'auto', aa }), { width: 1598, height: 2840 });
  }
  for (const aa of ['off', 'fxaa'] as const) {
    assert.deepEqual(modelBuffer(desktop, { resolution: 720, aa }), renderSize(720, true));
  }
});

test('site settings require an explicit 3D opt-in and accept only supported quality tiers', () => {
  assert.deepEqual(tiers, ['low', 'medium', 'high']);
  assert.deepEqual(parseSettings({ threeD: true, tier: 'ultra' }, true), { threeD: true, tier: 'high' });
  assert.deepEqual(parseSettings(null, true), { threeD: false, tier: 'medium' });
  assert.deepEqual(parseSettings({ threeD: 'true', tier: '4k' }, false), { threeD: false, tier: 'high' });
  let last = 0;
  for (const tier of tiers) {
    const value = { threeD: true, tier };
    assert.deepEqual(parseSettings(value, true), value);
    const preset = presets[tier];
    assert.ok(supportsStoryResolution(preset.story, preset.aa));
    const size = modelBuffer({ width: 1080, height: 1920 }, { resolution: preset.model, aa: preset.modelAA });
    assert.ok(size.width > last && size.height <= 4096);
    last = size.width;
  }
});

test('model quality preserves the phone framing and bounds the largest WebGL buffer', () => {
  const phone = { width: 1080, height: 1200 };
  assert.deepEqual(modelOutput(phone, 720), { width: 720, height: 800 });
  assert.deepEqual(modelBuffer(phone, { aa: 'ssaa', resolution: 'auto' }), { width: 2160, height: 2400 });
  assert.deepEqual(modelBuffer({ width: 2400, height: 5000 }, { aa: 'ssaa', resolution: 'auto' }), {
    width: 2160,
    height: 3840,
  });
  assert.deepEqual(modelOutput({ width: 0, height: 0 }, 'auto'), { width: 540, height: 960 });
});

test('story filters preserve camera and layout dimensions in both orientations', () => {
  for (const portrait of [false, true]) {
    for (const resolution of storyResolutions) {
      for (const aa of ['off', 'fxaa'] as const) {
        assert.ok(supportsStoryResolution(resolution, aa));
        const output = storyViewport(resolution, portrait, aa);
        assert.deepEqual(output.size, renderSize(resolution, portrait));
        assert.deepEqual(output.viewport, { ...displaySize(resolution, portrait), aa });
      }
      for (const aa of ['ssaa', 'ssaa-fxaa'] as const) {
        const supported = resolution === 540 || resolution === 720 || resolution === 1080;
        assert.equal(supportsStoryResolution(resolution, aa), supported);
        const target = supported ? resolution : 1080;
        assert.deepEqual(storyQuality({ resolution, aa }), { resolution: target, aa });
        const { size, viewport } = storyViewport(resolution, portrait, aa);
        assert.deepEqual(viewport, { ...renderSize(target, portrait), aa });
        assert.deepEqual(size, { width: viewport.width * 2, height: viewport.height * 2 });
        assert.ok(size.width * size.height <= 3840 * 2160);
      }
    }
  }
});

test('story quality retains native FXAA defaults and rejects stale saved choices', () => {
  assert.deepEqual(storyQuality(), { resolution: 1080, aa: 'fxaa' });
  assert.deepEqual(storyQuality(undefined, 720), { resolution: 720, aa: 'fxaa' });
  const invalid = JSON.parse('{"resolution":4096,"aa":"unknown"}');
  assert.deepEqual(storyQuality(invalid, 720), { resolution: 720, aa: 'fxaa' });
  assert.deepEqual(storyQuality({ resolution: 'test', aa: 'off' }), { resolution: 'test', aa: 'off' });
});

test('Test uses the full display long edge before letterboxing and even rounding', () => {
  assert.deepEqual(renderSize('test', false), { width: 2992, height: 1684 });
  assert.deepEqual(renderSize('test', true), { width: 1344, height: 2992 });
  assert.deepEqual(renderSize(1344, false), { width: 2390, height: 1344 });
  assert.deepEqual(displaySize('test', false), { width: 2390, height: 1344 });
  assert.deepEqual(displaySize('test', true), renderSize('test', true));
  assert.deepEqual(displaySize(1080, false), renderSize(1080, false));
  assert.deepEqual(renderSize(720, true), { width: 720, height: 1280 });
});

const row = (line: number, text: string, trans = '', index = 1): CsvDataLine => ({
  id: `${line}:text:${index}`,
  name: 'A',
  text,
  trans,
});
const field = (value: object) => JSON.stringify(value).replace(/[{}]/g, '\\$&');
const clip = (command: string, start: number, duration = 0) =>
  `[${command} clip=${field({ _startTime: start, _duration: duration })}]`;
const pose = (x: number): Pose => ({
  position: { x, y: 1, z: 3 },
  rotation: { x: 0, y: 180, z: 0 },
  scale: { x: 1, y: 1, z: 1 },
});
const camera = (x: number) => ({ focalLength: 30 + x, transform: pose(x) });
const cast =
  '[actorgroup actors=[actor id=a body=b1 face=f1 hair=h1] actors=[actor id=b body=b2 face=f2 hair=h2]]';
const layout = `actorlayoutgroup layouts=[actorlayout id=a transform=${field(pose(-1))}] layouts=[actorlayout id=b transform=${field(pose(1))}]`;
const choice = 'choicegroup choices=[choice text=左] choices=[choice text=右]';
const group = '[branchgroup type=Choice groupLength=2]';

test('an offscreen speaker in an ID-only layout enters with the staged shot, including after a seek', () => {
  const entry = 22.63333333333334;
  const script = [
    '[actorgroup actors=[actor id=koh body=mdl_chr_koh-casl-00_body face=f hair=h]]',
    '[actorlayoutgroup layouts=[actorlayout id=koh]]',
    clip('camerasetting setting=' + field(camera(1)), 0),
    clip('voice voice=line actorId=koh', 9, 4),
    clip('actoreyeblink id=koh', 10, 0.2),
    clip('actorlayoutgroup layouts=[actorlayout id=koh transform=' + field(pose(2)) + ']', entry),
    clip('actormotion id=koh motion=fold', entry, 2.4),
  ].join('\n');
  const path = compile(script, [], new Map(), new Map([['line', '/line']]))([]);
  const { frame } = path;
  assert.equal(frame(0).actors.length, 0);
  assert.equal(frame(10).rigActors?.get('koh')?.voice?.offset, 1);
  assert.equal(frame(10).actors.length, 0);
  assert.equal(frame(10).camera?.focalLength, camera(1).focalLength);
  assert.equal(path.sounds[0].url, '/line');
  const [actor] = frame(entry).actors;
  assert.deepEqual(actor.transform, pose(2));
  assert.equal(actor.visibleSince, entry);
  assert.equal(actor.motion, 'fold');
  assert.equal(actor.elapsed, 0);
  assert.equal(frame(entry - 0.001).actors.length, 0);
  assert.deepEqual(frame(entry).actors[0], actor);
});

test('an origin entrance waits for its own cue while positioned and already moving actors stay visible', () => {
  const path = compile(
    [
      cast,
      clip('actorlayoutgroup layouts=[actorlayout id=a transform=' + field(pose(2)) + '] layouts=[actorlayout id=b]', 0),
      clip('actormotion id=b motion=enter', 2, 1),
      clip('actormotion id=a motion=turn', 3, 1),
      clip('actorlayoutgroup layouts=[actorlayout id=a] layouts=[actorlayout id=b]', 4),
    ].join('\n'),
    [],
    new Map(),
    new Map()
  )([]);
  assert.deepEqual(path.frame(1).actors.map((actor) => actor.id), ['a']);
  assert.deepEqual(path.frame(2).actors.map((actor) => actor.visibleSince), [0, 2]);
  assert.deepEqual(path.frame(4).actors.map((actor) => actor.visibleSince), [0, 2]);
});

test('an ADV movie keeps its own key, separate synchronized score, and independent voice cues', () => {
  const script = [
    clip('message', 0, 1),
    clip('video video=mov_adv_main_04_01_05_movie-01', 1, 17),
    clip('bgm bgm=sud_bgm_adv_main_04_01_04_movie-01 sync=true', 1, 17),
    clip('message', 2, 3),
    clip('voice voice=spoken', 2, 3),
    clip('bgm bgm=ambient', 0, 19),
    clip('narration', 18, 1),
  ].join('\n');
  const sounds = new Map([
    ['sud_bgm_adv_main_04_01_04_movie-01', '/original.flac'],
    ['spoken', '/line.ogg'],
    ['ambient', '/ambient.flac'],
  ]);
  const path = compile(script, [row(1, 'before'), row(4, 'inside'), row(7, 'after')], new Map(), sounds)([]);
  assert.deepEqual(path.movies, [
    { line: 2, key: 'mov_adv_main_04_01_05_movie-01', start: 1, end: 18, offset: 0, rate: 1 },
  ]);
  assert.deepEqual(
    path.captions.map((c) => c.text),
    ['before', 'after']
  );
  assert.deepEqual(
    path.sounds.map((s) => [s.url, s.loop, s.volume]),
    [
      ['/ambient.flac', true, 0.24],
      ['/original.flac', false, 1],
      ['/line.ogg', false, 1],
    ]
  );
  assert.equal(path.duration, 19);
});

test('movie preloading skips only the hidden cast behind a continuous opaque fade', () => {
  const ending = (fade: string, start: number) =>
    compile(
      [clip('video video=mov_adv_cut', 0, 3), clip('fade from=0 to=1', 2, 1), clip(fade, start, 1)].join(
        '\n'
      ),
      [],
      new Map(),
      new Map()
    )([]);
  const path = ending('fade from=1 to=0', 3.5);
  assert.equal(path.movies[0].end, 3);
  assert.equal(path.movies[0].reveal, 3.5);
  assert.equal(path.frame(3.25).fade, 1);
  assert.equal(path.frame(4).fade, 0.5);
  assert.equal(ending('fade color=#FFFFFF from=1 to=0', 3.5).movies[0].reveal, undefined);
  assert.equal(ending('fade from=1 to=0', 2.75).movies[0].reveal, undefined);
});

test('video seeking uses clip-in and rate and never overruns the script cut', () => {
  const info = field({ _startTime: 2, _duration: 4, _clipIn: 1.25, _timeScale: 1.5 });
  const path = compile(
    '[video video=mov_adv_event_2305_02_01_movie-01 clip=' + info + ']',
    [],
    new Map(),
    new Map()
  )([]);
  const movie = path.movies[0];
  assert.equal(moviePosition(movie, 0), 1.25);
  assert.equal(moviePosition(movie, 4), 4.25);
  assert.equal(movieTime(movie, 4.25), 4);
  assert.equal(movieTime(movie, 11), 6);
  assert.equal(movieTime(movie, 0), 2);
  assert.throws(() => compile(clip('video video=../not-a-clip', 0, 2), [], new Map(), new Map())([]));
});

test('unselected movies are removed and later movies follow the selected branch clock', () => {
  const script = [
    clip(choice, 1, 1),
    group,
    '[branch groupLength=1]',
    clip('video video=mov_adv_first', 2, 3),
    '[branch groupLength=1]',
    clip('video video=mov_adv_second', 5, 4),
    clip('video video=mov_adv_last', 9, 6),
  ].join('\n');
  const make = compile(script, [row(1, 'left'), row(1, 'right', '', 2)], new Map(), new Map());
  assert.deepEqual(make([]).movies, []);
  assert.deepEqual(
    make([0]).movies.map((m) => [m.key, m.start, m.end]),
    [
      ['mov_adv_first', 2, 5],
      ['mov_adv_last', 5, 11],
    ]
  );
  assert.deepEqual(
    make([1]).movies.map((m) => [m.key, m.start, m.end]),
    [
      ['mov_adv_second', 2, 6],
      ['mov_adv_last', 6, 12],
    ]
  );
});

test('reselecting a reply reconstructs only its captions, voices, motions and asynchronous blinks', () => {
  const script = [
    cast,
    clip(layout, 0),
    clip('narration', 0, 2),
    clip(choice, 2, 1),
    group,
    '[branch groupLength=3]',
    clip('message', 3, 2),
    clip('voice voice=left', 3, 1),
    clip('actormotion id=a motion=wave', 3, 2),
    '[branch groupLength=3]',
    clip('message', 5, 4),
    clip('voice voice=right', 5, 3),
    clip('actormotion id=a motion=nod', 5, 4),
    clip('message', 9, 2),
    // These tracks occur outside their respective branch blocks in the source.
    clip('actoreyeblink id=a', 3, 1),
    clip('actoreyeblink id=b', 6, 1),
  ].join('\r\n');
  const rows = [
    row(3, '朝'),
    row(4, '左', '向左'),
    row(4, '右', '向右', 2),
    row(7, 'A'),
    row(11, 'B'),
    row(14, '終'),
  ];
  const make = compile(
    script,
    rows,
    new Map(),
    new Map([
      ['left', '/a'],
      ['right', '/b'],
    ])
  );
  const plan = planScript(episodePlan(), make);
  assert.deepEqual([...plan.audio].sort(), ['/a', '/b']);
  assert.deepEqual([...plan.motions].sort(), ['nod', 'wave']);
  assert.ok(plan.originals.has('A') && plan.originals.has('B') && plan.originals.has('終'));
  assert.ok(plan.translations.has('向左') && plan.translations.has('向右'));
  const waiting = make([]);
  assert.equal(waiting.duration, 2);
  assert.deepEqual(
    waiting.decision?.choices.map((c) => c.trans),
    ['向左', '向右']
  );
  assert.deepEqual(
    waiting.decision?.ranges.map((r) => r.from),
    [3, 3]
  );
  assert.deepEqual(
    waiting.captions.map((c) => c.text),
    ['朝']
  );
  assert.deepEqual(waiting.sounds, []);
  const left = make([0]);
  assert.equal(left.duration, 7);
  assert.deepEqual(
    left.captions.map((c) => [c.text, c.start]),
    [
      ['朝', 0],
      ['A', 3],
      ['終', 5],
    ]
  );
  assert.deepEqual(
    left.sounds.map((s) => [s.url, s.start, s.end]),
    [['/a', 3, 4]]
  );
  assert.equal(left.frame(3.5).actors[0].motion, 'wave');
  assert.equal(left.frame(3.5).actors[0].blinkPhase, 0.5);
  assert.equal(left.frame(5).actors[1].blinkPhase, undefined);
  assert.deepEqual(make([]).decision, waiting.decision);
  const right = make([1]);
  assert.equal(right.decision, undefined);
  assert.equal(right.duration, 9);
  assert.deepEqual(
    right.captions.map((c) => [c.text, c.start]),
    [
      ['朝', 0],
      ['B', 3],
      ['終', 7],
    ]
  );
  assert.deepEqual(
    right.sounds.map((s) => [s.url, s.start, s.end]),
    [['/b', 3, 6]]
  );
  assert.equal(right.frame(3.5).actors[0].motion, 'nod');
  assert.equal(right.frame(3.5).actors[0].blinkPhase, undefined);
  assert.equal(right.frame(4.5).actors[1].blinkPhase, 0.5);
  assert.deepEqual(left.frame(3.5), make([0]).frame(3.5));
});

test('a second choice waits on the shorter selected clock and can be revisited independently', () => {
  const fork = (start: number) => [
    clip(choice, start, 1),
    group,
    '[branch groupLength=1]',
    clip('message', start + 1, 1),
    '[branch groupLength=1]',
    clip('message', start + 2, 3),
  ];
  const rows = [1, 7].flatMap((line) => [
    row(line, '左'),
    row(line, '右', '', 2),
    row(line + 3, 'A'),
    row(line + 5, 'B'),
  ]);
  const make = compile(
    [...fork(1), ...fork(7), clip('message', 12, 1)].join('\n'),
    [...rows, row(13, '終')],
    new Map(),
    new Map()
  );
  assert.equal(make([0]).duration, 4);
  assert.equal(make([1]).duration, 6);
  assert.deepEqual(
    make([0]).decision?.ranges.map((r) => r.from),
    [5, 5]
  );
  assert.deepEqual(
    make([0, 1]).captions.map((c) => [c.text, c.start]),
    [
      ['A', 2],
      ['B', 5],
      ['終', 8],
    ]
  );
  assert.deepEqual(
    make([0, 0]).captions.map((c) => [c.text, c.start]),
    [
      ['A', 2],
      ['A', 5],
      ['終', 6],
    ]
  );
  assert.equal(make([0]).decision?.line, 7);
});

test('paused and backward seeks reproduce actor state across overlapping tracks and costume changes', () => {
  const path = compile(
    [
      cast,
      clip(layout, 0),
      '[actorcolor id=a color=#FFFFFF00]',
      clip('actorcolortween id=a fromColor=#FFFFFF00 toColor=#FFFFFFFF', 1, 2),
      clip('actorupdategroup updates=[actorupdate id=a body=b3 face=f3 hair=h3]', 4),
      clip('actorlayoutgroup layouts=[actorlayout id=b]', 5),
      clip('actormotion id=a motion=wave', 1, 3),
      clip('actorfacialmotion id=a motion=smile', 1, 3),
      clip('actormotion id=b motion=nod', 1.5, 4),
      clip('actoreyeblink id=b', 1.5, 1),
      clip('actoreyeblink id=a', 12, 1),
    ].join('\n'),
    [],
    new Map(),
    new Map()
  )([]);
  assert.equal(path.duration, 5.5);
  const paused = path.frame(2);
  const [a, b] = paused.actors;
  assert.deepEqual(
    [a.id, a.body, a.motion, a.elapsed, a.opacity, a.faceCue?.motion],
    ['a', 'b1', 'wave', 1, 0.5, 'smile']
  );
  assert.deepEqual([b.id, b.body, b.motion, b.elapsed, b.blinkPhase], ['b', 'b2', 'nod', 0.5, 0.5]);
  assert.deepEqual([a.transform, b.transform], [pose(-1), pose(1)]);
  assert.deepEqual(path.frame(2), paused);
  const changed = path.frame(4).actors[0];
  assert.equal(changed.faceCue, undefined);
  assert.equal(changed.rigStart, 4);
  assert.equal(a.rigStart, undefined);
  assert.equal(changed.motion, undefined);
  assert.deepEqual([changed.body, changed.hair, changed.face, changed.opacity], ['b3', 'h3', 'f3', 1]);
  assert.deepEqual(
    path.frame(5).actors.map((actor) => actor.id),
    ['b']
  );
  assert.equal(path.frame(0.5).actors[0].opacity, 0);
  assert.equal(path.frame(0.5).actors[1].motion, undefined);
  assert.deepEqual(path.frame(2), paused);
});

test('actor colors follow the displayed costume and reset independently on seek', () => {
  const plan = compile(
    [
      cast,
      clip(layout, 0),
      clip('actorcolor id=a color=#ADA58FFF', 1),
      clip('actorcolor id=b color=#7d7d7d', 1),
      clip('actorupdategroup updates=[actorupdate id=a body=b3 face=f3 hair=h3]', 2),
      clip('actorcolor id=a color=#FFFFFFF', 3),
    ].join('\n'),
    [],
    new Map(),
    new Map()
  )([]);
  const [a, b] = plan.frame(2).actors;
  assert.equal(a.body, 'b3');
  assert.deepEqual(a.tint, [173 / 255, 165 / 255, 143 / 255]);
  assert.deepEqual(b.tint, [125 / 255, 125 / 255, 125 / 255]);
  assert.equal(b.opacity, 1);
  assert.equal(plan.frame(3).actors[0].tint, undefined);
  assert.equal(plan.frame(3).actors[0].opacity, 1);
  assert.equal(plan.frame(0).actors[0].tint, undefined);
  assert.deepEqual(plan.frame(1).actors[0].tint, a.tint);
});

test('actor color tweens ease RGB and coverage together with white missing endpoints', () => {
  const plan = compile(
    [
      cast,
      clip(layout, 0),
      clip('actorcolortween id=a toColor=#00000000', 1, 2),
      clip('actorcolortween id=b fromColor=#32323200 ease=OutSine', 1, 2),
    ].join('\n'),
    [],
    new Map(),
    new Map()
  )([]);
  const [a, b] = plan.frame(2).actors;
  assert.deepEqual(a.tint, [0.5, 0.5, 0.5]);
  assert.equal(a.opacity, 0.5);
  assert.ok(Math.abs(b.opacity! - Math.SQRT1_2) < 1e-8);
  assert.ok(Math.abs(b.tint![0] - (50 + 205 * Math.SQRT1_2) / 255) < 1e-8);
  assert.equal(plan.frame(3).actors[1].tint, undefined);
  assert.deepEqual(plan.frame(3).actors[0].tint, [0, 0, 0]);
});

test('camera easing, background capture, and fades are sampled on the same clock', () => {
  const backdrop = { position: { x: 0, y: 0 }, scale: { x: 1, y: 1 }, angle: 0 };
  const path = compile(
    [
      '[backgroundgroup backgrounds=[background id=hall src=hall3d] backgrounds=[background id=sky src=sky2d]]',
      clip(
        `backgroundlayoutgroup layouts=[backgroundlayout id=hall] captures=[backgroundcapture id=c setting=${field(camera(8))}]`,
        0
      ),
      clip(`backgroundcapturelayout id=c setting=${field(backdrop)}`, 0),
      clip(`camerasetting setting=${field(camera(0))}`, 0),
      clip(`cameratween from=${field(camera(0))} to=${field(camera(4))} ease=OutQuad`, 1, 2),
      clip('fade from=1 to=0', 1, 2),
      clip(`backgroundtween id=sky from=${field(backdrop)} to=${field({ ...backdrop, angle: 12 })}`, 3, 2),
    ].join('\n'),
    [],
    new Map(),
    new Map()
  )([]);
  const mid = path.frame(2);
  assert.equal(mid.background, 'hall3d');
  assert.deepEqual(mid.capture, camera(8));
  assert.deepEqual(mid.layout, backdrop);
  assert.deepEqual(mid.camera, camera(3));
  assert.equal(mid.fade, 0.5);
  const sky = path.frame(4);
  assert.equal(sky.background, 'sky2d');
  assert.equal(sky.capture, undefined);
  assert.equal(sky.layout?.angle, 6);
  assert.equal(sky.fade, 0);
  assert.deepEqual(sky.camera, camera(4));
  assert.deepEqual(path.frame(0).camera, camera(0));
});

test('ADV fades retain their scene tint across seeks and reset to black when omitted', () => {
  const script = [
    clip('fade color=#46308B from=1 to=0', 0, 2),
    clip('fade color=FFFFFFFF', 2, 2),
    clip('fade from=1 to=0', 4, 2),
  ].join('\n');
  const { frame } = compile(script, [], new Map(), new Map())([]);
  assert.equal(frame(3).fadeColor, '#FFFFFF');
  assert.equal(frame(3).fade, 0.5);
  assert.equal(frame(5).fadeColor, undefined);
  assert.equal(frame(1).fadeColor, '#46308B');
  assert.equal(frame(6).fade, 0);
});

test('edited rows keep original IDs, text and avatars while clip time overrides character offsets', () => {
  const script = [clip('message', 2, 3), clip('narration', 0, 1)].join('\n');
  const original = { ...row(1, 'おはよう\\n世界'), start: '59', end: '82' };
  const edited = { ...original, trans: '早上好\\n世界' };
  const rows = [edited, row(2, '翌朝')];
  const avatars = new Map([[original.id, '/a.webp']]);
  const path = compile(script, rows, avatars, new Map())([]);
  const [intro, caption] = path.captions;
  assert.deepEqual([intro.id, intro.trans, intro.text], ['2:text:1', '', '翌朝']);
  assert.deepEqual(
    [caption.id, caption.name, caption.text, caption.trans, caption.avatar],
    [original.id, edited.name, original.text, edited.trans, '/a.webp']
  );
  assert.deepEqual([caption.start, caption.end], [2, 5]);
  assert.deepEqual([edited.start, edited.end], ['59', '82']);
  assert.equal(compile(script, [original], avatars, new Map())([]).captions[0].trans, '');
});

test('simultaneous voices retain their own times while music fades and missing audio is skipped', () => {
  const path = compile(
    [
      clip('bgmplay bgm=theme', 0),
      clip('voice voice=A channel=1', 1, 3),
      clip('voice voice=B channel=2', 2, 3),
      clip('voice voice=missing channel=3', 2, 1),
      clip('se se=bell volume=0.5', 2, 1),
      clip('bgmstop fadeTime=0.5', 4),
    ].join('\n'),
    [],
    new Map(),
    new Map(['theme', 'A', 'B', 'bell'].map((key) => [key, '/' + key]))
  )([]);
  assert.deepEqual(
    path.sounds.map((s) => [s.url, s.start, s.end]),
    [
      ['/theme', 0, 4],
      ['/A', 1, 4],
      ['/B', 2, 5],
      ['/bell', 2, 3],
    ]
  );
  assert.equal(path.sounds[0].loop, true);
  assert.equal(path.sounds[0].fade, 0.5);
  assert.equal(path.sounds[3].volume, 0.25);
});

test('clip curves allow nested arrays and objects without swallowing later fields', () => {
  const curve = {
    serializedVersion: '2',
    m_Curve: [],
    m_PreInfinity: 2,
    m_PostInfinity: 2,
    m_RotationOrder: 4,
  };
  const timing = field({
    _startTime: 1.5,
    _duration: 3,
    _mixInCurve: curve,
    _mixOutCurve: { ...curve, m_Curve: [{ time: 2, data: [[], [1, 2]] }] },
  });
  const script = '[voice clip=' + timing + ' voice=line volume=0.4]';
  const plan = compile(script, [], new Map(), new Map([['line', '/line']]))([]);
  assert.equal(plan.duration, 4.5);
  assert.equal(plan.sounds[0].start, 1.5);
  assert.equal(plan.sounds[0].volume, 0.4);
});

test('spaced JSON, quoted delimiters and escaped strings stay inside the correct layout', () => {
  const note = 'left ] " clip=wrong { } \\ right';
  const transform = { ...pose(-1), keys: [[], [{ note }]] };
  const cam = { ...camera(2), label: note, nested: [[1, 2]] };
  const spaced = JSON.stringify(cam).replace(/:/g, ': ').replace(/,/g, ', ').replace(/[{}]/g, '\\$&');
  const script = [
    cast,
    clip(
      'actorlayoutgroup layouts=[actorlayout id=a transform=' +
        field(transform) +
        '] layouts=[actorlayout id=b]',
      0
    ),
    clip('backgroundlayoutgroup captures=[backgroundcapture id=c setting=' + spaced + ']', 0),
    clip('backgroundcapturelayout id=c', 0),
    clip('camerasetting setting=' + spaced, 0, 2),
  ].join('\n');
  const frame = compile(script, [], new Map(), new Map())([]).frame(1);
  assert.deepEqual(
    frame.actors.map((a) => a.transform),
    [transform, undefined]
  );
  assert.deepEqual(frame.capture, cam);
  assert.deepEqual(frame.camera, cam);
});

test('plain JSON remains valid and broken fields still report syntax errors', () => {
  const setting = { ...camera(1), label: '\\{x} ]' };
  const valid = clip('camerasetting setting=' + JSON.stringify(setting), 0, 1);
  const plan = compile(valid, [], new Map(), new Map())([]);
  assert.deepEqual(plan.frame(0).camera, setting);
  for (const bad of ['invalid', '{"x":[1,]}', '{"x":1}extra', '{"x":"unterminated}', '\\{"x":[]']) {
    assert.throws(() => compile('[message clip=' + bad + ']', [], new Map(), new Map()), SyntaxError);
  }
});

test('a bare branch resumes at the first shared clip and can be reselected', () => {
  const script = [
    clip(choice, 1, 1),
    group,
    '[branch groupLength=1]',
    clip('message', 3, 4),
    '[branch]',
    clip('camerasetting setting=' + field(camera(2)), 7.5),
    clip('message', 8, 1),
    clip('actoreyeblink id=a', 2.5, 0.1),
  ].join('\n');
  const rows = [row(1, '左'), row(1, '右', '', 2), row(4, 'A'), row(7, '終')];
  const make = compile(script, rows, new Map(), new Map());
  assert.deepEqual(
    make([]).decision?.ranges.map((r) => r.from),
    [3, 3.5]
  );
  assert.deepEqual(
    make([1]).captions.map((c) => [c.text, c.start]),
    [['終', 4]]
  );
  assert.deepEqual(make([1]).frame(3.5).camera, camera(2));
  assert.deepEqual(
    make([0]).captions.map((c) => c.text),
    ['A', '終']
  );
});

test('a choice with only empty branches resumes shared content or finishes at the end', () => {
  const fork = [clip(choice, 1, 1), group, '[branch]', '[branch]'];
  const rows = [row(1, '左'), row(1, '右', '', 2), row(5, '共通')];
  const make = compile([...fork, clip('message', 2.25, 1)].join('\n'), rows, new Map(), new Map());
  assert.deepEqual(
    make([]).decision?.ranges.map((r) => r.from),
    [2.25, 2.25]
  );
  assert.deepEqual(make([0]).captions, make([1]).captions);
  const end = compile(fork.join('\n'), rows, new Map(), new Map());
  assert.deepEqual(
    end([]).decision?.ranges.map((r) => r.from),
    [2, 2]
  );
  assert.equal(end([1]).decision, undefined);
  assert.equal(end([1]).duration, 2);
});

test('only reachable nested choices consume an answer and the outer length counts their group once', () => {
  const script = [
    clip(choice, 1, 1),
    group,
    '[branch groupLength=3]',
    clip(choice, 3, 1),
    group,
    '[branch groupLength=1]',
    clip('message', 5, 1),
    '[branch]',
    clip('message', 7, 1),
    '[branch groupLength=1]',
    clip('message', 9, 2),
    clip(choice, 12, 1),
    group,
    '[branch]',
    '[branch]',
  ].join('\n');
  const rows = [1, 4, 12].flatMap((i) => [row(i, '左'), row(i, '右', '', 2)]);
  rows.push(row(7, '内'), row(9, '外'), row(11, '別'));
  const make = compile(script, rows, new Map(), new Map());
  assert.equal(make([0]).decision?.line, 4);
  assert.equal(make([1]).decision?.line, 12);
  assert.deepEqual(
    make([1]).captions.map((c) => [c.text, c.start]),
    [['別', 4]]
  );
  assert.deepEqual(
    make([0, 0]).captions.map((c) => c.text),
    ['内', '外']
  );
  assert.deepEqual(
    make([0, 1]).captions.map((c) => c.text),
    ['外']
  );
  assert.equal(make([1, 0]).decision, undefined);
  assert.equal(make([0, 1]).decision?.line, 12);
});

test('incomplete branch data and a clock without playable clips are rejected', () => {
  const compileFork = (...tail: string[]) =>
    compile(
      [clip(choice, 2, 1), ...tail].join('\n'),
      [row(1, '左'), row(1, '右', '', 2)],
      new Map(),
      new Map()
    );
  assert.throws(() => compileFork('[branchgroup type=Choice groupLength=1]'), /选项结构/);
  assert.throws(() => compileFork(group, '[branch groupLength=2]', clip('message', 3, 1)), /分支长度/);
  assert.throws(() => compileFork(group, '[branch groupLength=1]', '[message]'), /分支时间/);
  assert.throws(() => compile(cast, [], new Map(), new Map())([]), /时间轴/);
});

test('mouth motion follows the named speaker, overlaps, seek position and missing cues', () => {
  const path = compile(
    [
      cast,
      clip(layout, 0),
      clip('voice voice=va actorId=a', 1, 2),
      clip('voice voice=vb actorId=b', 2, 2),
      clip('se se=missing', 3, 1),
    ].join('\n'),
    [],
    new Map(),
    new Map([
      ['va', '/a'],
      ['vb', '/b'],
    ])
  )([]);
  assert.deepEqual(
    path.frame(2.5).actors.map((a) => a.voice),
    [
      { url: '/a', offset: 1.5 },
      { url: '/b', offset: 0.5 },
    ]
  );
  assert.equal(path.frame(3).actors[0].voice, undefined);
  assert.deepEqual(path.frame(3).actors[0].voiceRelease, { url: '/a', offset: 2, duration: 2 });
  assert.equal(path.frame(3.2).actors[0].voiceRelease, undefined);
  assert.equal(path.frame(3).partial, true);
  assert.equal(path.frame(1.25).partial, undefined);
  assert.deepEqual(path.frame(1.25).actors[0].voice, { url: '/a', offset: 0.25 });
});

test('prop visibility and motion transitions follow the original clock after a rewind', () => {
  const path = compile(
    [
      cast.replace('hair=h1', 'hair=h1 others=phone'),
      clip(layout, 0),
      clip('actorrenderer id=a assets=phone', 0),
      clip('actormotion id=a motion=idle', 0, 2),
      clip('actorrenderer id=a', 1),
      clip('actormotion id=a motion=call transition=0.5', 2, 3),
    ].join('\n'),
    [],
    new Map(),
    new Map()
  )([]);
  const actor = path.frame(2.25).actors[0];
  assert.equal(actor.previous?.motion, 'idle');
  assert.equal(actor.previous.elapsed, 2.25);
  assert.ok(Math.abs(actor.previous.mix - 0.5) < 1e-7);
  assert.equal(actor.hideProp, false);
  assert.equal(path.frame(3).actors[0].previous, undefined);
  assert.equal(path.frame(0.5).actors[0].hideProp, true);
});

const expressionMotion = (key: string, rouge = 0) => ({
  face: { rate: 30, frames: [{ human: [], move: [], weights: { [key]: 1 }, rouge }] },
});

test('a new action replaces all older facial channels and a body-only action retains the last face', () => {
  const lines = [
    cast,
    clip(layout, 0),
    clip('actorfacialmotion id=a motion=smile', 0.5, 0.1),
    clip('actormotion id=a motion=phone transition=0.5', 1, 3),
    clip('actormotion id=a motion=bodyOnly', 2, 1),
    clip('message', 0, 4),
  ];
  const p = compile(lines.join('\n'), [row(6, 'A')], new Map(), new Map())([]);
  const get = (key: string) => (key === 'bodyOnly' ? {} : expressionMotion(key, key === 'phone' ? 1 : 0));
  const at = (t: number) => faceSample(p.frame(t).actors[0], t, get);
  assert.deepEqual(at(3)?.weights, { phone: 1 });
  assert.equal(at(0.2), undefined);
  assert.deepEqual(at(0.8)?.weights, { smile: 1 });
  const mid = at(1.11)!;
  assert.ok(Math.abs(mid.rouge! - 0.5) < 1e-7);
  assert.ok(Math.abs(mid.weights.phone - 0.5) < 1e-7 && Math.abs(mid.weights.smile - 0.5) < 1e-7);
  assert.deepEqual(at(1.23)?.weights, { phone: 1 });
  assert.deepEqual(at(1.11), mid);
});

test('coincident expression wins in either script order, with one incoming and one outgoing clip', () => {
  for (const reverse of [false, true]) {
    const pair = [
      clip('actorfacialmotion id=a motion=surprise', 1, 0.03),
      clip('actormotion id=a motion=wave transition=0.4', 1, 1),
    ];
    const path = compile(
      [
        cast,
        clip(layout, 0),
        clip('actormotion id=a motion=idle', 0, 1),
        ...(reverse ? pair.reverse() : pair),
        clip('actorfacialmotion id=a motion=grin transition=0', 2, 0.03),
      ].join('\n'),
      [],
      new Map(),
      new Map()
    )([]);
    const at = (t: number) => faceSample(path.frame(t).actors[0], t, expressionMotion)!;
    const mid = at(1.11);
    assert.equal(path.frame(1.11).actors[0].motion, 'wave');
    assert.ok(Math.abs(mid.weights.surprise - 0.5) < 1e-7 && Math.abs(mid.weights.idle - 0.5) < 1e-7);
    assert.equal(mid.weights.wave, undefined);
    assert.deepEqual(at(1.23).weights, { surprise: 1 });
    assert.deepEqual(at(2).weights, { grin: 1 });
    assert.deepEqual(at(1.11), mid);
  }
});

test('manual and HomeTalk expressions use their own clip without stacking the body expression', () => {
  const actor = {
    id: 'a',
    body: 'b1',
    face: 'f1',
    hair: 'h1',
    motion: 'wave',
    expression: 'smile',
    elapsed: 1,
  };
  assert.deepEqual(faceSample(actor, undefined, expressionMotion)?.weights, { smile: 1 });
  assert.deepEqual(faceSample({ ...actor, expression: undefined }, undefined, expressionMotion)?.weights, {
    wave: 1,
  });
});

test('original text, missing translations, and identical lines do not get a second caption', () => {
  for (const mode of ['bilingual', 'translation', 'original'] as const) {
    const line = subtitleLines('wide', mode, '原文', '  ');
    assert.equal(line.text, '原文');
    assert.equal(line.translated, false);
    assert.equal(line.original, '');
  }
  assert.equal(subtitleLines('wide', 'bilingual', '…', '…').original, '');
  assert.equal(subtitleLines('wide', 'original', '原文', '译文').text, '原文');
});

test('ordinary dialogue keeps a smaller source line and strips monologue parentheses only on wide screens', () => {
  const line = subtitleLines('wide', 'bilingual', '（独り言）', '（独白）');
  assert.deepEqual(
    [line.original, line.text, line.above, line.below, line.monologue],
    ['独り言', '独白', 100 * (24 / 56), 100, true]
  );
  assert.equal(subtitleLines('love', 'translation', '（独り言）', '（独白）').text, '（独白）');
});

test('long vertical bilingual lines balance their own breaks and retain punctuation', () => {
  const source = 'あ'.repeat(48);
  const translation = '字'.repeat(15) + '，' + '文'.repeat(14);
  const line = subtitleLines('love', 'bilingual', source, translation);
  assert.equal(line.text.replace(/\n/g, ''), translation);
  assert.equal(line.original.replace(/\n/g, ''), source);
  assert.equal(line.text.split('\n').length, 2);
  assert.equal(line.original.split('\n').length, 2);
  assert.ok(!line.text.includes('\n，'));
  assert.equal(line.above, 60);
  assert.equal(line.below, 100);
});

test('portrait annotations alternate line by line and keep authored breaks', () => {
  const source = '一行目\\n二行目\\n三行目';
  const target = '第一行译文\\n第二句\\n第三行';
  const result = subtitleLines('love', 'bilingual', source, target);
  assert.deepEqual(result.pairs, [
    { source: '一行目', text: '第一行译文' },
    { source: '二行目', text: '第二句' },
    { source: '三行目', text: '第三行' },
  ]);
  assert.equal(result.above / result.below, 0.6);
  const single = subtitleLines('choice', 'bilingual', '返事', '答复');
  assert.equal(single.below, 78);
});

test('more translated lines keep every source character without guessing extra labels', () => {
  const lines = subtitleLines('home', 'bilingual', '最初の文、最後の文', '第一句，\\n最后一句');
  assert.equal(lines.pairs.length, 2);
  assert.equal(lines.pairs.map((p) => p.source).join(''), '最初の文、最後の文');
  assert.equal(lines.pairs[1].text, '最后一句');
});

test('sampling interpolates between keys and loops at the endpoint without an extra frame', () => {
  const frames = [0, 1, 0].map((x) => ({ human: [x], move: [2 * x], weights: {} }));
  const clip = { rate: 4, frames };
  assert.equal(sample(clip, -1), frames[0]);
  assert.equal(sample(clip, 0.125)?.human[0], 0.5);
  assert.equal(sample(clip, 0.625)?.move[0], 0);
  assert.equal(sample(clip, 0.5, true), frames[0]);
  assert.equal(sample(clip, 0.625, true)?.move[0], 1);
  assert.equal(sample({ rate: 4, frames: [frames[0]] }, 12, true), frames[0]);
  assert.equal(sample(undefined, 1), undefined);
});

test('sampling respects quaternion signs, wrapped grip angles and sparse facial tracks', () => {
  const a: Sample = {
    human: Array(137).fill(0),
    move: [],
    weights: { smile: 0.8 },
    rouge: 0.2,
    hand: [0, 0, 0, 350, 10, 0],
  };
  a.human[6] = a.human[13] = 1;
  const b = {
    human: [...a.human],
    move: [],
    weights: { wink: 1 },
    rouge: 0.8,
    hand: [2, 0, 0, 10, 350, 60],
  };
  b.human[6] = -1;
  b.human[13] = 0;
  b.human[10] = 1;
  const mid = sample({ rate: 1, frames: [a, b] }, 0.5)!;
  assert.equal(mid.human[6], 1);
  assert.ok(Math.abs(mid.human[13] - Math.SQRT1_2) < 1e-6);
  assert.deepEqual(mid.hand, [1, 0, 0, 360, 0, 30]);
  assert.deepEqual(mid.weights, { smile: 0.4, wink: 0.5 });
  assert.equal(mid.rouge, 0.5);
  assert.equal(b.human[6], -1);
});

test('the prop mixer receives both sampled Euler curves before the action crossfade', () => {
  const prior = [-0.066, -0.014, 0, 0, 0, 0];
  const current = [-0.092, -0.017, 0.012, 1.098, 57.866, -180];
  const get = (name?: string) => ({
    body: {
      rate: 30,
      frames: [{ human: [], move: [], weights: {}, hand: name === 'call' ? current : prior }],
    },
  });
  const actor = { id: 'a', body: 'b', face: 'f', hair: 'h', motion: 'call' };
  const previous = { motion: 'rest', elapsed: 0.5, mix: 0.28 };
  const pose = bodySample({ ...actor, previous }, get, []);
  assert.deepEqual(pose?.grip, { current, prior, mix: 0.28 });
  assert.deepEqual(bodySample(actor, get, [])?.grip, { current, prior: undefined, mix: 1 });
  assert.equal(current[5], -180);
});

test('subframe keys evaluate the streamed cubic without changing mixer interpolation or the cached frames', () => {
  const frame = (v: number): Sample => {
    const human = Array(137).fill(0);
    human[6] = human[13] = 1;
    human[42] = v;
    return { human, move: [v, 0, 0], hand: [0, 0, 0, 0, v, 0], weights: {}, rouge: v };
  };
  const frames = [frame(0), frame(1)];
  // y(u) = u^3. The face has a nonzero tangent between two zero keys.
  const segments = [
    {
      human: [42, -1, -1, 10, 1, 0],
      move: [0, -1, -1],
      hand: [4, -1, -1],
      weights: [4000000000, 2, 0],
      rouge: [0, -1, -1],
    },
  ];
  const clip = { rate: 30, frames, segments };
  const result = sample(clip, 0.25 / 30)!;
  assert.equal(result.human[42], 1 / 64);
  assert.equal(result.move[0], 1 / 64);
  assert.equal(result.hand![4], 1 / 64);
  assert.equal(result.rouge, 1 / 64);
  assert.equal(result.weights['4000000000'], 0.375);
  assert.ok(Math.abs(Math.hypot(...result.human.slice(10, 14)) - 1) < 1e-7);
  assert.equal(sample({ rate: 30, frames }, 0.25 / 30)!.human[42], 0.25);
  assert.equal(sample(clip, 1 / 30), frames[1]);
  assert.equal(sample(clip, 1 / 30, true), frames[0]);
  assert.deepEqual(frames, [frame(0), frame(1)]);
});

test('preview steps are on the 30 Hz grid without rounding subframe cues or crossing a choice', () => {
  const duration = 9.3655105789;
  for (const frame of [0, 1, 126, 219, 465, 6945, 8250, 10560]) {
    const t = frame / previewRate;
    assert.equal(gridFrame(t), frame);
    assert.equal(stepTime(t, 1, 999), (frame + 1) / 30);
    assert.equal(stepTime(t, -1, 999), Math.max(0, (frame - 1) / 30));
  }
  assert.equal(stepTime(9.34, 1, duration), duration);
  assert.equal(stepTime(duration, -1, duration), 280 / 30);
  assert.equal(stepTime(9.349, -1, duration), 280 / 30);
  assert.equal(stepTime(6.2333333333, -1, duration), 186 / 30);
});

test('additive gestures leave hands, resting muscles and root motion in the base pose', () => {
  const key = (v: number): Sample => ({ human: Array(137).fill(v), weights: {}, move: [] });
  const base = key(0.25),
    neutral = key(1),
    peak = key(1);
  peak.human[0] = 4;
  peak.human[54] = 0.5;
  const overlay = { rate: 30, frames: [neutral, peak, neutral] };
  assert.deepEqual(additivePose(base, overlay, 0), base);
  const mid = additivePose(base, overlay, 1 / 30);
  assert.deepEqual(
    mid.human.map((v, i) => (v === base.human[i] ? null : i)).filter((v) => v !== null),
    [54]
  );
  assert.equal(mid.human[54], -0.25);
  assert.equal(additivePose(base, overlay, 1 / 30, 0.5).human[54], 0);
  assert.deepEqual(additivePose(base, overlay, 2 / 30), base);
});

test('ADV breathing is relative to each take and respects an explicit zero weight', () => {
  const key = (neck: number): Sample => {
    const human = Array(137).fill(0);
    human[54] = neck;
    human[97] = human[7] = neck;
    return { human, move: [], weights: {} };
  };
  const base = key(0.25);
  const clips = [
    { rate: 2, frames: [key(0), key(0.5), key(0)] },
    { rate: 2, frames: [key(0.5), key(0), key(0.5)] },
  ];
  assert.equal(idlePose(base, clips, 0, 0.5).human[54], 0.75);
  const second = idlePose(base, clips, 1, 0, 0.5);
  assert.equal(second.human[54], 0.25);
  assert.equal(second.human[7], 0.25);
  assert.equal(second.human[97], 0.25);
  assert.equal(idlePose(base, clips, 1, 0, 0), base);
  const path = compile(
    [cast, clip(layout, 0), clip('actormotion id=b motion=idle additiveWeight=0', 1, 2)].join('\n'),
    [],
    new Map(),
    new Map()
  )([]);
  assert.equal(path.frame(2).actors[1].idleWeight, 0);
});

test('additive playback composes body transforms in reference space and keeps the root and IK goals', () => {
  const sample = (q: number[]): Sample => {
    const human = Array(137).fill(0);
    human.splice(10, 4, ...q);
    return { human, move: [1, 2, 3], weights: {} };
  };
  const h = Math.SQRT1_2;
  const base = sample([0, 0, h, h]);
  const rest = sample([h, 0, 0, h]);
  const pose = sample([0.5, 0.5, 0.5, 0.5]);
  rest.human[8] = 1;
  pose.human[8] = 2;
  pose.human[2] = pose.human[15] = pose.human[66] = 0.4;
  const clip = { rate: 1, frames: [rest, pose, rest] };
  const full = additivePose(base, clip, 1);
  // Z90 * inverse(X90) maps the clip's +Y delta to -Z.
  const expected = [0, 0, -1, -0.5, 0.5, 0.5, 0.5];
  expected.forEach((v, i) => assert.ok(Math.abs(full.human[i + 7] - v) < 1e-6));
  assert.equal(full.human[2], 0);
  assert.equal(full.human[15], 0);
  assert.equal(full.human[66], 0.4);
  assert.deepEqual(full.move, [1, 2, 3]);
  const half = idlePose(base, [clip], 0, 1, 0.5);
  assert.equal(half.human[66], 0.2);
  assert.ok(Math.abs(half.human[9] + 0.5) < 1e-6);
  assert.ok(Math.abs(Math.hypot(...half.human.slice(10, 14)) - 1) < 1e-6);
  assert.deepEqual(base.human.slice(7, 14), [0, 0, 0, 0, 0, h, h]);
});

test('breathing starts on each action, survives seeks and fades separately from body and face', () => {
  const script = [
    cast,
    clip(layout, 0),
    clip('actormotion id=a motion=enter additiveWeight=0.5', 1, 1),
    clip('actormotion id=a motion=wave transition=0.4', 2, 1),
    clip('actormotion id=a motion=rest_lp transition=0.5 facialTransition=0.6 ease=Linear', 3, 2),
  ].join('\n');
  const build = () => compile(script, [], new Map(), new Map())([]);
  const path = build();
  const first = path.frame(1.5).actors[0];
  const a = path.frame(2.1).actors[0];
  assert.equal(a.previous?.idleSlot, first.idleSlot);
  assert.ok(a.idleSlot === 0 || a.idleSlot === 1);
  assert.ok(Math.abs(a.previous!.mix - (1 - Math.SQRT1_2) / 2) < 1e-7);
  assert.ok(Math.abs(a.idleWeight! - 0.25) < 1e-7);
  assert.ok(Math.abs(a.previous!.idleWeight! - 0.375) < 1e-7);
  const midFace = faceSample(a, 2.1, expressionMotion)!;
  assert.ok(Math.abs(midFace.weights.wave - (1 - Math.cos((Math.PI * 0.1) / 0.22)) / 2) < 1e-7);
  assert.deepEqual(faceSample(path.frame(2.23).actors[0], 2.23, expressionMotion)?.weights, { wave: 1 });
  assert.equal(path.frame(3.25).actors[0].previous!.mix, 0.5);
  const loop = path.frame(3.55).actors[0];
  assert.equal(loop.previous, undefined);
  assert.ok(faceSample(loop, 3.55, expressionMotion)!.weights.wave > 0);
  assert.equal(loop.idleSlot, undefined);
  assert.deepEqual(path.frame(2.1).actors[0], a);
  assert.deepEqual(build().frame(2.1).actors[0], a);

  const key = (v: number): Sample => ({ human: Array(137).fill(v), weights: {}, move: [] });
  const get = () => ({ body: { rate: 30, frames: [key(0)] } });
  const idle = { rate: 1, frames: [key(0), key(1), key(0)] };
  const clips = [idle, idle];
  const neck = bodySample(a, get, clips)!.human[54];
  assert.ok(Math.abs(neck - (0.9 * 0.375 + 0.1 * 0.25)) < 1e-7);
  assert.equal(bodySample(loop, get, clips)!.human[54], 0);
});

const faceTracks: FaceTracks = {
  targets: ['closed', 'open', 'smile'],
  talks: [
    {
      match: 'closed',
      value: 1,
      curves: [
        {
          hash: 'open',
          keys: [
            [0, 0, 0, 0],
            [1, 1, 0, 0],
          ],
        },
      ],
    },
    {
      match: 'closed',
      value: 0.8,
      curves: [
        {
          hash: 'closed',
          keys: [
            [0, 0.8, 0, 0],
            [1, 0, 0, 0],
          ],
        },
        {
          hash: 'smile',
          keys: [
            [0, 0, 0, 0],
            [1, 1, 0, 0],
          ],
        },
      ],
    },
  ],
  blink: {
    length: 0.25,
    hash: 'blink',
    keys: [
      [0, 0, 0, 0],
      [0.1, 1, 0, 0],
      [0.25, 0, 0, 0],
    ],
    limits: { squint: 0.3, blink: 0.05 },
  },
  additive: [
    [
      {
        bone: 'Head',
        x: [
          [0, 0, 0, 0],
          [2, 1, 0, 0],
        ],
        z: [
          [0, 0, 0, 0],
          [2, -1, 0, 0],
        ],
      },
    ],
  ],
};

test('facial curves use seconds, both Hermite tangents and authored blink limits', () => {
  assert.equal(
    curveAt(
      [
        [0, 0, 0, 2],
        [0.5, 1, -2, 0],
      ],
      0.25
    ),
    0.75
  );
  const halfOpen = { squint: 0.1, blink: 0 };
  applyBlink(halfOpen, 0.4, faceTracks);
  assert.equal(halfOpen.blink, 1);
  const squint = { squint: 0.4 };
  applyBlink(squint, 0.4, faceTracks);
  assert.deepEqual(squint, { squint: 0.4 });
  assert.deepEqual(speechGesture(faceTracks, 3, 0.5), [0, 0, 1, -1, 0.5]);
  assert.equal(speechGesture(faceTracks, 3, 0), undefined);
});

test('speech keys modify the current pose without changing unrelated weights', () => {
  const weights = { closed: 0.8, brow: 0.7, eye: 0.3 };
  applySpeech(weights, 1.5, 1, faceTracks);
  assert.deepEqual(weights, { closed: 0.4, smile: 0.5, brow: 0.7, eye: 0.3 });
  const neutral = { closed: 1 };
  applySpeech(neutral, 0.5, 0, faceTracks);
  assert.deepEqual(neutral, { closed: 1 });
  applySpeech(neutral, 0.5, 0.5, faceTracks);
  assert.deepEqual(neutral, { closed: 0.5, open: 0.125 });
});

test('mouth rules compare normalized target vectors and fade every mouth shape independently', () => {
  const match = {
    ...faceTracks,
    talks: [
      { match: 'open', value: 1, curves: [] },
      { match: 'closed', value: 0.6, curves: [] },
    ],
  };
  assert.equal(speechRule({ closed: 0.45, open: 0.51 }, match), 1);
  assert.equal(speechRule({}, match), 0);
  const weights = { closed: 0.8, smile: 0.2, open: 0.1, eyes: 0.7 };
  const ticks = [
    { time: 0, active: true, weight: 1 },
    { time: 0.1, active: false, weight: 0.5 },
  ];
  applySpeech(weights, 0.5, 0.5, faceTracks, ticks, () => ({ closed: 1 }));
  assert.deepEqual(weights, { closed: 0.5, smile: 0.225, open: 0.175, eyes: 0.7 });
  const release = { closed: 1, open: 0 };
  applySpeech(release, 0.5, 0.5, faceTracks, ticks, () => ({ closed: 1 }));
  assert.equal(release.open, 0.125);
  const saturated = speechTicks(new Float32Array(64).fill(1), 0.5);
  assert.ok(saturated.every((t) => t.active));
  assert.ok(speechTicks(new Float32Array(64), 0.5).every((t) => !t.active));
});

test('mouth release does not extend the sound, restart on seek or survive actor replacement', () => {
  const plan = compile(
    [
      cast,
      clip(layout, 0),
      clip('voice voice=va actorId=a channel=1', 1, 1),
      clip('voice voice=vb actorId=a channel=2', 2.1, 1),
      clip('actorupdategroup updates=[actorupdate id=a body=b3 face=f3 hair=h3]', 3.15),
      clip('actormotion id=a motion=pose additiveWeight=0', 0, 4),
    ].join('\n'),
    [],
    new Map(),
    new Map([
      ['va', '/a'],
      ['vb', '/b'],
    ])
  )([]);
  const actor = (t: number) => plan.frame(t).actors[0];
  assert.deepEqual(
    plan.sounds.map(({ start, end }) => [start, end]),
    [
      [1, 2],
      [2.1, 3.1],
    ]
  );
  const paused = actor(2.05);
  assert.equal(paused.voice, undefined);
  assert.equal(paused.voiceRelease?.url, '/a');
  assert.equal(paused.gesture?.weight, 0);
  assert.equal(actor(2.1).voice?.url, '/b');
  assert.equal(actor(2.1).voiceRelease, undefined);
  assert.equal(actor(3.125).voiceRelease?.url, '/b');
  assert.equal(actor(3.15).voiceRelease, undefined);
  assert.deepEqual(actor(2.05), paused);
  assert.equal(actor(1.95).voiceRelease, undefined);
});

test('a voice keeps its selected head gesture and fades independently from the mouth', () => {
  const plan = compile(
    [
      cast,
      clip(layout, 0),
      clip('actormotion id=a motion=pose additiveWeight=0.6', 0, 5),
      clip('voice voice=va actorId=a channel=1', 1, 2.5),
      clip('voice voice=vb actorId=b channel=1', 3.65, 1),
    ].join('\n'),
    [],
    new Map(),
    new Map([
      ['va', '/a'],
      ['vb', '/b'],
    ])
  )([]);
  const actor = (t: number) => plan.frame(t).actors[0];
  assert.equal(actor(1).gesture, undefined);
  assert.ok(Math.abs(actor(1.05).gesture!.weight - 0.25) < 1e-7);
  assert.equal(actor(3.3).gesture!.take, actor(1.1).gesture!.take);
  assert.equal(actor(3.3).gesture!.weight, 0.6);
  assert.equal(actor(3.6).voice, undefined);
  assert.equal(actor(3.6).voiceRelease?.url, '/a');
  assert.ok(Math.abs(actor(3.6).gesture!.weight - 0.5) < 1e-7);
  assert.equal(actor(3.68).gesture, undefined);
  assert.equal(actor(3.68).voiceRelease, undefined);
  const takes = { ...faceTracks, additive: [...faceTracks.additive, []] };
  assert.deepEqual(speechGesture(takes, 1, 1, 0), speechGesture(takes, 3, 1, 0));
  assert.deepEqual(speechGesture(takes, 3, 1, 1), [0, 0, 0, 0, 1]);
});

test('the player reads 16 unnormalised spectral bins from a trailing 257-sample window', () => {
  const pcm = new Float32Array(1600);
  // The DC peak powers of these windows are 0.31533 and 0.39909.
  pcm.fill(0.008);
  assert.equal(mouthTrack(pcm, 48000)[1], 0);
  pcm[799] = 1; // the last sample is outside the 256-point transform
  assert.equal(mouthTrack(pcm, 48000)[1], 0);
  pcm.fill(0.009);
  assert.ok(Math.abs(mouthTrack(pcm, 48000)[1] - 1 / 12) < 1e-6);
  const tone = (bin: number) => {
    for (let i = 0; i < pcm.length; i++) pcm[i] = 0.1 * Math.sin((2 * Math.PI * bin * i) / 256);
    return mouthTrack(pcm, 48000)[1];
  };
  assert.ok(tone(15) > 0);
  assert.equal(tone(19), 0);
});

test('speech activity attacks and releases at 60 Hz, with a quiet start and silence after a consonant', () => {
  const hz = 24000;
  const pcm = new Float32Array(hz);
  for (let i = 0; i < hz / 2; i++) pcm[i] = 0.3 * Math.sin((2 * Math.PI * 600 * i) / hz);
  const track = mouthTrack(pcm, hz);
  assert.equal(track.length, 60);
  assert.equal(track[0], 0);
  assert.ok(track[6] > 0 && track[6] < 1);
  assert.equal(track[22], 1);
  assert.ok(track[37] < track[31]);
  assert.equal(track[55], 0);
  assert.deepEqual(mouthTrack(new Float32Array(800), hz), new Float32Array(2));
});

test('recorded speech uses the cue clock and the elapsed time between observations', () => {
  const hz = 48000;
  const samples = new Float32Array(hz);
  samples.fill(0.009, hz / 10 - 257, hz / 10);
  const track = mouthTrack(samples, hz);
  const voice = { track, samples, hz };
  assert.ok(Math.abs(recordedMouth(voice, 0.1, 3.1, [2.95]) - 0.5) < 1e-6);
  assert.ok(Math.abs(recordedMouth(voice, 0.15, 3.15, [3.1, 2.95]) - 0.25) < 1e-6);
  assert.equal(recordedMouth(voice, 0.1, 3.1, []), track[6]);
  assert.equal(recordedMouth(voice, 0, 3, [2.95]), 0);
  assert.equal(recordedMouth(voice, 0.5, 3.5, [3.1, 2.95]), 0);
});

test('StopTalk releases the remaining mouth gate and rule weight at five units per second', () => {
  const hz = 48000;
  const samples = new Float32Array(hz).fill(0.02);
  const voice = { samples, hz, track: mouthTrack(samples, hz) };
  for (const ticks of [[], [4.05, 4]]) {
    const history: SpeechTick[] = [];
    const gate = recordedMouth(voice, 1.1, 4.1, ticks, history);
    assert.ok(Math.abs(gate - 0.5) < 1e-6);
    assert.equal(history[history.length - 1].active, false);
    const weights = { closed: 1, open: 0 };
    applySpeech(weights, 0.5, gate, faceTracks, history, () => ({ closed: 1 }));
    assert.ok(Math.abs(weights.open - 0.125) < 1e-6);
    assert.equal(recordedMouth(voice, 1.2, 4.2, ticks), 0);
  }
  // An early script cut detaches the source even if the file is still loud.
  assert.ok(Math.abs(recordedMouth(voice, 0.6, 3.6, [3.55, 3.5], [], 0.5) - 0.5) < 1e-6);
  assert.ok(Math.abs(recordedMouth(voice, 0.15, 3.15, [], [], 0.1) - 0.25) < 1e-6);
  assert.equal(recordedMouth(voice, 0.25, 3.25, [], [], 0.1), 0);
  assert.equal(recordedMouth(voice, 0.6, 3.6, []), 1);
});

test('recording timing preserves the selected instant and respects discontinuous coverage', () => {
  const windows = [{ start: 1, end: 2, ticks: [0.25, 0.6, 1, 1.2, 1.6] }];
  const input = { chapter: 'a', windows };
  assert.throws(() => readTiming(input, 'b'));
  const valid = readTiming(input, 'a');
  assert.equal(precedingTicks(0.8, valid), undefined);
  assert.equal(precedingTicks(2, valid), undefined);
  const ticks = precedingTicks(1.21, valid)!;
  assert.deepEqual(
    ticks.map((t) => Math.round(t * 100)),
    [101, 61, 26]
  );
  assert.equal(precedingTicks(1.5, valid)?.length, 4);
  for (const bad of [[1, 1], [1, 0.8], [-1, 1], [1, Infinity], ['1', 2], [], [2.2, 2.4]]) {
    assert.throws(() => readTiming({ chapter: 'a', windows: [{ ...windows[0], ticks: bad }] }, 'a'));
  }
  assert.throws(() => readTiming({ chapter: 'a', windows: [...windows, ...windows] }, 'a'));
  const path = compile(
    [cast, clip(layout, 0), clip('actormotion id=a motion=first', 0, 2)].join('\n'),
    [],
    new Map(),
    new Map()
  )([]);
  const current = { ...path.frame(1.21), sampleAt: path.frame, recordedTicks: ticks };
  const before = motionHistory(current, NaN)!(current.actors[0], (a) => a.elapsed);
  assert.deepEqual(before, ticks.slice().reverse());
});

test('intermediate rig evaluations do not move frame selection or supply voice samples', () => {
  const source = {
    video: 1,
    first: 10,
    frameIds: [10, 12, 13],
    pts: [1, 1.5, 2],
    speech: { a: { weights: [0, 1, 0], active: [false, true, false] } },
  };
  const window = { start: 1, end: 3, ticks: [1, 1.5, 2], source };
  const importTicks = (extraPoseTicks: number[]) =>
    readTiming({ chapter: 'c', windows: [{ ...window, extraPoseTicks }] }, 'c');
  const windows = importTicks([1.25, 1.75]);
  assert.deepEqual(recordingFrames(windows, 3), recordingFrames([window], 3));
  assert.deepEqual(recordedSpeech(windows[0], 2), recordedSpeech(window, 2));
  assert.equal(recordedSpeech(windows[0], 1.25), undefined);
  assert.deepEqual(precedingTicks(2, windows), [1.5, 1]);
  assert.deepEqual(precedingTicks(2, windows, true), [1.75, 1.5, 1.25, 1]);
  assert.deepEqual(precedingTicks(1.75, windows, true), [1.5, 1.25]);
  assert.deepEqual(precedingTicks(1, windows, true), []);
  for (const bad of [[1.5], [0.99], [2.1], [NaN], [1.25, 1.25], [1.75, 1.25]])
    assert.throws(() => importTicks(bad));
});

test('a later cut reuses known simulation ticks and bridges only the gap before its first visible frame', () => {
  const first = { start: 1, end: 2, ticks: [0.9, 1.2, 1.8], source: { video: 1, first: 10, pts: [6, 6.6] } };
  const second = {
    start: 3,
    end: 4,
    ticks: [1, 1.3, 2, 2.25, 3, 3.5],
    source: { video: 1, first: 13, pts: [8, 8.5] },
  };
  const input = [first, second];
  const joined = readTiming({ chapter: 'c', windows: input }, 'c');
  assert.deepEqual(joined[1].ticks, [0.9, 1.2, 1.8, 2.1, 3, 3.5]);
  assert.deepEqual(recordingFrames(joined, 4), recordingFrames(input, 4));
  assert.deepEqual(readTiming({ chapter: 'c', windows: joined }, 'c'), joined);
  assert.equal(second.ticks[0], 1);
});

test('a recording restores body and voice takes by source line, including crossfade history', () => {
  const script = [
    cast,
    clip(layout, 0),
    clip('actormotion id=a motion=enter', 0, 1),
    clip('actormotion id=a motion=turn transition=0.4', 1, 1),
    clip('voice actorId=a voice=one', 1, 1),
    clip('actormotion id=a motion=hold_lp', 2, 1),
  ].join('\n');
  const build = compile(script, [], new Map(), new Map([['one', '/one']]));
  const base = build([]);
  const scene = (n: number, video: number, takes: unknown) => ({
    start: n,
    end: n + 1,
    ticks: [n, n + 0.1],
    source: { video, first: n * 2, pts: [n, n + 0.1], takes },
  });
  const windows = [scene(0, 1, { 3: 0 }), scene(1, 1, { 4: 1, 5: 0 }), scene(2, 2, { 4: 0, 5: 1 })];
  const read = (list: unknown[]) => readTiming({ chapter: 'c', windows: list }, 'c', base.takeLines);
  const sample = read(windows);
  const actor = (i: number) => build([], sample[i].source?.takes).frame(1.2).actors[0];
  assert.equal(actor(1).previous?.idleSlot, 0);
  assert.equal(actor(1).idleSlot, 1);
  assert.equal(actor(1).gesture?.take, 0);
  assert.equal(actor(2).idleSlot, 0);
  assert.equal(actor(2).gesture?.take, 1);
  assert.equal(sample[0].source?.takes, sample[1].source?.takes);
  assert.deepEqual(build([]).frame(1.2), base.frame(1.2));
  for (const bad of [null, [], { 3: 1 }, { 1: 0 }, { 6: 0 }, { 4: 2 }, { 4: '1' }, { '04': 1 }]) {
    assert.throws(() => read([windows[0], scene(1, 1, bad)]));
  }
});

test('source frames seek to their own presentation times across gaps and recordings', () => {
  const source = { video: 1, first: 65, pts: [7.01, 7.025, 7.08] };
  const window = { start: 1, end: 2, ticks: [0.9, 1.012, 1.027, 1.082], source };
  const other = { ...window, start: 3, end: 4, ticks: [2.9, 3, 3.2, 3.4], source: { ...source, video: 4 } };
  const windows = readTiming({ chapter: 'a', windows: [window, other] }, 'a');
  const frames = recordingFrames(windows, 3.1);
  assert.equal(frames.length, 4);
  assert.deepEqual(frames[0], { time: 1.012, video: 1, index: 65, pts: 7.01 });
  assert.deepEqual(frames[3], { time: 3, video: 4, index: 65, pts: 7.01 });
  assert.equal(gridFrame(frames[0].time), gridFrame(frames[1].time));
  assert.equal(recordingCursor(frames, 0.95).previous, undefined);
  assert.equal(recordingCursor(frames, 1.027).current, frames[1]);
  assert.equal(recordingCursor(frames, 1.027).next, frames[2]);
  assert.equal(recordingCursor(frames, 1.027).previous, frames[0]);
  assert.equal(recordingCursor(frames, 2).next, frames[3]);
  assert.equal(recordingCursor(frames, 2).current, undefined);
  assert.equal(recordingCursor(frames, 3).next, undefined);
  assert.deepEqual(recordingFrames([{ ...window, source: undefined }], 4), []);
  for (const bad of [
    { first: -1 },
    { first: 1.5 },
    { video: '1' },
    { pts: [1, 2] },
    { pts: [1, 0, 3] },
    { pts: [1, 1, 1] },
    { pts: [1, 2, Infinity] },
  ]) {
    assert.throws(() =>
      readTiming({ chapter: 'a', windows: [{ ...window, source: { ...source, ...bad } }] }, 'a')
    );
  }
  assert.throws(() => readTiming({ chapter: 'a', windows: [window, { ...other, source }] }, 'a'));
});

test('Unity display frames retain their IDs across repeated instants without advancing motion', () => {
  const source = { video: 1, first: 108, frameIds: [108, 110, 113], pts: [7, 7.03, 7.09] };
  const window = { start: 2, end: 3, ticks: [1.8, 2, 2.1, 2.2], source };
  const read = (patch: object) =>
    readTiming({ chapter: 'a', windows: [{ ...window, source: { ...source, ...patch } }] }, 'a');
  const valid = read({});
  const frames = recordingFrames(valid, 2.2);
  assert.deepEqual(
    frames.map((f) => f.index),
    [108, 110, 113]
  );
  assert.equal(recordingCursor(frames, 2.1).next?.index, 113);
  assert.deepEqual(precedingTicks(2.2, valid), [2.1, 2, 1.8]);
  for (const frameIds of [null, [], [108, 110], [107, 110, 111], [108, 108, 113], [108, 109.5, 113]]) {
    assert.throws(() => read({ frameIds }));
  }
  const more = { start: 3, end: 4, ticks: [3, 3.1], source: { video: 1, first: 113, pts: [8, 9] } };
  assert.throws(() => readTiming({ chapter: 'a', windows: [window, more] }, 'a'));
});

test('captured speech samples apply only to the specified actor at an exact instant', () => {
  const track = { weights: [0, 0.25, 1], active: [false, true, false] };
  const read = (speech: unknown, subtitles?: unknown) =>
    readTiming(
      {
        chapter: 'a',
        windows: [
          {
            start: 1,
            end: 2,
            ticks: [0.9, 1.1, 1.2, 1.4],
            source: { first: 0, video: 1, pts: [0, 1, 2], speech, subtitles },
          },
        ],
      },
      'a'
    )[0];
  const win = read({ ktn: track }, { player: '牧野', spacing: 16 });
  assert.deepEqual(recordedSpeech(win, 1.2)?.get('ktn'), [
    { time: 1.1, weight: 0, active: false },
    { time: 1.2, weight: 0.25, active: true },
  ]);
  assert.equal(recordedSpeech(win, 1.2)?.get('suz'), undefined);
  assert.equal(recordedSpeech(win, 0.9), undefined);
  assert.equal(recordedSpeech(win, 1.21), undefined);
  assert.equal(recordedSpeech(read(undefined), 1.2), undefined);
  for (const speech of [
    [],
    null,
    { ktn: null },
    { ktn: { ...track, weights: [0, 1] } },
    { ktn: { ...track, active: [1, 1, 1] } },
    { ktn: { ...track, weights: [0, 0, 1.1] } },
  ]) {
    assert.throws(() => read(speech));
  }
  for (const subtitles of [null, [], { spacing: -1 }, { spacing: '6' }, { player: 7 }, { player: 'a\nb' }]) {
    assert.throws(() => read({}, subtitles));
  }
  assert.equal(subtitleLines('wide', 'translation', '名前', '{user}', '$&').text, '$&');
});

test('swing ticks cross a transition at 60 Hz, sharing old and current layer sampling', () => {
  const path = compile(
    [
      cast,
      clip(layout, 0),
      clip('actormotion id=a motion=enter', 0, 2),
      clip('actormotion id=a motion=idle transition=0.2', 1, 1),
      clip('actorupdategroup updates=[actorupdate id=a body=b3 face=f3 hair=h3]', 1.2),
      clip('actormotion id=a motion=enter', 1.2, 1),
    ].join('\n'),
    [],
    new Map(),
    new Map()
  )([]);
  const frame = (t: number) => ({ ...path.frame(t), sampleAt: path.frame });
  const at = frame(1.1);
  const get = (name?: string) =>
    name
      ? {
          body: {
            rate: 30,
            frames: [{ human: Array(137).fill(name === 'enter' ? 0 : 2), move: [], weights: {} }],
          },
        }
      : undefined;
  const history = motionHistory(at, NaN)!(at.actors[0], (a) => bodySample(a, get, [])?.human[42])!;
  assert.equal(history.length, 66);
  assert.equal(history[0], 0);
  assert.equal(history[60], 0);
  assert.ok(Math.abs(history[61] - (1 - Math.cos(Math.PI / 12))) < 1e-6);
  assert.ok(Math.abs(history[65] - (1 - Math.cos((5 * Math.PI) / 12))) < 1e-6);
  const step = motionHistory(at, 1 + 2 / 30)!(at.actors[0], (_, f) => f.time)!;
  assert.deepEqual(step, [65 / 60]);
  const times = (gap: number) => motionHistory(at, 1.1 - gap)?.(at.actors[0], (_, f) => f.time);
  assert.deepEqual(times(1 / 24), [64 / 60, 65 / 60]);
  assert.deepEqual(times(1 / 30 + 0.0000005), [65 / 60]);
  assert.equal(times(1 / 60 + 0.0000005), undefined);
  assert.equal(motionHistory(at, 1.1), undefined);
  assert.equal(motionHistory(frame(0.01), 9), undefined);
  const next = frame(1.25);
  assert.deepEqual(
    motionHistory(next, 2)!(next.actors[0], (_, f) => f.time),
    [72 / 60, 73 / 60, 74 / 60]
  );
  assert.deepEqual(
    motionHistory(at, 2)!(at.actors[0], (a) => a.previous?.motion),
    Array(6).fill('enter')
  );
});

test('scripted gaze follows the authored ADV look curve and seeks in both directions', () => {
  const target = {
    type: 0,
    azimuth: 35,
    elevation: 0,
    weight: 1,
    bodyWeight: 0.1,
    headWeight: 0.6,
    eyesWeight: 0.3,
  };
  const path = compile(
    [
      cast,
      clip(layout, 0),
      clip('actorlooktargettween id=a to=' + field(target), 1, 2),
      clip('actorlooktarget id=a', 4),
      clip('message', 0, 5),
    ].join('\n'),
    [],
    new Map(),
    new Map()
  )([]);
  const gaze = (time: number) => path.frame(time).actors[0].look;
  assert.equal(gaze(0.5), undefined);
  assert.equal(gaze(1)?.weight, 0);
  assert.ok(Math.abs(gaze(1 + 2 * 0.38624468)!.weight - 0.7640087) < 1e-7);
  const tween = gaze(1 + 2 * 0.38624468)!;
  assert.ok(Math.abs(tween.eyesWeight * tween.weight - 0.3 * (1 - Math.sqrt(1 - 0.7640087 ** 2))) < 1e-7);
  assert.deepEqual(gaze(3), { ...target, sampleTime: 3 });
  assert.equal(gaze(4.5), undefined);
  assert.deepEqual(gaze(3.5), { ...target, sampleTime: 3 });
});

test('look targets retain both endpoints at equal weight and sample the fixed clip at its start', () => {
  const a = {
    type: 0,
    azimuth: 60,
    elevation: 20,
    weight: 1,
    eyesWeight: 0.3,
    headWeight: 0.6,
    bodyWeight: 0.1,
  };
  const b = { ...a, type: 1, azimuth: 0, elevation: 0, eyesWeight: 0.5 };
  const path = compile(
    [
      cast,
      clip(layout, 0),
      clip('actorlooktargettween id=a from=' + field(a) + ' to=' + field(b), 1, 2),
      clip('actorlooktarget id=a target=' + field(b), 4),
    ].join('\n'),
    [],
    new Map(),
    new Map()
  )([]);
  const look = (t: number) => path.frame(t).actors[0].look!;
  assert.equal(look(1.5).type, 1);
  assert.equal(look(1.5).eyesWeight, 0.5);
  assert.deepEqual(look(1.5).previous, a);
  assert.equal(look(1.5).sampleTime, 1.5);
  assert.equal(look(3.5).sampleTime, 3);
  assert.equal(look(3.5).mix, 1);
  assert.deepEqual(look(5), { ...b, sampleTime: 4 });
});

test('a body cut resets swing history for one actor while speech continues', () => {
  const path = compile(
    [
      cast,
      clip(layout, 0),
      clip('actormotion id=a motion=enter', 0, 1),
      clip('actormotion id=b motion=enter', 0, 2),
      clip('voice actorId=a voice=one', 0.5, 2),
      clip('actormotion id=a motion=enter transition=0', 1, 1),
      clip('actorfacialmotion id=a motion=smile transition=0', 1.125, 1),
      clip('actormotion id=b motion=turn transition=0.5', 1.125, 1),
      clip('actormotion id=a motion=turn transition=0.5', 1.5, 1),
      clip('actormotion id=a motion=hold_lp', 2, 1),
    ].join('\n'),
    [],
    new Map(),
    new Map([['one', '/one']])
  )([]);
  const frame = { ...path.frame(1.25), sampleAt: path.frame, recordedTicks: [1.125, 1, 0.875] };
  const [a, b] = frame.actors;
  assert.equal(a.swingStart, 1);
  assert.equal(b.swingStart, 0);
  assert.equal(a.rigStart, undefined);
  assert.deepEqual(a.voice, { url: '/one', offset: 0.75 });
  assert.equal(a.gesture?.offset, 0.75);
  const history = motionHistory(frame, NaN)!;
  assert.deepEqual(
    history(a, (_, f) => f.time),
    [1, 1.125]
  );
  assert.deepEqual(
    history(b, (_, f) => f.time),
    [0.875, 1, 1.125]
  );
  assert.equal(path.frame(1.75).actors[0].swingStart, 1);
  assert.equal(path.frame(2).actors[0].swingStart, 2);
  assert.equal(path.frame(0.875).actors[0].swingStart, 0);
});

test('sweat keys persist through costume swaps and clear on explicit zero or seeking back', () => {
  const script = [
    cast,
    clip(layout, 0),
    '[actorsweat id=b weight=0.3]',
    clip('actorsweat id=a', 1),
    clip('actorupdategroup updates=[actorupdate id=a body=b3 face=f3 hair=h3]', 2),
    clip('actorsweat id=a weight=0', 3),
  ].join('\n');
  const plan = compile(script, [], new Map(), new Map())([]);
  const weights = (time: number) => plan.frame(time).actors.map((actor) => actor.sweat ?? 0);
  assert.deepEqual(weights(1), [1, 0.3]);
  assert.deepEqual(weights(2.5), [1, 0.3]);
  assert.deepEqual(weights(3), [0, 0.3]);
  assert.deepEqual(weights(0.5), [0, 0.3]);
});

test('sweat tweens default to zero through one and hold until another key', () => {
  const script = [
    cast,
    clip(layout, 0),
    clip('actorsweattween id=a', 1, 2),
    clip('actorsweattween id=a fromWeight=0.8 toWeight=0', 4, 2),
    clip('actorsweat id=a weight=0.5', 7),
  ].join('\n');
  const plan = compile(script, [], new Map(), new Map())([]);
  const weight = (time: number) => plan.frame(time).actors[0].sweat;
  assert.equal(weight(1), 0);
  assert.equal(weight(1.5), 0.25);
  assert.equal(weight(3.5), 1);
  assert.equal(weight(5), 0.4);
  assert.equal(weight(6), 0);
  assert.equal(weight(7), 0.5);
  assert.equal(weight(2.5), 0.75);
});

test('a constant Unity tangent holds until the next key, including during audio fades', () => {
  const keys: Parameters<typeof curveAt>[0] = [
    [0, 1, 0, 0],
    [5, 0, 0, Infinity],
    [7, 1, 0, 0],
    [9, 0, 0, 0],
  ];
  assert.equal(curveAt(keys, 5), 0);
  assert.equal(curveAt(keys, 5.15), 0);
  assert.equal(curveAt(keys, 6.999), 0);
  assert.equal(curveAt(keys, 7), 1);
  assert.equal(curveAt(keys, 8), 0.5);
  for (let frame = 0; frame <= 540; frame++) assert.ok(Number.isFinite(curveAt(keys, frame / 60)));
});

test('live room, same-time mirrored capture, then return to direct perspective', () => {
  const room = 'env_adv_3d_office-00-000-noon';
  const bg = { position: { x: 0, y: 0 }, scale: { x: -2, y: 2 }, angle: 0 };
  const script = [
    '[backgroundgroup backgrounds=[background id=office src=' + room + ']]',
    clip('camerasetting setting=' + field(camera(2)), 0),
    clip('backgroundcapturelayout id=shot setting=' + field(bg), 2),
    clip(
      'backgroundlayoutgroup layouts=[backgroundlayout id=office] captures=[backgroundcapture id=shot setting=' +
        field(camera(8)) +
        ']',
      2
    ),
    clip('backgroundsetting id=office', 2),
    clip('backgroundcapturelayout id=shot show=false', 3),
    clip('message', 0, 5),
  ].join('\n');
  const { frame } = compile(script, [], new Map(), new Map())([]);
  assert.deepEqual(sceneCamera(frame(1)), { environment: room, direct: true, capture: undefined });
  assert.deepEqual(sceneCamera(frame(2)).capture, camera(8));
  assert.equal(frame(2.5).layout?.scale.x, -2);
  assert.equal(sceneCamera(frame(3)).direct, true);
  assert.deepEqual(frame(1).camera, camera(2));
});

test('prop animation starts independently of layout and continues through a hidden interval', () => {
  const { frame } = compile(
    [
      '[propgroup props=[prop id=mascot prop=mdl_oth_test]]',
      clip('propmotion id=mascot motion=dance', 1, 2),
      clip('proplayoutgroup layouts=[proplayout id=mascot transform=' + field(pose(4)) + ']', 5),
      clip('proplayoutgroup', 6),
      clip('proplayoutgroup layouts=[proplayout id=mascot]', 7),
      clip('message', 0, 10),
    ].join('\n'),
    [],
    new Map(),
    new Map()
  )([]);
  assert.equal(frame(6.5).props?.length, 0);
  assert.equal(frame(8).props?.[0].action?.elapsed, 7);
  assert.deepEqual(frame(8).props?.[0].transform, pose(4));
  assert.equal(frame(5).props?.[0].action?.elapsed, 4);
});

test('motion offsets and speeds affect sampling without speeding up transition weights', () => {
  const timing = field({ _startTime: 1, _duration: 3, _clipIn: 0.25, _timeScale: 1.5 });
  const { frame, sounds } = compile(
    [
      cast,
      clip(layout, 0),
      clip('actormotion id=a motion=one', 0, 1),
      `[actormotion id=a motion=two transition=1 clip=${timing}]`,
      `[actorfacialmotion id=a motion=expression transition=0 clip=${timing}]`,
      `[se se=tone clip=${timing}]`,
    ].join('\n'),
    [],
    new Map(),
    new Map([['tone', 'audio']])
  )([]);
  const actor = frame(1.5).actors[0];
  assert.equal(actor.elapsed, 1);
  assert.ok(Math.abs(actor.previous!.mix - 0.5) < 1e-6);
  assert.equal(soundPosition(sounds[0], 1.5), 1);
  const face = { rate: 1, frames: [0, 1, 2].map((rouge) => ({ human: [], move: [], weights: {}, rouge })) };
  assert.equal(faceSample(actor, 1.5, () => ({ face }))?.rouge, 1);
  assert.equal(faceSample(frame(1).actors[0], 1, () => ({ face }))?.rouge, 0.25);
});

test('wind crossfades once during overlap and decays to calm on a trailing ease', () => {
  const { frame } = compile(
    [
      `[wind setting=${field({ windAngle: 10, wavePower: 5 })} clip=${field({ _startTime: 0, _duration: 3, _blendOutDuration: 1 })}]`,
      `[wind setting=${field({ windAngle: 0, wavePower: 0.5 })} clip=${field({ _startTime: 2, _duration: 3, _blendInDuration: 1, _easeOutDuration: 1 })}]`,
    ].join('\n'),
    [],
    new Map(),
    new Map()
  )([]);
  assert.equal(frame(4.5).wind?.wavePower, 0.25);
  assert.equal(frame(2.5).wind?.windAngle, 5);
  assert.equal(frame(2.5).wind?.wavePower, 2.75);
  assert.equal(frame(1.5).wind?.wavePower, 5);
});

test('only marked love-story cuts rescale the backdrop shift for tall displays', () => {
  const setting = field({ position: { x: -8930, y: 7000 }, scale: { x: 6, y: 6 }, angle: 0 });
  const { frame } = compile(
    [
      '[backgroundgroup backgrounds=[background id=office src=env_adv_2d_companyoffice-00-noon]]',
      clip('backgroundsetting id=office setting=' + setting + ' useCorrection=true', 0),
      clip('backgroundsetting id=office setting=' + setting, 2),
      clip('message', 0, 5),
    ].join('\n'),
    [],
    new Map(),
    new Map()
  )([]);
  const original = frame(1);
  const tall = displaySize('test', true);
  const adapted = sceneLayout(original, tall)!;
  assert.equal(adapted.position.x, -8930 * ((2992 * 9) / (1344 * 16)));
  assert.equal(adapted.position.y, 7000 * ((2992 * 9) / (1344 * 16)));
  assert.equal(adapted.scale.x, 6);
  assert.equal(sceneLayout(original, displaySize(1080, true))?.position.x, -8930);
  assert.equal(sceneLayout(frame(3), tall)?.position.x, -8930);
});

test('a nod can fade in on top of a body action and release independently', () => {
  const { frame } = compile(
    [
      cast,
      clip(layout, 0),
      clip('actormotion id=a motion=idle', 0, 4),
      clip('actoradditivemotion id=a motion=nod transition=0.5', 1, 2),
    ].join('\n'),
    [],
    new Map(),
    new Map()
  )([]);
  assert.equal(frame(3).actors[0].additive, undefined);
  assert.equal(frame(1).actors[0].additive?.weight, 0);
  assert.ok(Math.abs(frame(1.25).actors[0].additive!.weight! - 0.5) < 1e-6);
  assert.equal(frame(1.25).actors[0].elapsed, 1.25);
});

test('corner graphics retain their own anchors and end independently of the flare track', () => {
  const layout = { position: { x: 320, y: -160 }, scale: { x: 1.35, y: 1.35 }, angle: 0 };
  const { frame } = compile(
    [
      clip('foreground src=fgd_banner transform=' + field(layout), 0, 5),
      clip('proflare flare=eff_test track=2 from=' + field({ color: { a: 1 } }), 1, 2),
      clip('message', 0, 6),
    ].join('\n'),
    [], new Map(), new Map(), [], '', { eff_test: { Elements: [] } },
    { fgd_banner: { position: { x: -715, y: 455 }, scale: { x: .216, y: .087 } } }
  )([]);
  const banner = frame(1).pictures![0].layout!;
  assert.ok(Math.abs(banner.position.x + 645.25) < 1e-5);
  assert.ok(Math.abs(banner.position.y - 454.25) < 1e-5);
  assert.ok(Math.abs(banner.scale.x - .2916) < 1e-5);
  assert.equal(frame(3).proFlares, undefined);
  assert.equal(frame(1).proFlares![0].track, 2);
  assert.equal(frame(.99).proFlares, undefined);
  assert.equal(frame(5).pictures, undefined);
});

test('overlapping stills and banners crossfade without exposing the underlying scene', () => {
  for (const tag of ['still', 'foreground']) {
    const { frame } = compile(
      [
        `[${tag} src=first clip=${field({ _startTime: 0, _duration: 4, _blendOutDuration: 1 })}]`,
        `[${tag} src=next clip=${field({ _startTime: 3, _duration: 3, _blendInDuration: 1, _easeOutDuration: 1 })}]`,
      ].join('\n'),
      [],
      new Map(),
      new Map()
    )([]);
    assert.deepEqual(
      frame(3.5).pictures?.map((p) => p.opacity),
      [1, 0.5]
    );
    assert.deepEqual(
      frame(4).pictures?.map((p) => p.name),
      ['next']
    );
    assert.equal(frame(5.5).pictures?.[0].opacity, 0.5);
    assert.deepEqual(
      frame(3.25).pictures?.map((p) => p.opacity),
      [1, 0.25]
    );
  }
});

test('still interpolation, foreground ordering, effects and lighting remain seekable', () => {
  const scale = { position: { x: 0, y: 0 }, scale: { x: 2, y: 2 }, angle: 0 };
  const { frame } = compile(
    [
      clip('stilltween to=' + field(scale) + ' ease=OutQuart', 1, 2),
      clip('still src=img_card_full_demo', 1, 3),
      clip('foreground src=fgd_banner', 1, 1.5),
      clip('crossfade', 1, 1),
      clip('effect effect=eff_ps_adv_demo', 1, 2),
      clip('coloradjustments setting=' + field({ saturation: -60 }), 1),
      clip('message', 0, 5),
    ].join('\n'),
    [],
    new Map(),
    new Map()
  )([]);
  assert.equal(frame(4).pictures, undefined);
  assert.equal(frame(2).pictures?.[0].layout?.scale.x, 1.9375);
  assert.equal(frame(2).pictures?.[1].name, 'fgd_banner');
  assert.equal(frame(2).effects?.[0].elapsed, 1);
  assert.equal(frame(1.5).crossfade?.mix, 0.5);
  assert.equal(sceneLighting(frame(2), {})?.saturation, -60);
  assert.equal(frame(0).grade, undefined);
});

test('the preview grid can opt out of the room vignette without altering shared scene lighting', () => {
  const dress = Object.freeze({ vignetteIntensity: 0.21, bloomIntensity: 2, saturation: 10 });
  const profiles = { dress };
  const frame = { lightingProfile: 'dress', actors: [], fade: 0 };
  assert.deepEqual(sceneLighting({ ...frame, studioGrid: true }, profiles),
    { ...dress, vignetteIntensity: 0 });
  assert.equal(sceneLighting(frame, profiles)?.vignetteIntensity, 0.21);
});

test('channel fades and wave suffixes resolve without treating blank voice markers as errors', () => {
  const path = compile(
    [
      clip('bgm bgm=test channel= 2 offsetTime=4', 0, 9),
      clip('bgmfade channel=2 from=1 to=0', 2, 2),
      clip('voice voice=known.wav', 0, 2),
      clip('voice', 1),
    ].join('\n'),
    [],
    new Map(),
    new Map([
      ['test', 'music'],
      ['known', 'line'],
    ])
  )([]);
  assert.equal(path.sounds[0].offset, 4);
  assert.equal(soundGain(path.sounds[0], 3), 0.12);
  assert.equal(path.sounds[1].url, 'line');
  assert.equal(path.frame(1).partial, undefined);
});

test('preselected love routes remove only the unused clips, leaving common audio in place', () => {
  const script = [
    '[branchgroup type=Condition groupLength=2]',
    '[branch groupLength=1]',
    clip('se se=a', 1, 3),
    '[branch groupLength=1]',
    clip('se se=b', 4, 1),
    clip('se se=c', 4, 2),
  ].join('\n');
  for (const route of [0, 1] as const) {
    const make = compile(script, [], new Map(), new Map(['a', 'b', 'c'].map((k) => [k, k])), [route]);
    const plan = planScript(episodePlan(), make);
    assert.deepEqual([...plan.audio], [route ? 'b' : 'a', 'c']);
    const path = make([]);
    assert.deepEqual(
      path.sounds.map((x) => x.url),
      [route ? 'b' : 'a', 'c']
    );
    assert.equal(path.sounds[1].start, route ? 1 : 4);
    assert.equal(path.decision, undefined);
  }
});

test('a camera animation owns its interval over concurrent setting changes', () => {
  const path = compile(
    [
      clip('cameramotion motion=pan', 0, 4),
      clip('camerasetting setting=' + field(camera(3)), 1),
      clip('camerasetting setting=' + field(camera(8)), 5),
      clip('message', 0, 10),
    ].join('\n'),
    [],
    new Map(),
    new Map()
  )([]);
  assert.equal(path.frame(2).cameraAction?.elapsed, 2);
  assert.equal(path.frame(4.5).cameraAction?.elapsed, 4);
  assert.equal(path.frame(5).cameraAction, undefined);
});

test('a wardrobe cut inside a clip keeps the action and expression clocks across backward seeks', () => {
  const path = compile(
    [
      cast,
      clip(layout, 0),
      clip('actormotion id=a motion=talk', 38.47, 2.1),
      clip('actorfacialmotion id=a motion=smile', 38.47, 2.1),
      clip('actorupdategroup updates=[actorupdate id=a body=b3 face=f3 hair=h3]', 38.583),
      clip('actormotion id=a', 40),
      clip('actormotion id=a motion=next', 126.665, 1),
    ].join('\n'),
    [], new Map(), new Map()
  )([]);
  const a = path.frame(39).actors[0];
  assert.deepEqual([a.body, a.motion, a.faceCue?.motion, a.rigStart], ['b3', 'talk', 'smile', 38.583]);
  assert.ok(Math.abs(a.elapsed! - 0.53) < 1e-6);
  assert.equal(path.frame(100).actors[0].motion, 'talk');
  assert.equal(path.frame(127).actors[0].motion, 'next');
  assert.equal(path.frame(38.5).actors[0].body, 'b1');
  assert.deepEqual(path.frame(39).actors[0], a);
});

test('a positioned model holds its own entrance sample and a finished clip never restarts on a swap', () => {
  const path = compile(
    [
      cast,
      clip(layout, 0),
      clip('actormotion id=a motion=talk', 2, 2),
      clip('actorupdategroup updates=[actorupdate id=a body=b3 face=f3 hair=h3]', 4),
      clip('actormotion id=a motion=next', 6, 1),
    ].join('\n'),
    [], new Map(), new Map()
  )([]);
  const frames = [1, 2, 3].map((k) => ({ human: [k], move: [], weights: {} }));
  const get = () => ({body: {rate: 1, frames}});
  const at = (time: number) => bodySample(path.frame(time).actors[0], get, [])?.human[0];
  assert.deepEqual([at(1), at(3), at(4), at(5), at(6)], [1, 2, 3, 3, 1]);
});

test('a video-only voice layout does not instantiate an unanimated character under the movie', () => {
  const path = compile(
    [cast, clip(layout, 0), clip('video video=mov_adv_main_04_15_06_movie-02', 0, 4)].join('\n'),
    [], new Map(), new Map()
  )([]);
  assert.deepEqual(path.frame(1).actors, []);
  assert.equal(path.frame(1).rigActors?.size, 2);
});

test('a full film keeps its authored audio without requesting an unused Unity scene or one-frame pose', () => {
  const make = compile(
    [
      cast,
      clip(layout, 0),
      clip('actormotion id=a motion=pose', 0, 1 / 30),
      clip('video video=mov_adv_main_01_01_01_movie-01', 0, 10),
      clip('voice voice=opening', 0, 5),
    ].join('\n'),
    [], new Map(), new Map([['opening', 'opening.ogg']])
  );
  const plan = planScript(episodePlan(), make);
  assert.equal(plan.stage, false);
  assert.equal(plan.cast.size + plan.motions.size, 0);
  assert.deepEqual([...plan.movies], ['mov_adv_main_01_01_01_movie-01']);
  assert.deepEqual([...plan.audio], ['opening.ogg']);
});

test('screen edges follow the rotated picture and leave the middle gesture untouched', () => {
  const box = { left: 50, top: 70, width: 320, height: 640 };
  const point = { clientX: 80, clientY: 700 };
  assert.equal(tapSide(point, box, false), -1);
  assert.equal(tapSide(point, box, true), 1);
  assert.equal(tapSide({ clientX: 210, clientY: 390 }, box, true), 0);
});

test('previous skips the current caption even during a manual wait and respects embedded films', () => {
  const lines = [{ start: 1, end: 3 }, { start: 3, end: 5 }, { start: 9, end: 11 }];
  const films = [{ start: 6, end: 8 }];
  const step = (time: number, direction: number) => adjacentCue(time, direction, lines, films, 12);
  assert.equal(step(4.9995, -1), 1);
  assert.equal(step(2.9995, 1), 3);
  assert.equal(step(5.2, -1), 3);
  assert.equal(step(5.2, 1), 6);
  assert.equal(step(6.5, 1), 8);
  assert.equal(step(6.5, -1), 3);
  assert.equal(step(9.2, -1), 6);
  assert.equal(step(1.5, -1), 0);
  assert.equal(step(11, 1), 12);
});
