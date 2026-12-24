import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import { t } from '../i18n';
import { resourceUrl } from '../shared/resource-snapshot';
import { createStage, type Animate, type EpisodeStage } from './runtime';
import type { Frame, Caption } from './timeline';
import type { CaptureSubtitles } from './motion';
import type { SubtitleMode } from './dialogue';
import { Subtitles } from './Subtitles';
import FittingLoading from './SceneLoading';
import { StoryLoading } from './GameLoading';
import { usePresented } from './usePresented';
import { tapSide } from './navigation';
import {
  displaySize,
  modelBuffer,
  storyViewport,
  type ModelQuality,
  type RenderViewport,
  type Resolution,
  type ViewSize,
} from './viewport';
import './replay.css';

export default function Stage({
  frame,
  covered = false,
  episode,
  animate,
  caption,
  subtitles = 'translation',
  captureSubtitles,
  format,
  resolution = 720,
  aa = 'fxaa',
  onAdvance,
  onStep,
  onReady,
  fitting = false,
  modelKey,
  onModelSize,
  children,
}: {
  frame: Frame;
  covered?: boolean;
  episode?: EpisodeStage;
  animate?: Animate;
  caption?: Caption;
  subtitles?: SubtitleMode;
  captureSubtitles?: CaptureSubtitles;
  format: 'wide' | 'love' | 'home';
  resolution?: Resolution;
  aa?: ModelQuality['aa'];
  onAdvance?: () => void;
  onStep?: (direction: -1 | 1) => void;
  onReady?: (ready: boolean) => void;
  fitting?: boolean;
  modelKey?: string;
  onModelSize?: (size: ViewSize) => void;
  children?: React.ReactNode;
}) {
  const holder = useRef<HTMLDivElement>(null);
  const touch = useRef<{ x: number; y: number; moved: boolean }>();
  const [mode, setMode] = useState(''),
    [partial, setPartial] = useState(false);
  const [status, setStatus] = useState({ waiting: true, missing: false });
  const [entered, setEntered] = useState(false);
  const [model, setModel] = useState({ key: modelKey, revision: 0 });
  const [painted, setPainted] = useState<number>();
  // Ordinary timestamps are integer microseconds. A fitting uses a distinct
  // half-integer even when a cached or paused pose has the same clock.
  const stamp = model.revision + 0.5;
  const pending = modelKey && painted !== stamp ? stamp : undefined;
  const current = useRef({ frame, animate, covered, pending });
  const loadingScene = !entered && !status.missing;
  const ready = !!mode && !status.waiting && (pending === undefined || status.missing);
  const tall = format !== 'wide';
  const talk = format === 'home' && !fitting;
  const presented = usePresented(holder, !fitting && loadingScene && ready);
  useEffect(() => {
    if (presented) setEntered(true);
  }, [presented]);
  const quality = frame.modelQuality;
  const viewport = useRef<RenderViewport>(displaySize(resolution, tall));
  if (model.key !== modelKey) {
    setModel({ key: modelKey, revision: model.revision + 1 });
    setEntered(false);
  }
  useEffect(() => {
    onReady?.(ready && !loadingScene);
  }, [ready, loadingScene, onReady]);
  useLayoutEffect(() => {
    current.current = { frame, animate, covered, pending };
  }, [frame, animate, covered, pending]);
  useEffect(() => {
    const container = holder.current!,
      canvas = episode?.canvas ?? document.createElement('canvas');
    if (!episode) canvas.id = 'unity-' + crypto.randomUUID();
    setStatus({ waiting: true, missing: false });
    setEntered(false);
    let active = true,
      loading = false,
      request = 0,
      stage: Awaited<ReturnType<typeof createStage>> | undefined;
    const receive = (event: Event) => setStatus((event as CustomEvent<typeof status>).detail);
    canvas.addEventListener('replay-status', receive);
    canvas.hidden = false;
    container.appendChild(canvas);
    let lastFrame: Frame | undefined, lastViewport: RenderViewport | undefined;
    const tick = () => {
      if (!active) return;
      const { frame, covered, animate, pending } = current.current;
      // ReplayStatus may stay ready on a cache hit. Only ReplayPresented
      // confirms that the requested combination has reached the canvas.
      if (pending !== undefined && Number(canvas.dataset.presentedUs) === pending) setPainted(pending);
      const presented = Number(canvas.dataset.presentedUs) === Math.round((frame.time ?? 0) * 1e6);
      const unchanged = episode && !animate && frame.dialogueWait !== 'idle' &&
        frame === lastFrame && viewport.current === lastViewport;
      if (!presented || (!covered && !unchanged)) {
        stage?.draw(frame, viewport.current, animate, pending);
        lastFrame = frame;
        lastViewport = viewport.current;
      }
      request = requestAnimationFrame(tick);
    };
    // React StrictMode can unmount before the loader completes. Each instance
    // owns a fresh canvas and must quit even if it resolved after closing.
    Promise.resolve()
      .then(async () => {
        if (!active) return;
        loading = true;
        stage = await createStage(canvas, (s, p) => {
          setMode(s);
          setPartial(p);
        }, episode);
        if (!active) {
          stage.dispose();
          return;
        }
        tick();
      })
      .catch(() => {
        loading = false;
        canvas.remove();
        if (active) {
          setMode(t('渲染器不可用'));
          setStatus({ waiting: false, missing: true });
        }
      });
    return () => {
      active = false;
      cancelAnimationFrame(request);
      canvas.removeEventListener('replay-status', receive);
      stage?.dispose();
      if (episode) {
        if (canvas.parentElement === container) canvas.remove();
      } else if (stage) return;
      else if (loading) {
        canvas.hidden = true;
        document.body.append(canvas);
      } else canvas.remove();
    };
  }, [tall, episode]);
  // Unity's WebGL canvas size is independent of the CSS viewport. Resize
  // the existing player so a quality change preserves its clock and rig.
  useEffect(() => {
    const canvas = holder.current?.querySelector('canvas');
    if (!canvas) return;
    const resize = () => {
      let size: ViewSize;
      if (quality) {
        const rect = canvas.getBoundingClientRect();
        if (!rect.width || !rect.height) return;
        const physical = {
          width: rect.width * window.devicePixelRatio,
          height: rect.height * window.devicePixelRatio,
        };
        size = modelBuffer(physical, quality, talk);
        viewport.current = { width: Math.round(physical.width), height: Math.round(physical.height) };
        onModelSize?.(physical);
      } else {
        const story = storyViewport(resolution, tall, aa);
        size = story.size;
        viewport.current = story.viewport;
      }
      if (canvas.width !== size.width) canvas.width = size.width;
      if (canvas.height !== size.height) canvas.height = size.height;
    };
    resize();
    if (quality) {
      const observer = new ResizeObserver(resize);
      observer.observe(canvas);
      // Moving a window between displays may change DPR without a CSS resize.
      let density = matchMedia('(resolution: ' + window.devicePixelRatio + 'dppx)');
      function updateDensity() {
        resize();
        density = matchMedia('(resolution: ' + window.devicePixelRatio + 'dppx)');
        density.addEventListener('change', updateDensity, { once: true });
      }
      density.addEventListener('change', updateDensity, { once: true });
      return () => {
        observer.disconnect();
        density.removeEventListener('change', updateDensity);
      };
    }
  }, [resolution, aa, tall, talk, quality, onModelSize, episode]);
  const bg = frame.background,
    l = frame.layout;
  // Story backgrounds already load at their original resolution in Unity.
  // Only request a second, browser-readable copy if rendering fails.
  const src =
    !episode && (!frame.story || status.missing) && bg?.startsWith('env_adv_2d_')
      ? resourceUrl('/api/media/image/' + bg + '.webp')
      : '';
  const [failed, setFailed] = useState('');
  return (
    <div className={'replay-stage ' + format} data-resolution={resolution}>
      <button
        className="replay-scene"
        type="button"
        aria-label={t('下一句')}
        onPointerDown={(e) => {
          if (!e.isPrimary) {
            if (touch.current) touch.current.moved = true;
            return;
          }
          touch.current = e.pointerType === 'touch'
            ? { x: e.clientX, y: e.clientY, moved: false } : undefined;
        }}
        onPointerMove={(e) => {
          const start = touch.current;
          if (start && Math.hypot(e.clientX - start.x, e.clientY - start.y) > 12) start.moved = true;
        }}
        onPointerCancel={() => {
          if (touch.current) touch.current.moved = true;
        }}
        onClick={(event) => {
          const start = touch.current;
          touch.current = undefined;
          if (start && event.detail) {
            if (start.moved) return;
            const node = event.currentTarget;
            const turned = getComputedStyle(node).getPropertyValue('--player-turn').trim() === '90deg';
            const side = tapSide(event, node.getBoundingClientRect(), turned);
            if (side && onStep) return onStep(side);
          }
          onAdvance?.();
        }}
        disabled={!onAdvance || loadingScene || covered}
        aria-hidden={!onAdvance || undefined}
        style={{ visibility: loadingScene && !ready ? 'hidden' : undefined }}
      >
        {src && failed !== src && (
          <img
            className="replay-bg"
            src={src}
            alt=""
            onError={() => setFailed(src)}
            style={{
              transform:
                'translate(' +
                (l?.position.x || 0) / 19.2 +
                '%,' +
                -(l?.position.y || 0) / 10.8 +
                '%) scale(' +
                (l?.scale.x || 1) +
                ',' +
                (l?.scale.y || 1) +
                ') rotate(' +
                -(l?.angle || 0) +
                'deg)',
            }}
          />
        )}
        {/* Fallback for the background image. The opaque Unity canvas blends in linear light. */}
        <span className="replay-fade" style={{ opacity: frame.fade, backgroundColor: frame.fadeColor }} />
        <div
          ref={holder}
          className="replay-canvas"
          style={
            frame.shake || frame.shakeX
              ? { transform: `scale(1.025) translate(${frame.shakeX ?? 0}%,${frame.shake ?? 0}%)` }
              : undefined
          }
        />
        {caption && !(frame.story && status.waiting) && (
          <Subtitles caption={caption} format={format} mode={subtitles} capture={captureSubtitles} />
        )}
      </button>
      {loadingScene && fitting && (
        <FittingLoading
          key={model.revision}
          host={holder}
          ready={ready}
          switching={model.revision > 0}
          onFinish={setEntered}
        />
      )}
      {loadingScene && !fitting && !talk && (
        <div className="replay-buffer" role="status" aria-label={t('加载中…')}>
          {frame.story && !covered && <StoryLoading />}
        </div>
      )}
      {frame.story && status.waiting && entered && !covered && (
        <div className="story-seek-loading">
          <StoryLoading compact />
        </div>
      )}
      <small
        className="replay-engine"
        hidden={loadingScene || covered || (frame.story && status.waiting)}
        data-ready={entered && ready && !status.missing && !partial && !(src && failed === src)}
      >
        {status.waiting ? t('加载中…') : mode}
        {(status.missing || partial || (!!src && failed === src)) && ' · ' + t('部分资源缺失')}
      </small>
      {children}
    </div>
  );
}
