import { sceneCamera, sceneLayout, sceneLighting, type Lighting } from './scene';
import { bodySample, faceSample, transformAt, motionHistory, type Clip, type Motion } from './motion';
import { voices, type Voice, type SpeechTick } from './lips';
import { actorKey, type EpisodePlan } from './episode-plan';
import { applyBlink, applySpeech, speechGesture, type FaceTracks } from './facial';
import { replayBase as base, prepareReplayAssets, readReplay as read, unityResource } from '../shared/replay-assets';
import { resourceUrl } from '../shared/resource-snapshot';
import { dialogueIdle } from './dialogue-idle';
import type { RenderViewport } from './viewport';
import type { Actor, Frame, Target } from './timeline';

export { base, read };
const pendingMotions = new Map<string, Promise<Motion>>();
export function readMotion(name: string): Promise<Motion> {
  const cached = pendingMotions.get(name);
  if (cached) return cached;
  const result = read<Motion>('motions/' + name + '.json').catch((error) => {
    pendingMotions.delete(name);
    throw error;
  });
  if (pendingMotions.size >= 12) pendingMotions.delete(pendingMotions.keys().next().value!);
  pendingMotions.set(name, result);
  return result;
}
export type Animated = Actor & { move: number[]; human: number[]; weights: Record<string, number> };
// Single-character previews advance only once the requested body is in cache.
export type Animate = (frame: Frame, clip: Clip, delta: number) => Frame;
export type Stage = {
  draw: (frame: Frame, actors: Animated[], stamp: number, viewport: RenderViewport) => void;
  dispose: () => void;
  name: string;
};
export type EpisodeStage = {
  canvas: HTMLCanvasElement;
  player: Player;
  motions: Map<string, Motion>;
  lighting: Record<string, Lighting>;
  idle: Clip[];
  tracks?: FaceTracks;
  speech: ReadonlyMap<string, Voice>;
};
export type Player = {
  SendMessage: (object: string, method: string, arg: string) => void;
  Quit: () => Promise<void>;
};
declare global {
  interface Window {
    createUnityInstance?: (
      canvas: HTMLCanvasElement,
      config: object,
      progress?: (value: number) => void
    ) => Promise<Player>;
  }
}
let loader: Promise<void> | undefined;
export async function createUnityPlayer(canvas: HTMLCanvasElement): Promise<Player> {
  await prepareReplayAssets();
  Object.assign(canvas, { replayResource: unityResource });
  const prefix = base + 'Build/Replay';
  loader ??= new Promise<void>((resolve, reject) => {
    const s = document.createElement('script');
    s.src = prefix + '.loader.js';
    s.onload = () => resolve();
    s.onerror = () => {
      s.remove();
      loader = undefined;
      reject(Error());
    };
    document.head.appendChild(s);
  });
  await loader;
  // Unity can report the first request in the same frame that opens the
  // waiting overlay. Retain it only for the current loading interval.
  canvas.addEventListener('replay-status', () => {
    delete canvas.dataset.replayAssets;
  });
  canvas.addEventListener('replay-assets', (event) => {
    const { loaded, total } = (event as CustomEvent<{ loaded: number; total: number }>).detail;
    if (total > 0) canvas.dataset.replayAssets = String(loaded / total);
  });
  const player = await window.createUnityInstance!(
    canvas,
    {
      dataUrl: prefix + '.data',
      frameworkUrl: prefix + '.framework.js',
      codeUrl: prefix + '.wasm',
      productName: 'Replay',
      companyName: 'Viewer',
      productVersion: '1',
      matchWebGLToCanvasSize: false,
      webglContextAttributes: { alpha: true, premultipliedAlpha: false },
    },
    (value) => canvas.dispatchEvent(new CustomEvent('replay-progress', { bubbles: true, detail: value }))
  );
  if (base !== '/replay-local/') player.SendMessage('Replay', 'AssetRoot', base);
  return player;
}

export function beginSegment(stage: Pick<EpisodeStage, 'canvas' | 'player'>) {
  delete stage.canvas.dataset.presentedUs;
  stage.player.SendMessage('Replay', 'BeginSegment', '');
}

export function warmEpisode(
  player: Player, canvas: HTMLCanvasElement, plan: EpisodePlan, signal: AbortSignal,
  progress: (fraction: number) => void
) {
  return new Promise<void>((resolve, reject) => {
    signal.throwIfAborted();
    let timeout: number;
    let completed = 0, groups = 0, high = 0;
    function report(fraction: number) {
      watch();
      if (fraction > high) progress((high = fraction));
    }
    function loading(event: Event) {
      const { loaded, total } = (event as CustomEvent).detail;
      if (total > 0 && groups > 0)
        report((completed + 0.9 * loaded / total) / groups);
    }
    function finish(error?: Error) {
      clearTimeout(timeout);
      signal.removeEventListener('abort', abort);
      canvas.removeEventListener('replay-prepared', prepared);
      canvas.removeEventListener('replay-assets', loading);
      canvas.removeEventListener('webglcontextlost', lost);
      if (error) reject(error);
      else resolve();
    }
    function abort() { finish(signal.reason); }
    function lost() { finish(Error('WebGL context lost')); }
    function watch() {
      clearTimeout(timeout);
      timeout = window.setTimeout(() => finish(Error('Scene preparation stalled')), 180_000);
    }
    function prepared(event: Event) {
      const { failed, loaded, total } = (event as CustomEvent).detail;
      if (failed) return finish(Error('Unable to prepare episode assets'));
      completed = loaded;
      groups = total;
      report(loaded / total);
      if (loaded === total) finish();
    }
    canvas.addEventListener('webglcontextlost', lost);
    canvas.addEventListener('replay-prepared', prepared);
    canvas.addEventListener('replay-assets', loading);
    signal.addEventListener('abort', abort, { once: true });
    watch();
    try {
      player.SendMessage('Replay', 'PrepareEpisode', JSON.stringify({
        actors: [...plan.cast.values()], rooms: [...plan.rooms], images: [...plan.images],
        effects: [...plan.effects], concert: plan.concert, audience: plan.audience,
      }));
    } catch (error) {
      finish(error as Error);
    }
  });
}

async function unity(canvas: HTMLCanvasElement, lighting: Record<string, Lighting>, episode?: EpisodeStage): Promise<Stage> {
  const player = episode?.player ?? await createUnityPlayer(canvas);
  if (episode) beginSegment(episode);
  const pick = (event: Event) => {
    const point = (event as CustomEvent<{ x: number; y: number }>).detail;
    player.SendMessage('Replay', 'PickModel', JSON.stringify(point));
  };
  canvas.addEventListener('model-pick', pick);
  let source = '',
    disposed = false;
  const background = (url: string) => {
    source = url;
    if (!url || url.startsWith('env_adv_2d_')) {
      player.SendMessage('Replay', 'Background', url);
      return;
    }
    const image = new Image();
    image.crossOrigin = 'anonymous';
    image.onload = () => {
      if (disposed || source !== url) return;
      const plane = document.createElement('canvas');
      plane.width = image.naturalWidth;
      plane.height = image.naturalHeight;
      plane.getContext('2d')!.drawImage(image, 0, 0);
      player.SendMessage('Replay', 'Background', plane.toDataURL('image/jpeg', 0.97).split(',')[1]);
    };
    image.src = url;
  };
  return {
    name: 'Unity WebGL',
    dispose: () => {
      disposed = true;
      canvas.removeEventListener('model-pick', pick);
      if (episode) return;
      canvas.hidden = true;
      document.body.append(canvas);
      void player.Quit().finally(() => canvas.remove());
    },
    draw: (f, actors, stamp, viewport) => {
      const url = f.background?.startsWith('env_adv_2d_')
        ? episode || lighting[f.background]?.backdrop
          ? f.background
          : resourceUrl('/api/media/image/' + f.background + '.webp')
        : '';
      if (source !== url) background(url);
      player.SendMessage(
        'Replay',
        'Show',
        JSON.stringify({
          lighting: sceneLighting(f, lighting),
          story: f.story,
          resident: f.resident,
          wind: f.wind,
          effects: f.effects,
          proFlares: f.proFlares,
          pictures: f.pictures,
          saveCut: f.saveCut ?? 0,
          cut: f.crossfade?.at ?? 0,
          cutMix: f.crossfade?.mix ?? 1,
          backgroundBones: f.backgroundBones,
          studio: !f.background && !f.capture,
          studioGrid: f.studioGrid,
          modelAA: f.modelQuality?.aa ?? viewport.aa,
          layout: sceneLayout(f, viewport),
          displayWidth: viewport.width,
          displayHeight: viewport.height,
          clock: f.rigClock ?? f.time ?? -1,
          fade: f.fade,
          fadeColor: f.fadeColor,
          stamp,
          camera: f.camera,
          ...sceneCamera(f),
          actors: [
            ...actors,
            ...(f.props ?? []).map((p) => ({
              id: 'prop:' + p.id,
              body: p.model,
              standalone: true,
              transform: p.transform,
              bones: p.bones,
              human: [],
              move: [],
              weights: {},
              opacity: 1,
              faceCue: undefined,
            })),
          ].map((a) => ({
            ...a,
            faceCue: undefined,
            heldPose: undefined,
            opacity: a.opacity ?? 1,
            transform: a.transform ?? {
              position: { x: 0, y: 0, z: 0 },
              rotation: { x: 0, y: 0, z: 0 },
              scale: { x: 1, y: 1, z: 1 },
            },
            hashes: Object.keys(a.weights),
            values: Object.values(a.weights),
            weights: undefined,
          })),
        })
      );
    },
  };
}

async function interactiveAssets() {
  const [models, motions, lighting, idle, tracks] = await Promise.all([
    read<string[]>('models.json'),
    read<string[]>('motions.json'),
    read<Record<string, { backdrop?: boolean }>>('lighting.json').catch(() => ({})),
    read<{ clips: Clip[] }>('idle.json')
      .then((data) => data.clips)
      .catch(() => []),
    read<FaceTracks>('talk.json').catch(() => undefined),
  ]);
  return { models: new Set(models), motionNames: new Set(motions), lighting, idle, tracks };
}

export async function createStage(
  canvas: HTMLCanvasElement,
  report: (label: string, partial: boolean) => void,
  episode?: EpisodeStage
) {
  const interactive = episode ? undefined : await interactiveAssets();
  const { lighting, idle, tracks } = episode ?? interactive!;
  const knownModel = (key: string) => !interactive || interactive.models.has(key);
  const failed = new Set<string>();
  let lastCut = 0,
    requestedCut = 0;
  const stage = await unity(canvas, lighting, episode),
    lips = voices(episode?.speech);
  const idleAtLineEnd = dialogueIdle();
  const cache = new Map<string, Motion | null>();
  let waiting = false;
  function get(name?: string) {
    if (!name) return;
    // No demand loading on the ADV clock, even if a script is invalid.
    if (episode) return episode.motions.get(name);
    if (!interactive?.motionNames.has(name) || failed.has(name)) return;
    if (!cache.has(name)) {
      cache.set(name, null);
      readMotion(name)
        .then((m) => cache.set(name, m))
        .catch(() => {
          failed.add(name);
          cache.delete(name);
        });
    }
    const motion = cache.get(name);
    if (motion === null) waiting = true;
    return motion ?? undefined;
  }
  let status = '';
  let lastTick = 0;
  let previousTicks: readonly number[] | undefined;
  return {
    dispose: () => {
      lips.dispose();
      stage.dispose();
    },
    draw: (f: Frame, viewport: RenderViewport, animate?: Animate, modelStamp?: number) => {
      waiting = false;
      if (animate) {
        const now = performance.now();
        const dt = lastTick ? Math.min((now - lastTick) / 1000, 0.1) : 0;
        lastTick = now;
        const clip = get(f.actors[0]?.motion)?.body;
        if (waiting) return;
        if (clip) f = animate(f, clip, dt);
      }
      let decoding = false;
      const presentedUs = Number(canvas.dataset?.presentedUs);
      // The outgoing image is sampled just before the cut even on a direct seek.
      if (!f.crossfade) lastCut = requestedCut = 0;
      if (f.crossfade && f.sampleAt && f.crossfade.at > 0 && lastCut !== f.crossfade.at) {
        const t = Math.max(0, f.crossfade.at - 0.00001);
        if (requestedCut === f.crossfade.at && presentedUs === Math.round(t * 1e6)) lastCut = f.crossfade.at;
        else f = { ...f.sampleAt(t), sampleAt: f.sampleAt, crossfade: undefined, saveCut: f.crossfade.at };
      }
      if (f.story) f = idleAtLineEnd(f, performance.now() / 1000);
      let partial = !!f.partial;
      const bones = (action?: Frame['backgroundAction']) => {
        if (!action) return;
        const track = get(action.motion)?.bones;
        if (!track) {
          partial = true;
          return;
        }
        return transformAt(track, action.elapsed);
      };
      if (f.props || f.backgroundAction) {
        f = {
          ...f,
          backgroundBones: bones(f.backgroundAction),
          props: f.props?.flatMap((p) => {
            if (!knownModel(p.model)) {
              partial = true;
              return [];
            }
            return [{ ...p, bones: bones(p.action) }];
          }),
        };
      }
      if (f.cameraAction) {
        const track = get(f.cameraAction.motion)?.camera;
        if (!track) partial = true;
        else {
          const [x, y, z, qx, qy, qz, qw, focalLength] = transformAt(track, f.cameraAction.elapsed).values;
          f = {
            ...f,
            camera: {
              ...f.camera,
              focalLength,
              quaternion: [qx, qy, qz, qw],
              transform: {
                position: { x, y, z },
                rotation: { x: 0, y: 0, z: 0 },
                scale: { x: 1, y: 1, z: 1 },
              },
            },
          };
        }
      }
      const restartAll =
        previousTicks !== f.recordedTicks ||
        (f.recordedTicks !== undefined && Math.round((f.time ?? 0) * 1e6) !== presentedUs);
      const history =
        restartAll || !f.recordedTicks ? motionHistory(f, restartAll ? NaN : presentedUs / 1e6) : undefined;
      // On a return to camera the last presented time belongs to a different
      // layout. Reconstruct the missing steps for the returning actor only.
      const returning = (actor: Actor) =>
        !f.recordedTicks &&
        actor.visibleSince !== undefined &&
        Math.round(actor.visibleSince * 1e6) > presentedUs;
      const entryHistory = f.actors.some(returning) ? motionHistory(f, NaN) : undefined;
      function gesture(actor: Actor) {
        if (actor.gesture) {
          const { offset, weight, take } = actor.gesture;
          return speechGesture(tracks, offset, weight, take);
        }
        // HomeTalk has an audio clock and no ADV mixer.
        if ((f.audioClock || f.time === undefined) && actor.voice) {
          const { url, offset } = actor.voice;
          return speechGesture(tracks, offset, lips.sample(url, offset));
        }
      }
      const placements = new Map<number, Frame>();
      function gaze(actor: Actor) {
        const look = actor.look;
        if (!look || !(look.weight > 0)) return;
        const time = look.sampleTime;
        let scene = placements.get(time);
        if (!scene) {
          scene = f.sampleAt?.(time) ?? f;
          placements.set(time, scene);
        }
        const placement = (scene.rigActors?.get(actor.id) ?? scene.actors.find((a) => a.id === actor.id))
          ?.transform;
        const point = (p: Target) => {
          if (p.type !== 2) return p;
          const other =
            (p.actorId && scene.rigActors?.get(p.actorId)) || scene.actors.find((a) => a.id === p.actorId);
          if (!other) return p;
          const sample = bodySample(other, get, idle);
          const key = actorKey(other);
          const subject = {
            key,
            transform: other.transform,
            placed: !!other.transform,
            human: sample?.human,
            move: sample?.move,
          };
          return { ...p, bones: p.bones ?? 10, subject };
        };
        const camera = scene.camera?.transform.position;
        return {
          ...look,
          ...point(look),
          previous: look.previous && point(look.previous),
          placement,
          hasPlacement: !!placement,
          hasPrevious: !!look.previous,
          camera,
          hasCamera: !!camera,
        };
      }
      const actors = f.actors.flatMap((actor) => {
        const { body, face, hair, elapsed = 0 } = actor;
        if (![body, face, hair].every(knownModel)) {
          partial = true;
          return [];
        }
        const action = actor.motion || actor.heldPose?.motion;
        if (action && !get(action)?.body) partial = true;
        const rigTime = (f.time ?? elapsed) - (actor.rigStart ?? 0);
        if (actor.additive && !get(actor.additive.motion)?.body) partial = true;
        const pose = bodySample(actor, get, idle);
        const facial = faceSample(actor, f.time, (name) => {
          const clip = get(name);
          if (!clip) partial = true;
          return clip;
        });
        // The speech and blink layers write into this frame only. A sampled
        // endpoint may be a direct reference to an immutable cached clip.
        const weights = { ...facial?.weights };
        const speech = actor.voice ?? actor.voiceRelease;
        if (speech) {
          const ticks: SpeechTick[] = [];
          const sourceTime = f.audioClock ? undefined : f.time;
          const measured = f.recordedSpeech?.get(actor.id);
          const open =
            measured?.[measured.length - 1]?.weight ??
            lips.sample(
              speech.url,
              speech.offset,
              sourceTime,
              f.recordedTicks,
              ticks,
              actor.voiceRelease?.duration
            );
          if (!measured) decoding ||= lips.pending(speech.url);
          applySpeech(
            weights,
            sourceTime === undefined ? speech.offset : rigTime,
            open,
            tracks,
            measured ?? ticks,
            (ago) => {
              if (sourceTime === undefined || !actor.faceCue) return facial?.weights ?? {};
              return faceSample(actor, sourceTime - ago, get)?.weights ?? {};
            }
          );
        }
        if (actor.blinkPhase !== undefined) applyBlink(weights, actor.blinkPhase, tracks);
        const prop = actor.prop && knownModel(actor.prop) ? actor.prop : undefined;
        if (actor.prop && !prop && !actor.hideProp) partial = true;
        return [
          {
            ...actor,
            look: gaze(actor),
            prop,
            rouge: facial?.rouge ?? 0,
            weights,
            grip: prop ? pose?.grip : undefined,
            gripRight: prop ? pose?.gripRight : undefined,
            speech: gesture(actor),
            human: pose?.human || [],
            // Compare at the same precision as ReplayPresented so a paused cut resets only once.
            restartSwing:
              restartAll ||
              returning(actor) ||
              (actor.swingStart !== undefined && Math.round(actor.swingStart * 1e6) > presentedUs),
            history:
              pose &&
              (returning(actor) ? entryHistory : history)?.(actor, (other, past) => {
                const key = bodySample(other, get, idle);
                if (key?.human.length !== 137) return;
                return {
                  human: key.human,
                  placement: other.transform !== actor.transform ? other.transform : undefined,
                  hasPlacement: !!other.transform && other.transform !== actor.transform,
                  move: key.move,
                  look: gaze(other),
                  speech: gesture(other),
                  cameraPosition: past.camera?.transform.position ?? { x: 0, y: 1.35, z: 3 },
                };
              }),
            // Move is a sibling of Reference. The humanoid solver uses it after IK.
            move: pose?.move || [],
          },
        ];
      });
      // Keep the last complete pose until this frame's clips are available.
      // A rejected request becomes a partial pose on the next tick.
      if (waiting) return;
      if (status !== String(partial)) {
        status = String(partial);
        report(stage.name, partial);
      }
      const stamp = f.time === undefined || decoding || partial ? -1 : Math.round(f.time * 1e6);
      if (!decoding) previousTicks = f.recordedTicks;
      if (f.saveCut) {
        requestedCut = f.saveCut;
        if (partial) lastCut = f.saveCut;
      }
      stage.draw(f, actors, modelStamp ?? stamp, viewport);
      // The fitting room can visit hundreds of clips in one player. Keep
      // only its current blend and recent selections, leaving story caches alone.
      if (f.studioGrid && cache.size > 12) {
        const actor = f.actors[0];
        const active = [actor?.motion, actor?.expression, actor?.previous?.motion, actor?.additive?.motion];
        for (const [key, value] of cache) {
          if (cache.size <= 12) break;
          if (value && !active.includes(key)) cache.delete(key);
        }
      }
    },
  };
}
