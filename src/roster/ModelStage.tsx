import {
  useEffect,
  useMemo,
  useRef,
  useState,
  type Dispatch,
  type SetStateAction,
  type PointerEvent,
} from 'react';
import Stage from '../replay/Stage';
import { homePlayer } from '../replay/home-motion';
import type { Frame } from '../replay/timeline';
import type { ModelQuality, ViewSize } from '../replay/viewport';
import { t } from '../i18n';
import type { Model, Outfit } from './model-library';
import { cameraFor, constrain, follow, type View, type Reaction } from './fitting';
import { releaseVoice, voiceBlob } from '../replay/voice-source';
import { base } from '../replay/runtime';

type Props = {
  character: Model['character'];
  outfit: Outfit;
  motion: string;
  expression?: string;
  prop?: string;
  playing: boolean;
  height: number;
  onInteract?: () => void;
  reaction?: Reaction;
  quality: ModelQuality;
  onModelSize: (size: ViewSize) => void;
  standby: boolean;
  additiveBase?: string;
  still?: boolean;
  onEnd?: () => void;
  view: View;
  setView: Dispatch<SetStateAction<View>>;
  reset: () => void;
};
type Point = { x: number; y: number };
const distance = (a: Point, b: Point) => Math.hypot(a.x - b.x, a.y - b.y);
const angle = (a: Point, b: Point) => Math.atan2(a.y - b.y, a.x - b.x);
function Controls({
  setView,
  reset,
  height,
  onInteract,
}: Pick<Props, 'setView' | 'reset' | 'height' | 'onInteract'>) {
  const surface = useRef<HTMLDivElement>(null);
  const points = useRef(new Map<number, Point>());
  const dragging = useRef(false);
  useEffect(() => {
    const el = surface.current!;
    const wheel = (e: WheelEvent) => {
      if (e.metaKey || e.altKey) return;
      e.preventDefault();
      const delta = e.deltaY * (e.deltaMode === 1 ? 14 : 1);
      setView((v) => constrain({ ...v, focal: v.focal - delta * (e.ctrlKey ? 0.3 : 0.055) }, height));
    };
    el.addEventListener('wheel', wheel, { passive: false });
    return () => el.removeEventListener('wheel', wheel);
  }, [setView, height]);

  function move(e: PointerEvent<HTMLDivElement>) {
    const last = points.current.get(e.pointerId);
    if (!last) return;
    const point = { x: e.clientX, y: e.clientY };
    if (!dragging.current && distance(last, point) < 6) return;
    dragging.current = true;
    points.current.set(e.pointerId, point);
    const other = [...points.current].find(([id]) => id !== e.pointerId)?.[1];
    const dx = point.x - last.x,
      dy = point.y - last.y;
    const factor = 1344 / e.currentTarget.clientWidth;
    const pan = !!other || e.shiftKey || e.buttons === 2;
    const tilt = e.altKey;
    setView((v) => {
      if (pan) {
        const scale = 0.0005 * factor * (other ? 0.5 : 1);
        const change = other ? distance(point, other) / Math.max(1, distance(last, other)) : 1;
        const twist = other ? angle(point, other) - angle(last, other) : 0;
        return constrain(
          {
            ...v,
            x: v.x - dx * scale,
            y: v.y + dy * scale,
            focal: v.focal + 24 * Math.log(Math.max(0.1, change)),
            roll: v.roll + (Math.atan2(Math.sin(twist), Math.cos(twist)) * 180) / Math.PI,
          },
          height
        );
      }
      if (tilt) return constrain({ ...v, roll: v.roll + dx * 0.06 * factor }, height);
      return constrain(
        { ...v, yaw: v.yaw + dx * 0.18 * factor, pitch: v.pitch + dy * 0.09 * factor },
        height
      );
    });
  }
  function end(e: PointerEvent<HTMLDivElement>) {
    const start = points.current.get(e.pointerId);
    points.current.delete(e.pointerId);
    if (
      !onInteract ||
      !start ||
      dragging.current ||
      e.button !== 0 ||
      distance(start, { x: e.clientX, y: e.clientY }) >= 6
    )
      return;
    const rect = e.currentTarget.getBoundingClientRect();
    const canvas = e.currentTarget.parentElement?.querySelector('canvas');
    canvas?.dispatchEvent(
      new CustomEvent('model-pick', {
        detail: {
          x: (e.clientX - rect.left) / rect.width,
          y: 1 - (e.clientY - rect.top) / rect.height,
        },
      })
    );
  }
  return (
    <div
      ref={surface}
      className="model-gesture"
      role="button"
      tabIndex={0}
      aria-label={t(onInteract ? '换装互动' : '旋转角色')}
      onKeyDown={(e) => {
        if (e.key === 'Enter' || e.key === ' ') {
          if (!e.repeat) onInteract?.();
        } else if (e.key === 'Home' || e.key === '0') reset();
        else if (['ArrowLeft', 'ArrowRight', 'ArrowDown', 'ArrowUp'].includes(e.key)) {
          const dir = e.key === 'ArrowLeft' || e.key === 'ArrowUp' ? -1 : 1;
          const key = e.shiftKey ? 'roll' : e.key === 'ArrowLeft' || e.key === 'ArrowRight' ? 'yaw' : 'pitch';
          setView((v) => constrain({ ...v, [key]: v[key] + dir * (key === 'yaw' ? 15 : 5) }, height));
        } else return;
        e.preventDefault();
      }}
      onPointerDown={(e) => {
        if (![0, 2].includes(e.button) || points.current.size >= 2) return;
        dragging.current = points.current.size > 0 || e.button === 2 || e.shiftKey || e.altKey;
        e.currentTarget.setPointerCapture(e.pointerId);
        points.current.set(e.pointerId, { x: e.clientX, y: e.clientY });
      }}
      onContextMenu={(e) => e.preventDefault()}
      onPointerMove={move}
      onPointerUp={end}
      onLostPointerCapture={(e) => points.current.delete(e.pointerId)}
      onPointerCancel={(e) => points.current.delete(e.pointerId)}
    />
  );
}

export default function ModelStage({
  character,
  outfit,
  motion,
  expression,
  prop,
  playing,
  height,
  reaction,
  onInteract,
  quality,
  onModelSize,
  standby,
  additiveBase,
  still,
  onEnd,
  view,
  setView,
  reset,
}: Props) {
  const [ready, setReady] = useState(false);
  const advance = useMemo(() => homePlayer(), []);
  const host = useRef<HTMLDivElement>(null);
  const orbit = useRef(view);
  const reduced = useMemo(() => matchMedia('(prefers-reduced-motion: reduce)'), []);
  const audio = useRef<HTMLAudioElement>(null);
  const voiceUrl = reaction?.voiceUrl ?? (reaction?.voice ? base + 'fitting/' + reaction.voice + '.ogg' : undefined);
  useEffect(() => {
    const el = host.current!;
    if (!onInteract || !ready) return;
    el.addEventListener('model-hit', onInteract);
    return () => el.removeEventListener('model-hit', onInteract);
  }, [ready, onInteract]);
  useEffect(() => {
    const node = audio.current!;
    return () => releaseVoice(node);
  }, [voiceUrl]);
  useEffect(() => {
    const node = audio.current!;
    if (!voiceUrl || !playing || !ready) return;
    let active = true;
    async function play(url: string) {
      if (!node.src) {
        const blob = await voiceBlob(url);
        if (!active) return;
        node.src = URL.createObjectURL(blob);
      }
      if (!node.ended) await node.play();
    }
    // Keep the gesture usable even when a browser cannot play the voice.
    play(voiceUrl).catch(() => {
      if (active) node.pause();
    });
    return () => {
      active = false;
      node.pause();
    };
  }, [voiceUrl, playing, ready]);
  const scale = { x: 1, y: 1, z: 1 };
  const frame: Frame = {
    studioGrid: true,
    lightingProfile: 'env_dress_dressroom-00-000-noon',
    audioClock: !!voiceUrl,
    modelQuality: quality,
    fade: 0,
    camera: cameraFor(view, height),
    actors: [
      {
        id: character.id,
        body: outfit.body,
        face: outfit.face,
        hair: outfit.hair,
        motion,
        expression,
        prop,
        transform: {
          // Unity centres the studio pose using the active avatar's human scale.
          position: { x: 0, y: 0, z: 0 },
          rotation: { x: 0, y: 0, z: 0 },
          scale,
        },
      },
    ],
  };
  return (
    <div className="model-stage" ref={host}>
      <audio ref={audio} preload="none" />
      <div
        ref={(node) => {
          if (node) node.inert = true;
        }}
      >
        <Stage
          format="home"
          fitting
          modelKey={[character.id, outfit.body, outfit.hair, outfit.face].join('/')}
          onModelSize={onModelSize}
          frame={frame}
          animate={(scene, clip, dt) => {
            orbit.current = reduced.matches ? view : follow(orbit.current, view, dt);
            scene = { ...scene, camera: cameraFor(orbit.current, height) };
            const node = audio.current;
            const duration = (clip.frames.length - 1) / clip.rate;
            const voiceDuration = node && Number.isFinite(node.duration) ? node.duration : 0;
            const result = advance(scene, clip, dt, {
              key: standby ? 'standby' : motion,
              running: playing && ready,
              settled: standby,
              still,
              additiveBase,
              onEnd,
              transition: reaction || standby ? 0.6 : undefined,
              hold: reaction ? Math.max(duration, voiceDuration + 0.5) + 0.6 : undefined,
            });
            if (voiceUrl && node && node.src && !node.ended && !node.error) {
              result.actors[0].voice = { url: voiceUrl, offset: node.currentTime };
            }
            return result;
          }}
          onReady={setReady}
          onAdvance={() => {}}
        />
      </div>
      <Controls {...{ height, setView, reset }} onInteract={ready ? onInteract : undefined} />
    </div>
  );
}
