import { useEffect, useLayoutEffect, useMemo, useRef, useState, type CSSProperties, type ReactNode } from 'react';
import { t, useLocale } from '../i18n';
import type { Film } from './movies';
import { LoadingMini } from './GameLoading';
import { ResourceProgress } from './ResourceProgress';
import { base } from './runtime';
import { useSubtitles } from './useSubtitles';
import { openingTurn } from './opening-turn';
import { EpisodeImages, LoveColors, LoveEndings, Opening } from './useStoryOpening';
import type { LoveEnding } from './love-route';
import { openingTitleSize } from './viewport';
import './story-opening.css';

type TitleCard = {
  endings?: LoveEnding[];
  category: string;
  title: string;
  section?: string;
  description?: string;
  outfits?: string[];
  loveColors?: { actors: Record<string, string>; ink?: string; notice?: string };
  extra?: boolean;
  episode?: number;
  zh?: { name?: string; sectionName?: string; description?: string };
};

function Title({ data }: { data: TitleCard }) {
  const locale = useLocale();
  const [mode] = useSubtitles();
  const zh = locale.startsWith('zh') && mode !== 'original' ? data.zh : undefined;
  const category: Record<string, string> = {
    main: t('主线剧情'),
    event: t('活动剧情'),
    card: t('卡牌剧情'),
    group: t('组合剧情'),
    bond: t('交流剧情'),
    excursion: t('外出剧情'),
    surprise: t('合宿惊喜'),
    hbd: t('生日剧情'),
  };
  const name = zh?.name || data.title;
  const desc = zh?.description || data.description;
  const section = zh?.sectionName || data.section;
  const number = data.episode;
  return (
    <>
      <span className="op-category">{category[data.category]}</span>
      {section && (
        <span className="op-section" lang={zh?.sectionName ? 'zh-CN' : 'ja'}>
          {section}
        </span>
      )}
      {number != null && !/^第\d+[話话]$/.test(name) && (
        <span className="op-episode">{t('第{episode}话', { episode: number })}</span>
      )}
      <span
        className="op-title"
        lang={zh?.name ? 'zh-CN' : 'ja'}
        style={{ fontSize: openingTitleSize(name) + 'cqw' }}
      >
        {name}
      </span>
      {desc && desc.trim() !== name.trim() && (
        <span className="op-description" lang={zh?.description ? 'zh-CN' : 'ja'}>
          {desc}
        </span>
      )}
    </>
  );
}

function OpeningScreen({
  chapter,
  fallback,
  film,
  ready,
  progress,
  onStart,
  start,
}: {
  chapter: string;
  fallback: string;
  film?: Film;
  ready: boolean;
  progress: number;
  onStart: () => void;
  start: (card?: TitleCard) => void;
}) {
  const [data, setData] = useState<TitleCard | null>(
    film
      ? {
          category: film.group.startsWith('hbd:') ? 'hbd' : 'event',
          title: film.title,
          episode: film.episode,
        }
      : null
  );
  const [leaving, leave] = useState(false);
  const cover = useRef<HTMLDivElement>(null);
  const love = chapter.startsWith('adv_love_');
  const extra = data?.extra ?? chapter.startsWith('adv_love_2505_');
  const loaded = ready && data !== null;
  useEffect(() => {
    // Start the shared font during the opening screen without blocking playback.
    if (!love) return;
    void document.fonts.load('700 16px ReplayRounded', 'あ').catch(() => {
      // CSS falls back to the device fonts if the local file is unavailable.
    });
  }, [love]);
  useEffect(() => {
    if (film) return;
    const controller = new AbortController();
    let active = true;
    const timer = window.setTimeout(() => controller.abort(), 4000);
    void fetch(base + 'ui/intro/' + encodeURIComponent(chapter) + '.json', { signal: controller.signal })
      .then(async (r) => {
        if (!r.ok) throw Error();
        const card: TitleCard = await r.json();
        if (active) setData({ ...card, title: card.title || fallback });
      })
      .catch(() => {
        if (active) setData({ category: chapter.split('_')[1], title: fallback });
      })
      .finally(() => window.clearTimeout(timer));
    return () => {
      active = false;
      controller.abort();
      window.clearTimeout(timer);
    };
  }, [chapter, film, fallback]);
  useLayoutEffect(() => {
    const layer = cover.current;
    if (!leaving || !layer) return;
    const dialog = layer.closest('dialog');
    const card = layer.querySelector<HTMLElement>('.opening-card');
    const stage = layer.previousElementSibling?.querySelector<HTMLElement>(
      ':scope > .replay-stage:is(.wide, .story-concert)'
    );
    const exit = layer.getAnimations();
    if (card && stage && window.matchMedia('(prefers-reduced-motion: no-preference)').matches) {
      const from = card.getBoundingClientRect();
      const to = stage.getBoundingClientRect();
      if (from.width && from.height && to.width && to.height) {
        const { front, back } = openingTurn(from, to, layer.getBoundingClientRect());
        const timing = { duration: 560, fill: 'both' } as const;
        exit.push(card.animate(front, timing), stage.animate(back, timing));
      }
    }
    // Only these finite animations gate the audio and the playback clock.
    let active = true;
    void Promise.allSettled(exit.map((animation) => animation.finished)).then(() => {
      if (active && dialog?.open && !dialog.inert) start(data ?? undefined);
    });
    return () => {
      active = false;
      for (const animation of exit) animation.cancel();
    };
  }, [leaving, start, data]);
  return (
    <div ref={cover} className="story-opening scene-loading" data-leaving={leaving} data-reveal={loaded}>
      <button
        className="opening-card"
        data-theme={extra ? 'extra' : love ? 'love' : 'standard'}
        type="button"
        aria-label={loaded ? t('轻触开始') : t('加载中…')}
        aria-busy={!loaded}
        disabled={!loaded || leaving}
        onClick={() => { onStart(); leave(true); }}
      >
        <span className="op-pattern" aria-hidden="true" />
        <span className="op-copy">
          {love ? (
            <>
              <span className="op-ribbon" aria-hidden="true">
                <i />
                <i />
                <i />
                <i />
              </span>
              {data && <LoadingMini outfits={data.outfits} />}
            </>
          ) : (
            data && <Title data={data} />
          )}
          {loaded && (
            <span className="op-tap">
              {love ? <img src={base + 'ui/love_tts.png'} alt={t('轻触开始')} /> : t('轻触开始')}
            </span>
          )}
          {!love && !film && <span className="op-hint">※{t('点击画面可推进对话。')}</span>}
        </span>
      </button>
      <ResourceProgress placement="opening" ready={loaded} value={progress} />
    </div>
  );
}

export default function StoryOpening({
  chapter,
  fallback,
  film,
  failed,
  progress,
  onStart,
  children,
  images,
  styles,
}: {
  chapter: string;
  fallback: string;
  film?: Film;
  failed: boolean;
  progress: number;
  onStart: () => void;
  children: ReactNode;
  images?: ReadonlyMap<string, string>;
  styles?: Record<string, string>;
}) {
  const [started, start] = useState(false);
  const [ready, report] = useState(false);
  const [card, setCard] = useState<TitleCard>();
  const colors = card?.loveColors;
  const gate = useMemo(() => ({
    ready: report,
    unlock: (title?: TitleCard) => {
      setCard(title);
      start(true);
    },
  }), []);
  const locked = !started && !failed;
  return (
    <Opening.Provider value={locked ? gate : null}>
      <div
        className="replay-content"
        style={{ ...styles, '--love-ink': colors?.ink, '--love-notice': colors?.notice } as CSSProperties}
        ref={(node) => {
          if (node) node.inert = locked;
        }}
      >
        <EpisodeImages.Provider value={images}>
          <LoveEndings.Provider value={card?.endings}>
            <LoveColors.Provider value={colors?.actors}>{children}</LoveColors.Provider>
          </LoveEndings.Provider>
        </EpisodeImages.Provider>
      </div>
      {locked && (
        <OpeningScreen
          key={chapter}
          chapter={chapter}
          fallback={fallback}
          film={film}
          ready={ready}
          progress={progress}
          onStart={onStart}
          start={gate.unlock}
        />
      )}
    </Opening.Provider>
  );
}
