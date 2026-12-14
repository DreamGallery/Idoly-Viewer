import { useEffect, useRef, useState } from 'react';
import { SkipForward } from 'lucide-react';
import { t } from '../i18n';
import { mountConcert, type PreparedConcert } from '../mv/playback';
import type { LiveCue } from './movies';
import type { PerformanceData } from './episode-concert';
import type { Settings } from '../mv/timeline';
import type { ReplayPanel } from './ReplayOptions';
import StoryControls from './StoryControls';
import { useStoryQuality } from './useQuality';
import { renderSize } from './viewport';
import { StoryLoading } from './GameLoading';
import { usePresented } from './usePresented';
import { useStoryOpening } from './useStoryOpening';
import { usePlayerVolume } from './usePlayback';
import '../mv/mv.css';
import './story-concert.css';

type Props = { cue: LiveCue; prepared: PerformanceData & PreparedConcert; onEnded: () => void; onSkip: () => void };

export default function StoryConcert(props: Props) {
  const [attempt, retry] = useState(0);
  return <Performance key={props.cue.id + ':' + attempt} {...props} retry={() => retry((n) => n + 1)} />;
}

function Performance({ cue, prepared, onEnded, onSkip, retry }: Props & { retry: () => void }) {
  const initial = useRef<Settings>();
  const [panel, changePanel] = useState<ReplayPanel>();
  const [quality, setQuality] = useStoryQuality();
  const [focus, setFocus] = useState(true);
  const [speed, setSpeed] = useState(1);
  const host = useRef<HTMLDivElement>(null);
  const engine = useRef<ReturnType<typeof mountConcert>>();
  const [waiting, setWaiting] = useState(true);
  const [entered, setEntered] = useState(false);
  const [failed, setFailed] = useState(false);
  const [playing, setPlaying] = useState(false);
  const [duration, setDuration] = useState(0);
  const [time, setTime] = useState(0);
  const [dragging, setDragging] = useState(false);
  const resume = useRef<boolean>();
  const completed = useRef(false);
  const volume = usePlayerVolume('story');
  const presented = usePresented(host, !waiting && !failed && !entered);
  const locked = useStoryOpening(entered && !waiting, failed);
  useEffect(() => {
    if (presented) setEntered(true);
  }, [presented]);

  useEffect(() => {
    let active = true;
    try {
        const { song, settings, range } = prepared;
        initial.current = settings;
        setDuration(range.end - range.start);
        engine.current = mountConcert(
          host.current!,
          song,
          settings,
          {
            state(busy, error) {
              if (!active) return;
              setWaiting(busy);
              if (error) setFailed(true);
            },
            time(at, running) {
              if (!active) return;
              if (resume.current === undefined) setTime(at - range.start);
              setPlaying(running);
            },
          },
          range,
          prepared
        );
        engine.current.setPlaying(true);
    } catch {
      setFailed(true);
    }
    return () => {
      active = false;
      engine.current?.dispose();
      engine.current = undefined;
    };
  }, [prepared]);
  useEffect(() => {
    if (entered) engine.current?.volume(volume.gain, volume.muted);
  }, [entered, volume.gain, volume.muted]);
  useEffect(() => {
    if (!entered || !initial.current) return;
    const { width, height } = renderSize(quality.resolution, false);
    engine.current?.update({
      ...initial.current,
      resolution: height,
      outputWidth: width,
      aa: quality.aa,
      effects: { dof: focus },
    });
  }, [entered, quality, focus]);
  useEffect(() => {
    if (entered && !locked) engine.current?.reveal();
  }, [entered, locked]);
  useEffect(() => {
    if (time < duration) completed.current = false;
    else if (duration > 0 && !dragging && !completed.current) {
      completed.current = true;
      onEnded();
    }
  }, [duration, dragging, time, onEnded]);

  function toggle() {
    if (entered && !waiting && !failed) engine.current?.setPlaying(!playing);
  }
  function seek(at: number) {
    if (at >= duration) engine.current?.setPlaying(false);
    setTime(at);
    engine.current?.seek(cue.playStartMillisecond / 1000 + at);
  }

  function restart() {
    seek(0);
    engine.current?.setPlaying(true);
  }
  const skip = (
    <button onClick={onSkip} title={t('跳过演出')} aria-label={t('跳过演出')}>
      <SkipForward />
      <span>{t('跳过演出')}</span>
    </button>
  );
  return (
    <>
      <div className="replay-stage wide mv-screen story-concert" data-song={cue.songId}>
        <div className="mv-surface" ref={host} onClick={toggle} />
        {failed ? (
          <div className="mv-loading" role="status">
            <button onClick={retry}>{t('播放未成功，点击重试')}</button>
          </div>
        ) : !entered ? (
          <div className="replay-buffer">
            <StoryLoading />
          </div>
        ) : (
          waiting && (
            <div className="story-seek-loading">
              <StoryLoading compact />
            </div>
          )
        )}
        {(!entered || failed) && <div className="story-live-skip">{skip}</div>}
      </div>
      {entered && !failed && (
        <StoryControls
          autoHide={playing && !waiting && !locked}
          playing={playing}
          togglePlayback={toggle}
          restart={restart}
          volume={volume}
          speed={speed}
          setSpeed={(value) => {
            setSpeed(value);
            engine.current?.setSpeed(value);
          }}
          jumps={skip}
          progress={{
            time,
            duration,
            seek,
            onDragStart: () => {
              resume.current = playing;
              setDragging(true);
              engine.current?.setPlaying(false);
            },
            onDragEnd: () => {
              if (resume.current === undefined) return;
              if (resume.current && time < duration) engine.current?.setPlaying(true);
              resume.current = undefined;
              setDragging(false);
            },
          }}
          options={{
            panel,
            changePanel,
            film: false,
            quality,
            update: setQuality,
            portrait: false,
            focus,
            toggleFocus: () => setFocus((enabled) => !enabled),
          }}
        />
      )}
    </>
  );
}
