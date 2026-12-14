import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdir, mkdtemp, rm, symlink, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { PassThrough } from 'node:stream';
import { buffer } from 'node:stream/consumers';
import { gzipSync } from 'node:zlib';
import { replayLocal } from './replay-local.mjs';

async function fixture(t) {
  const root = await mkdtemp(join(tmpdir(), 'replay-textures-'));
  t.after(() => rm(root, { recursive: true, force: true }));
  const models = join(root, '.local/replay/models');
  await mkdir(models, { recursive: true });
  const handle = replayLocal(root);
  const request = async (key, method = 'GET', remoteAddress = '127.0.0.1', headers = {}) => {
    const res = new PassThrough();
    res.writeHead = (status, headers) => Object.assign(res, { status, headers });
    const body = buffer(res);
    await handle({ url: '/replay-local/' + key, method, socket: { remoteAddress }, headers }, res);
    return { status: res.status, headers: res.headers, body: await body };
  };
  return { root, models, request };
}

test('HomeTalk and loading screens only expose named artwork and chapter titles on loopback', async (t) => {
  const { root, request } = await fixture(t);
  const dir = join(root, '.local/replay');
  await mkdir(join(dir, 'ui'));
  await mkdir(join(dir, 'ui/intro'));
  for (const key of ['home-camera.json', 'ui/talk_selection.png', 'ui/loading_ip.png', 'ui/love_tts.png',
    'ui/extra_load_logo.png', 'ui/intro/adv_event_2401_01_05.json']) {
    await writeFile(join(dir, key), 'sample');
    const reply = await request(key);
    assert.equal(reply.status, 200);
    assert.equal(reply.body.toString(), 'sample');
    assert.equal((await request(key, 'GET', '192.0.2.1')).status, 404);
  }
  for (const key of ['home-camera.backup.json', 'ui/talk_selection_old.png', 'ui/love_unused.png', 'ui/intro/index.json']) {
    await writeFile(join(dir, key), 'private');
    assert.equal((await request(key)).status, 404);
  }
});

test('story fonts are shared locally without exposing either legacy game glyph atlas', async (t) => {
  const { root, request } = await fixture(t);
  const dir = join(root, '.local/replay/ui');
  await mkdir(dir);
  for (const file of ['wide.woff2', 'han.json', 'han-0.png', 'love.woff2']) {
    await writeFile(join(dir, file), 'sample');
    const response = await request('ui/' + file);
    assert.equal(response.status, 200, file);
    if (file.endsWith('.woff2')) {
      assert.equal(response.headers['Content-Type'], 'font/woff2');
      assert.equal(response.headers['Cache-Control'], 'private,max-age=600');
      assert.equal((await request('ui/' + file, 'GET', '192.0.2.1')).status, 404);
    }
  }
  for (const file of ['wide.png', 'wide.json', 'love.png', 'love.json', 'love.otf', 'wide.otf']) {
    await writeFile(join(dir, file), 'legacy');
    assert.equal((await request('ui/' + file)).status, 404, file);
    assert.equal((await request('ui/' + file, 'HEAD')).status, 404, file);
  }
});

test('only the exported actor and eye reflection probes are served as model binaries', async (t) => {
  const { models, request } = await fixture(t);
  for (const key of ['actor', 'eye', 'eye-live', 'other']) {
    await writeFile(join(models, key + '.bin'), key);
    const reply = await request('models/' + key + '.bin');
    assert.equal(reply.status, key === 'other' ? 404 : 200);
    if (reply.status === 200) assert.equal(reply.body.toString(), key);
  }
});

test('local ADV film and sound requests support seeking without exposing other files', async (t) => {
  const { root, request } = await fixture(t);
  const dir = join(root, '.local/replay/movies');
  await mkdir(dir);
  for (const [file, mime] of [
    ['mov_adv_main_03_13_03_movie-01.mp4', 'video/mp4'],
    ['mov_campaign_22-0624-anniv.mp4', 'video/mp4'],
    ['adv_campaign_2023_0401-02.mp4', 'video/mp4'],
    ['img_banner_l_campaign-21-1224.webp', 'image/webp'],
    ['sud_bgm_adv_main_04_01_04_movie-01.flac', 'audio/flac'],
  ]) {
    await writeFile(join(dir, file), 'abcdef');
    const url = 'movies/' + file;
    const part = await request(url, 'GET', '127.0.0.1', { range: 'bytes=2-4' });
    assert.equal(part.status, 206);
    assert.equal(part.body.toString(), 'cde');
    assert.equal(part.headers['Content-Range'], 'bytes 2-4/6');
    assert.equal(part.headers['Content-Type'], mime);
    assert.equal((await request(url, 'GET', '127.0.0.1', { range: 'bytes=9-' })).status, 416);
    assert.equal((await request(url, 'HEAD', '192.0.2.1')).status, 404);
  }
  for (const name of ['source.bundle', 'mov_gacha_x.mp4', 'other.json', 'img_banner_l_other.png', 'other.webp']) {
    await writeFile(join(dir, name), 'private');
    assert.equal((await request('movies/' + name)).status, 404);
  }
});

test('mini outfits allow named costume variants only on loopback', async (t) => {
  const { root, request } = await fixture(t);
  const dir = join(root, '.local/replay/sd');
  await mkdir(dir);
  for (const file of ['ngs-wedd-00.json', 'ngs-anni-02.png', 'ngs-casl-00.png']) {
    await writeFile(join(dir, file), 'outfit');
    const response = await request('sd/' + file);
    assert.equal(response.status, 200);
    assert.match(response.headers['Cache-Control'], /private/);
    assert.equal((await request('sd/' + file, 'GET', '192.0.2.1')).status, 404);
  }
  for (const file of ['ngs-wedd-0.png', 'ngs-wedd-001.json', 'ngs-wedd-00.skl', 'profile.json']) {
    await writeFile(join(dir, file), 'private');
    assert.equal((await request('sd/' + file)).status, 404);
  }
});

test('wardrobe icons are loopback only and voice maps stay private', async (t) => {
  const { root, request } = await fixture(t);
  const dir = join(root, '.local/replay/fitting');
  await mkdir(dir);
  const icon = 'img_cos_thumb_ngs-casl-00.png';
  await writeFile(join(dir, icon), 'outfit');
  await writeFile(join(dir, 'other.png'), 'private');
  await writeFile(join(dir, '..', 'fitting-voices.json'), '{}');
  assert.equal((await request('fitting/' + icon)).body.toString(), 'outfit');
  assert.equal((await request('fitting/' + icon, 'GET', '192.0.2.1')).status, 404);
  assert.equal((await request('fitting/other.png')).status, 404);
  assert.equal((await request('fitting-voices.json')).status, 404);
  assert.equal((await request('fitting/sud_vo_cmn_unknown_dress-01.ogg')).status, 404);
});

test('the fitting room allows the original strip only for local previews', async (t) => {
  const { root, request } = await fixture(t);
  const dir = join(root, '.local/replay/ui');
  await mkdir(dir);
  await writeFile(join(dir, 'idolypride_repeat.png'), 'strip');
  await writeFile(join(dir, 'other.png'), 'other');
  const key = 'ui/idolypride_repeat.png';
  const res = await request(key);
  assert.equal(res.headers['Content-Type'], 'image/png');
  assert.equal(res.headers['Cache-Control'], 'private,max-age=600');
  assert.equal(res.body.toString(), 'strip');
  assert.equal((await request(key, 'GET', '192.0.2.1')).status, 404);
  assert.equal((await request('ui/other.png')).status, 404);
});

test('model roster serves only the local cast index and flat portrait files', async (t) => {
  const { root, request } = await fixture(t);
  const dir = join(root, '.local/replay');
  await mkdir(join(dir, 'players/extra'), { recursive: true });
  for (const key of ['players.json', 'players/stm.png', 'players/stm.json', 'players/extra/stm.png']) {
    await writeFile(join(dir, key), 'data');
  }
  assert.equal((await request('players.json')).headers['Cache-Control'], 'no-store');
  const icon = await request('players/stm.png');
  assert.equal(icon.headers['Content-Type'], 'image/png');
  assert.equal(icon.headers['Cache-Control'], 'private,max-age=600');
  for (const key of ['players/stm.json', 'players/extra/stm.png', 'players/../players.json']) {
    assert.equal((await request(key)).status, 404);
  }
  assert.equal((await request('players/stm.png', 'GET', '192.0.2.1')).status, 404);
});

test('MV catalog, allowed stage files and movie variants are local-only and seekable', async (t) => {
  const { root, request } = await fixture(t);
  const dir = join(root, '.local/replay/mv');
  for (const path of [
    'clb-011-360/motion',
    'tri-010-360-noaudience',
    'hsm-007-gwhs-01',
    'mv-001',
    'stages/dome-03',
    'stages/other-02',
  ]) {
    await mkdir(join(dir, path), { recursive: true });
  }
  for (const key of [
    'songs.json',
    'stages.json',
    'stages/dome-03/cover.png',
    'stages/dome-03/equipment.json',
    'clb-011-360/motion/frames.bin',
    'tri-010-360-noaudience/metadata.json',
    'hsm-007-gwhs-01/audio.json',
    'mv-001/movie.mp4',
  ]) {
    await writeFile(join(dir, key), '0123456789');
    assert.equal((await request('mv/' + key)).status, 200);
    assert.equal((await request('mv/' + key, 'GET', '192.0.2.1')).status, 404);
  }
  const part = await request('mv/mv-001/movie.mp4', 'GET', '::1', { range: 'bytes=3-6' });
  assert.equal(part.status, 206);
  assert.equal(part.body.toString(), '3456');
  for (const key of ['mv-001/other.mp4', 'stages/other-02/equipment.json', 'stages/dome-03/source.bundle']) {
    await writeFile(join(dir, key), 'private');
    assert.equal((await request('mv/' + key)).status, 404);
  }
});

test('2D MV preview seeks within the original movie and rejects obsolete teasers', async (t) => {
  const { root, request } = await fixture(t);
  const dir = join(root, '.local/replay/mv');
  await mkdir(join(dir, 'moon-001'), { recursive: true });
  for (const key of ['moon-001/movie.mp4', 'moon-001/cover.webp', 'moon-001/teaser.mp4', 'moon-001/teaser.webp']) {
    await writeFile(join(dir, key), '0123456789');
  }
  const part = await request('mv/moon-001/movie.mp4', 'GET', '::1', { range: 'bytes=3-6' });
  assert.equal(part.status, 206);
  assert.equal(part.headers['Content-Type'], 'video/mp4');
  assert.equal(part.headers['Cache-Control'], 'private,max-age=600');
  assert.equal(part.body.toString(), '3456');
  assert.equal((await request('mv/moon-001/cover.webp')).headers['Content-Type'], 'image/webp');
  assert.equal((await request('mv/moon-001/teaser.mp4')).status, 404);
  assert.equal((await request('mv/moon-001/teaser.webp')).status, 404);
  assert.equal((await request('mv/moon-001/movie.mp4', 'GET', '192.0.2.1')).status, 404);
});

test('actor KTX URLs serve the encoded file without exposing the storage suffix', async (t) => {
  const { models, request } = await fixture(t);
  const name = 't_chr_' + 'a7'.repeat(32) + '.ktx';
  const encoded = gzipSync('texture');
  await writeFile(join(models, name + '.gz'), encoded);
  const key = 'models/' + name;
  const res = await request(key + '?v=1');
  assert.equal(res.status, 200);
  assert.equal(res.headers['Content-Type'], 'image/ktx');
  assert.equal(res.headers['Content-Encoding'], 'gzip');
  assert.equal(res.headers['Content-Length'], encoded.length);
  assert.deepEqual(res.body, encoded);
  const head = await request(key, 'HEAD', '::1');
  assert.deepEqual(head.headers, res.headers);
  assert.equal(head.body.length, 0);
  assert.equal((await request(key + '.gz')).status, 404);
  assert.equal((await request(key, 'POST')).status, 404);
  assert.equal((await request(key, 'GET', '192.0.2.1')).status, 404);
});

test('scene and LIVE mip chains are served by content hash only on loopback', async (t) => {
  const { models, request, root } = await fixture(t);
  const scene = 'env_adv_3d_office-00-000-noon.json';
  await writeFile(join(models, scene), '{}');
  assert.equal((await request('models/' + scene)).headers['Cache-Control'], 'no-store');
  const filename = 't_env_' + 'f5'.repeat(32) + '.ktx';
  const encoded = gzipSync('authored mip levels');
  await writeFile(join(models, filename + '.gz'), encoded);
  const url = 'models/' + filename;
  const res = await request(url);
  assert.equal(res.status, 200);
  assert.equal(res.headers['Content-Type'], 'image/ktx');
  assert.equal(res.headers['Content-Encoding'], 'gzip');
  assert.deepEqual(res.body, encoded);
  assert.equal((await request(url, 'GET', '192.0.2.1')).status, 404);
  assert.equal((await request(url + '.gz')).status, 404);
  for (const directory of ['mv/stage', 'mv/stages/hall-01', 'mv/stages/unique-04']) {
    const key = directory + '/' + filename;
    await mkdir(join(root, '.local/replay', directory), { recursive: true });
    await writeFile(join(root, '.local/replay', key + '.gz'), encoded);
    assert.deepEqual((await request(key)).body, encoded);
    assert.equal((await request(key, 'GET', '192.0.2.1')).status, 404);
    assert.equal((await request(key + '.gz')).status, 404);
  }
  for (const name of ['t_env_room-00_wall.ktx', 't_env_room-00_wall_mip2.ktx', 'other_mip2.ktx',
    't_env_room-00_wall_alb.ktx', 't_chr_sample-00_fce_col.ktx', 't_env_' + 'f'.repeat(63) + '.ktx',
    't_env_wall_nml_mip1.ktx', 't_env_wall_alb_mip5.ktx', 't_env_wall_def_mip1.ktx']) {
    await writeFile(join(models, name + '.gz'), encoded);
    assert.equal((await request('models/' + name)).status, 404);
  }
});

test('KTX serves only allowed local textures and keeps PNG fallback available', async (t) => {
  const { models, request, root } = await fixture(t);
  await writeFile(join(models, 'other.ktx.gz'), 'private');
  await writeFile(join(models, 't_chr_old.png'), 'png');
  await writeFile(join(root, 'outside'), 'private');
  const linked = 't_chr_' + 'bc'.repeat(32) + '.ktx';
  await symlink(join(root, 'outside'), join(models, linked + '.gz'));
  for (const key of ['other.ktx', linked, 't_chr_' + '3'.repeat(64) + '.ktx', 't_chr_../other.ktx']) {
    assert.equal((await request('models/' + key)).status, 404);
  }
  const png = await request('models/t_chr_old.png');
  assert.equal(png.status, 200);
  assert.equal(png.headers['Content-Type'], 'image/png');
  assert.equal(png.headers['Content-Encoding'], undefined);
  assert.equal(png.body.toString(), 'png');
});

test('translation subtitles accept only the local font index and numbered PNG pages', async (t) => {
  const { root, request } = await fixture(t);
  const ui = join(root, '.local/replay/ui');
  await mkdir(ui);
  for (const name of ['han.json', 'han-0.png', 'han-58.png']) {
    await writeFile(join(ui, name), 'fixture');
    const res = await request('ui/' + name);
    assert.equal(res.status, 200);
    assert.equal(res.headers['Content-Type'], name.endsWith('.json') ? 'application/json' : 'image/png');
    assert.equal((await request('ui/' + name, 'GET', '192.0.2.1')).status, 404);
  }
  for (const name of ['han.otf', 'han.png', 'han-0.json', 'han-1xpng', 'han-1000.png', 'han-.png']) {
    await writeFile(join(ui, name), 'private');
    assert.equal((await request('ui/' + name)).status, 404);
  }
});

test('only loopback can seek exported concert media and read the motion buffer', async (t) => {
  const { root, request } = await fixture(t);
  const path = join(root, '.local/replay/mv/demo-001');
  await mkdir(join(path, 'motion'), { recursive: true });
  await writeFile(join(path, 'screen.mp4'), '012345');
  await writeFile(join(path, 'motion/frames.bin'), 'pose');
  await writeFile(join(path, 'source.bundle'), 'raw');
  const key = 'mv/demo-001/screen.mp4';
  const part = await request(key, 'GET', '127.0.0.1', { range: 'bytes=2-4' });
  assert.equal(part.status, 206);
  assert.equal(part.headers['Content-Type'], 'video/mp4');
  assert.equal(part.body.toString(), '234');
  assert.equal((await request('mv/demo-001/motion/frames.bin')).body.toString(), 'pose');
  assert.equal((await request('mv/demo-001/source.bundle')).status, 404);
  assert.equal((await request(key, 'GET', '192.168.1.2')).status, 404);
});
