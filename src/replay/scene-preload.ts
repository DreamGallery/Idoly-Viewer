import { replayAsset } from '../shared/replay-assets';
import { read, createUnityPlayer, warmEpisode, type EpisodeStage, type Player } from './runtime';
import { decodedVoice, type Voice } from './lips';
import { indexedVoice } from './voice-source';
import { loadRange, planVoiceRanges } from '../shared/voice-bank';
import { prepareVideo, type EpisodeAudio } from './episode-media';
import type { EpisodePlan } from './episode-plan';
import type { Motion, Clip } from './motion';
import type { Lighting } from './scene';
import type { FaceTracks } from './facial';
import type { PerformanceData } from './episode-concert';

export type PreparedScene = {
  audio: EpisodeAudio;
  images: ReadonlyMap<string, string>;
  styles: Record<string, string>;
  stage?: EpisodeStage;
  movies: Map<string, HTMLVideoElement>;
  concert?: PerformanceData & { stage: EpisodeStage };
};

async function runQueue(tasks: (() => Promise<void>)[], signal: AbortSignal, progress: (n: number) => void) {
  const pending = tasks.values();
  let done = 0;
  async function worker() {
    for (const task of pending) {
      signal.throwIfAborted();
      await task();
      progress(++done / tasks.length);
    }
  }
  await Promise.all(Array.from({ length: Math.min(6, tasks.length) }, worker));
}

async function playerFor(plan: EpisodePlan, signal: AbortSignal, update: (value: number) => void) {
  const canvas = document.createElement('canvas');
  canvas.id = 'episode-' + crypto.randomUUID();
  canvas.hidden = true;
  document.body.append(canvas);
  const loading = (e: Event) => update((e as CustomEvent<number>).detail * 0.22);
  canvas.addEventListener('replay-progress', loading);
  let player: Player;
  try {
    player = await createUnityPlayer(canvas);
  } catch (error) {
    canvas.remove();
    throw error;
  } finally {
    canvas.removeEventListener('replay-progress', loading);
  }
  function dispose() {
    canvas.hidden = true;
    document.body.append(canvas);
    void player.Quit().finally(() => canvas.remove());
  }
  if (signal.aborted) {
    dispose();
    signal.throwIfAborted();
  }
  signal.addEventListener('abort', dispose, { once: true });
  await warmEpisode(player, canvas, plan, signal, (n) => update(0.22 + n * 0.78));
  return { canvas, player };
}

export function sceneAudio(signal: AbortSignal) {
  signal.throwIfAborted();
  const context = new AudioContext({ sampleRate: 48000 });
  signal.addEventListener('abort', () => void context.close(), { once: true });
  return context;
}

type SceneRequest = {
  plan: EpisodePlan;
  context: AudioContext;
  signal: AbortSignal;
  onProgress?: (ratio: number) => void;
  interfaceImages: ReadonlyMap<string, string>;
  loadFonts: () => Promise<unknown>;
  loadConcert?: () => Promise<PerformanceData>;
};

export async function prepareScene({
  plan,
  context,
  signal,
  interfaceImages,
  loadFonts,
  onProgress = () => {},
  loadConcert,
}: SceneRequest): Promise<PreparedScene> {
  const buffers = new Map<string, AudioBuffer>(),
    speech = new Map<string, Voice>();
  const movies = new Map<string, HTMLVideoElement>(),
    motions = new Map<string, Motion>();
  signal.throwIfAborted();
  const images = new Map<string, string>();
  const styles: Record<string, string> = {};
  signal.addEventListener(
    'abort',
    () => {
      for (const source of images.values()) URL.revokeObjectURL(source);
      images.clear();
      buffers.clear();
      speech.clear();
      motions.clear();
      movies.clear();
    },
    { once: true }
  );
  let concert: PerformanceData | undefined;
  if (plan.missing) throw Error('The story audio index is incomplete');
  let stageRatio = plan.stage || loadConcert ? 0 : 1,
    filesRatio = 0;
  const report = () => onProgress(0.04 + stageRatio * 0.54 + filesRatio * 0.4);
  report();
  const stageData = {
    motions,
    speech,
    lighting: {} as Record<string, Lighting>,
    idle: [] as Clip[],
    tracks: undefined as FaceTracks | undefined,
  };
  const tasks: (() => Promise<void>)[] = [
    async () => {
      await loadFonts();
    },
  ];
  if (loadConcert) {
    const load = loadConcert;
    tasks.push(async () => {
      concert = await load();
    });
  }
  if (plan.stage) {
    tasks.push(async () => {
      stageData.lighting = await read('lighting.json', signal);
    });
    if (plan.cast.size) {
      tasks.push(async () => {
        stageData.idle = (await read<{ clips: Clip[] }>('idle.json', signal)).clips;
      });
      tasks.push(async () => {
        stageData.tracks = await read('talk.json', signal);
      });
    }
  }
  for (const key of plan.movies)
    tasks.push(async () => {
      if (!/^[\w-]+$/.test(key)) throw Error('Invalid movie');
      movies.set(key, await prepareVideo(replayAsset('movies/' + key + '.mp4'), signal));
    });
  for (const key of plan.motions)
    tasks.push(async () => {
      if (!/^[\w-]+$/.test(key)) throw Error('Invalid motion');
      motions.set(key, await read<Motion>('motions/' + key + '.json', signal));
    });
  function remember(url: string, buffer: AudioBuffer) {
    signal.throwIfAborted();
    buffers.set(url, buffer);
    if (plan.speech.has(url)) speech.set(url, decodedVoice(buffer));
  }
  const indexed: string[] = [];
  for (const url of plan.audio) {
    if (indexedVoice(url)) indexed.push(url);
    else
      tasks.push(async () => {
        const response = await fetch(url, { signal });
        if (!response.ok) throw Error('Audio unavailable');
        remember(url, await context.decodeAudioData(await response.arrayBuffer()));
      });
  }
  const nativeVorbis =
    indexed.length && document.createElement('audio').canPlayType('audio/ogg; codecs="vorbis"');
  for (const range of planVoiceRanges(indexed))
    tasks.push(async () => {
      for (const { url, vorbis } of await loadRange(range, signal)) {
        signal.throwIfAborted();
        // Native decoding takes ownership of the Ogg buffer. Older WebKit
        // instead uses libvorbis in memory without an intermediate WAV.
        if (nativeVorbis) remember(url, await context.decodeAudioData(vorbis.buffer));
        else {
          const { decodeVorbis } = await import('../shared/vorbis-fallback');
          const { channelData, samplesDecoded, sampleRate } = await decodeVorbis(vorbis);
          const audio = context.createBuffer(channelData.length, samplesDecoded, sampleRate);
          channelData.forEach((data, i) => audio.copyToChannel(data, i));
          remember(url, audio);
        }
      }
    });
  // CSS masks and <img> have different fetch modes. Pin one object URL for
  // both so a choice, a log entry or a seek never revalidates over HTTP.
  for (const [url, variable] of interfaceImages)
    tasks.push(async () => {
      const response = await fetch(url, { signal });
      if (!response.ok) {
        if (!variable && response.status === 404) return;
        throw Error('Story image unavailable');
      }
      const bytes = await response.blob();
      signal.throwIfAborted();
      const source = URL.createObjectURL(bytes);
      images.set(url, source);
      if (variable) styles[variable] = 'url(' + source + ')';
      const image = new Image();
      image.src = source;
      await image.decode();
    });
  const [renderer] = await Promise.all([
    plan.stage || loadConcert
      ? playerFor(plan, signal, (n) => {
          stageRatio = n;
          report();
        })
      : undefined,
    runQueue(tasks, signal, (n) => {
      filesRatio = n;
      report();
    }),
  ]);
  signal.throwIfAborted();
  const stage = renderer && { ...renderer, ...stageData };
  return {
    audio: { context, buffers },
    stage,
    movies,
    images,
    styles,
    concert: concert && stage ? { ...concert, stage } : undefined,
  };
}
