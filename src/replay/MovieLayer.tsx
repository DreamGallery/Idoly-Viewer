import { useEffect, useLayoutEffect, useRef, useState, type MutableRefObject } from 'react';
import { t } from '../i18n';
import { PlayerIcon } from './PlaybackControls';
import { StoryLoading } from './GameLoading';
import { moviePosition, movieTime, type Movie } from './timeline';

type Props = {
  movie: Movie;
  video: HTMLVideoElement;
  active: boolean;
  cursor: MutableRefObject<number>;
  seekId: number;
  playing: boolean;
  speed: number;
  muted: boolean;
  volume: number;
  onClock: (time: number) => void;
  onRunning: (running: boolean) => void;
  onPrepared: (ready: boolean) => void;
  onPlay: (playing: boolean) => void;
  onToggle: () => void;
};

// The original MP4 is the clock during its clip. A stalled decoder holds both
// the timeline and its separately authored sound cues at the last visible frame.
export default function MovieLayer({
  movie,
  video,
  active,
  cursor,
  seekId,
  playing,
  speed,
  muted,
  volume,
  onClock,
  onRunning,
  onPrepared,
  onPlay,
  onToggle,
}: Props) {
  const holder = useRef<HTMLDivElement>(null);
  const [failed, fail] = useState(false);
  const [attempt, retry] = useState(0);
  const [buffering, wait] = useState(false);
  const running = active && playing && !failed;
  useLayoutEffect(() => {
    const host = holder.current!;
    host.prepend(video);
    video.setAttribute('aria-label', t('剧情原片'));
    // Blob seeks can emit waiting/canplay a few milliseconds apart. Keep
    // the last decoded frame visible unless the decoder is actually stalled.
    let stall: number | undefined;
    function ready() {
      clearTimeout(stall);
      wait(false);
    }
    video.onplaying = video.oncanplay = video.onseeked = ready;
    video.onwaiting = () => {
      onRunning(false);
      clearTimeout(stall);
      stall = window.setTimeout(() => wait(true), 300);
    };
    video.onseeking = () => onRunning(false);
    video.onloadeddata = () => { ready(); onPrepared(true); };
    video.onerror = () => { clearTimeout(stall); fail(true); onPrepared(true); };
    if (attempt) video.load();
    else if (video.readyState >= 2) { wait(false); onPrepared(true); }
    return () => {
      clearTimeout(stall);
      video.onplaying = video.oncanplay = video.onseeked = video.onwaiting = null;
      video.onseeking = video.onloadeddata = video.onerror = null;
      video.pause();
      video.remove();
      onRunning(false);
      onPrepared(false);
    };
  }, [video, attempt, onRunning, onPrepared]);
  useLayoutEffect(() => {
    const node = video;
    node.muted = muted;
    node.volume = volume;
    node.playbackRate = speed * movie.rate;
  }, [video, movie.rate, speed, muted, volume, attempt]);
  useLayoutEffect(() => {
    const node = video;
    const position = moviePosition(movie, cursor.current);
    function align() {
      const target = Math.min(position, Math.max(0, node.duration - 0.001));
      if (Math.abs(node.currentTime - target) > 0.001) {
        onRunning(false);
        node.currentTime = target;
      }
    }
    if (node.readyState >= 1) align();
    else node.addEventListener('loadedmetadata', align, { once: true });
    return () => node.removeEventListener('loadedmetadata', align);
  }, [video, movie, cursor, seekId, attempt, onRunning]);

  useEffect(() => {
    const node = video;
    if (!running) {
      node.pause();
      onRunning(false);
      return;
    }
    let disposed = false,
      request = 0;
    const tick = () => {
      if (disposed) return;
      if (!node.seeking && node.readyState >= 2) {
        const position = movieTime(movie, node.currentTime);
        if (position >= movie.end || node.ended) {
          node.pause();
          onRunning(false);
          onClock(movie.end);
          return;
        }
        if (!node.paused) {
          onRunning(true);
          onClock(position);
        }
      }
      request = requestAnimationFrame(tick);
    };
    node.play().catch((error) => {
      if (disposed || error.name === 'AbortError') return;
      if (error.name !== 'NotAllowedError') fail(true);
      onPlay(false);
    });
    request = requestAnimationFrame(tick);
    return () => {
      disposed = true;
      cancelAnimationFrame(request);
    };
  }, [video, movie, running, onClock, onPlay, onRunning, attempt]);

  useEffect(() => {
    if (active && failed) onPlay(false);
  }, [active, failed, onPlay]);

  return (
    <div ref={holder} className="replay-film" hidden={!active}>
      {failed ? (
        <button
          type="button"
          className="replay-film-retry"
          onClick={() => {
            retry((n) => n + 1);
            wait(true);
            fail(false);
            onPlay(true);
          }}
        >
          {t('原片加载失败，点击重试')}
        </button>
      ) : (
        <button
          className="replay-film-surface"
          type="button"
          aria-label={t(playing ? '暂停' : '播放')}
          onClick={onToggle}
        >
          {!buffering && <PlayerIcon playing={playing} ended={cursor.current >= movie.end} />}
        </button>
      )}
      {active && buffering && !failed && <StoryLoading compact />}
    </div>
  );
}
