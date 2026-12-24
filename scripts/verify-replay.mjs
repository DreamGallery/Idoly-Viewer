// Check every indexed branch against the local replay build without starting a browser.
import { build } from 'esbuild';
import { readFileSync, readdirSync, statSync } from 'node:fs';
import { createHash } from 'node:crypto';
import { gunzipSync } from 'node:zlib';
import assert from 'node:assert/strict';

const { outputFiles } = await build({
  stdin: {
    contents: "export * from './src/replay/timeline'; export * from './src/replay/scene'; export * from './src/replay/episode-plan'; export * from './src/replay/story-live-cast'; export { matchEnding } from './src/replay/love-route';",
    resolveDir: process.cwd(),
  },
  bundle: true,
  format: 'esm',
  platform: 'node',
  write: false,
});
const { compile, sceneCamera, sceneLighting, flarePreset, episodePlan, planScript, actorKey, storyConcert, wholeMovie, matchEnding } = await import(
  'data:text/javascript;base64,' + Buffer.from(outputFiles[0].contents).toString('base64')
);
const json = (path) => JSON.parse(readFileSync(path, 'utf8'));
const release = process.env.IDOLY_VERIFY_RELEASE;
const assets = release ? release + '/replay/' : '.local/replay/';
const data = release ? release + '/web/data/' : 'public/data/';
const packed = process.argv.includes('--packed');
if (packed) assert(release, 'Set IDOLY_VERIFY_RELEASE to the prepared release for --packed');
const exported = release + '/public-export/replay/';
const published = packed ? json(exported + 'files.json').files : null;
if (packed) assert(published && typeof published === 'object' && !Array.isArray(published), 'Invalid replay manifest');
// Only use losslessly packed model, animation and concert data. Voice indexes
// and fitting data have a different schema after resolving the public URLs.
function packedPath(file) {
  if (!published || !/^(?:models|motions|mv)\/(?:[\w-]+\/)*[\w-]+\.json$/.test(file)) return;
  assert(Object.hasOwn(published, file), 'Missing from replay manifest: ' + file);
  return exported + file + '.gz';
}
function local(name) {
  const file = name + '.json';
  const path = packedPath(file);
  if (!path) return json(assets + file);
  const bytes = readFileSync(path);
  assert.equal(createHash('sha256').update(bytes).digest('hex'), published[file], file);
  return JSON.parse(gunzipSync(bytes).toString('utf8'));
}
const lights = local('lighting'),
  models = new Set(local('models')),
  motions = new Set(local('motions'));
const films = local('movies/index');
const foregrounds = local('effects/foreground');
const presets = Object.fromEntries(
  Object.entries(local('effects/proflare')).map(([k, v]) => [k, flarePreset(v)])
);
const sounds = new Map(local('audio').map((name) => [name, 'audio/' + name + '.flac']));
for (const [key, name] of Object.entries(films.sounds)) sounds.set(key, 'movies/' + name);
const full = process.argv.includes('--full');
const parts = new Set();
const tracks = new Map();
const verified = new Set();
function check(file) {
  if (verified.has(file)) return;
  assert.match(file, /^[\w-]+\/[\w-]+\.(?:json|png|mp4|bundle|flac|ogg|ktx\.gz)$/);
  assert(statSync(packedPath(file) ?? assets + file).size > 0, file);
  verified.add(file);
}
check('effects/proflare.png');
for (const file of sounds.values()) check(file);
const api = new Set(Object.keys(json(release ? release + '/media-plan.json' : data + 'media-plan.json').voices));
for (const id of local('audio-voices')) {
  assert(api.has(id), id);
  sounds.set(id, id);
}
const files = readdirSync(data + 'stories').filter((f) => /^adv_.*\.json$/.test(f));
let paths = 0,
  endingChapters = 0,
  endingRules = 0,
  samples = 0;
const sceneKeys = new Set(),
  pictures = new Set(),
  effects = new Set(),
  clips = new Set(),
  audio = new Set();
function background(name) {
  if (sceneKeys.has(name)) return;
  const still = name.startsWith('env_adv_2d_');
  check('models/' + name + (still ? '.png' : '.json'));
  if (still) assert(lights[name]?.backdrop, name);
  else {
    const data = local('models/' + name);
    const texture = (key) => {
      if (key) check('models/' + key + (key.endsWith('.ktx') ? '.gz' : '.png'));
    };
    texture(data.SkyMap);
    assert(data.meshes?.length, name);
    for (const mesh of data.meshes) {
      assert(mesh.groups?.length, name);
      for (const group of mesh.groups) {
        assert([0, 1, 2].includes(group.Cull), name + ' ' + group.name);
        for (const key of ['BaseMap', 'DefMap', 'BumpMap', 'Lightmap']) texture(group[key]);
      }
    }
  }
  sceneKeys.add(name);
}
function model(key) {
  if (!key || parts.has(key)) return;
  assert(models.has(key), key);
  check('models/' + key + '.json');
  const data = local('models/' + key);
  assert(data.meshes?.length, key);
  for (const mesh of data.meshes) {
    assert(mesh.groups?.length && mesh.pos?.length, key);
    if (mesh.uv?.length) assert.equal(mesh.uv.length * 3, mesh.pos.length * 2, key);
    for (const g of mesh.groups) {
      for (const slot of ['BaseMap', 'DefMap', 'ShadeMap', 'EmissionMap', 'LayerMap']) {
        const file = g[slot];
        if (file) check('models/' + file + (file.endsWith('.ktx') ? '.gz' : '.png'));
      }
    }
  }
  parts.add(key);
}
function validateMotion(name, kind, plan) {
  if (!name) return;
  assert(plan.motions.has(name) && motions.has(name), name);
  if (!tracks.has(name)) {
    const data = local('motions/' + name);
    for (const [key, track] of Object.entries(data)) {
      assert(track.rate > 0 && track.frames?.length, name);
      if (key === 'body') assert(track.frames.every((f) => f.human?.length === 137), name);
    }
    tracks.set(name, Object.keys(data));
  }
  assert(tracks.get(name).includes(kind), name + ': ' + kind);
}
function verify({ id, script, rows = [] }, lines = []) {
  const endings = /^adv_love_[\w-]+$/.test(id) ? local('ui/intro/' + id).endings : undefined;
  const reached = new Set();
  const clipsByName = new Map(sounds);
  for (const row of lines)
    for (const { label, url } of row.clips) if (api.has(label)) clipsByName.set(label, url);
  const conditions = script.match(/^\[branchgroup type=Condition/gm)?.length ?? 0;
  for (const line of script.split(/\r?\n/)) {
    const tag = /^\[(\w+)/.exec(line)?.[1];
    // Check short-lived cues even when branch trimming moves them between sample times.
    for (const [, kind, key] of line.matchAll(/\[(background|still|foreground) [^\]\n]*?\bsrc=([\w-]+)/g)) {
      if (kind === 'background') background(key);
      else {
        check('models/' + key + '.png');
        pictures.add(key);
      }
    }
    for (const [, kind, key] of line.matchAll(/\[(effect|proflare) (?:effect|flare)=([\w-]+)/g)) {
      const name = key.toLowerCase();
      if (kind === 'effect') {
        check('effects/' + name + '.bundle');
        effects.add(name);
      } else assert(presets[name]?.Elements?.length, name);
    }
    for (const [, key] of line.matchAll(
      / (?:others|body|face|hair|prop|assets|motion)=\s*((?:mot|mdl)_[\w-]+)/g
    )) {
      const model = key.startsWith('mdl_');
      assert((model ? models : motions).has(key), key);
      check((model ? 'models/' : 'motions/') + key + '.json');
    }
    if (['voice', 'se', 'bgm', 'bgmplay'].includes(tag)) {
      const key = / (?:voice|se|bgm)=([^\s\]]+)/.exec(line)?.[1].replace(/\.wav$/i, '');
      if (!key && tag === 'voice' && /"_duration":0(?:\.0+)?[,}]/.test(line)) continue;
      assert(clipsByName.has(key), key);
      audio.add(key);
    }
  }
  for (let mask = 0; mask < 2 ** conditions; mask++) {
    const route = Array.from({ length: conditions }, (_, i) => (mask >> i) & 1);
    const make = compile(script, rows, new Map(), clipsByName, route, id, presets, foregrounds);
    const plan = planScript(episodePlan(), make);
    assert(!plan.missing, id);
    for (const member of plan.cast.values()) {
      for (const part of [member.body, member.hair, member.face, member.prop, ...(member.extras ?? [])]) model(part);
    }
    function visit(answers) {
      const times = new Set([0]);
      const tl = make(answers, undefined, ({ tag, start, end }) => {
        if (full && /^(?:actor|camera|prop|background|effect|voice|proflare|still|foreground)/.test(tag)) {
          times.add(start + 0.00001);
          times.add((start + end) / 2);
        }
        if (
          /^(?:background.*|camera.*|actorlayoutgroup|actorupdategroup|actortween|actorlighting|coloradjustments|wind|effect|foreground|proflare|still|stilltween|flare|proplayoutgroup|propmotion|actorreplace|crossfade|bgmfade|shake|video)$/.test(
            tag
          )
        ) {
          times.add(end > start ? (start + end) / 2 : start + 0.000001);
        }
      });
      if (tl.decision) {
        tl.decision.choices.forEach((_, i) => visit([...answers, i]));
        return;
      }
      paths++;
      if (endings) {
        const rule = matchEnding(endings, answers);
        // Only some choices are terminal. Other answers continue to a later chapter.
        if (rule) {
          assert(rule.name, 'Empty ending name in ' + id);
          reached.add(rule);
        }
      }
      assert(Number.isFinite(tl.duration) && tl.duration > 0);
      for (const sound of tl.sounds) {
        if (sound.url && sound.start <= tl.duration && (sound.actor || sound.end > sound.start))
          assert(plan.audio.has(sound.url), 'Unprepared audio in ' + id);
      }
      for (const movie of tl.movies) {
        assert(plan.movies.has(movie.key), movie.key);
        assert(films.videos[movie.key], movie.key);
        check('movies/' + movie.key + '.mp4');
        clips.add(movie.key);
      }
      // The player renders full-length videos without a Unity stage. The
      // script may still contain a one-frame costume layout and voice actors.
      if (wholeMovie(tl)) return;
      assert(plan.stage, 'Unprepared stage in ' + id);
      if (answers.length || conditions) {
        for (const x of [0.1, 0.25, 0.5, 0.75, 0.9, 0.99]) times.add(x * tl.duration);
      }
      for (const t of times) {
        if (t >= tl.duration) continue;
        samples++;
        const f = tl.frame(t),
          camera = sceneCamera(f);
        const light = sceneLighting(f, lights);
        if (f.background) assert(plan.rooms.has(f.background) || plan.images.has(f.background), f.background);
        validateMotion(f.cameraAction?.motion, 'camera', plan);
        validateMotion(f.backgroundAction?.motion, 'bones', plan);
        assert(!f.partial, 'missing sound at ' + t);
        if (f.background) {
          const still = f.background.startsWith('env_adv_2d_');
          assert.equal(!!camera.environment, !still);
          if (still) assert(light?.backdrop, f.background);
          background(f.background);
        } else
          assert(
            f.pictures?.length || f.fade === 1 || tl.movies.some((m) => t >= m.start && t < m.end),
            'no scene at ' + t
          );
        for (const p of f.pictures ?? []) {
          assert(plan.images.has(p.name), p.name);
          if (p.name.startsWith('fgd_')) {
            assert(foregrounds[p.name] && p.layout?.scale.x > 0 && p.layout.scale.y > 0, p.name);
            assert(Number.isFinite(p.layout.position.x + p.layout.position.y), p.name);
          }
          check('models/' + p.name + '.png');
          pictures.add(p.name);
        }
        for (const p of f.effects ?? []) {
          assert(plan.effects.has(p.name), p.name);
          check('effects/' + p.name + '.bundle');
          effects.add(p.name);
        }
        for (const p of f.proFlares ?? []) assert(p.prefab?.Elements?.length && p.state?.transform, p.name);
        for (const p of f.props ?? []) {
          assert(models.has(p.model), p.model);
          assert(plan.cast.has(actorKey({ id: 'prop:' + p.id, body: p.model, standalone: true })), p.model);
          validateMotion(p.action?.motion, 'bones', plan);
        }
        for (const a of f.actors) {
          assert(plan.cast.has(actorKey(a)), actorKey(a) + ' at ' + t);
          const body = a.motion || a.heldPose?.motion;
          assert(body, id + ' ' + a.id + ' missing pose at ' + t);
          validateMotion(body, 'body', plan);
          validateMotion(a.previous?.motion, 'body', plan);
          validateMotion(a.additive?.motion, 'body', plan);
          if (a.faceCue?.explicit) validateMotion(a.faceCue.motion, 'face', plan);
        }
        assert(
          !JSON.stringify([
            f.camera ?? {},
            f.layout ?? {},
            f.capture ?? {},
            f.pictures ?? [],
            light ?? {},
          ]).includes(':null'),
          'invalid frame at ' + t
        );
      }
    }
    visit([]);
  }
  if (endings) {
    assert.equal(reached.size, endings.length, 'Unreachable ending in ' + id);
    endingChapters++;
    endingRules += reached.size;
  }
}
for (const file of files) {
  try {
    verify(json(data + 'stories/' + file), json(data + 'media/' + file).voices.lines);
  } catch (error) {
    console.error(file, error.message.slice(0, 200));
    process.exit(1);
  }
}
const interactivePaths = paths;
for (const episode of films.episodes ?? []) verify(episode);
const venues = local('mv/stages'), songs = local('mv/songs'), fitting = local('fitting');
let concerts = 0;
for (const sequence of Object.values(films.sequences ?? {})) {
  for (const cue of sequence) {
    if (typeof cue === 'string') {
      assert(files.includes(cue + '.json'), cue);
      continue;
    }
    const song = songs.find((s) => s.id === cue.songId) ?? local('mv/' + cue.songId + '/metadata');
    const { settings } = storyConcert(cue, song, venues, fitting);
    for (const { body, hair, face } of settings.cast) {
      for (const part of [body, hair, face]) model(part);
    }
    concerts++;
  }
}
console.log({
  stories: files.length,
  interactivePaths,
  endingChapters,
  endingRules,
  concerts,
  parts: parts.size,
  motions: tracks.size,
  films: paths - interactivePaths,
  samples,
  backgrounds: sceneKeys.size,
  overlays: pictures.size,
  effects: effects.size,
  movies: clips.size,
  audio: audio.size,
  files: verified.size,
});
