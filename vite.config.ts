import { defineConfig, loadEnv } from 'vite';
import react from '@vitejs/plugin-react';
import { execFileSync } from 'node:child_process';
import { createReadStream } from 'node:fs';
import { readFile, realpath, stat } from 'node:fs/promises';
import { resolve, sep } from 'node:path';
// @ts-expect-error Local Node middleware is implemented in JavaScript.
import { localMusicHandler } from './server/local-music.mjs';
// @ts-expect-error Shared source-only response filtering is implemented in JavaScript.
import { originalStory } from './server/public-story.mjs';

// @ts-expect-error Local development middleware is implemented in JavaScript.
import { replayLocal } from './server/replay-local.mjs';

// Serve mounted data directly: Vite's public-file inventory does not reliably
// discover newly published files inside an external symlink without a restart.
export default defineConfig(({ mode }) => {
  let revision = 'local';
  try { revision = execFileSync('git', ['describe', '--always', '--dirty'], { encoding: 'utf8' }).trim(); } catch { /* Source archives have no Git metadata. */ }
  const env = loadEnv(mode, process.cwd(), 'CAMPUS_');
  return {
    define: { __APP_REVISION__: JSON.stringify(revision) },
    publicDir: process.env.CAMPUS_CLOUDFLARE_BUILD ? '.wrangler/ui-public' : 'public',
    build: { outDir: process.env.CAMPUS_CLOUDFLARE_BUILD ? '.cloudflare-dist' : 'dist' },
    plugins: [react(), {
      name: 'campus-local-data',
      configureServer(server) {
        const python = loadEnv(mode, process.cwd(), 'IDOLY_PYTHON').IDOLY_PYTHON;
        server.middlewares.use(replayLocal(process.cwd(), python));
        server.middlewares.use(localMusicHandler(process.cwd(), loadEnv(mode, process.cwd(), 'IDOLY_MUSIC_')));
        server.middlewares.use(async (req, res, next) => {
          const url = req.url || '';
          let path;
          try { path = decodeURIComponent(new URL(url,'http://localhost').pathname); }
          catch { res.statusCode=400;res.end();return; }
          if(path.startsWith('/data/stories/')) {
            if(!['GET','HEAD'].includes(req.method || '')) {res.statusCode=405;res.end();return;}
            if(!/^\/data\/stories\/[\w-]+\.json$/.test(path)) {res.statusCode=404;res.end();return;}
            try {
              const root=await realpath(resolve(env.CAMPUS_WEB_DATA || 'public','data/stories'));
              const file=await realpath(resolve(root,path.slice('/data/stories/'.length)));
              if(!file.startsWith(root+sep)) {res.statusCode=403;res.end();return;}
              const body=JSON.stringify(originalStory(JSON.parse(await readFile(file,'utf8'))));
              res.setHeader('Content-Type','application/json; charset=utf-8');res.setHeader('Cache-Control','no-store');
              res.end(req.method==='HEAD'?undefined:body);
            } catch {res.statusCode=404;res.end();}
            return;
          }
          const folder = url.startsWith('/audio/') ? 'audio' : url.startsWith('/catalog/') ? 'catalog' : url.startsWith('/assets/images/') ? 'assets' : null;
          if (!folder) return next();
          if (req.method !== 'GET' && req.method !== 'HEAD') { res.statusCode = 405; res.end(); return; }
          try {
            const root = folder === 'audio' ? resolve(env.CAMPUS_AUDIO_CLIPS || 'public/audio') : resolve(env.CAMPUS_WEB_DATA || 'public', folder);
            const relative = decodeURIComponent(url.split('?')[0].slice(folder.length + 2));
            const file = resolve(root, relative);
            if (!file.startsWith(root + sep)) { res.statusCode = 403; res.end(); return; }
            const info = await stat(file);
            if (!info.isFile()) { res.statusCode = 404; res.end(); return; }
            res.setHeader('Content-Type', file.endsWith('.wav') ? 'audio/wav' : file.endsWith('.json') ? 'application/json; charset=utf-8' : 'image/webp');
            if (folder === 'audio') {
              res.setHeader('Accept-Ranges', 'bytes');
              if (req.headers.range) {
                const match = /^bytes=(\d*)-(\d*)$/.exec(req.headers.range);
                const start = match?.[1] ? Number(match[1]) : Math.max(0, info.size - Number(match?.[2] || 0));
                const end = match?.[1] && match[2] ? Math.min(Number(match[2]), info.size - 1) : info.size - 1;
                if (!match || (!match[1] && !match[2]) || start > end || start >= info.size) { res.statusCode = 416; res.setHeader('Content-Range', `bytes */${info.size}`); res.end(); return; }
                res.statusCode = 206; res.setHeader('Content-Range', `bytes ${start}-${end}/${info.size}`); res.setHeader('Content-Length', end-start+1);
                if (req.method === 'HEAD') { res.end(); return; }
                createReadStream(file, { start, end }).on('error', () => res.destroy()).pipe(res); return;
              }
            }
            res.setHeader('Content-Length', info.size);
            res.setHeader('Cache-Control', 'no-cache');
            if (req.method === 'HEAD') { res.end(); return; }
            createReadStream(file).on('error', () => res.destroy()).pipe(res);
          } catch { res.statusCode = 404; res.end('Resource not found'); }
        });
      },
    }],
    server: {
      watch: { ignored: ['**/.agent-local/**', '**/.local/**', '**/unity/**'] },
      fs: { deny: ['.env', '.env.*', '*.{crt,pem,key,p12,pfx,cer,der}', '.npmrc', '.yarnrc.yml',
        '**/.git/**', '**/.agent-local/**', '**/.local/**'] },
      proxy: { '/api': { target: 'http://127.0.0.1:8787' } },
    },
    optimizeDeps: { exclude: ['lucide-react'] },
  };
});
