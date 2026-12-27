import { useEffect, useRef, useState } from 'react';
import { flushSync } from 'react-dom';
import {
  ChevronRight,
  Clock3,
  Clapperboard,
  Play,
  Pause,
  SlidersHorizontal,
  RotateCcw,
  X,
} from 'lucide-react';
import { t } from '../i18n';
import { usePickerDialog } from '../motion/usePickerDialog';
import { useSite } from '../shared/site-settings';
import { replayAsset } from '../shared/replay-assets';
import type { Model } from '../roster/model-library';
import { defaults, cover, clock, order, idol, label, isFilm, updateSettings, type Song, type Venue } from './catalog';
import { SongPicker, SongVersion, StagePicker, type CategoryFilter } from './SongPicker';
import { Members, PerformanceSettings } from './controls';
import type { Settings } from './timeline';

function MoviePreview({ song, paused }: { song: Song; paused: boolean }) {
  const ref = useRef<HTMLVideoElement>(null);
  const [enabled, enable] = useState(() => !matchMedia('(prefers-reduced-motion: reduce)').matches);
  const [playing, play] = useState(false);
  const [missing, fail] = useState(false);
  const [ready, setReady] = useState(false);
  useEffect(() => {
    // A manual play changes enabled. Only tear down playback when leaving this song.
    const player = ref.current;
    return () => player?.pause();
  }, []);
  useEffect(() => {
    const player = ref.current;
    if (!player || missing) return;
    const motion = matchMedia('(prefers-reduced-motion: reduce)');
    const change = () => enable(!motion.matches);
    let timer: number;
    const sync = () => {
      window.clearTimeout(timer);
      if (!enabled || paused || document.hidden) player.pause();
      // Let a fling settle before requesting the selected song's video.
      else if (player.paused) timer = window.setTimeout(() => void player.play().catch(() => {}), 240);
    };
    sync();
    motion.addEventListener('change', change);
    document.addEventListener('visibilitychange', sync);
    return () => {
      window.clearTimeout(timer);
      document.removeEventListener('visibilitychange', sync);
      motion.removeEventListener('change', change);
    };
  }, [enabled, paused, missing]);
  if (missing) return null;
  return (
    <>
      <video
        ref={ref}
        crossOrigin="anonymous"
        src={replayAsset('mv/' + song.id + '/movie.mp4')}
        data-ready={ready}
        onLoadedData={() => setReady(true)}
        preload="none"
        muted
        playsInline
        loop
        onPlaying={() => play(true)}
        onPause={() => play(false)}
        onError={() => fail(true)}
      />
      <button
        aria-label={t(playing ? '暂停预览' : '播放预览')}
        onClick={() => {
          const video = ref.current;
          if (!video) return;
          enable(video.paused);
          if (video.paused) void video.play().catch(() => {});
          else video.pause();
        }}
      >
        {playing ? <Pause size={15} fill="currentColor" /> : <Play size={15} fill="currentColor" />}
        {t('预览')}
      </button>
    </>
  );
}

type Props = {
  songs: Song[];
  category: CategoryFilter;
  filter: (c: CategoryFilter) => void;
  venues: Venue[];
  song: Song;
  select: (s: Song) => void;
  models?: Model[];
  settings?: Settings;
  save: (s: Settings) => void;
  open: () => void;
};

type Panel = 'cast' | 'stage';
export function Selection({
  song,
  songs,
  venues,
  select,
  models,
  settings,
  save,
  open,
  category,
  filter,
}: Props) {
  const [slot, pick] = useState(0);
  const { tier } = useSite();
  const [edit, setEdit] = useState<{ panel: Panel; draft: Settings }>();
  const movie = isFilm(song);
  const { dialogProps, show, close } = usePickerDialog(() => setEdit(undefined));
  useEffect(() => {
    if (edit?.panel) show();
  }, [edit?.panel, show]);
  const selectSong = (next: Song) => {
    if (song.id === next.id) return;
    if (
      song.name !== next.name ||
      !document.startViewTransition ||
      matchMedia('(prefers-reduced-motion: reduce)').matches
    ) {
      select(next);
      return;
    }
    // Share the title and controls between editions without interrupting carousel gestures.
    const transition = document.startViewTransition(() => flushSync(() => select(next)));
    // Resizing or making another selection can skip the animation without canceling the update.
    void transition.ready.catch(() => {});
  };
  const configure = (panel: Panel, index = 0) => {
    if (!settings) return;
    pick(index);
    setEdit({ panel, draft: settings });
  };
  const patch = (value: Partial<Settings>) =>
    setEdit((prev) => prev && { ...prev, draft: updateSettings(prev.draft, value) });
  const reset = () => {
    if (!models || !edit) return;
    const original = defaults(song, models, venues, tier);
    pick(0);
    patch(
      edit.panel === 'cast'
        ? { cast: original.cast }
        : { ...original, venue: edit.draft.venue, cast: edit.draft.cast }
    );
  };
  return (
    <section className="mv-picker" aria-label="LIVE">
      <div className="mv-feature">
        <div className="mv-teaser">
          <img className="mv-teaser-backdrop" src={cover(song)} alt="" />
          <img className="mv-jacket" src={cover(song)} alt="" />
          {song.kind === 'movie' && <MoviePreview key={song.id} song={song} paused={!!edit} />}
        </div>
        <div className={movie ? 'mv-details mv-film-details' : 'mv-details'}>
          <div className="mv-metadata">
            <span className="mv-version-field">
              <Clapperboard aria-hidden size={17} />
              <SongVersion
                song={song}
                songs={songs}
                select={(s) => {
                  if (category !== 'all' && s.category !== category) filter('all');
                  selectSong(s);
                }}
              />
            </span>
            <time title={t('时长')}>
              <Clock3 aria-hidden size={15} />
              {clock(song.duration)}
            </time>
          </div>
          <div className="mv-song-name" aria-live="polite">
            <h1 title={song.name} data-long={song.name.length > 18}>
              {song.name}
            </h1>
            <p title={song.singer}>{song.singer}</p>
          </div>
          {movie ? (
            <div className="mv-lineup" aria-hidden="true"><div className="mv-portraits" /></div>
          ) : (
            <div className="mv-lineup">
              <button className="mv-edit-cast" disabled={!settings} onClick={() => configure('cast')}>
                {t('成员与服装')}
                <ChevronRight size={17} />
              </button>
              <div className="mv-portraits">
                {models &&
                  settings &&
                  order(settings.cast.length).map((i) => {
                    const model = models.find((m) => m.character.id === idol(settings.cast[i]))!;
                    return (
                      <button
                        key={i}
                        aria-label={i + 1 + ' ' + label(model)}
                        title={label(model)}
                        onClick={() => configure('cast', i)}
                      >
                        <img src={model.character.image} alt="" />
                      </button>
                    );
                  })}
              </div>
            </div>
          )}
          <div className="mv-actions">
            {!movie && (
              <button
                className="mv-config"
                title={t('设置')}
                aria-label={t('设置')}
                disabled={!settings}
                onClick={() => configure('stage')}
              >
                <SlidersHorizontal size={18} />
                {t('设置')}
              </button>
            )}
            <button className="mv-confirm" disabled={!settings && !movie} onClick={open}>
              <Play size={17} fill="currentColor" />
              {t('播放 MV')}
            </button>
          </div>
        </div>
      </div>
      <SongPicker song={song} songs={songs} select={selectSong} category={category} filter={filter} />
      <StagePicker
        venues={venues}
        venue={movie ? undefined : settings?.venue}
        select={(venue) => settings && save({ ...settings, venue })}
      />

      <dialog {...dialogProps} className="mv-options" aria-labelledby="mv-options-title">
        {edit && models && (
          <div className="mv-panel">
            <h2 id="mv-options-title">
              {edit.panel === 'cast' ? t('成员与服装') : t('设置')}
              <button aria-label={t('关闭')} onClick={close}>
                <X size={19} />
              </button>
            </h2>
            {edit.panel === 'cast' ? (
              <Members models={models} slot={slot} pick={pick} settings={edit.draft} patch={patch} />
            ) : (
              <PerformanceSettings song={song} models={models} settings={edit.draft} patch={patch} />
            )}
            <div className="mv-dialog-actions">
              <button onClick={reset}>
                <RotateCcw size={15} />
                {t('重置')}
              </button>
              <button
                className="mv-done"
                onClick={() => {
                  if (close()) save(edit.draft);
                }}
              >
                {t('确定')}
              </button>
            </div>
          </div>
        )}
      </dialog>
    </section>
  );
}
