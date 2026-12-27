import SearchField from '../shared/SearchField';
import { useLayoutEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import EmblaCarousel, { type EmblaCarouselType } from 'embla-carousel';
import { WheelGesturesPlugin } from 'embla-carousel-wheel-gestures';
import { ChevronLeft, ChevronRight, ListMusic, X, LockKeyhole } from 'lucide-react';
import { useExitPresence } from '../motion/useExitPresence';
import { usePickerDialog } from '../motion/usePickerDialog';
import { t } from '../i18n';
import { replayAsset } from '../shared/replay-assets';
import { categories, clock, cover, groupSongs, type Category, type Song, type Venue } from './catalog';

type Props = { songs: Song[]; song: Song; select: (song: Song) => void };
const types = ['all', 'live', '360', 'movie', 'special'] as const;
function kindName(kind: (typeof types)[number]) {
  if (kind === 'all') return t('全部分类');
  if (kind === 'movie') return '2D MV';
  if (kind === 'special') return t('特别演出');
  return kind === '360' ? '360° LIVE' : '3D LIVE';
}
function variantLabel(song: Song, short = false) {
  if (song.id.endsWith('-gwhs-01')) return short ? 'GW' : t('GW 特别高分 LIVE');
  if (short && song.kind === 'live') return '';
  return kindName(song.kind);
}

const categoryNames = {
  hsm: '星見プロダクション',
  moon: '月のテンペスト',
  sun: 'サニーピース',
  tri: 'TRINITYAiLE',
  liz: 'LizNoir',
  thrx: 'ⅢX',
  mna: '長瀬麻奈',
};
function categoryName(id: Category) {
  return id === 'other' ? t('其他乐曲') : categoryNames[id];
}
export function SongVersion({ song, songs, select }: Props) {
  const versions = songs.filter((s) => s.name === song.name);
  const text = song.id.endsWith('-gwhs-01') ? 'GW LIVE' : variantLabel(song);
  if (versions.length < 2) return <b>{text}</b>;
  const label = (item: Song) =>
    versions.some((other) => other !== item && variantLabel(other) === variantLabel(item))
      ? variantLabel(item) + ' · ' + item.singer
      : variantLabel(item);
  return (
    <>
      <select
        className="mv-version"
        value={song.id}
        title={label(song)}
        aria-label={t('演出版本')}
        onChange={(e) => select(versions.find((s) => s.id === e.target.value)!)}
      >
        {versions.map((item) => (
          <option key={item.id} value={item.id}>
            {label(item)}
          </option>
        ))}
      </select>
      <b aria-hidden="true">{text}</b>
    </>
  );
}

function normalize(value: string) {
  return value.normalize('NFKC').toLowerCase().replace(/\s/g, '');
}

function Library({ songs, song, select }: Props) {
  const [kind, filter] = useState<(typeof types)[number]>('all');
  const [query, search] = useState('');
  const [open, setOpen] = useState(false);
  const { dialogProps, show, close } = usePickerDialog(() => setOpen(false));
  const results = useRef<HTMLDivElement>(null);
  const keyword = normalize(query);
  const entries = open
    ? groupSongs(
        songs.filter(
          (s) =>
            (kind === 'all' || s.kind === kind) &&
            (!keyword || normalize([s.name, s.singer, s.id, variantLabel(s)].join(' ')).includes(keyword))
        )
      ).map(({ versions }) => ({
        item: versions.includes(song) ? song : versions[0],
        category: versions[0].category ?? 'other',
      }))
    : [];
  useLayoutEffect(() => {
    if (!open) return;
    show();
    const container = results.current;
    const current = container?.querySelector<HTMLElement>('[aria-pressed="true"]');
    if (container && current) {
      const y = current.getBoundingClientRect().top - container.getBoundingClientRect().top;
      container.scrollTop += y - (container.clientHeight - current.clientHeight) / 2;
    }
  }, [open, show]);
  useLayoutEffect(() => {
    if (results.current) results.current.scrollTop = 0;
  }, [kind, keyword]);
  return (
    <>
      <button className="mv-library-trigger" onClick={() => setOpen(true)} aria-haspopup="dialog">
        <ListMusic size={18} />
        {t('乐曲列表')}
      </button>
      <dialog {...dialogProps} className="mv-options mv-library" aria-labelledby="mv-library-title">
        {open && (
          <div className="mv-library-content">
            <header>
              <h2 id="mv-library-title">
                {t('乐曲列表')} <small>{entries.length}</small>
              </h2>
              <button onClick={close} aria-label={t('关闭')}>
                <X size={18} />
              </button>
            </header>
            <SearchField label={t('搜索歌曲或演唱者')} placeholder={t('搜索歌曲或演唱者')}
              clearLabel={t('清空搜索')} value={query} onChange={search} />
            <div className="mv-filters">
              {types.map((k) => (
                <button key={k} aria-pressed={kind === k} onClick={() => filter(k)}>
                  {kindName(k)}
                </button>
              ))}
            </div>
            <div className="mv-results" ref={results}>
              {entries.map(({ item, category }, i) => (
                <div key={item.id}>
                  {(i === 0 || entries[i - 1].category !== category) && <h3>{categoryName(category)}</h3>}
                  <button
                    aria-pressed={song === item}
                    onClick={() => {
                      if (close()) select(item);
                    }}
                  >
                    <img src={cover(item)} alt="" loading="lazy" />
                    <span>
                      <b>{item.name}</b>
                      <small>{item.singer}</small>
                    </span>
                    <span>
                      {variantLabel(item)}
                      <small>{clock(item.duration)}</small>
                    </span>
                  </button>
                </div>
              ))}
              {!entries.length && <p role="status" className="empty">{t('没有匹配的选项')}</p>}
            </div>
          </div>
        )}
      </dialog>
    </>
  );
}

type RailProps<T> = {
  items: T[];
  index: number;
  select: (item: T) => void;
  stage?: boolean;
  title: (item: T) => string;
  children: (item: T, selected: boolean) => ReactNode;
};

// Only re-create the carousel when its set of slides changes. Picking a mix,
// editing an outfit or choosing a different stage must not interrupt a swipe.
function Rail<T extends { id: string }>({ items, index, select, stage, title, children }: RailProps<T>) {
  const rail = useRef<HTMLDivElement>(null);
  const carousel = useRef<EmblaCarouselType>();
  const latest = useRef({ items, index, select });
  const ids = items.map((item) => item.id).join(',');
  useLayoutEffect(() => {
    latest.current = { items, index, select };
  });
  useLayoutEffect(() => {
    if (!rail.current) return;
    const api = EmblaCarousel(
      rail.current,
      {
        startIndex: latest.current.index,
        align: 'center',
        containScroll: false,
        skipSnaps: true,
        loop: latest.current.items.length > 1,
        watchDrag: latest.current.items.length > 1,
        duration: 23,
        watchFocus: false,
        breakpoints: { '(prefers-reduced-motion: reduce)': { duration: 0 } },
      },
      latest.current.items.length > 1 ? [WheelGesturesPlugin()] : []
    );
    carousel.current = api;
    api.on('select', () => {
      const snap = api.selectedScrollSnap();
      // scrollTo also fires "select". A library selection already points to
      // its exact performance, which can differ from the group's first mix.
      if (snap === latest.current.index) return;
      const next = latest.current.items[snap];
      if (next) latest.current.select(next);
    });
    return () => {
      carousel.current = undefined;
      api.destroy();
    };
  }, [ids]);
  useLayoutEffect(() => {
    const api = carousel.current;
    if (api && api.selectedScrollSnap() !== index) api.scrollTo(index, !stage);
  }, [index, stage]);
  return (
    <div className={stage ? 'mv-songs mv-stages' : 'mv-songs'}>
      {items.length > 1 && (
        <button
          className="mv-arrow"
          aria-label={t(stage ? '上一个舞台' : '上一首')}
          onClick={() => carousel.current?.scrollPrev()}
        >
          <ChevronLeft />
        </button>
      )}
      <div ref={rail} className="mv-covers-window">
        <div
          className="mv-covers"
          role="group"
          aria-label={t(stage ? '舞台场景' : '请选择乐曲')}
          onKeyDown={(e) => {
            const api = carousel.current;
            if (!api) return;
            if (e.key === 'ArrowLeft') api.scrollPrev();
            else if (e.key === 'ArrowRight') api.scrollNext();
            else if (e.key === 'Home') api.scrollTo(0, true);
            else if (e.key === 'End') api.scrollTo(items.length - 1, true);
            else return;
            e.preventDefault();
            api.slideNodes()[api.selectedScrollSnap()]?.focus({ preventScroll: true });
          }}
        >
          {items.map((item, i) => (
            <button
              key={item.id}
              aria-label={title(item)}
              title={title(item)}
              aria-pressed={index === i}
              tabIndex={index === i ? 0 : -1}
              onClick={() => carousel.current?.scrollTo(i)}
            >
              {children(item, index === i)}
            </button>
          ))}
        </div>
      </div>
      {items.length > 1 && (
        <button
          className="mv-arrow"
          aria-label={t(stage ? '下一个舞台' : '下一首')}
          onClick={() => carousel.current?.scrollNext()}
        >
          <ChevronRight />
        </button>
      )}
    </div>
  );
}

export type CategoryFilter = Category | 'all';
export function SongPicker({
  songs,
  song,
  select,
  category,
  filter,
}: Props & { category: CategoryFilter; filter: (c: CategoryFilter) => void }) {
  const choices = useMemo(
    () => (category === 'all' ? songs : songs.filter((s) => s.category === category)),
    [songs, category]
  );
  const groups = useMemo(() => groupSongs(choices), [choices]);
  const tracks = groups.map((group) => group.versions[0]);
  const index = tracks.findIndex((s) => s.name === song.name);
  return (
    <>
      <div className="mv-library-bar">
        <Library song={song} songs={choices} select={select} />
        <select
          className="mv-category"
          aria-label={t('乐曲分类')}
          value={category}
          onChange={(e) => {
            const next = e.target.value as CategoryFilter;
            filter(next);
            if (next !== 'all' && song.category !== next) {
              const matches = groupSongs(songs.filter((s) => s.category === next));
              select((matches.find((g) => g.name === song.name) ?? matches[0]).versions[0]);
            }
          }}
        >
          <option value="all">{t('全部分类')}</option>
          {categories
            .filter((id) => songs.some((s) => s.category === id))
            .map((id) => (
              <option key={id} value={id}>
                {categoryName(id)}
              </option>
            ))}
        </select>
        <span>
          {index + 1} / {tracks.length}
        </span>
      </div>
      <Rail
        items={tracks}
        index={index}
        select={select}
        title={(track) => {
          const version = track.name === song.name ? song : track;
          return [version.name, version.singer, variantLabel(version)].join(' · ');
        }}
      >
        {(track, selected) => {
          const badge = variantLabel(track, true);
          return (
            <>
              <img src={cover(selected ? song : track)} alt="" draggable={false} loading="lazy" />
              {badge && <small>{badge}</small>}
              <span>{track.name}</span>
            </>
          );
        }}
      </Rail>
    </>
  );
}

type StageList = { id: string; venues: Venue[]; index: number };
type StageRows = { active?: StageList; leaving?: StageList; flipped: boolean };
type StageSelect = (venue: Venue) => void;

function StageRow({ list: { venues, index }, select }: { list: StageList; select: StageSelect }) {
  return (
    <Rail stage items={venues} index={index} select={select} title={(stage) => stage.name}>
      {(stage) => (
        <>
          {stage.thumbnail && <img src={replayAsset(stage.thumbnail)} alt="" draggable={false} loading="lazy" />}
          <span>
            {venues.length === 1 && <LockKeyhole size={12} aria-hidden />}
            {stage.name}
          </span>
        </>
      )}
    </Rail>
  );
}

export function StagePicker({
  venues,
  venue,
  select,
}: {
  venues: Venue[];
  venue?: Venue;
  select: StageSelect;
}) {
  const list = venue && {
    id: venues.map((v) => v.id).join(','),
    venues,
    index: venues.findIndex((v) => v.id === venue.id),
  };
  const [rows, setRows] = useState<StageRows>({ active: list, flipped: false });
  const [slot, present] = useExitPresence(list ? true : undefined);
  const { active, leaving, flipped } = rows;
  if (list && (list.id !== active?.id || list.index !== active.index)) {
    // Keep the two layers in place. A rapid third selection updates the incoming
    // layer mid-fade, while returning to the previous list reverses the fade.
    const reuse = list.id === active?.id || (leaving && list.id !== leaving.id);
    setRows(reuse ? { ...rows, active: list } : { active: list, leaving: active, flipped: !flipped });
  }
  const outgoing = useRef<HTMLDivElement>(null);
  useLayoutEffect(() => {
    const layer = outgoing.current;
    if (!layer || !leaving) return;
    layer.inert = true;
    let cancelled = false;
    void Promise.allSettled(layer.getAnimations().map((a) => a.finished)).then(() => {
      if (!cancelled) setRows((current) => ({ ...current, leaving: undefined }));
    });
    return () => {
      cancelled = true;
      layer.inert = false;
    };
  }, [leaving]);

  const renderLayer = (hidden: boolean) => {
    const row = hidden ? leaving : active;
    return (
      <div ref={hidden ? outgoing : undefined} aria-hidden={hidden}>
        {row && <StageRow list={row} select={hidden ? () => {} : select} />}
      </div>
    );
  };
  return (
    <div ref={slot} className="mv-stage-slot" aria-hidden={!list}>
      {present && <div className="mv-stage-stack">
        {renderLayer(flipped)}
        {renderLayer(!flipped)}
      </div>}
    </div>
  );
}
