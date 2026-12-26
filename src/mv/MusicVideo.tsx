import { useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react';
import { useSearchParams } from 'react-router-dom';
import { RotateCcw } from 'lucide-react';
import { t, useLocale } from '../i18n';
import { read } from '../replay/runtime';
import { MVLoading } from '../replay/GameLoading';
import { usePresented } from '../replay/usePresented';
import { PlayerViewport } from '../replay/PlayerViewport';
import { MVControls } from '../replay/PlaybackControls';
import { usePlayerVolume } from '../replay/usePlayback';
import { useSite } from '../shared/site-settings';
import PageLoading from '../motion/PageLoading';
import { liveEntrance, revealVisibleBlocks } from '../motion/entrance';
import { hasPageTransition } from '../motion/page-motion';
import type { Model } from '../roster/model-library';
import { loadModels } from '../roster/load-models';
import type { Character } from '../shared/idoly-types';
import MoviePlayer, { MVToolbar } from './MoviePlayer';
import type { CategoryFilter } from './SongPicker';
import { Selection } from './Selection';
import { defaults, groupSongs, isFilm, playableSongs, updateSettings, venuesFor, type Song, type Venue } from './catalog';
import { Members, PerformanceSettings } from './controls';
import { mountConcert, type Capabilities } from './playback';
import type { Settings } from './timeline';
import './mv.css';
import './selection.css';

function Concert({
  models,
  song,
  preset,
  autoPlay,
  syncMix,
  back,
}: {
  models: Model[];
  song: Song;
  preset: Settings;
  autoPlay: boolean;
  syncMix: (quiet: boolean) => void;
  back: () => void;
}) {
  const host = useRef<HTMLDivElement>(null),
    stage = useRef<HTMLDivElement>(null);
  const engine = useRef<ReturnType<typeof mountConcert>>();
  const initial = useRef(preset);
  const [settings, set] = useState(initial.current);
  const [capabilities, setCapabilities] = useState<Capabilities>();
  const [monitorError, setMonitorError] = useState(false);
  const [slot, pick] = useState(0),
    [time, display] = useState(0),
    [playing, play] = useState(false);
  const total = song.duration;
  const volume = usePlayerVolume('mv');
  const [waiting, loading] = useState(true),
    [entered, setEntered] = useState(false),
    [failed, fail] = useState(false),
    [attempt, retry] = useState(0);
  const held = useRef(false),
    resume = useRef(false);
  const presented = usePresented(host, !waiting && !failed && !entered);
  useEffect(() => {
    if (!presented) return;
    if (matchMedia('(prefers-reduced-motion: reduce)').matches) {
      setEntered(true);
      return;
    }
    // Finish the loading overlay before starting the concert clock.
    const timer = window.setTimeout(() => setEntered(true), 200);
    return () => window.clearTimeout(timer);
  }, [presented]);
  const patch = useCallback(
    (value: Partial<Settings>) => {
      if (value.quiet !== undefined && value.quiet !== settings.quiet) syncMix(value.quiet);
      if (value.monitor) setMonitorError(false);
      set((s) => updateSettings(s, value));
    },
    [settings.quiet, syncMix]
  );
  useEffect(() => {
    loading(true);
    setEntered(false);
    fail(false);
    setMonitorError(false);
    play(false);
    display(0);
    let lastDisplay = -1;
    const instance = mountConcert(host.current!, song, initial.current, {
      capabilities: setCapabilities,
      monitorError: () => {
        setMonitorError(true);
        set((s) => ({ ...s, monitor: false }));
      },
      state: (w, bad) => {
        loading(w);
        fail(bad);
      },
      time: (value, on) => {
        // Keep React off the per-frame animation path. Seeks and pause stay exact.
        if (on && Math.abs(value - lastDisplay) < 1 / 12) return;
        lastDisplay = value;
        if (!held.current) display(value);
        play(on);
      },
    });
    engine.current = instance;
    if (autoPlay) instance.setPlaying(true);
    return () => {
      engine.current = undefined;
      instance.dispose();
    };
  }, [song, attempt, autoPlay]);
  useEffect(() => {
    if (entered) engine.current?.reveal();
  }, [entered]);
  useEffect(() => {
    engine.current?.update(settings);
  }, [settings, attempt]);
  useEffect(() => {
    engine.current?.volume(volume.gain, volume.muted);
  }, [volume.gain, volume.muted, attempt, song.id, autoPlay]);
  function release() {
    if (!held.current) return;
    held.current = false;
    if (resume.current) engine.current?.setPlaying(true);
  }
  function toggle() {
    if (entered && !waiting && !failed) engine.current?.setPlaying(!playing);
  }
  return (
    <section className="mv-concert">
      <MVToolbar song={song} back={back} />
      <div className="mv-grid">
        <PlayerViewport>
          <div ref={stage} className="mv-screen">
            <div
              className="mv-surface"
              ref={host}
              onClick={playing ? undefined : toggle}
              style={{ visibility: !entered && (waiting || failed) ? 'hidden' : undefined }}
            />
            {!entered && !failed ? (
              <MVLoading ready={presented} />
            ) : (
              (waiting || failed) && (
                <div className="mv-loading" role="status">
                  {failed ? (
                    <>
                      <span>{t('渲染器不可用')}</span>
                      <button onClick={() => retry((n) => n + 1)}>{t('重试')}</button>
                    </>
                  ) : (
                    <>
                      {t('加载中…')}
                      <MVLoading compact />
                    </>
                  )}
                </div>
              )
            )}
            <MVControls
              stage={stage}
              songId={song.id}
              screenshot={() => engine.current!.screenshot()}
              playing={playing}
              toggle={toggle}
              disabled={!entered || !total || failed || (waiting && !held.current)}
              time={time}
              duration={total}
              volume={volume}
              onDragStart={() => {
                held.current = true;
                resume.current = playing;
                engine.current?.setPlaying(false);
              }}
              onDragEnd={release}
              seek={(value) => {
                display(value);
                engine.current?.seek(value);
              }}
            />
          </div>
        </PlayerViewport>
        <aside className="mv-panel">
          <h2>
            {t('设置')}
            <button
              onClick={() => {
                pick(0);
                patch(initial.current);
              }}
              aria-label={t('重置')}
            >
              <RotateCcw size={16} />
            </button>
          </h2>
          <PerformanceSettings
            song={song}
            models={models}
            settings={settings}
            patch={patch}
            capabilities={capabilities}
          />
          {monitorError && <p role="status">{t('大屏视频加载失败，可重新开启')}</p>}
          <h2>{t('成员与服装')}</h2>
          <Members settings={settings} patch={patch} models={models} slot={slot} pick={pick} />
        </aside>
      </div>
    </section>
  );
}

type Library = { songs: Song[]; stages: Venue[] };

export default function MusicVideo({ characters }: { characters: Character[] }) {
  useLocale();
  const [query, change] = useSearchParams();
  const { tier } = useSite();
  const [draft, save] = useState<{ id: string; settings: Settings; tier: string }>();
  const [requested, request] = useState<string>();
  const [category, filter] = useState<CategoryFilter>('all');
  const [selectedId, select] = useState(query.get('song') ?? '');
  const [library, list] = useState<Library>();
  const [models, setModels] = useState<Model[]>();
  useEffect(() => {
    let active = true;
    void Promise.all([read<Song[]>('mv/songs.json'), read<Venue[]>('mv/stages.json').catch(() => [])])
      .then(([songs, stages]) => {
        if (active) {
          const tracks = playableSongs(songs);
          list({ songs: groupSongs(tracks).flatMap((group) => group.versions), stages });
        }
      })
      .catch(() => {
        if (active) list({ songs: [], stages: [] });
      });
    return () => {
      active = false;
    };
  }, []);
  useEffect(() => {
    let active = true;
    void loadModels(characters)
      .then(({ models }) => {
        if (active) setModels(models);
      })
      .catch(() => {
        if (active) setModels([]);
      });
    return () => {
      active = false;
    };
  }, [characters]);

  const requestedId = query.get('song');
  const current = library?.songs.find((s) => s.id === requestedId || s.quietVersion?.id === requestedId);
  const page = useRef<HTMLDivElement>(null);
  useLayoutEffect(() => {
    // The picker and player share the path, but scroll in different containers by viewport.
    page.current?.scrollTo({ top: 0, behavior: 'instant' });
    window.scrollTo({ top: 0, behavior: 'instant' });
    if (page.current && !hasPageTransition()) {
      return revealVisibleBlocks(page.current.querySelectorAll(liveEntrance), 'view');
    }
  }, [current?.id]);
  useEffect(() => {
    if (!current) request(undefined);
    else save(undefined); // A selection is consumed once, including browser Back.
  }, [current]);
  if (!library || (!models && library.songs.length > 0)) return <PageLoading />;
  const { songs, stages } = library;
  const song = current ?? songs.find((s) => s.id === selectedId) ?? songs[0];
  if (!song)
    return (
      <div role="alert" className="mv-page empty">
        {t('渲染器不可用')}
      </div>
    );
  const movie = isFilm(song);
  const venues = venuesFor(song, stages);
  const ready =
    !movie &&
    venues.length &&
    models &&
    song.cast.every((id) => models.some((m) => m.character.id === id && m.outfits.length));
  const back = () => {
    if (category !== 'all' && category !== song.category) filter('all');
    select(song.id);
    change({}, { replace: true });
  };
  const autoPlay = requested === song.id;
  const settings = ready ? (draft?.id === song.id && draft.tier === tier ? draft.settings : defaults(song, models, venues, tier)) : undefined;
  const quiet = !!song.quietVersion && requestedId === song.quietVersion.id;
  return (
    <div ref={page} className="mv-page">
      {!current ? (
        <Selection
          songs={songs}
          venues={venues}
          song={song}
          category={category}
          filter={filter}
          select={(s) => { save(undefined); select(s.id); }}
          models={models}
          settings={settings}
          save={(settings) => save({ id: song.id, settings, tier })}
          open={() => {
            request(song.id);
            change({ song: settings?.quiet && song.quietVersion ? song.quietVersion.id : song.id });
          }}
        />
      ) : movie ? (
        <MoviePlayer key={song.id} song={song} autoPlay={autoPlay} back={back} />
      ) : !models ? (
        <div role="status">{t('加载中…')}</div>
      ) : settings ? (
        <Concert
          key={song.id}
          preset={quiet !== !!settings.quiet ? { ...settings, quiet, audience: !quiet } : settings}
          autoPlay={autoPlay}
          song={song}
          models={models}
          syncMix={(off) =>
            change({ song: off && song.quietVersion ? song.quietVersion.id : song.id }, { replace: true })
          }
          back={back}
        />
      ) : (
        <div role="alert" className="empty">
          {t('渲染器不可用')}
          <button onClick={back}>{t('选曲')}</button>
        </div>
      )}
    </div>
  );
}
