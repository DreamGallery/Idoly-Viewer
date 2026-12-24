import { useLayoutEffect, useRef, useState } from 'react';
import { t } from '../i18n';

const film = '.mv-surface video, .replay-film:not([hidden]) video';
const mediaEvents = ['progress', 'loadedmetadata', 'loadeddata', 'canplay', 'playing', 'seeked'];
const unityEvents = ['replay-progress', 'replay-tracks', 'replay-assets'];

function mediaProgress(video: HTMLVideoElement) {
  // A range request only needs a playable buffer at the current position.
  // Ranges left behind by seeking are unrelated to the new frame.
  const { readyState, buffered, currentTime, duration } = video;
  const target = Math.min(3, duration - currentTime);
  let progress = readyState / HTMLMediaElement.HAVE_ENOUGH_DATA;
  for (let i = 0; target > 0 && i < buffered.length; i++) {
    if (buffered.start(i) <= currentTime && currentTime < buffered.end(i)) {
      progress = Math.max(progress, (buffered.end(i) - currentTime) / target);
      break;
    }
  }
  return progress;
}

type Props = { placement: 'opening' | 'story' | 'mv'; compact?: boolean; ready?: boolean; value?: number };

export function ResourceProgress({ placement, compact = false, ready = false, value: explicit }: Props) {
  const bar = useRef<HTMLSpanElement>(null);
  const [percent, setPercent] = useState(0);
  const [phase, setPhase] = useState<'读取演出数据' | '准备舞台与成员' | '缓冲视频'>('读取演出数据');
  const controlled = explicit != null;
  useLayoutEffect(() => {
    if (controlled) return;
    const scope = bar.current?.closest(
      placement === 'opening' ? '.replay-modal' : '.mv-screen, .replay-stage'
    );
    if (!scope || ready) return;
    let engine = 0;
    let tracks: number | undefined;
    let assets = 0;
    function advance(ratio: number) {
      // A model manifest can add more textures to the queue. Keep the last
      // step for presentation, even when all known requests are complete.
      if (Number.isFinite(ratio)) setPercent((p) => Math.max(p, Math.min(99, Math.floor(ratio * 100))));
    }
    function media(event: Event) {
      if (event.target instanceof HTMLVideoElement && event.target.matches(film))
        advance(mediaProgress(event.target));
    }
    function report() {
      // Equally weight active phases. A seek reuses the running engine.
      const count = 1 + Number(!compact) + Number(tracks !== undefined);
      advance((assets + (compact ? 0 : engine) + (tracks ?? 0)) / count);
    }
    function unity(event: Event) {
      if (scope?.querySelector(film)) return;
      if (event.type === 'replay-progress') {
        engine = (event as CustomEvent<number>).detail;
      } else {
        const { loaded, total } = (event as CustomEvent<{ loaded: number; total: number }>).detail;
        if (!(total > 0)) return;
        if (event.type === 'replay-tracks') tracks = loaded / total;
        else {
          engine = 1;
          if (placement === 'mv') setPhase('准备舞台与成员');
          assets = loaded / total;
        }
      }
      report();
    }
    const video = scope.querySelector<HTMLVideoElement>(film);
    if (video) {
      if (placement === 'mv') setPhase('缓冲视频');
      advance(mediaProgress(video));
    } else {
      // A mix change or seek can start before React mounts the waiting overlay.
      const canvas = scope.querySelector<HTMLCanvasElement>('.mv-surface canvas, .replay-canvas canvas');
      const cachedTracks = Number(canvas?.dataset.replayTracks);
      const cachedAssets = Number(canvas?.dataset.replayAssets);
      if (cachedTracks >= 0 && (!compact || cachedTracks < 1)) tracks = cachedTracks;
      if (cachedAssets >= 0) {
        assets = cachedAssets;
        if (placement === 'mv') setPhase('准备舞台与成员');
        engine = 1;
      }
      report();
    }
    for (const name of mediaEvents) scope.addEventListener(name, media, true);
    for (const name of unityEvents) scope.addEventListener(name, unity);
    return () => {
      for (const name of mediaEvents) scope.removeEventListener(name, media, true);
      for (const name of unityEvents) scope.removeEventListener(name, unity);
    };
  }, [placement, compact, ready, controlled]);
  const value = ready ? 100 : explicit ?? percent;
  const status = placement === 'mv' ? t(ready ? '准备就绪' : phase) : undefined;
  const fill = { transform: 'scaleX(' + value / 100 + ')' };
  return (
    <span
      ref={bar}
      className={placement === 'opening' ? 'resource-progress op-progress' : 'resource-progress'}
      data-placement={placement}
      data-compact={compact}
      role="progressbar"
      aria-label={t('资源加载进度')}
      aria-valuenow={value}
      aria-valuetext={status && status + ' ' + value + '%'}
      aria-hidden={ready || undefined}
    >
      {placement === 'mv' ? (
        <>
          <span className="mv-meter-caption" aria-hidden="true">
            <span className="mv-meter-wave">
              <i />
              <i />
              <i />
              <i />
              <i />
            </span>
            <span className="mv-meter-phase">{status}</span>
            <b>
              {value}
              <small>%</small>
            </b>
          </span>
          <span className="mv-meter-track" aria-hidden="true">
            <span style={{ width: value + '%' }} />
          </span>
        </>
      ) : (
        <span style={fill} />
      )}
    </span>
  );
}
