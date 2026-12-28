import test, { type TestContext } from 'node:test';
import assert from 'node:assert/strict';
import { stageRosterEntrance } from '../roster/roster-entrance';
import { revealVisibleBlocks, stagePageEntrance } from './entrance';
import { cancelPageTransition, getPageMotion, holdPageArtwork, PAGE_COVER_MS, PAGE_REVEAL_MS, PAGE_SWITCH_MIN_MS, pageNavigationCommitted, registerPageLoading, transitionPage } from './page-motion';

function clock(t: TestContext, reduced = false) {
  let now = 0;
  const previousWindow = Object.getOwnPropertyDescriptor(globalThis, 'window');
  Object.defineProperty(globalThis, 'window', { configurable: true, value: { matchMedia: () => ({ matches: reduced }) } });
  t.mock.method(performance, 'now', () => now);
  t.mock.timers.enable({ apis: ['setTimeout'] });
  cancelPageTransition();
  pageNavigationCommitted('/');
  const releases: (() => void)[] = [];
  t.after(() => {
    releases.forEach(release => release());
    cancelPageTransition();
    if (previousWindow) Object.defineProperty(globalThis, 'window', previousWindow);
    else Reflect.deleteProperty(globalThis, 'window');
  });
  return {
    tick(ms: number) { now += ms; t.mock.timers.tick(ms); },
    load() { const release = registerPageLoading(); releases.push(release); return release; },
  };
}

test('page entries stay on their transparent first frame until the curtain is removed', t => {
  const { tick } = clock(t);
  Object.assign(window, { innerWidth: 390, innerHeight: 844 });
  const paused: number[] = [];
  const played: number[] = [];
  const cancelled: number[] = [];
  const delays: number[] = [];
  const blocks = Array.from({ length: 10 }, (_, i) => Object.assign(new EventTarget(), {
    matches: () => false,
    getBoundingClientRect: () => ({ top: i * 70, bottom: i * 70 + 50, height: 50, width: 300, left: 0, right: 300 }),
    animate(frames: PropertyIndexedKeyframes, options: KeyframeAnimationOptions) {
      if (frames.opacity) {
        assert.deepEqual(frames.opacity, [0, 1]);
        delays.push(Math.round(options.delay ?? 0));
      }
      assert.equal(options.fill, 'both');
      return { pause: () => paused.push(i), play: () => played.push(i), cancel: () => cancelled.push(i) };
    },
  }) as unknown as Element);
  const interrupted = stagePageEntrance(blocks.slice(0, 1));
  interrupted?.cancel();
  assert.deepEqual(cancelled, [0, 0]);
  assert.equal(played.length, 0);
  paused.length = 0;
  delays.length = 0;
  const entrance = stagePageEntrance(blocks);
  assert.deepEqual(delays, [0, 90, 180, 270, 360, 450, 540, 630, 680, 680]);
  assert.equal(paused.length, 2 * blocks.length);
  tick(PAGE_REVEAL_MS * 3);
  assert.equal(played.length, 0);
  entrance?.play();
  assert.deepEqual(played, paused);
});

test('page lists include all visible rows past the first twelve and skip the rest', t => {
  clock(t);
  Object.assign(window, { innerWidth: 1440, innerHeight: 1200 });
  const measured: number[] = [];
  const staged: number[] = [];
  const rows = Array.from({ length: 100 }, (_, i) => Object.assign(new EventTarget(), {
    matches: () => false,
    getBoundingClientRect() {
      measured.push(i);
      const top = Math.floor(i / 3) * 240;
      return { width: 420, height: 220, top, bottom: top + 220, left: 0, right: 420 };
    },
    animate(frames: PropertyIndexedKeyframes) {
      if (frames.opacity) staged.push(i);
      return { pause() {}, cancel() {} };
    },
  }));
  const list = { matches: (selector: string) => selector.includes('.directory-card-grid'), children: rows };
  const entrance = stagePageEntrance([list as unknown as Element]);
  assert.deepEqual(staged, Array.from({ length: 15 }, (_, i) => i));
  assert.equal(measured.length, 16);
  entrance?.cancel();
});

test('section switches stagger only visible cards and cancel the previous entrance', t => {
  clock(t);
  Object.assign(window, { innerWidth: 960, innerHeight: 740 });
  const measured: number[] = [];
  const delays: number[] = [];
  const cancelled: number[] = [];
  const cards = [-180, 35, 35, 165, 165, 295, 425, 555, 685, 815, 945].map((top, index) => Object.assign(new EventTarget(), {
    matches: () => false,
    getBoundingClientRect() {
      measured.push(index);
      return { top, bottom: top + 120, height: 120, width: 240, left: 0, right: 240 };
    },
    animate(frames: PropertyIndexedKeyframes, options: KeyframeAnimationOptions) {
      if (frames.opacity) delays.push(Math.round(options.delay ?? 0));
      return { cancel: () => cancelled.push(index) };
    },
  }) as unknown as Element);
  const cancel = revealVisibleBlocks(cards, 'section');
  assert.deepEqual(delays, [0, 50, 100, 150, 200, 240, 240, 240]);
  assert.equal(measured.length, 10);
  cancel?.();
  // Motion mini uses separate native animations for opacity and translation.
  assert.deepEqual(cancelled, [1, 2, 3, 4, 5, 6, 7, 8].flatMap(i => [i, i]));
});

test('the MV picture and settings slide in sequence while model controls keep their coordinates', t => {
  clock(t);
  Object.assign(window, { innerWidth: 960, innerHeight: 740 });
  const reveals = new Map<string, [number, boolean]>();
  const blocks = ['toolbar', 'mv-screen', 'mv-panel', 'offscreen', 'model-stage', 'model-fields', 'camera'].map(name => Object.assign(new EventTarget(), {
    matches: (selector: string) => selector.includes('.' + name),
    getBoundingClientRect: () => ({
      top: name === 'offscreen' ? 800 : 20, bottom: 900, height: 100, width: 80, left: 0, right: 80,
    }),
    animate(frames: PropertyIndexedKeyframes, options: KeyframeAnimationOptions) {
      reveals.set(name, [options.delay ?? 0, Boolean(reveals.get(name)?.[1] || frames.translate)]);
      return { cancel() {} };
    },
  }) as unknown as Element);
  revealVisibleBlocks(blocks, 'view');
  assert.deepEqual(Array.from(reveals, ([name, properties]) => [name, ...properties]), [
    ['toolbar', 0, true], ['mv-screen', 90, true], ['mv-panel', 180, true],
    ['model-stage', 270, false], ['model-fields', 360, false], ['camera', 360, true],
  ]);
});

test('the roster stages the portrait, identity and profile independently of missing fields', t => {
  clock(t);
  Object.assign(window, { innerWidth: 390, innerHeight: 844 });
  const entries = new Map<string, { start: number; frames: PropertyIndexedKeyframes }>();
  let paused = 0, played = 0, cancelled = 0;
  const root = Object.assign(new EventTarget(), {
    querySelectorAll(selector: string) {
      // No romanisation, cast, quote or voice samples on this profile.
      const names = ['.roster-identity h2', '.roster-portrait-link', '.roster-signature', '.roster-biography', '.roster-facts'];
      return names.filter(name => selector.includes(name)).map(name => Object.assign(new EventTarget(), {
        classList: { contains: (key: string) => name === '.' + key },
        getBoundingClientRect: () => ({
          top: name === '.roster-facts' ? 850 : 100, bottom: 920, height: 70, width: 90, left: 0, right: 90,
        }),
        animate(frames: PropertyIndexedKeyframes, options: KeyframeAnimationOptions) {
          if (!entries.has(name)) entries.set(name, { start: options.delay ?? 0, frames: {} });
          Object.assign(entries.get(name)!.frames, frames);
          return { pause: () => paused++, play: () => played++, cancel: () => cancelled++ };
        },
      }));
    },
  });
  const entrance = stageRosterEntrance(root as unknown as HTMLElement);
  assert.equal(played, 0);
  assert.equal(entries.size, 4);
  assert(!entries.has('.roster-facts'));
  const portrait = entries.get('.roster-portrait-link')!;
  const name = entries.get('.roster-identity h2')!;
  const signature = entries.get('.roster-signature')!;
  assert(portrait.start < name.start && name.start < signature.start);
  assert(signature.start < entries.get('.roster-biography')!.start);
  assert.deepEqual(portrait.frames.translate, ['22px 0', 'none']);
  assert.deepEqual(name.frames.translate, ['-16px 0', 'none']);
  assert(signature.frames.clipPath && !signature.frames.opacity);
  entrance?.play();
  assert(played > 0 && played === paused);
  root.dispatchEvent(new Event('focusin'));
  assert.equal(cancelled, played);
});

test('reduced motion skips all entrance sequences before measuring any elements', t => {
  clock(t, true);
  const hidden = { getBoundingClientRect: () => assert.fail('unexpected layout read') } as unknown as Element;
  assert.equal(stagePageEntrance([hidden]), undefined);
  assert.equal(stageRosterEntrance(hidden as HTMLElement), undefined);
  assert.equal(revealVisibleBlocks([hidden], 'view'), undefined);
  assert.equal(revealVisibleBlocks([hidden], 'section'), undefined);
});

test('initial load hands one curtain from catalog to authentication and all task pages', t => {
  const { tick, load } = clock(t);
  const catalogDone = load();
  const id = getPageMotion()?.id;
  assert.equal(getPageMotion()?.phase, 'waiting');
  tick(2000);
  catalogDone();
  const authDone = load();
  tick(1000);
  authDone();
  const tasksDone = load();
  // Long paginated task loads must not reveal an empty page after 15 seconds.
  tick(30_000);
  assert.equal(getPageMotion()?.id, id);
  assert.equal(getPageMotion()?.phase, 'waiting');
  tasksDone();
  tick(0);
  assert.equal(getPageMotion()?.phase, 'revealing');
  tick(PAGE_REVEAL_MS);
  assert.equal(getPageMotion(), null);
});

test('navigation waits for the route commit and its data before revealing', t => {
  const { tick, load } = clock(t);
  let navigated = false;
  transitionPage(() => { navigated = true; }, '/workbench');
  tick(PAGE_COVER_MS - 1);
  assert.equal(navigated, false);
  tick(1);
  assert.equal(navigated, true);
  tick(3000);
  assert.equal(getPageMotion()?.phase, 'waiting');
  const done = load();
  assert.equal(pageNavigationCommitted('/workbench'), true);
  tick(3000);
  assert.equal(getPageMotion()?.phase, 'waiting');
  done();
  tick(0);
  tick(PAGE_REVEAL_MS);
  assert.equal(getPageMotion(), null);
});

test('fast completion or a rendered error still gets one minimum loading cycle', t => {
  const { tick, load } = clock(t);
  const done = load();
  done();
  tick(PAGE_SWITCH_MIN_MS - PAGE_REVEAL_MS - 1);
  assert.equal(getPageMotion()?.phase, 'waiting');
  tick(1);
  assert.equal(getPageMotion()?.phase, 'revealing');
  tick(PAGE_REVEAL_MS);
  assert.equal(getPageMotion(), null);
});

test('new loading during reveal cancels removal and preserves the curtain', t => {
  const { tick, load } = clock(t);
  load()();
  tick(PAGE_SWITCH_MIN_MS - PAGE_REVEAL_MS);
  const id = getPageMotion()?.id;
  const done = load();
  tick(PAGE_REVEAL_MS + 1000);
  assert.deepEqual(getPageMotion(), { id, phase: 'waiting' });
  done();
  tick(0);
  tick(PAGE_REVEAL_MS);
  assert.equal(getPageMotion(), null);
});

test('a superseded navigation cannot commit its old destination', t => {
  const { tick } = clock(t);
  const commits: string[] = [];
  transitionPage(() => commits.push('old'), '/updates');
  transitionPage(() => { commits.push('new'); pageNavigationCommitted('/workbench'); }, '/workbench');
  tick(PAGE_COVER_MS);
  assert.deepEqual(commits, ['new']);
  tick(PAGE_SWITCH_MIN_MS - PAGE_COVER_MS - PAGE_REVEAL_MS);
  tick(PAGE_REVEAL_MS);
  assert.equal(getPageMotion(), null);
});

test('reduced motion still waits for data without enforcing an animation cycle', t => {
  const { tick, load } = clock(t, true);
  const done = load();
  tick(30_000);
  assert.equal(getPageMotion()?.phase, 'waiting');
  done();
  tick(0);
  assert.equal(getPageMotion(), null);
});

test('first-screen artwork shares the data curtain and late images never reopen it', t => {
  const { tick, load } = clock(t);
  const done = load();
  const id = getPageMotion()?.id;
  const image = holdPageArtwork();
  const font = holdPageArtwork();
  done();
  tick(2100);
  image();
  image();
  tick(0);
  assert.deepEqual(getPageMotion(), { id, phase: 'waiting' });
  font();
  tick(0);
  const arriving = holdPageArtwork();
  assert.deepEqual(getPageMotion(), { id, phase: 'revealing' });
  tick(PAGE_REVEAL_MS);
  arriving();
  const neighbour = holdPageArtwork();
  assert.equal(getPageMotion(), null);
  neighbour();
});

test('stalled artwork has a deadline without timing out required page data', t => {
  const { tick, load } = clock(t);
  const done = load();
  const stalled = holdPageArtwork();
  tick(10_000);
  assert.equal(getPageMotion()?.phase, 'waiting');
  done();
  tick(0);
  assert.equal(getPageMotion()?.phase, 'revealing');
  stalled();
  tick(PAGE_REVEAL_MS);
  assert.equal(getPageMotion(), null);
});

test('the roster waits for SD past the normal artwork deadline, then reveals without a second curtain', t => {
  const { tick, load } = clock(t);
  const done = load();
  const artwork = holdPageArtwork();
  const mini = holdPageArtwork(8000);
  done();
  tick(6100);
  assert.equal(getPageMotion()?.phase, 'waiting');
  tick(1900);
  tick(0);
  assert.equal(getPageMotion()?.phase, 'revealing');
  tick(PAGE_REVEAL_MS);
  mini();
  artwork();
  assert.equal(getPageMotion(), null);
});
