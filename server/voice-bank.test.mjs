import test from 'node:test';
import assert from 'node:assert/strict';
import { tmpdir } from 'node:os';
import { resolve } from 'node:path';
import { mkdtemp, mkdir, readFile, rm, writeFile } from 'node:fs/promises';
import { voiceBank } from './voice-bank.mjs';
import { parseRange } from './idoly-media.mjs';

const plan = {
  voices: { sud_vo_line: 'bank', sud_vo_bad: 'bank' },
  assets: { bank: { md5: 'a'.repeat(32) } },
};

async function setup(t) {
  const root = await mkdtemp(resolve(tmpdir(), 'idoly-voice-bank-'));
  t.after(() => rm(root, { recursive: true, force: true }));
  const script = resolve(root, 'reader.cjs');
  await writeFile(script, `#!${process.execPath}
const name = process.argv.at(-1);
require('node:fs').appendFileSync('calls', name + '\\n');
process.stdout.write(name === 'sud_vo_bad' ? 'invalid' : 'OggSpackets');
`, { mode: 0o755 });
  const serve = voiceBank(root, plan, script, (job) => job(), parseRange);
  async function request(name = 'sud_vo_line', range, method = 'GET') {
    const response = {
      writeHead(status, headers) {
        this.status = status;
        this.headers = headers;
        return this;
      },
      end(data) { this.data = data?.toString(); },
    };
    await serve({ method, headers: { range } }, response, name);
    return response;
  }
  return { request, root };
}

test('a single cue is remuxed once for concurrent requests and subsequent seeks', async (t) => {
  const { request, root } = await setup(t);
  const [full, part, head] = await Promise.all([
    request(), request(undefined, 'bytes=2-4'), request(undefined, undefined, 'HEAD'),
  ]);
  assert.equal(full.status, 200);
  assert.equal(full.headers['Content-Type'], 'audio/ogg');
  assert.equal(full.data, 'OggSpackets');
  assert.equal(part.status, 206);
  assert.equal(part.data, 'gSp');
  assert.equal(part.headers['Content-Range'], 'bytes 2-4/11');
  assert.equal(head.headers['Content-Length'], 11);
  assert.equal(head.data, undefined);
  assert.equal((await request(undefined, 'bytes=-4')).data, 'kets');
  assert.equal((await request(undefined, 'bytes=12-')).status, 416);
  assert.equal((await request('sud_vo_unlisted')).status, 404);
  assert.equal(await readFile(resolve(root, 'calls'), 'utf8'), 'sud_vo_line\n');
});

test('an unsupported clip falls back to FLAC and HomeTalk can be indexed after startup', async (t) => {
  const { request, root } = await setup(t);
  const missing = await request('sud_vo_bad');
  assert.equal(missing.status, 307);
  assert.equal(missing.headers.Location, '/api/media/voice/sud_vo_bad.flac');
  const home = 'sud_vo_home_new';
  assert.equal((await request(home)).headers.Location, '/replay-local/voice/' + home + '.flac');
  await mkdir(resolve(root, '.local/replay'), { recursive: true });
  await writeFile(resolve(root, '.local/replay/plan.json'), JSON.stringify({
    voices: { [home]: 'bank' }, assets: plan.assets,
  }));
  assert.equal((await request(home)).status, 200);
  assert.equal((await request('sud_vo_home_unlisted')).status, 404);
});

