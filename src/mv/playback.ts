import { replayAsset } from '../shared/replay-assets';
import { captureConcert } from './screenshot';
import { read, createUnityPlayer, beginSegment, type EpisodeStage } from '../replay/runtime';
import { curveAt } from '../replay/facial';
import {
  applyEffects,
  createLighting,
  withStage,
  type LightingTimeline,
  type ReplayLighting,
  type StageEquipment,
} from './lighting';
import { trackPath, type Song, type Venue } from './catalog';
import {
  cameraAt,
  poses,
  cueAt,
  type AudioClip,
  type Motion,
  type Camera,
  type Layout,
  type Settings,
} from './timeline';

type AudioTrack = {
  properties: { volume: number };
  clips: AudioClip[];
  curves: {
    attribute: string;
    curve: {
      m_Curve: { time: number; value: number; inSlope: number | string; outSlope: number | string }[];
    };
  }[];
};
type Music = { duration: number; tracks: AudioTrack[] };
type Player = Awaited<ReturnType<typeof createUnityPlayer>>;
export type Capabilities = { lasers: boolean; focus: boolean };
type Hooks = {
  capabilities?: (value: Capabilities) => void;
  monitorError?: () => void;
  state: (waiting: boolean, failed: boolean) => void;
  time: (time: number, playing: boolean, shot: number) => void;
};
async function bytes(path: string, signal: AbortSignal) {
  const response = await fetch(replayAsset(path), { signal });
  if (!response.ok) throw Error(path);
  return response.arrayBuffer();
}
async function loadVenue(venue: Venue, signal: AbortSignal) {
  const [equipment, defaults] = await Promise.all([
    read<StageEquipment>(venue.path + 'equipment.json', signal),
    read<ReplayLighting>(venue.path + 'lighting.json', signal),
  ]);
  return (timeline: LightingTimeline, motion: Motion) => ({
    lights: createLighting(withStage(timeline, venue.profiles), equipment, defaults, motion),
    lasers: !!equipment.lasers?.some((laser) =>
      timeline.equipment.some((track) => track.ids.includes(laser.id) && track.clips.length > 0)
    ),
    defaults,
    venue,
  });
}
// Switch only the affected tracks when entering or leaving a small venue.
// This cache belongs to one concert. Large motion buffers and decoded music
// are shared across stages and released together when leaving the player.
export function concertLoader(song: Song, signal: AbortSignal, ctx: AudioContext, canvas?: HTMLCanvasElement) {
  let generation = 0;
  const files = new Map<string, Promise<unknown>>();
  function cached<T>(path: string, fetchFile: (path: string, signal: AbortSignal) => Promise<T>): Promise<T> {
    if (!files.has(path)) files.set(path, fetchFile(path, signal));
    return files.get(path) as Promise<T>;
  }
  return async (venue: Venue, quiet = false) => {
    const ticket = ++generation;
    let loaded = 0;
    const report = () => {
      if (!canvas || signal.aborted || ticket !== generation) return;
      canvas.dataset.replayTracks = String(loaded / 8);
      canvas.dispatchEvent(new CustomEvent('replay-tracks', { bubbles: true, detail: { loaded, total: 8 } }));
    };
    report();
    const complete = <T>(result: T) => {
      loaded++;
      report();
      return result;
    };
    const path = (file: string) => trackPath(song, venue, file, quiet);
    const [music, m, layout, camera, lighting, setup, binary] = await Promise.all([
      cached(path('audio.json'), read<Music>).then(complete),
      cached(path('motion/index.json'), read<Motion>).then(complete),
      cached(path('layout.json'), read<Layout>).then(complete),
      cached(path('camera.json'), read<Camera>).then(complete),
      cached(path('lighting.json'), read<LightingTimeline>).then(complete),
      loadVenue(venue, signal).then(complete),
      cached(path('motion/frames.bin'), (file) => bytes(file, signal)).then(complete),
    ]);
    const motion = poses(m, layout, new Float32Array(binary));
    if (
      m.rate !== camera.fps ||
      camera.shots.reduce((n, s) => n + s.count, 0) !== m.frames ||
      Math.abs(m.duration - music.duration) > 0.02
    )
      throw Error('Timeline mismatch');
    const clips = await Promise.all(
      music.tracks.flatMap((track) =>
        track.clips.map(async (clip) => {
          const buffer = await cached(path(clip.name + '.flac'), async (file) =>
            ctx.decodeAudioData(await bytes(file, signal))
          );
          const volume = track.curves.find((c) => c.attribute === 'volume')?.curve.m_Curve;
          const keys = volume?.map(({ time, value, inSlope, outSlope }): [number, number, number, number] => [
            time,
            value,
            Number(inSlope),
            Number(outSlope),
          ]);
          return {
            clip,
            buffer,
            gain: (t: number) => clip.properties.volume * (keys ? curveAt(keys, t) : track.properties.volume),
          };
        })
      )
    );
    return complete({ motion, ...setup(lighting, m), camera, clips, m, quiet });
  };
}

export type PreparedConcert = {
  stage: EpisodeStage;
  scene: Awaited<ReturnType<ReturnType<typeof concertLoader>>>;
  context: AudioContext;
  monitor?: HTMLVideoElement;
};

export function mountConcert(
  host: HTMLElement,
  song: Song,
  settings: Settings,
  hooks: Hooks,
  range?: { start: number; end: number },
  prepared?: PreparedConcert
) {
  const controller = new AbortController();
  const canvas = prepared?.stage.canvas ?? Object.assign(document.createElement('canvas'), { id: 'concert-' + crypto.randomUUID() });
  const video = prepared?.monitor ?? document.createElement('video');
  // The media CDN and the Worker have different origins. Set CORS mode
  // *before* assigning src or WebGL will reject even a playable video.
  if (!prepared) video.crossOrigin = 'anonymous';
  canvas.hidden = false;
  Object.assign(video, {
    muted: true,
    playsInline: true,
    preload: 'auto',
  });
  const surface = Object.assign(canvas, { concertVideo: video as HTMLVideoElement | null, concertTime: -1 });
  host.append(canvas);
  const ctx = prepared?.context ?? new AudioContext(),
    master = ctx.createGain();
  master.connect(ctx.destination);
  let sources: AudioBufferSourceNode[] = [];
  const load = concertLoader(song, controller.signal, ctx, canvas);
  let player: Player | undefined, scene: Awaited<ReturnType<typeof load>> | undefined;
  let active = true,
    revealed = false,
    waiting = true,
    loading = false,
    playing = false,
    wantsPlay = false,
    dirty = true,
    failed = false;
  const startAt = range?.start ?? 0;
  let frame = -1,
    elapsed = startAt,
    rate = 1,
    origin = 0,
    raf = 0;
  let options = settings;
  function resize() {
    const height = options.resolution;
    const width = options.outputWidth ?? Math.round((height * 16) / 9);
    const scale = options.aa?.startsWith('ssaa') ? 2 : 1;
    if (canvas.height !== height * scale || canvas.width !== width * scale) {
      canvas.width = width * scale;
      canvas.height = height * scale;
    }
    return { modelAA: options.aa, displayWidth: width, displayHeight: height };
  }
  let switching = false;
  let revision = 0;
  let monitorFailed = !!prepared && !prepared.monitor;
  const monitor = () => !monitorFailed && options.monitor && song.screen && options.venue.screen;
  function disableMonitor() {
    if (!active || monitorFailed) return;
    monitorFailed = true;
    video.pause();
    surface.concertVideo = null;
    dirty = true;
    hooks.monitorError?.();
  }
  video.addEventListener('error', disableMonitor, { signal: controller.signal });
  canvas.addEventListener('monitor-error', disableMonitor, { signal: controller.signal });
  function loadMonitor() {
    if (prepared || !monitor()) return;
    if (!video.src) video.src = replayAsset('mv/' + song.id + '/screen.mp4');
  }
  // Upload once per decoded frame. currentTime advances at display rate even
  // when a 30 fps monitor is held for several display refreshes.
  let videoFrame = 0, pendingVideo = true;
  function onVideoFrame() {
    pendingVideo = true;
    if (!playing) dirty = true;
    videoFrame = video.requestVideoFrameCallback(onVideoFrame);
  }
  if (typeof video.requestVideoFrameCallback === 'function' && song.screen)
    videoFrame = video.requestVideoFrameCallback(onVideoFrame);
  loadMonitor();
  const duration = () => range?.end ?? scene?.m.duration ?? song.duration;
  const time = () => (playing ? Math.min(duration(), elapsed + (ctx.currentTime - origin) * rate) : elapsed);
  function stop() {
    elapsed = time();
    playing = false;
    for (const source of sources) source.stop();
    sources = [];
    video.pause();
  }
  function start() {
    if (
      !scene ||
      switching ||
      !revealed ||
      waiting ||
      !active ||
      playing ||
      failed ||
      !wantsPlay ||
      ctx.state !== 'running'
    )
      return;
    if (elapsed >= duration()) elapsed = startAt;
    origin = ctx.currentTime;
    for (const { clip, buffer, gain } of scene.clips) {
      const cue = cueAt(clip, elapsed, rate);
      const t0 = Math.max(elapsed, clip.start);
      if (!cue || t0 >= duration()) continue;
      const at = origin + cue.delay;
      const source = ctx.createBufferSource(),
        level = ctx.createGain();
      source.buffer = buffer;
      source.playbackRate.value = clip.speed * rate;
      const seconds = cue.length / clip.speed;
      // Schedule fades in audio time so they stay accurate even if WebGL is busy.
      if (gain(t0) === gain(t0 + seconds / 2) && gain(t0) === gain(t0 + seconds)) level.gain.value = gain(t0);
      else {
        const curve = new Float32Array(Math.max(2, Math.ceil(seconds * 60)));
        for (let j = 0; j < curve.length; j++) curve[j] = gain(t0 + (seconds * j) / (curve.length - 1));
        level.gain.setValueCurveAtTime(curve, at, seconds / rate);
      }
      source.connect(level).connect(master);
      source.start(at, cue.offset, cue.length);
      sources.push(source);
    }
    playing = true;
    dirty = true;
  }
  function setPlaying(on: boolean) {
    wantsPlay = on;
    if (on) void ctx.resume().then(start).catch(fail);
    else stop();
    dirty = true;
  }
  function fail() {
    if (!active) return;
    stop();
    failed = true;
    hooks.state(false, true);
  }
  function status(e: Event) {
    const detail = (e as CustomEvent<{ waiting: boolean; missing: boolean }>).detail;
    if (detail.missing) {
      fail();
      return;
    }
    waiting = detail.waiting;
    if (waiting) stop();
    else start();
    dirty = true;
    hooks.state(waiting || switching, false);
  }
  function activate(next: Awaited<ReturnType<typeof load>>) {
    scene = next;
    hooks.capabilities?.({ lasers: next.lasers, focus: next.camera.shots.some((shot) => !!shot.focus) });
  }
  async function switchVenue(venue: Venue) {
    if (!scene || !active || failed || prepared) return;
    const ticket = ++revision;
    switching = true;
    stop();
    hooks.state(true, false);
    try {
      const next = await load(venue, options.quiet);
      if (!active || ticket !== revision) return;
      activate(next);
      frame = -1;
      dirty = true;
      switching = false;
      // Unity sends a status event only on changes. Cached scenes can already be ready.
      hooks.state(waiting, false);
      start();
    } catch {
      if (ticket === revision) fail();
    }
  }
  canvas.addEventListener('replay-status', status);
  video.onseeked = () => {
    pendingVideo = true;
    dirty = true;
  };
  let captureStamp = 0;
  const tick = () => {
    if (!active || !player || !scene || failed) return;
    const t = time(),
      { m, lights, defaults, camera, motion } = scene;
    if (t >= duration() && playing) {
      wantsPlay = false;
      stop();
      // The last sampled frame can already be visible before the clock ends.
      // Still notify the controls and the next scripted scene exactly at the cut.
      dirty = true;
    }
    const n = Math.min(m.frames - 1, Math.floor(t * m.rate + 1e-6));
    if (!switching && (dirty || waiting || frame !== n)) {
      dirty = false;
      const sec = n / m.rate;
      const actors = motion(n, options.cast, frame);
      const target = actors[options.followSlot];
      const shot = cameraAt(camera, n, options, target && target.transform.position.y + target.move[1]);
      const fx = lights(sec, undefined, options.effects);
      const decodeScreen = monitor() && fx.decodeScreen;
      if (decodeScreen) {
        if (!video.seeking && Math.abs(video.currentTime - sec) > (playing ? 0.12 : 1 / 60))
          video.currentTime = sec;
        if (playing && video.paused) {
          video.playbackRate = rate;
          void video.play().catch((error) => {
            if (error?.name !== 'AbortError' && active && playing && monitor()) disableMonitor();
          });
        }
      } else if (!video.paused) video.pause();
      const concert = {
        ...shot.concert,
        environment: options.lights ? fx.environment : [0.07, 0.07, 0.07],
        realLights: options.lights ? fx.realLights : null,
        beams: options.lights ? fx.beams : null,
        audience: options.audience ? fx.audience : null,
        screen: monitor() ? fx.screen : 0,
      };
      const upload = concert.screen > 0 && (!videoFrame || pendingVideo) && video.readyState >= 2 && !video.seeking;
      surface.concertVideo = upload ? video : null;
      if (upload && !waiting) pendingVideo = false;
      const payload = {
        ...resize(),
        camera: shot.camera,
        concert,
        stamp: Math.round(sec * 1e6) + captureStamp,
        clock: sec,
        environment: scene.venue.environment,
        lighting: applyEffects(options.lights ? fx.lighting : defaults, options.effects),
        actors,
      };
      player.SendMessage('Replay', 'Show', JSON.stringify(payload));
      if (!waiting) frame = n;
      hooks.time(t, playing, shot.index);
    }
    raf = requestAnimationFrame(() => {
      try {
        tick();
      } catch {
        fail();
      }
    });
  };
  function disposePlayer(instance: Player) {
    canvas.hidden = true;
    document.body.append(canvas);
    void instance.Quit().finally(() => canvas.remove());
  }
  Promise.resolve()
    .then(async () => {
      if (!active) return;
      resize();
      if (prepared) {
        player = prepared.stage.player;
        beginSegment(prepared.stage);
        activate(prepared.scene);
        tick();
        return;
      }
      loading = true;
      const results = await Promise.all([
        load(options.venue, options.quiet),
        createUnityPlayer(canvas)
          .catch((error) => {
            loading = false;
            canvas.remove();
            throw error;
          })
          .then((instance) => {
            loading = false;
            if (!active || failed) disposePlayer(instance);
            else player = instance;
          }),
      ]);
      activate(results[0]);
      if (results[0].venue.id !== options.venue.id || results[0].quiet !== !!options.quiet)
        void switchVenue(options.venue);
      if (active && !failed) tick();
    })
    .catch(fail);
  const hide = () => {
    if (document.hidden) setPlaying(false);
  };
  document.addEventListener('visibilitychange', hide);
  return {
    setPlaying,
    screenshot() {
      return captureConcert(canvas, controller.signal, () => {
        // Also request an end-of-frame notification when the clock is paused.
        captureStamp = captureStamp ? 0 : 0.5;
        dirty = true;
      });
    },
    setSpeed(next: number) {
      if (rate === next || !Number.isFinite(next) || next <= 0) return;
      stop();
      rate = next;
      start();
      dirty = true;
    },
    reveal() {
      revealed = true;
      start();
    },
    seek(t: number) {
      stop();
      elapsed = Math.max(startAt, Math.min(t, duration()));
      frame = -1;
      dirty = true;
      start();
    },
    volume(value: number, silent: boolean) {
      master.gain.value = silent ? 0 : value;
    },
    update(next: Settings) {
      if (next.cast !== options.cast) frame = -1;
      const previous = options;
      options = next;
      if (next.monitor && !previous.monitor && monitorFailed && !prepared) {
        monitorFailed = false;
        video.removeAttribute('src');
        surface.concertTime = -1;
      }
      loadMonitor();
      if (next.venue.id !== previous.venue.id || !!next.quiet !== !!previous.quiet)
        void switchVenue(next.venue);
      if (next.monitor !== previous.monitor || next.venue.id !== previous.venue.id) {
        pendingVideo = true;
        if (!monitor()) video.pause();
      }
      dirty = true;
    },
    dispose() {
      active = false;
      controller.abort();
      if (videoFrame) video.cancelVideoFrameCallback(videoFrame);
      surface.concertVideo = null;
      cancelAnimationFrame(raf);
      stop();
      document.removeEventListener('visibilitychange', hide);
      canvas.removeEventListener('replay-status', status);
      master.disconnect();
      video.onseeked = null;
      if (prepared) {
        if (canvas.parentElement === host) canvas.remove();
        return;
      }
      video.removeAttribute('src');
      video.load();
      void ctx.close();
      if (player) disposePlayer(player);
      else if (loading) {
        canvas.hidden = true;
        document.body.append(canvas);
      } else canvas.remove();
    },
  };
}
