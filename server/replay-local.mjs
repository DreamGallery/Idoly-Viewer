import { createReadStream } from 'node:fs';
import { readFile, realpath, stat } from 'node:fs/promises';
import { resolve, sep, extname } from 'node:path';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { parseRange } from './idoly-media.mjs';
import { voiceBank } from './voice-bank.mjs';
const exec = promisify(execFile);
const mime = {
  '.json': 'application/json',
  '.js': 'text/javascript',
  '.wasm': 'application/wasm',
  '.data': 'application/octet-stream',
  '.png': 'image/png',
  '.bin': 'application/octet-stream',
  '.bundle': 'application/octet-stream',
  '.woff2': 'font/woff2',
  '.flac': 'audio/flac',
  '.mp4': 'video/mp4',
  '.webp': 'image/webp',
};
// Local build products and translations stay out of public/ and the release worker.
export function replayLocal(root, python = process.env.IDOLY_PYTHON || 'python3') {
  const jobs = new Map();
  let fittingBank,
    fittingVersion,
    decoding = 0;
  const limit = async (job) => {
    if (decoding >= 4) throw Error('Busy');
    decoding++;
    try {
      return await job();
    } finally {
      decoding--;
    }
  };
  return async (req, res, next) => {
    const path = req.url?.split('?')[0] || '';
    if (!path.startsWith('/replay-local/')) return next();
    const key = path.slice('/replay-local/'.length);
    const voice = /^voice\/(sud_vo_home_[\w-]+)\.flac$/.exec(key);
    const mipmaps = /^mv\/(?:stage|stages\/(?:hall|house|dome|unique)-\d{2})\/t_env_[a-f0-9]{64}\.ktx$/.test(key) ||
      /^models\/t_(?:chr|env)_[a-f0-9]{64}\.ktx$/.test(key);
    const songPath = /^mv\/[a-z0-9]+-\d{3}(?:-[a-z0-9]+)*\/(.+)$/.exec(key)?.[1];
    const selectionMedia = !!songPath && /^(?:cover\.webp|movie\.mp4)$/.test(songPath);
    const mini = /^sd\/[a-z]+-[a-z]+-\d\d\.(?:json|png)$/.test(key);
    const movie =
      /^movies\/(?:(?:mov_adv_|mov_campaign_|adv_campaign_)[\w-]+\.mp4|sud_(?:bgm_adv|bgm_campaign|se_adv)_[\w-]+\.(?:flac|ogg))$/.test(
        key
      );
    const portrait = /^players\/[a-z0-9]+\.png$/.test(key);
    const thumbnail = /^fitting\/img_(?:(?:cos|hair)_thumb_[\w-]+|ornament_hair_thumb_default)\.png$/.test(
      key
    );
    const reaction = /^fitting\/(sud_vo_cmn_[a-z0-9]+_dress-0[12])\.ogg$/.exec(key);
    const loadingArt = /^ui\/(?:idolypride_repeat|loading_ip|love_(?:bg|tts|loading_logo|loading_heart)|extra_(?:load_icon|load_logo|background_icon))\.png$/.test(key);
    const valid =
      selectionMedia ||
      portrait ||
      mini ||
      movie ||
      /^effects\/eff_ps_adv_[\w-]+\.bundle$/.test(key) ||
      key === 'effects/proflare.json' || key === 'effects/proflare.png' ||
      key === 'movies/index.json' ||
      /^movies\/img_banner_l_[\w-]+\.webp$/.test(key) ||
      thumbnail ||
      reaction ||
      key === 'fitting.json' ||
      loadingArt ||
      /^ui\/intro\/adv_[\w-]+\.json$/.test(key) ||
      key === 'ui/talk_selection.png' ||
      key === 'home-camera.json' ||
      key === 'players.json' ||
      key === 'mv/songs.json' ||
      key === 'mv/stages.json' ||
      songPath === 'metadata.json' ||
      /^mv\/(?:stage|stages\/(?:hall|house|dome|unique)-\d{2})\/[\w-]+\.(?:json|png)$/.test(key) ||
      (songPath &&
        /^(?:(?:camera|layout|lighting|audio)\.json|motion\/(?:index\.json|frames\.bin)|screen\.mp4|sud_[\w-]+\.flac)$/.test(
          songPath
        )) ||
      /^ui\/han(?:\.json|-\d{1,3}\.png)$/.test(key) ||
      /^(?:models\/(?:actor|eye|eye-live)\.bin|sd\/(?:index\.json|common\.json)|(?:talks|export-map|motions|models|audio|audio-voices|wardrobe|lighting|idle|talk)\.json|(?:models|motions)\/[\w-]+\.(?:png|json)|ui\/(?:wide|love)\.woff2|ui\/(?:Love)?ADVAtlas\/\w+\.png|audio\/sud_[\w-]+\.flac|Build\/Replay\.(?:loader\.js|framework\.js|wasm|data))$/.test(
        key
      );
    if (
      !['127.0.0.1', '::1', '::ffff:127.0.0.1'].includes(req.socket.remoteAddress) ||
      !['GET', 'HEAD'].includes(req.method) ||
      (!voice && !valid && !mipmaps)
    ) {
      res.writeHead(404).end();
      return;
    }
    try {
      const base = await realpath(resolve(root, '.local/replay'));
      if (reaction) {
        const path = resolve(base, 'fitting-voices.json');
        const { mtimeMs } = await stat(path);
        if (!fittingBank || fittingVersion !== mtimeMs) {
          const plan = JSON.parse(await readFile(path, 'utf8'));
          fittingBank = voiceBank(root, plan, python, limit, parseRange);
          fittingVersion = mtimeMs;
        }
        return await fittingBank(req, res, reaction[1]);
      }
      if (
        voice &&
        !(await stat(resolve(base, key)).then(
          (file) => file.isFile(),
          () => false
        ))
      ) {
        if (!jobs.has(key)) {
          if (jobs.size >= 4) {
            res.writeHead(429).end();
            return;
          }
          jobs.set(
            key,
            exec(python, ['-B', '-m', 'index.hometalk', '--voice', voice[1]], {
              cwd: root,
              timeout: 90000,
            }).finally(() => jobs.delete(key))
          );
        }
        await jobs.get(key);
      }
      const file = await realpath(resolve(base, mipmaps ? key + '.gz' : key));
      if (!file.startsWith(base + sep)) throw Error();
      const info = await stat(file);
      if (!info.isFile()) throw Error();
      const { size } = info;
      let range;
      try {
        if (!mipmaps) range = parseRange(req.headers.range, size);
      } catch {
        res.writeHead(416, { 'Content-Range': 'bytes */' + size }).end();
        return;
      }
      const headers = {
        'Content-Type': mipmaps ? 'image/ktx' : mime[extname(file)],
        'Content-Length': range ? range.end - range.start + 1 : size,
        'Accept-Ranges': mipmaps ? 'none' : 'bytes',
        'Cache-Control':
          voice ||
          movie ||
          selectionMedia ||
          portrait ||
          mini ||
          thumbnail ||
          loadingArt ||
          key.endsWith('.woff2') ||
          (key.startsWith('models/') && !/^models\/env_[\w-]+\.json$/.test(key))
            ? 'private,max-age=600'
            : 'no-store',
        'X-Content-Type-Options': 'nosniff',
      };
      if (mipmaps) headers['Content-Encoding'] = 'gzip';
      if (range) headers['Content-Range'] = 'bytes ' + range.start + '-' + range.end + '/' + size;
      res.writeHead(range ? 206 : 200, headers);
      if (req.method === 'HEAD') {
        res.end();
        return;
      }
      createReadStream(file, range || undefined)
        .on('error', () => res.destroy())
        .pipe(res);
    } catch {
      res.writeHead(404).end();
    }
  };
}
