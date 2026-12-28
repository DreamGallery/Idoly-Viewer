import { useEffect, useId, useLayoutEffect, useRef, useState } from 'react';
import EmblaCarousel, { type EmblaCarouselType } from 'embla-carousel';
import { WheelGesturesPlugin } from 'embla-carousel-wheel-gestures';
import { Check, ChevronLeft, ChevronRight, Loader2, RotateCcw, Settings } from 'lucide-react';
import { t } from '../i18n';
import { hasPageTransition, subscribePageMotion } from '../motion/page-motion';
import { replayAsset } from '../shared/replay-assets';
import { miniIndex, prepareMini, retainMini, type MiniIndex, type Wardrobe } from './mini-assets';
import { miniTravelMs, mountMini } from './mini-player';
import { warmNeighbours } from './roster-preload';
import './roster-mini.css';

type Props = {
  idol: string;
  neighbours: readonly { id: string }[];
  name: string;
  reduced: boolean;
  shown: boolean;
  open: boolean;
  onOpen: (open: boolean) => void;
  onFocusChange: (focus: boolean) => void;
  onInteract: () => void;
  onSettled: (state: { idol: string; failed: boolean }) => void;
};
const preference = 'idoly.roster.mini.';

function clothing(index: MiniIndex, idol: string): Wardrobe | undefined {
  const entry = index[idol];
  if (!Array.isArray(entry)) return entry;
  // Older directory-based exports only list costume suffixes.
  if (!entry.length) return;
  const labels: Record<string, string> = {
    'casl-00': t('便服'),
    'trng-00': t('训练服'),
    'schl-00': t('校服'),
  };
  return {
    personality: 'PURE',
    default: idol + '-' + entry[0],
    outfits: Object.fromEntries(entry.map((value) => [idol + '-' + value, labels[value] || value])),
  };
}

function savedOutfit(idol: string) {
  try {
    return localStorage.getItem(preference + idol);
  } catch {
    return null;
  }
}

function selectedOutfit(entry: Wardrobe, idol: string, preferred: Record<string, string>) {
  const selected = preferred[idol] ?? savedOutfit(idol);
  return selected && typeof entry.outfits[selected] === 'string' ? selected : entry.default;
}

function MiniFigure({
  idol,
  onSettled,
  asset,
  personality,
  name,
  reduced,
  shown,
}: Pick<Props, 'idol' | 'onSettled'> & {
  asset: string;
  personality: string;
  name: string;
  reduced: boolean;
  shown: boolean;
}) {
  const canvas = useRef<HTMLCanvasElement>(null);
  const player = useRef<ReturnType<typeof mountMini>>();
  const [status, setStatus] = useState<'loading' | 'ready' | 'failed'>('loading');
  const [attempt, setAttempt] = useState(0);
  useEffect(() => {
    const element = canvas.current!;
    try {
      const instance = mountMini(element, reduced);
      player.current = instance;
      // The canvas can already be in view behind the loading curtain. Start
      // the walk when the profile fades in, including after a quick skip.
      let inView = false;
      let entrance: Animation | undefined;
      const sync = () => instance.visible(inView && !entrance && !hasPageTransition() && !document.hidden);
      const unsubscribe = subscribePageMotion(() => {
        const fade = !hasPageTransition() && element.closest('.roster-details')?.getAnimations().find(
          ({ effect }) => effect instanceof KeyframeEffect && effect.getKeyframes().some(frame => 'opacity' in frame)
        );
        if (fade) {
          entrance = fade;
          const resume = () => {
            if (entrance !== fade) return;
            entrance = undefined;
            sync();
          };
          void fade.finished.then(resume, resume);
        }
        sync();
      });
      const observer = new IntersectionObserver(
        ([entry]) => {
          inView = entry.intersectionRatio >= 0.35;
          sync();
        },
        { threshold: [0, 0.35] }
      );
      document.addEventListener('visibilitychange', sync);
      observer.observe(element.parentElement!);
      return () => {
        entrance = undefined;
        document.removeEventListener('visibilitychange', sync);
        unsubscribe();
        observer.disconnect();
        instance.dispose();
        player.current = undefined;
      };
    } catch {
      setStatus('failed');
    }
  }, [reduced, attempt]);

  useEffect(() => {
    const instance = player.current;
    if (!instance) {
      onSettled({ idol, failed: true });
      return;
    }
    if (!shown) {
      instance.leave();
      return;
    }
    const controller = new AbortController();
    const { signal } = controller;
    setStatus('loading');
    instance
      .show(asset, personality, signal)
      .then(() => done('ready'), () => done('failed'));
    function done(result: 'ready' | 'failed') {
      if (signal.aborted) return;
      setStatus(result);
      onSettled({ idol, failed: result === 'failed' });
    }
    return () => controller.abort();
  }, [asset, personality, reduced, attempt, shown, idol, onSettled]);
  const label = status === 'failed' ? t('SD 加载失败，点击重试') : t('与{name}互动', { name });
  return (
    <button
      className="roster-mini-figure"
      type="button"
      disabled={!shown}
      aria-label={label}
      aria-busy={status === 'loading'}
      onClick={() => {
        if (status === 'failed') setAttempt((n) => n + 1);
        else if (status === 'ready') player.current?.tap();
      }}
    >
      <canvas
        key={attempt}
        ref={canvas}
        width={448}
        height={560}
        aria-hidden="true"
        hidden={status === 'failed'}
      />
      {status === 'loading' && shown && <Loader2 className="roster-mini-loading" size={18} aria-hidden="true" />}
      {status === 'failed' && (
        <span>
          <RotateCcw size={15} aria-hidden="true" />
          {t('重试')}
        </span>
      )}
    </button>
  );
}

type PanelProps = {
  id: string;
  outfits: Wardrobe['outfits'];
  selected: string;
  choose: (key: string) => void;
};

function DressingRoom({ id, outfits, selected, choose }: PanelProps) {
  const rail = useRef<HTMLDivElement>(null);
  const slider = useRef<EmblaCarouselType>();
  const [edges, setEdges] = useState({ first: true, last: false });
  const [cursor, setCursor] = useState(() => Object.keys(outfits).indexOf(selected));

  useLayoutEffect(() => {
    const viewport = rail.current!;
    const api = EmblaCarousel(
      viewport,
      {
        align: 'start',
        duration: 18,
        skipSnaps: true,
        watchFocus: false,
        breakpoints: { '(prefers-reduced-motion: reduce)': { duration: 0 } },
      },
      [WheelGesturesPlugin()]
    );
    slider.current = api;
    const update = () => {
      const start = api.selectedScrollSnap();
      setCursor((current) => (current >= start && current < start + capacity(api) ? current : start));
      setEdges({ first: !api.canScrollPrev(), last: !api.canScrollNext() });
    };
    const reveal = () => {
      const index = api.slideNodes().findIndex((el) => el.getAttribute('aria-pressed') === 'true');
      const count = capacity(api);
      api.scrollTo(index < count ? 0 : index - Math.floor(count / 2), true);
      if (index >= 0) setCursor(index);
      update();
    };
    reveal();
    api.on('select', update).on('reInit', reveal);
    return () => {
      api.destroy();
      slider.current = undefined;
    };
  }, []);

  function capacity(api: EmblaCarouselType) {
    const slot = api.slideNodes()[0]?.offsetWidth;
    return slot ? Math.max(1, Math.round(api.rootNode().clientWidth / slot)) : 1;
  }
  function page(direction: number) {
    const api = slider.current;
    if (api) api.scrollTo(api.selectedScrollSnap() + direction * capacity(api));
  }
  return (
    <div role="group" className="roster-mini-panel" id={id} aria-label={t('服装')}>
      <button
        type="button"
        className="roster-mini-step"
        aria-label={t('上一页')}
        disabled={edges.first}
        onClick={() => page(-1)}
      >
        <ChevronLeft size={19} aria-hidden="true" />
      </button>
      <div
        ref={rail}
        className="roster-mini-rail"
        onKeyDown={(event) => {
          const api = slider.current;
          if (!api || event.altKey || event.ctrlKey || event.metaKey) return;
          const slides = api.slideNodes();
          let next = cursor;
          if (event.key === 'ArrowLeft') next--;
          else if (event.key === 'ArrowRight') next++;
          else if (event.key === 'Home') next = 0;
          else if (event.key === 'End') next = slides.length - 1;
          else return;
          event.preventDefault();
          const item = slides[next];
          if (!item) return;
          const start = api.selectedScrollSnap();
          const slots = capacity(api);
          const jump = event.key === 'Home' || event.key === 'End';
          if (next < start) api.scrollTo(next, jump);
          else if (next >= start + slots) api.scrollTo(next - slots + 1, jump);
          item.focus({ preventScroll: true });
          setCursor(next);
        }}
      >
        <div className="roster-mini-clothes">
          {Object.entries(outfits).map(([key, label], index) => (
            <button
              type="button"
              key={key}
              tabIndex={cursor === index ? 0 : -1}
              aria-pressed={key === selected}
              title={label}
              onClick={() => {
                setCursor(index);
                choose(key);
              }}
            >
              <img
                alt=""
                loading="lazy"
                decoding="async"
                draggable={false}
                src={replayAsset('fitting/img_cos_thumb_' + key + '.png')}
                onError={(event) => {
                  event.currentTarget.hidden = true;
                }}
              />
              <span lang="ja">{label}</span>
              {key === selected && <Check aria-hidden="true" size={15} strokeWidth={3} />}
            </button>
          ))}
        </div>
      </div>
      <button
        type="button"
        className="roster-mini-step"
        aria-label={t('下一页')}
        disabled={edges.last}
        onClick={() => page(1)}
      >
        <ChevronRight size={19} aria-hidden="true" />
      </button>
    </div>
  );
}

export default function RosterMini({
  idol,
  neighbours,
  name,
  reduced,
  shown,
  onInteract,
  open,
  onOpen,
  onFocusChange,
  onSettled,
}: Props) {
  const [directory, setDirectory] = useState<MiniIndex | 'failed' | null>(null);
  const index = directory === 'failed' ? null : directory;
  const [keepRunner, setKeepRunner] = useState(false);
  const [preferred, setPreferred] = useState<Record<string, string>>({});
  const settings = useRef<HTMLButtonElement>(null);
  const container = useRef<HTMLDivElement>(null);
  const shelf = useRef<HTMLDivElement>(null);
  const [retained, setRetained] = useState(false);
  const panelId = useId();
  // Keep the same rig while it runs out. A second toggle reverses the run.
  useEffect(() => {
    if (shown || reduced) {
      setKeepRunner(shown);
      return;
    }
    const timeout = window.setTimeout(() => setKeepRunner(false), miniTravelMs);
    return () => window.clearTimeout(timeout);
  }, [shown, reduced]);
  useLayoutEffect(() => {
    const box = shelf.current;
    if (!box) return;
    box.inert = !open;
    if (open) {
      setRetained(true);
      box.querySelector<HTMLButtonElement>('[aria-pressed=true]')?.focus({ preventScroll: true });
    }
    const startHeight = box.getBoundingClientRect().height;
    const maxScroll = () => Math.max(0, document.documentElement.scrollHeight - window.innerHeight);
    const startY = window.scrollY;
    // Distribute the unavoidable scroll at the bottom across the entire exit.
    // Starting from the current height also handles a reversal midway through.
    const endY = Math.min(startY, Math.max(0, maxScroll() - startHeight));
    let lastY = startY;
    const follow = () => {
      // Leave manual scrolling alone, allowing for the browser's own scroll limit.
      if (Math.abs(window.scrollY - Math.min(lastY, maxScroll())) > 2) return;
      const rect = box.getBoundingClientRect();
      if (open) {
        const overflow = rect.bottom + 20 - window.innerHeight;
        if (overflow > 0) window.scrollBy({ top: overflow, behavior: 'instant' });
      } else if (startHeight && endY < startY) {
        const top = endY + (startY - endY) * (rect.height / startHeight);
        window.scrollTo({ top, behavior: 'instant' });
      }
      lastY = window.scrollY;
    };
    const animations = box.getAnimations();
    if (reduced || !animations.length) {
      if (open) follow();
      else setRetained(false);
      return;
    }
    const observer = new ResizeObserver(follow);
    observer.observe(box);
    // Preserve the carousel until the exit ends. A second click can reverse
    // the transition without losing the scroll position or reloading images.
    let current = true;
    void Promise.allSettled(animations.map((animation) => animation.finished)).then(() => {
      if (!current) return;
      observer.disconnect();
      if (open) follow();
      else setRetained(false);
    });
    return () => {
      current = false;
      observer.disconnect();
    };
  }, [open, reduced]);
  useEffect(() => {
    if (directory !== null) return;
    let active = true;
    void miniIndex().then(data => {
      if (active) setDirectory(data);
    }, () => { if (active) setDirectory('failed'); });
    return () => { active = false; };
  }, [directory]);

  useEffect(() => {
    onOpen(false);
    onFocusChange(false);
  }, [idol, onOpen, onFocusChange]);
  useEffect(() => {
    if (!open) return;
    function outside(event: Event) {
      if (!container.current?.contains(event.target as Node)) onOpen(false);
    }
    function escape(event: KeyboardEvent) {
      if (event.key === 'Escape') {
        onOpen(false);
        settings.current?.focus({ preventScroll: true });
      }
    }
    document.addEventListener('pointerdown', outside);
    document.addEventListener('focusin', outside);
    document.addEventListener('keydown', escape);
    return () => {
      document.removeEventListener('pointerdown', outside);
      document.removeEventListener('focusin', outside);
      document.removeEventListener('keydown', escape);
    };
  }, [open, onOpen]);

  const wardrobe = index && clothing(index, idol);
  const asset = wardrobe && selectedOutfit(wardrobe, idol, preferred);
  useEffect(() => {
    if (directory && !asset) onSettled({ idol, failed: directory === 'failed' });
  }, [directory, asset, idol, onSettled]);
  useEffect(() => () => retainMini([]), []);
  useEffect(() => {
    if (!shown || !asset) { retainMini([]); return; }
    if (!index || !neighbours.length) return;
    const keys = neighbours.flatMap(({ id }) => {
      const entry = clothing(index, id);
      return entry ? selectedOutfit(entry, id, preferred) : [];
    });
    retainMini([asset, ...keys]);
    return warmNeighbours(keys, key => prepareMini(key));
  }, [neighbours, index, preferred, shown, asset]);

  if (!index) {
    // Retain the same profile columns while a slow directory loads or retries.
    return <div className="roster-mini" data-shown={shown}>
      <div className="roster-mini-stage">
        <div className="roster-mini-window">
          {shown && (directory === 'failed' ? <button type="button" className="roster-mini-figure" aria-label={t('SD 加载失败，点击重试')}
            onClick={() => setDirectory(null)}>
            <span><RotateCcw size={15} aria-hidden="true" />{t('重试')}</span>
          </button> : <div className="roster-mini-figure" aria-busy="true">
            <Loader2 className="roster-mini-loading" size={18} aria-hidden="true" />
          </div>)}
        </div>
      </div>
    </div>;
  }
  if (!wardrobe || !asset) return null;
  function choose(key: string) {
    setPreferred((previous) => ({ ...previous, [idol]: key }));
    try {
      localStorage.setItem(preference + idol, key);
    } catch {
      /* Keep in memory if storage is disabled. */
    }
  }
  return (
    <div
      className="roster-mini"
      role="group"
      ref={container}
      aria-label={t('SD 互动')}
      onClick={onInteract}
      data-shown={shown}
      onFocus={(event) => onFocusChange(event.target.matches(':focus-visible'))}
      onBlur={() => onFocusChange(false)}
    >
      <div className="roster-mini-stage">
        <div className="roster-mini-tools">
          <button
            ref={settings}
            className="roster-mini-settings"
            disabled={!shown}
            aria-label={t('换装')}
            title={t('换装')}
            type="button"
            aria-expanded={open}
            aria-controls={open ? panelId : undefined}
            onClick={() => onOpen(!open)}
          >
            <Settings size={18} aria-hidden="true" />
          </button>
        </div>
        <div className="roster-mini-window">
          {(shown || (keepRunner && !reduced)) && (
            <MiniFigure
              idol={idol}
              onSettled={onSettled}
              asset={asset}
              name={name}
              reduced={reduced}
              personality={wardrobe.personality}
              shown={shown}
            />
          )}
        </div>
      </div>
      <div ref={shelf} className="roster-mini-reveal" data-open={open} aria-hidden={!open}>
        <div className="roster-mini-clip">
          {(open || retained) && (
            <DressingRoom id={panelId} outfits={wardrobe.outfits} selected={asset} choose={choose} />
          )}
        </div>
      </div>
    </div>
  );
}
