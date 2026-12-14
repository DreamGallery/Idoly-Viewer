import { useRef, type ComponentProps, type ReactNode } from 'react';
import { Pause, Play, RotateCcw, SkipBack, SkipForward } from 'lucide-react';
import { t } from '../i18n';
import { FullscreenButton } from './PlayerViewport';
import { PlaybackTime, VolumeControl, type Progress } from './PlaybackControls';
import { ReplayOptions, StorySpeed } from './ReplayOptions';
import { usePlaybackIdle, type usePlayerVolume } from './usePlayback';

type Props = {
  progress: Progress;
  volume: ReturnType<typeof usePlayerVolume>;
  speed: number;
  setSpeed: (value: number) => void;
  playing: boolean;
  togglePlayback: () => void;
  restart: () => void;
  autoHide: boolean;
  options: Omit<ComponentProps<typeof ReplayOptions>, 'children'>;
  hidden?: boolean;
  blocked?: boolean;
  step?: (dir: number) => void;
  jumps?: ReactNode;
  actions?: ReactNode;
  children?: ReactNode;
};

// Dialogue, movie and live segments share one toolbar. A segment supplies
// only the navigation and inspector actions it can actually perform.
export default function StoryControls({
  progress, volume, speed, setSpeed, playing, togglePlayback, restart, autoHide,
  options, hidden, blocked, step, jumps, actions, children,
}: Props) {
  const controls = useRef<HTMLDivElement>(null);
  const idle = usePlaybackIdle(controls, autoHide && !options.panel);
  const { time, duration } = progress;
  const finished = time >= duration;
  return (
    <div className="replay-controls" ref={controls} data-idle={idle} data-menu-hidden={hidden || undefined}>
      <PlaybackTime story {...progress} />
      <div className="replay-actions">
        <div className="replay-tools replay-start">
          <VolumeControl volume={volume} />
          <StorySpeed speed={speed} set={setSpeed} />
          <button onClick={restart} className="replay-restart" aria-label={t('从头播放')} title={t('从头播放')}>
            <RotateCcw />
          </button>
          <div className="replay-jumps">{jumps}</div>
        </div>
        <div className="replay-transport">
          {step && (
            <button onClick={() => step(-1)} aria-label={t('上一句')} title={t('上一句')}>
              <SkipBack />
            </button>
          )}
          <button
            className="replay-play"
            disabled={blocked}
            aria-label={t(finished && !blocked ? '从头播放' : playing ? '暂停' : '播放')}
            onClick={togglePlayback}
          >
            {finished && !blocked ? (
              <RotateCcw />
            ) : playing ? (
              <Pause fill="currentColor" />
            ) : (
              <Play fill="currentColor" />
            )}
          </button>
          {step && (
            <button
              onClick={() => step(1)}
              aria-label={t('下一句')}
              title={t('下一句')}
              disabled={finished}
            >
              <SkipForward />
            </button>
          )}
        </div>
        <div className="replay-tools replay-end">
          {actions}
          <ReplayOptions {...options}>
            <div className="replay-setting replay-mobile-audio">
              <span>{t('音量')}</span>
              <VolumeControl volume={volume} />
            </div>
            <button
              className="replay-mode replay-mobile-restart"
              onClick={() => {
                restart();
                options.changePanel(undefined);
              }}
            >
              {t('从头播放')}
              <RotateCcw size={16} />
            </button>
            {children}
          </ReplayOptions>
          {!options.portrait && <FullscreenButton />}
        </div>
      </div>
    </div>
  );
}
