import { lazy, Suspense, useCallback, useContext, useEffect, useState, useMemo, useRef, useLayoutEffect } from 'react';
import {
  ChevronDown,
  CornerDownRight,
  Film,
  StepBack,
  Timer,
  StepForward,
  X,
} from 'lucide-react';
import { createPortal } from 'react-dom';
import { t } from '../i18n';
import { useMobileLayout } from '../layout/useMobileHeaderScroll';
import { usePickerDialog } from '../motion/usePickerDialog';
import type { ReplayPanel } from './ReplayOptions';
import { useStoryQuality } from './useQuality';
import StoryControls from './StoryControls';
import './story-player.css';
import { api } from '../workbench/github';
import type { CsvTextInfo } from '../workbench/upstream/csv';
import type { IdolyVoices } from '../story/StoryChapter';
import { PlayerViewport } from './PlayerViewport';
import Stage from './Stage';
import LoveHistory from './LoveHistory';
import StoryOpening from './StoryOpening';
import { LoveEndings, useStoryOpening } from './useStoryOpening';
import MovieLayer from './MovieLayer';
import { usePlayerVolume } from './usePlayback';
import { filmLayout, readMovies, type MovieLibrary, type StorySegment } from './movies';
import { endingTitle, rememberAnswers } from './love-route';
import { buildPreview } from './story-source';
import { useVoices } from './episode-media';
import { prepareEpisode, type PreparedEpisode } from './episode';
import { resourceJson } from '../shared/resource-snapshot';
import { Subtitles } from './Subtitles';
import { useSubtitles } from './useSubtitles';
import { adjacentCue } from './navigation';
import { base } from './runtime';
import {
  gridFrame,
  precedingTicks,
  previewRate,
  readTiming,
  recordedSpeech,
  recordingCursor,
  recordingFrames,
  stepTime,
  type TimingWindow,
} from './motion';
import { type compile, wholeMovie } from './timeline';

const StoryConcert = lazy(() => import('./StoryConcert'));

function RecordingControls({
  frames,
  time,
  seek,
}: {
  frames: ReturnType<typeof recordingFrames>;
  time: number;
  seek: (time: number) => void;
}) {
  const { current, previous, next } = recordingCursor(frames, time);
  const [draft, setDraft] = useState<string>();
  const [unavailable, setUnavailable] = useState(false);
  const video = (current ?? next ?? previous).video;
  const videos = useMemo(() => [...new Set(frames.map((f) => f.video))], [frames]);
  function jump(frame?: (typeof frames)[number]) {
    setDraft(undefined);
    setUnavailable(!frame);
    if (frame) seek(frame.time);
  }
  return (
    <div className="replay-recording">
      <select
        aria-label={t('录屏编号')}
        value={video}
        onChange={(e) => jump(frames.find((f) => f.video === +e.target.value))}
      >
        {videos.map((id) => (
          <option key={id} value={id}>
            {t('录屏')} {id}
          </option>
        ))}
      </select>
      <button aria-label={t('上一录屏帧')} disabled={!previous} onClick={() => jump(previous)}>
        <StepBack />
      </button>
      <label>
        <span aria-hidden="true">#</span>
        <input
          aria-label={t('录屏帧号')}
          type="number"
          min={0}
          step={1}
          value={draft ?? current?.index ?? ''}
          placeholder="—"
          onFocus={(e) => e.currentTarget.select()}
          onChange={(e) => setDraft(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === 'Enter') e.currentTarget.blur();
            if (e.key === 'Escape') {
              e.preventDefault();
              setDraft(undefined);
            }
          }}
          onBlur={() => {
            if (draft) jump(frames.find((f) => f.video === video && f.index === +draft));
            else setDraft(undefined);
          }}
        />
      </label>
      <button aria-label={t('下一录屏帧')} disabled={!next} onClick={() => jump(next)}>
        <StepForward />
      </button>
      {current && <span>{current.pts.toFixed(3)} s</span>}
      {unavailable && <span role="alert">{t('当前帧无记录')}</span>}
    </div>
  );
}

function Player({
  episode,
  dismiss,
  captionsVisible,
  toggleCaptions,
  make,
  portrait,
  chapter,
  library,
  onNext,
}: {
  episode: PreparedEpisode;
  dismiss: () => void;
  captionsVisible: boolean;
  toggleCaptions: () => void;
  make: ReturnType<typeof compile>;
  portrait: boolean;
  chapter: string;
  library?: MovieLibrary;
  onNext?: () => void;
}) {
  const [ready, setReady] = useState(false);
  const [answers, setAnswers] = useState<number[]>([]);
  const [time, setTime] = useState(0),
    [speed, setSpeed] = useState(1),
    [playback, setPlayback] = useState<'playing' | 'paused' | 'waiting'>('playing');
  const playing = playback === 'playing';
  const play = useCallback((run: boolean) => setPlayback(run ? 'playing' : 'paused'), []);
  const [subtitles, setSubtitles] = useSubtitles();
  const [useFocus, setUseFocus] = useState(false);
  const [quality, setQuality] = useStoryQuality();
  const [panel, changePanel] = useState<ReplayPanel>();
  const [draftFrame, setDraftFrame] = useState<string>();
  const timingFile = useRef<HTMLInputElement>(null);
  const [timing, setTiming] = useState<TimingWindow[]>();
  const [invalidTiming, setInvalidTiming] = useState(false);
  const windowAtTime = playing ? undefined : timing?.find((w) => w.start <= time && time < w.end);
  const takes = windowAtTime?.source?.takes;
  const speech = useMemo(() => recordedSpeech(windowAtTime, time), [windowAtTime, time]);
  const path = useMemo(() => make(answers, takes), [make, answers, takes]);
  const recordedTicks = useMemo(
    () => (!playing && timing ? precedingTicks(time, timing) : undefined),
    [playing, time, timing]
  );
  const recordedPoseTicks = useMemo(
    () => (windowAtTime?.extraPoseTicks?.length ? precedingTicks(time, [windowAtTime], true) : undefined),
    [windowAtTime, time]
  );
  async function importTiming(file: File) {
    try {
      if (file.size > 8 * 1024 * 1024) throw Error();
      const windows = readTiming(JSON.parse(await file.text()), chapter, path.takeLines);
      play(false);
      setTiming(windows);
      setInvalidTiming(false);
    } catch {
      setInvalidTiming(true);
    }
  }
  const [auto, setAuto] = useState(true);
  const mobile = useMobileLayout();
  const [history, setHistory] = useState(false);
  const [menuOverride, setMenuOverride] = useState<boolean>();
  const menu = portrait && (menuOverride ?? !mobile);
  useEffect(() => {
    setMenuOverride(undefined);
    changePanel(undefined);
  }, [mobile]);
  function toggleMenu() {
    changePanel(undefined);
    setMenuOverride(!menu);
  }
  const volume = usePlayerVolume('story');
  const resumeAfterSeek = useRef(false);
  const cursor = useRef(0);
  const { duration, decision, captions, movies } = path;
  const [seekId, requestSeek] = useState(0);
  const [movieRunning, setMovieRunning] = useState(false);
  const whole = wholeMovie(path);
  const movie =
    whole ??
    movies.find(
      (m) => time >= m.start && (time < m.end || (!decision && time === duration && m.end === duration))
    );
  const upcoming = movies.find((m) => m.start > time);
  const [movieReady, setMovieReady] = useState(false);
  const locked = useStoryOpening((whole || ready) && (!movie || movieReady) ? true : false);
  const prepared = movie ?? (upcoming && upcoming.start - time <= 0.3 ? upcoming : undefined);
  const onMovieClock = useCallback(
    (value: number) => {
      cursor.current = whole && value >= whole.end ? duration : Math.min(duration, value);
      setTime(cursor.current);
      if (cursor.current >= duration) play(false);
    },
    [duration, whole, play]
  );
  function seek(value: number) {
    cursor.current = Math.max(0, Math.min(duration, value));
    requestSeek((n) => n + 1);
    setTime(cursor.current);
    if (cursor.current === duration || playback === 'waiting') play(false);
  }
  const recorded = useMemo(() => recordingFrames(timing ?? [], duration), [timing, duration]);
  const finished = time >= duration;
  const endings = useContext(LoveEndings);
  const ending = portrait && !onNext && finished && !decision ? endingTitle(endings, answers) : undefined;
  useEffect(() => {
    if (finished && !decision) onNext?.();
  }, [finished, decision, onNext]);
  const lastFrame = gridFrame(duration);
  function moveFrame(direction: -1 | 1) {
    play(false);
    seek(stepTime(cursor.current, direction, duration));
  }
  function applyFrame() {
    if (draftFrame && Number.isFinite(+draftFrame)) {
      play(false);
      seek(Math.min(lastFrame, Math.max(0, Math.round(+draftFrame))) / previewRate);
    }
    setDraftFrame(undefined);
  }
  const caption = !movie ? captions.find((c) => time >= c.start && time < c.end) : undefined;
  // Only advance the hidden stage. Sound and the player's clock still run
  // across the full transition, including the hold before the fade-in.
  const transition = movie ?? movies.find((m) => m.reveal && time >= m.end && time < m.reveal);
  const sceneTime = transition?.reveal ?? transition?.end ?? time;
  const frame = useMemo(() => path.frame(sceneTime), [path, sceneTime]);
  // Keep the sampled timeline intact when switching camera effects on a paused frame.
  const camera = frame.camera && !useFocus ? { ...frame.camera, dofSetting: undefined } : frame.camera;
  const love = portrait && !movie;
  function toggleAuto() {
    setAuto(!auto);
    if (!auto && !finished && (love || playback === 'waiting')) play(true);
  }
  const running = !history && !locked && (movie ? movieRunning : ready) && playing && !finished;
  const error = useVoices(episode.audio, path, time, running, speed, volume.muted ? 0 : volume.gain);
  useEffect(() => {
    const hide = () => {
      if (document.hidden && playing) play(false);
    };
    document.addEventListener('visibilitychange', hide);
    return () => document.removeEventListener('visibilitychange', hide);
  }, [playing, play]);
  useEffect(() => {
    if (history || locked || !ready || !playing || movie) return;
    let stamp = performance.now(),
      request = 0;
    function tick(now: number) {
      const before = cursor.current;
      const after = Math.min(
        duration,
        upcoming?.start ?? duration,
        before + (Math.max(0, now - stamp) * speed) / 1000
      );
      stamp = now;
      const bound =
        !auto &&
        captions.find(
          (c) => c.end > before + 0.001 && c.end <= after + 0.001 && (!upcoming || c.end <= upcoming.start)
        );
      cursor.current = bound ? Math.max(0, bound.end - 0.0005) : after;
      setTime(cursor.current);
      if (bound) setPlayback('waiting');
      else if (after >= duration) setPlayback('paused');
      else request = requestAnimationFrame(tick);
    }
    request = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(request);
  }, [history, locked, ready, playing, speed, auto, duration, captions, movie, upcoming]);
  function restart() {
    setAnswers([]);
    seek(0);
    play(true);
  }
  function togglePlayback() {
    if (finished) restart();
    else play(!playing);
  }
  function step(dir: number) {
    if (finished && decision && dir > 0) return;
    // At a manual stop the next cue can be less than 1 ms away. Resume
    // the intervening animation instead of seeking past a contiguous line.
    if (dir > 0 && playback === 'waiting') {
      play(true);
      return;
    }
    const position = adjacentCue(time, dir, captions, movies, duration);
    seek(position);
    play(position < duration);
  }
  function answer(i: number) {
    const chosen = [...answers, i];
    const next = make(chosen);
    setAnswers(chosen);
    rememberAnswers(chapter, chosen);
    cursor.current = Math.min(next.duration, decision?.ranges[i]?.from ?? duration);
    setTime(cursor.current);
    play(true);
  }
  const original = prepared && (
    <MovieLayer
      key={prepared.line}
      movie={prepared}
      video={episode.movies.get(prepared.key)!}
      active={!!movie}
      playing={!locked && playing && !finished}
      onPrepared={setMovieReady}
      volume={volume.gain}
      muted={
        volume.muted ||
        !library?.videos[prepared.key]?.audio ||
        path.sounds.some((s) => s.synchronized && s.start < prepared.end && s.end > prepared.start)
      }
      speed={speed}
      cursor={cursor}
      seekId={seekId}
      onClock={onMovieClock}
      onRunning={setMovieRunning}
      onPlay={play}
      onToggle={togglePlayback}
    />
  );
  const audioWarning = error && (
    <span role="status" className="replay-error">
      {t('语音不可用')}
    </span>
  );
  return (
    <>
      {whole ? (
        <div className={'replay-stage ' + filmLayout(whole, library)}>
          {original}
          {audioWarning}
        </div>
      ) : (
        <Stage
          episode={episode.stage}
          covered={!!movie}
          onReady={setReady}
          frame={{
            ...frame,
            camera,
            sampleAt: path.frame,
            seekId,
            dialogueWait:
              playback !== 'waiting' || timing || movie
                ? undefined
                : history || !ready || locked
                  ? 'frozen'
                  : 'idle',
            recordedTicks,
            recordedPoseTicks,
            recordedSpeech: speech,
          }}
          captureSubtitles={windowAtTime?.source?.subtitles}
          caption={portrait || captionsVisible ? caption : undefined}
          format={portrait ? 'love' : 'wide'}
          subtitles={subtitles}
          resolution={quality.resolution}
          aa={quality.aa}
          onStep={(direction) => {
            if (mobile && menu) toggleMenu();
            else if (!locked && !history && !(finished && decision)) step(direction);
          }}
          onAdvance={ending ? undefined : () => {
            if (mobile && menu) toggleMenu();
            else step(1);
          }}
        >
          {decision && finished && (
            <div className="replay-options">
              {decision.choices.map((c, i) => (
                <button key={c.id} onClick={() => answer(i)}>
                  <Subtitles caption={c} format="choice" mode={subtitles} />
                </button>
              ))}
            </div>
          )}
          {original}
          {audioWarning}
          {ending ? (
            <button type="button" className="love-ending" onClick={dismiss}>
              <strong lang="ja">{ending}</strong>
              <span lang="en">Fin</span>
              <small>{t('点击返回剧情')}</small>
            </button>
          ) : love && (
            <div className="love-actions">
              <button
                aria-label={t('对话记录')}
                aria-haspopup="dialog"
                onClick={() => {
                  changePanel(undefined);
                  setHistory(true);
                }}
                disabled={!captions.some((line) => line.start <= time && line.name)}
              >
                <img src={episode.images.get(base + 'ui/LoveADVAtlas/label_log.png')} alt="" />
              </button>
              <button aria-label="AUTO" aria-pressed={auto} onClick={toggleAuto}>
                <img src={episode.images.get(base + 'ui/LoveADVAtlas/label_auto.png')} alt="" />
              </button>
              <button
                aria-label={t('播放速度') + ' ×2'}
                aria-pressed={speed === 2}
                onClick={() => {
                  setSpeed(speed === 2 ? 1 : 2);
                  if (speed !== 2 && !finished) play(true);
                }}
              >
                <img src={episode.images.get(base + 'ui/LoveADVAtlas/label_fastforward.png')} alt="" />
              </button>
              <button aria-label={t('剧情菜单')} aria-expanded={menu} onClick={toggleMenu}>
                <img src={episode.images.get(base + 'ui/LoveADVAtlas/menu.png')} alt="" />
              </button>
            </div>
          )}
        </Stage>
      )}
      <StoryControls
        autoHide={!love && running}
        hidden={love && (!menu || (mobile && !!ending))}
        progress={{
          time,
          duration,
          seek,
          onDragStart: () => {
            resumeAfterSeek.current = playing;
            play(false);
          },
          onDragEnd: () => {
            if (resumeAfterSeek.current && cursor.current < duration) play(true);
            resumeAfterSeek.current = false;
          },
        }}
        volume={volume}
        speed={speed}
        setSpeed={setSpeed}
        restart={restart}
        playing={playing}
        togglePlayback={togglePlayback}
        blocked={finished && !!decision}
        step={whole ? undefined : step}
        jumps={
          <>
            {onNext && !decision && (
              <button aria-label={t('跳转到演出')} title={t('跳转到演出')} onClick={onNext}>
                LIVE
              </button>
            )}
            {!whole && movies.length > 0 && (
              <button
                title={t('跳转到原片')}
                aria-label={t('跳转到原片')}
                onClick={() => {
                  seek((upcoming ?? movies[0]).start);
                  play(true);
                }}
              >
                <Film />
                <span>{t('原片')}</span>
              </button>
            )}
            {!finished && decision && (
              <button onClick={() => seek(duration)} title={t('到选项')} aria-label={t('到选项')}>
                <CornerDownRight />
                <span>{t('到选项')}</span>
              </button>
            )}
          </>
        }
        actions={
          !whole && !love && (
            <button
              className="replay-auto"
              onClick={toggleAuto}
              aria-pressed={auto}
              title={t('自动推进对话')}
            >
              AUTO
            </button>
          )
        }
        options={{
          panel,
          changePanel,
          film: !!whole,
          captions: { mode: subtitles, set: setSubtitles, visible: captionsVisible, toggle: toggleCaptions },
          quality,
          update: setQuality,
          portrait,
          focus: useFocus,
          toggleFocus: () => setUseFocus((enabled) => !enabled),
        }}
      >
        <details className="replay-inspector">
          <summary>
            {t('逐帧对照')}
            <ChevronDown size={16} />
          </summary>
          <div className="replay-setting">
            <span>{previewRate} fps</span>
            <div className="replay-frames">
              <button
                aria-label={t('上一帧')}
                title={t('上一帧')}
                disabled={time <= 0}
                onClick={() => moveFrame(-1)}
              >
                <StepBack />
              </button>
              <label title={t('预览帧号') + ' · ' + previewRate + ' fps'}>
                <span aria-hidden="true">F</span>
                <input
                  aria-label={t('预览帧号')}
                  type="number"
                  min={0}
                  max={lastFrame}
                  step={1}
                  value={draftFrame ?? gridFrame(time)}
                  onFocus={(e) => {
                    play(false);
                    e.currentTarget.select();
                  }}
                  onChange={(e) => setDraftFrame(e.target.value)}
                  onKeyDown={(e) => {
                    if (e.key === 'Enter') e.currentTarget.blur();
                    if (e.key === 'Escape') {
                      e.preventDefault();
                      setDraftFrame(undefined);
                    }
                  }}
                  onBlur={applyFrame}
                />
              </label>
              <button
                aria-label={t('下一帧')}
                title={t('下一帧')}
                disabled={finished}
                onClick={() => moveFrame(1)}
              >
                <StepForward />
              </button>
            </div>
          </div>
          {!playing && recorded.length > 0 && (
            <RecordingControls key={time} frames={recorded} time={time} seek={seek} />
          )}
          {!whole && (
            <div className="replay-timing">
              <input
                ref={timingFile}
                type="file"
                hidden
                accept=".json,application/json"
                onChange={(e) => {
                  const file = e.target.files?.[0];
                  if (file) void importTiming(file);
                  e.target.value = '';
                }}
              />
              <button
                type="button"
                aria-label={timing ? t('清除录屏时序') : t('载入录屏时序')}
                title={timing ? t('清除录屏时序') : t('载入录屏时序') + ' · JSON'}
                aria-pressed={!!timing}
                onClick={() => {
                  setInvalidTiming(false);
                  if (timing) setTiming(undefined);
                  else timingFile.current?.click();
                }}
              >
                <Timer size={16} />
                {timing ? t('清除录屏时序') : t('载入录屏时序')}
              </button>
              {invalidTiming && <span role="alert">{t('时序文件无效或章节不符')}</span>}
              {timing && (
                <span role="status">
                  {playing ? t('暂停时对照') : recordedTicks ? t('录屏时序') : t('当前帧无记录')}
                </span>
              )}

              <p>{t('导入本话的时序 JSON 后，暂停可对照录屏帧。')}</p>
            </div>
          )}
        </details>
      </StoryControls>
      {love && history && (
        <LoveHistory captions={captions} time={time} mode={subtitles} dismiss={() => setHistory(false)} />
      )}
    </>
  );
}

export function ReplayDialog({
  children,
  close,
}: {
  children: React.ReactNode | ((dismiss: () => void) => React.ReactNode);
  close: () => void;
}) {
  const { dialogProps, show, close: dismiss } = usePickerDialog(close);
  useLayoutEffect(show, [show]);
  // Keep controls outside the editor styles. Only explicit dismissal exits a story.
  return createPortal(
    <dialog
      {...dialogProps}
      className="replay-modal"
      aria-label={t('剧情预览')}
      onClick={(event) => event.stopPropagation()}
      onCancel={(event) => {
        if (!event.defaultPrevented) dialogProps.onCancel(event);
      }}
    >
      <button
        type="button"
        className="replay-close"
        aria-label={t('关闭预览')}
        title={t('关闭预览')}
        onClick={dismiss}
      >
        <X size={20} />
      </button>
      <PlayerViewport>{typeof children === 'function' ? children(dismiss) : children}</PlayerViewport>
    </dialog>,
    document.body
  );
}

export function Episode({
  id, make, library, film, fallback, unavailable, dismiss,
}: {
  id: string;
  make?: ReturnType<typeof compile>;
  library?: MovieLibrary;
  film?: import('./movies').Film;
  fallback: string;
  unavailable: boolean;
  dismiss: () => void;
}) {
  const [part, setPart] = useState(0);
  const [captionsVisible, showCaptions] = useState(true);
  const [attempt, retry] = useState(0);
  const [failed, fail] = useState(false);
  const [progress, report] = useState(0);
  const [episode, ready] = useState<PreparedEpisode>();
  const sequence = useMemo<StorySegment[]>(() => library?.sequences?.[id] ?? [id], [library, id]);
  const opening = film?.opening ?? library?.openings?.[id] ?? id;
  const love = opening.startsWith('adv_love_');
  const segment = sequence[part];
  const hasNext = part + 1 < sequence.length;
  const next = useCallback(() => {
    if (hasNext) setPart((current) => (current === part ? current + 1 : current));
  }, [part, hasNext]);
  useEffect(() => {
    if (!make) return;
    const controller = new AbortController();
    const { signal } = controller;
    ready(undefined);
    fail(false);
    report(0);
    void prepareEpisode(id, make, library, sequence, love, signal, (ratio) => {
      if (!signal.aborted) report(Math.floor(100 * ratio));
    }).then(result => {
      if (!signal.aborted) ready(result);
    }).catch(error => {
      if (signal.aborted) return;
      controller.abort();
      console.warn('Episode preparation failed', error);
      fail(true);
    });
    return () => controller.abort();
  }, [id, make, library, sequence, love, attempt]);

  return <StoryOpening
    key={attempt}
    chapter={opening}
    images={episode?.images}
    styles={episode?.styles}
    film={film?.opening ? undefined : film}
    failed={unavailable || failed}
    fallback={fallback}
    progress={progress}
    onStart={() => { void episode?.audio.context.resume().catch(() => {}); }}
  >
    {failed ? (
      <button type="button" className="replay-load-retry" onClick={() => retry(n => n + 1)}>
        {t('播放未成功，点击重试')}
      </button>
    ) : !episode ? (
      <p role="status">{unavailable ? t('此脚本暂时无法预览') : t('加载中…')}</p>
    ) : typeof segment !== 'string' ? (
      <Suspense fallback={null}>
        <StoryConcert key={segment.id} cue={segment} prepared={episode.concert!} onEnded={next} onSkip={hasNext ? next : dismiss} />
      </Suspense>
    ) : (
      <Player key={segment} episode={episode} make={episode.scripts.get(segment)!} chapter={segment}
        dismiss={dismiss}
        captionsVisible={captionsVisible} toggleCaptions={() => showCaptions((value) => !value)}
        portrait={love} library={library} onNext={hasNext ? next : undefined} />
    )}
  </StoryOpening>;
}

export default function StoryReplay({
  id,
  doc,
  work,
  voices,
  avatars,
  close,
}: {
  id: string;
  doc: CsvTextInfo;
  work: boolean;
  voices?: IdolyVoices;
  avatars: Map<string, string>;
  close: () => void;
}) {
  const [make, setMake] = useState<ReturnType<typeof compile>>(),
    [failed, setFailed] = useState(false);
  const [library, setLibrary] = useState<MovieLibrary>();
  useEffect(() => {
    let active = true;
    void Promise.all([
      api<{ txt: string }>('script/' + encodeURIComponent(id) + (work ? '?work=1' : '')),
      readMovies(),
      voices ?? resourceJson<{ voices: IdolyVoices }>('/data/media/' + encodeURIComponent(id) + '.json').then(data => data.voices),
    ])
      .then(async ([{ txt }, films, lines]) => {
        if (!active) return;
        const build = await buildPreview(txt, doc.sourceHash, doc.data, avatars, films, lines, id);
        if (active) {
          setLibrary(films);
          setMake(() => build);
        }
      })
      .catch(() => {
        if (active) setFailed(true);
      });
    return () => {
      active = false;
    };
  }, [id, work, doc, voices, avatars]);

  return (
    <ReplayDialog close={close}>
      {(dismiss) => (
        <Episode id={id} make={make} library={library} unavailable={failed} dismiss={dismiss}
          fallback={doc.data.find((row) => row.id.includes(':title:'))?.text || t('剧情预览')} />
      )}
    </ReplayDialog>
  );
}
