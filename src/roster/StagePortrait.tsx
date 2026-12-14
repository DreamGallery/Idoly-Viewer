import { useLayoutEffect, useMemo, useRef, useState, type CSSProperties } from 'react';
import { t } from '../i18n';
import { PageLink } from '../motion/PageTransition';
import type { Character } from '../shared/idoly-types';
import { storyDirectoryPath } from '../story/story-presentation';
import './portrait-transition.css';

export type RosterArt = { url: string; label: string; kind: 'portrait' | 'sprite' | 'card' | 'avatar' };
type Frame = { key: string; id: string; name: string; src: string; kind: RosterArt['kind']; fallback: string };
type Props = { art?: RosterArt; character: Character; sceneryReady: boolean; reducedMotion: boolean; onDisplay: (id: string) => void };
const exitMs = 180;

function PortraitLayer({ frame, current, requested, onReady, onMissing }: {
  frame: Frame; current: boolean; requested: boolean;
  onReady: (frame: Frame) => void; onMissing: (key: string) => void;
}) {
  const [fallback, setFallback] = useState(false);
  const layer = useRef<HTMLSpanElement>(null);
  // Begin the slide with the visible handover. A reversing fade keeps its current position.
  useLayoutEffect(() => { if (current) layer.current?.setAttribute('data-decoded', ''); }, [current]);
  const src = fallback ? frame.fallback : frame.src;
  function failed(image: HTMLImageElement) {
    if (!image.parentElement?.hasAttribute('data-requested') || !image.isConnected) return;
    if (!fallback && frame.fallback && frame.fallback !== src) setFallback(true);
    else onMissing(frame.key);
  }
  return <span ref={layer} className={'roster-portrait-layer roster-visual-' + (fallback ? 'avatar' : frame.kind)}
    data-current={current || undefined} data-requested={requested || undefined} aria-hidden="true">
    <img className="roster-portrait" src={src} alt="" decoding="async" {...{ fetchpriority: requested ? 'high' : 'auto' }} onError={event => failed(event.currentTarget)} onLoad={async event => {
      const image = event.currentTarget;
      try { await image.decode(); }
      catch { failed(image); return; }
      const layer = image.parentElement;
      if (!layer?.hasAttribute('data-requested') || !image.isConnected) return;
      // A cached decode can finish before the browser computes the newly inserted layer's opacity.
      getComputedStyle(layer).getPropertyValue('opacity');
      onReady(frame);
    }}/>
  </span>;
}

export default function StagePortrait({ art, character, sceneryReady, reducedMotion, onDisplay }: Props) {
  const { id, name, originalName, image } = character;
  const src = art?.url || image;
  const kind = art?.kind || 'avatar';
  const requested = useMemo<Frame>(() => ({
    key: `${id}/${kind}/${src}`, id, name: originalName || name, src, kind, fallback: image,
  }), [id, kind, src, originalName, name, image]);
  const [ready, setReady] = useState<Frame[]>([]);
  const [displayed, setDisplayed] = useState<Frame | null>(null);
  const [failedKey, setFailedKey] = useState('');
  const missing = !src || failedKey === requested.key;
  const decoded = ready.find(frame => frame.key === requested.key);

  useLayoutEffect(() => { setFailedKey(''); }, [requested.key]);

  useLayoutEffect(() => {
    if (!sceneryReady) return;
    if (missing) {
      setReady(frames => frames.length ? [] : frames);
      setDisplayed(null);
    } else if (decoded) setDisplayed(decoded);
    else return;
    onDisplay(id);
  }, [decoded, missing, id, onDisplay, sceneryReady]);

  // Keep outgoing layers mounted throughout a fade so a rapid reversal starts at their current opacity.
  // Pruning by key also handles background tabs and animation cancellation without transitionend.
  useLayoutEffect(() => {
    function discardHidden() {
      setReady(frames => {
        const kept = frames.filter(frame => frame.key === displayed?.key || frame.key === requested.key);
        return kept.length === frames.length ? frames : kept;
      });
    }
    if (reducedMotion) { discardHidden(); return; }
    const timer = window.setTimeout(discardHidden, exitMs + 20);
    return () => window.clearTimeout(timer);
  }, [displayed, requested.key, reducedMotion]);

  if (missing && !displayed) return null;
  const owner = displayed ?? requested;
  const label = t('查看{name}的卡牌剧情', {name: owner.name});
  const layers = decoded || missing ? ready : [...ready, requested];
  return <PageLink className="roster-visual roster-portrait-link" data-member={displayed?.id} data-empty={!displayed || undefined}
    to={storyDirectoryPath('card', owner.id)} state={{ fromCharacterRoster: true }} aria-label={label} title={label}
    tabIndex={displayed ? undefined : -1} aria-hidden={!displayed || undefined}
    style={{ '--portrait-exit': `${exitMs}ms` } as CSSProperties}>
    {layers.map(frame => <PortraitLayer key={frame.key} frame={frame} current={frame.key === displayed?.key}
      requested={frame.key === requested.key} onMissing={setFailedKey} onReady={loaded => {
        setReady(frames => frames.some(item => item.key === loaded.key) ? frames : [...frames, loaded]);
      }}/>)}
  </PageLink>;
}
