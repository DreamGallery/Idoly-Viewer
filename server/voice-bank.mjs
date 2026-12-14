import { execFile } from 'node:child_process';
import { readFile, stat } from 'node:fs/promises';
import { resolve } from 'node:path';
import { promisify } from 'node:util';

const run = promisify(execFile);
const budget = 24 * 1024 * 1024;

// Only the local preview serves these URLs. Unity bundles, indices and paths
// are private. Coalesce the player's Range request with the lip sync decoder.
export function voiceBank(root, plan, python, limit, parseRange) {
  const homePlan = resolve(root, '.local/replay/plan.json');
  let home, modified;
  async function homeSource() {
    try {
      const { mtimeMs } = await stat(homePlan);
      if (modified !== mtimeMs) {
        home = JSON.parse(await readFile(homePlan, 'utf8'));
        modified = mtimeMs;
      }
      return home;
    } catch {
      return null;
    }
  }
  const jobs = new Map();
  const recent = new Map();
  let bytes = 0;

  async function load(digest, name) {
    const id = digest + '/' + name;
    const hit = recent.get(id);
    if (hit) {
      recent.delete(id);
      recent.set(id, hit);
      return hit;
    }
    if (!jobs.has(id)) {
      const job = limit(async () => {
        const { stdout } = await run(python, ['-B', '-m', 'index.voice_bank', 'read', digest, name], {
          cwd: root,
          encoding: 'buffer',
          maxBuffer: 8 * 1024 * 1024,
          timeout: 15000,
        });
        if (stdout.toString('ascii', 0, 4) !== 'OggS') throw Error('Invalid Ogg segment');
        recent.set(id, stdout);
        bytes += stdout.length;
        while (bytes > budget) {
          const oldest = recent.keys().next().value;
          bytes -= recent.get(oldest).length;
          recent.delete(oldest);
        }
        return stdout;
      });
      jobs.set(id, job.finally(() => jobs.delete(id)));
    }
    return jobs.get(id);
  }

  return async (req, res, name) => {
    const isHome = name.startsWith('sud_vo_home_');
    const source = isHome ? await homeSource() : plan;
    function fallback() {
      if (/^sud_vo_cmn_[a-z0-9]+_dress-0[12]$/.test(name)) {
        res.writeHead(404).end();
        return;
      }
      const path = isHome ? '/replay-local/voice/' : '/api/media/voice/';
      res.writeHead(307, { Location: path + name + '.flac', 'Cache-Control': 'no-store' }).end();
    }
    if (!source && isHome) return fallback();
    const bank = source?.voices?.[name];
    const digest = source?.assets?.[bank]?.md5;
    if (!bank || !/^[a-f0-9]{32}$/.test(digest)) {
      res.writeHead(404).end();
      return;
    }
    let data;
    try {
      data = await load(digest, name);
    } catch {
      // Older installations and unrecognized FSB profiles still have the
      // exact decoded route. Never mislabel FLAC bytes as Ogg.
      return fallback();
    }
    let range;
    try {
      range = parseRange(req.headers.range, data.length);
    } catch {
      res.writeHead(416, { 'Content-Range': 'bytes */' + data.length }).end();
      return;
    }
    const segment = range ? data.subarray(range.start, range.end + 1) : data;
    const headers = {
      'Content-Type': 'audio/ogg',
      'X-Content-Type-Options': 'nosniff',
      'Cache-Control': 'private, max-age=3600',
      'Accept-Ranges': 'bytes',
      'Content-Length': segment.length,
    };
    if (range) headers['Content-Range'] = `bytes ${range.start}-${range.end}/${data.length}`;
    res.writeHead(range ? 206 : 200, headers);
    res.end(req.method === 'HEAD' ? undefined : segment);
  };
}
