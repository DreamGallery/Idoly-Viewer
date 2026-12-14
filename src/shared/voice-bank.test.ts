import assert from 'node:assert/strict';
import test from 'node:test';
import { extractSample, planVoiceRanges, readRange, unpackLz4 } from './voice-bank';
import { wrapVorbis } from './vorbis';

const bank = '/media/' + 'a'.repeat(64) + '/voice.bin';
const cue = (start: number, length: number, total = 32) =>
  bank + '#ip1.' + btoa(JSON.stringify([total, start, 0, length, '', length, length, 0]));

test('voices merge only touching or overlapping ranges in one bank', () => {
  const plans = planVoiceRanges([
    cue(10, 2),
    cue(3, 4),
    cue(3, 4),
    cue(1, 3),
    cue(7, 1),
    'https://cdn.example.test/site' + cue(1, 2),
  ]);
  assert.deepEqual(
    plans.map((r) => [r.start, r.end, r.cues.length]),
    [
      [1, 8, 3],
      [10, 12, 1],
      [1, 3, 1],
    ]
  );
  assert.throws(() => planVoiceRanges([cue(0, 1), cue(1, 1, 5)]), /Inconsistent/);
  assert.throws(() => planVoiceRanges([cue(31, 2)]), /Invalid/);
  assert.throws(() => planVoiceRanges([cue(0, 3) + '#ip1.invalid']), /Invalid/);
  assert.throws(() => planVoiceRanges(['https://invalid.test/../' + cue(0, 1)]));
});

test('raw LZ4 accepts overlapping matches and rejects truncated or overlong blocks', () => {
  assert.deepEqual(Array.from(unpackLz4(Uint8Array.of(0x20, 1, 2, 2, 0, 0x10, 3), 7)), [1, 2, 1, 2, 1, 2, 3]);
  for (const values of [[0xf0], [0, 0, 0], [0x10, 0, 3, 0], [0x40, 1, 2], [0x20, 1, 2, 1], [0x10, 2]])
    assert.throws(() => unpackLz4(Uint8Array.from(values), 3));
  assert.throws(() => unpackLz4(Uint8Array.of(0), Number.MAX_SAFE_INTEGER));
  assert.throws(() => wrapVorbis(Uint8Array.of(1), {}));
});

test('a prefix crossing the raw and compressed blocks never modifies shared bytes', () => {
  const url = bank + '#ip1.' + btoa(JSON.stringify([50, 10, 1, 5, '070830', 2, 2, 0, 3, 4, 3, 1, 1, 0]));
  const [range] = planVoiceRanges([url]);
  const bytes = Buffer.from([0, 1, 2, 3, 4, 5, 6]);
  const saved = Array.from(bytes);
  assert.deepEqual(Array.from(extractSample(range.cues[0], bytes, 10)), [8, 3, 4, 5, 6]);
  assert.deepEqual(Array.from(bytes), saved);
  assert.throws(() => extractSample(range.cues[0], bytes.subarray(0, 6), 10));
});

test('a range GET accepts an exact 206 or a full 200 and rejects incorrect offsets and sizes', async () => {
  const original = globalThis.fetch;
  const [range] = planVoiceRanges([cue(1, 2, 4)]);
  try {
    const partial = (offset = 1) =>
      new Response(Uint8Array.of(2, 3), {
        status: 206,
        headers: { 'Content-Range': 'bytes ' + offset + '-2/4' },
      });
    globalThis.fetch = async (url, init) => {
      assert.equal(url, bank);
      assert.equal(new Headers(init?.headers).get('Range'), 'bytes=1-2');
      return partial();
    };
    assert.deepEqual(Array.from(await readRange(range)), [2, 3]);
    globalThis.fetch = async () => new Response(Uint8Array.of(1, 2, 3, 4));
    assert.deepEqual(Array.from(await readRange(range)), [2, 3]);
    globalThis.fetch = async () => partial(0);
    await assert.rejects(readRange(range), /Inconsistent/);
    globalThis.fetch = async () => new Response(Uint8Array.of(1, 2));
    await assert.rejects(readRange(range), /Truncated/);
    globalThis.fetch = async () => new Response(null, { status: 416 });
    await assert.rejects(readRange(range), /unavailable/);
  } finally {
    globalThis.fetch = original;
  }
});
