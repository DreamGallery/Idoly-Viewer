import type { CSSProperties, RefObject } from 'react';
import { Pause, Play, RotateCcw, Volume2, VolumeX } from 'lucide-react';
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
  stage: RefObject<HTMLDivElement>;
  playing: boolean;
  toggle: () => void;
  disabled: boolean;
  buffering?: boolean;
  volume: Volume;
};
export function MVControls({
  stage,
  playing,
  toggle,
  disabled,
  buffering,
  volume,
  ...progress
}: MVProps) {
  const idle = usePlaybackIdle(stage, playing && !disabled && !buffering, true);
  const { time, duration } = progress;
  const ended = !playing && time >= duration;
  if (disabled) return null;
  const label = t(ended ? '从头播放' : playing ? '暂停' : '播放');
  return (
    <div className="mv-controls" data-idle={idle}>
      <div className="replay-actions">
        <button className="mv-play" aria-label={label} onClick={toggle}>
          {ended ? <RotateCcw /> : playing ? <Pause fill="currentColor" /> : <Play fill="currentColor" />}
        </button>
        <PlaybackTime {...progress} />
        <div className="replay-tools">
          <VolumeControl volume={volume} />
          <FullscreenButton />
        </div>
      </div>
    </div>
  );
}
