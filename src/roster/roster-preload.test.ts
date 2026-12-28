import assert from 'node:assert/strict';
import test, { type TestContext } from 'node:test';
import { nearbyMembers, warmNeighbours } from './roster-preload';
import { miniIndex, miniMotions, prepareMini, retainMini, warmMiniData } from './mini-assets';

test('prefetch follows the arrow order, wrapping around both ends', () => {
  const members = ['a', 'b', 'c', 'd', 'e', 'f'];
  assert.deepEqual(nearbyMembers(members, 0), ['b', 'f', 'c', 'e']);
  assert.deepEqual(nearbyMembers(members, 5), ['a', 'e', 'b', 'd']);
  assert.deepEqual(nearbyMembers(members, 2), ['d', 'b', 'e', 'a']);
});

test('short rosters never request the current character or a duplicate', () => {
  assert.deepEqual(nearbyMembers([], 0), []);
  assert.deepEqual(nearbyMembers(['a'], 0), []);
  assert.deepEqual(nearbyMembers(['a', 'b'], 1), ['a']);
  assert.deepEqual(nearbyMembers(['a', 'b', 'c'], 1), ['c', 'a']);
  assert.deepEqual(nearbyMembers(['a', 'b', 'c', 'd'], 3), ['a', 'c', 'b']);
});

function browser(t: TestContext) {
  const document = Object.assign(new EventTarget(), { hidden: false });
  const connection = { saveData: false, effectiveType: '4g' };
  t.mock.timers.enable({ apis: ['setTimeout'] });
  for (const [key, value] of Object.entries({ document, window: globalThis, navigator: { connection } })) {
    const previous = Object.getOwnPropertyDescriptor(globalThis, key);
    Object.defineProperty(globalThis, key, { value, configurable: true });
    t.after(() => {
      if (previous) Object.defineProperty(globalThis, key, previous);
      else Reflect.deleteProperty(globalThis, key);
    });
  }
  return { document, connection };
}

test('save-data and slow connections skip speculative downloads', t => {
  const { connection } = browser(t);
  const prepare = t.mock.fn(async () => {});
  connection.saveData = true;
  warmNeighbours([1], prepare);
  connection.saveData = false;
  for (const type of ['slow-2g', '2g']) {
    connection.effectiveType = type;
    warmNeighbours([1], prepare);
  }
  t.mock.timers.tick(1000);
  assert.equal(prepare.mock.callCount(), 0);
});

test('background pages defer the nearest pair and a new selection cancels the rest', async t => {
  const { document } = browser(t);
  document.hidden = true;
  const loaded: number[] = [];
  const stop = warmNeighbours([1, -1, 2, -2], async id => { loaded.push(id); });
  t.mock.timers.tick(1000);
  assert.deepEqual(loaded, []);
  document.hidden = false;
  document.dispatchEvent(new Event('visibilitychange'));
  t.mock.timers.tick(250);
  await Promise.resolve();
  await Promise.resolve();
  assert.deepEqual(loaded, [1, -1]);
  stop?.();
  t.mock.timers.tick(1000);
  assert.deepEqual(loaded, [1, -1]);
});

test('the SD index and common tracks start together and share requests with the renderer', async t => {
  const requests: string[] = [];
  t.mock.method(globalThis, 'fetch', async (url: string) => {
    requests.push(url);
    return Response.json({});
  });
  warmMiniData();
  assert.deepEqual(requests, ['sd/index.json', 'sd/common.json']);
  await Promise.all([miniIndex(), miniMotions()]);
  warmMiniData();
  assert.equal(requests.length, 2);
});

test('a stalled SD atlas releases its cache entry and retry loads a fresh pair', async t => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  t.after(() => retainMini([]));
  let stalled = true;
  const fetch = t.mock.method(globalThis, 'fetch', async (url: string, init: RequestInit) => {
    if (url.endsWith('.json')) return Response.json({});
    if (!stalled) return new Response('atlas');
    return new Promise<Response>((_, reject) => {
      init.signal!.addEventListener('abort', () => reject(init.signal!.reason), { once: true });
    });
  });
  const first = prepareMini('ktn-schl-00', 'high');
  assert.equal(prepareMini('ktn-schl-00'), first);
  const timedOut = assert.rejects(first, { name: 'AbortError' });
  t.mock.timers.tick(15_000);
  await timedOut;
  stalled = false;
  const [, atlas] = await prepareMini('ktn-schl-00', 'high');
  assert.equal(await atlas.text(), 'atlas');
  assert.equal(fetch.mock.callCount(), 4);
});
