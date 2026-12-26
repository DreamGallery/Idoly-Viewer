import assert from 'node:assert/strict';
import test, { type TestContext } from 'node:test';
import { nearbyMembers, warmNeighbours } from './roster-preload';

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
