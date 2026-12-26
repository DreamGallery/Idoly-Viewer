import { useEffect, useRef, useState, type CSSProperties, type RefObject } from 'react';
import { Camera, Check, Pause, Play, RotateCcw, Volume2, VolumeX } from 'lucide-react';
import { downloadShot, shotOrigin } from '../mv/screenshot';
import { FullscreenButton } from './PlayerViewport';
import { t } from '../i18n';
import { usePlaybackIdle, type usePlayerVolume } from './usePlayback';
import './playback-controls.css';

type Volume = ReturnType<typeof usePlayerVolume>;
const clock = (s: number) => Math.floor(s / 60) + ':' + String(Math.floor(s % 60)).padStart(2, '0');

export function VolumeControl({ volume }: { volume: Volume }) {
  return (
    <div
      className="player-volume"
      style={{ '--gain': (volume.muted ? 0 : volume.gain * 100) + '%' } as CSSProperties}
    >
      <button aria-label={t(volume.muted ? '取消静音' : '静音')} onClick={volume.toggle}>
        {volume.muted ? <VolumeX /> : <Volume2 />}
      </button>
      <input
        type="range"
        aria-label={t('音量')}
        min={0}
        max={1}
        step={0.01}
        value={volume.muted ? 0 : volume.gain}
        onChange={(e) => volume.set(+e.target.value)}
      />
    </div>
  );
}

export function PlayerIcon({ playing, ended }: { playing: boolean; ended: boolean }) {
  return (
    <span aria-hidden="true" className={'player-icon ' + (ended ? 'replay' : playing ? 'pause' : 'play')} />
  );
}

export type Progress = {
  time: number;
  duration: number;
  seek: (time: number) => void;
  onDragStart: () => void;
  onDragEnd: () => void;
};
export function PlaybackTime(props: Progress & { story?: boolean }) {
  return (
    <div className="replay-time">
      <span>{clock(props.time)}</span>
      <ProgressBar {...props} />
      <span>{clock(props.duration)}</span>
    </div>
  );
}

function ProgressBar({
  story,
  time,
  duration,
  seek,
  onDragStart,
  onDragEnd,
}: Progress & { story?: boolean }) {
  return (
    <input
      className="player-progress"
      type="range"
      aria-label={t(story ? '剧情进度' : '播放进度')}
      aria-valuetext={clock(time) + ' / ' + clock(duration)}
      min={0}
      max={duration}
      value={time}
      step="any"
      style={{
        backgroundSize: (duration ? (100 * time) / duration : 0) + '% var(--track), 100% var(--track)',
      }}
      onPointerDown={(e) => {
        e.currentTarget.setPointerCapture(e.pointerId);
        onDragStart();
      }}
      onLostPointerCapture={onDragEnd}
      onPointerUp={onDragEnd}
      onPointerCancel={onDragEnd}
      onKeyDown={(e) => {
        if (e.key !== 'ArrowLeft' && e.key !== 'ArrowRight') return;
        e.preventDefault();
        const step = e.shiftKey ? 1 : 5;
        seek(Math.max(0, Math.min(duration, time + (e.key === 'ArrowLeft' ? -step : step))));
      }}
      onChange={(e) => seek(+e.target.value)}
    />
  );
}

type MVProps = Progress & {
  screenshot: () => Promise<Blob>;
  songId: string;
  stage: RefObject<HTMLDivElement>;
  playing: boolean;
  toggle: () => void;
  disabled: boolean;
  buffering?: boolean;
  volume: Volume;
};

type Shot = { url: string; flash: boolean };

function ShotPreview({ shot, stage }: { shot: Shot; stage: MVProps['stage'] }) {
  const [from, setFrom] = useState<string>();
  return (
    <div className="mv-shot-preview" aria-hidden="true" data-ready={!!from} data-flash={shot.flash}>
      <div className="mv-shot-card" style={{ '--shot-from': from } as CSSProperties}>
        <img
          src={shot.url}
          alt=""
          draggable={false}
          onLoad={(event) => {
            const surface = stage.current?.querySelector<HTMLElement>('.mv-surface');
            setFrom(shot.flash ? shotOrigin(surface ?? null, event.currentTarget.parentElement!) : 'scale(.92)');
          }}
        />
      </div>
    </div>
  );
}

export function MVControls({
  screenshot,
  songId,
  stage,
  playing,
  toggle,
  disabled,
  buffering,
  volume,
  ...progress
}: MVProps) {
  const idle = usePlaybackIdle(stage, playing && !buffering, disabled ? 'disabled' : 'click');
  const [shot, setShot] = useState<'busy' | 'failed' | Shot>();
  const preview = typeof shot === 'object' ? shot : undefined;
  const camera = useRef<HTMLButtonElement>(null);
  useEffect(() => {
    if (disabled) {
      // A reload can remove the toolbar while the PNG is being encoded.
      setShot(undefined);
      return;
    }
    if (!shot || shot === 'busy') return;
    // Allow the captured PNG to decode before the 1.8s preview starts.
    const timer = window.setTimeout(() => setShot(undefined), shot === 'failed' ? 1800 : 2100);
    return () => window.clearTimeout(timer);
  }, [disabled, shot]);
  const { time, duration } = progress;
  const ended = !playing && time >= duration;
  if (disabled) return null;
  const label = t(ended ? '从头播放' : playing ? '暂停' : '播放');
  async function capture() {
    const button = camera.current;
    if (!button || shot === 'busy') return;
    setShot('busy');
    try {
      const image = await screenshot();
      if (camera.current !== button) return;
      // A burst of taps replaces the thumbnail without repeatedly flashing.
      setShot({ url: downloadShot(image, songId, time), flash: !preview });
    } catch {
      if (camera.current === button) setShot('failed');
    }
  }
  return (
    <>
      {preview && <ShotPreview key={preview.url} shot={preview} stage={stage} />}
      <div className="mv-controls" data-idle={idle && !shot && !ended} data-playing={playing}>
        <div className="replay-actions">
          <button className="mv-play" aria-label={label} onClick={toggle}>
            {ended ? <RotateCcw /> : playing ? <Pause fill="currentColor" /> : <Play fill="currentColor" />}
          </button>
          <PlaybackTime {...progress} />
          <div className="replay-tools">
            <span role="status" className="mv-shot-status" data-failed={shot === 'failed'}>
              {shot === 'failed' ? t('截图失败，请重试') : preview ? t('已请求下载截图') : ''}
            </span>
            <button
              ref={camera}
              className="mv-shutter"
              aria-label={t('截图')}
              title={t('截图')}
              aria-busy={shot === 'busy'}
              onClick={capture}
            >
              {preview ? <Check /> : <Camera />}
            </button>
            <VolumeControl volume={volume} />
            <FullscreenButton />
          </div>
        </div>
      </div>
    </>
  );
}
