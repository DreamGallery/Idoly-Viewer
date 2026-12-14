import { useContext, useEffect, useRef, type CSSProperties } from 'react';
import { t } from '../i18n';
import { mountLoadingMini } from '../roster/mini-player';
import { ResourceProgress } from './ResourceProgress';
import { Opening } from './useStoryOpening';
import './game-loading.css';

export function LoadingMini({ outfits, run = false }: { outfits?: string[]; run?: boolean }) {
  const canvas = useRef<HTMLCanvasElement>(null);
  useEffect(() => {
    canvas.current!.hidden = false;
    return mountLoadingMini(canvas.current!, outfits, run);
  }, [outfits, run]);
  return <canvas ref={canvas} className="loading-mini" aria-hidden="true" />;
}

// The supplied loading_ip texture contains 51 tiles on a 1024px sheet.
export function LoadingIcon() {
  const icon = useRef<HTMLSpanElement>(null);
  useEffect(() => {
    const node = icon.current!;
    if (!node.animate || matchMedia('(prefers-reduced-motion: reduce)').matches) return;
    const frames = Array.from({ length: 51 }, (_, i) => ({
      backgroundPosition: ((i % 10) * 10000) / 924 + '% ' + (Math.floor(i / 10) * 10000) / 924 + '%',
      easing: 'steps(1, end)',
      offset: i / 51,
    }));
    const loop = node.animate([...frames, { ...frames[0], offset: 1 }], {
      duration: 1700,
      iterations: Infinity,
    });
    return () => loop.cancel();
  }, []);
  return (
    <span className="loading-badge" role="status" aria-label={t('加载中…')}>
      <span ref={icon} aria-hidden="true" />
      LOADING
    </span>
  );
}

export function StoryLoading({ compact = false }: { compact?: boolean }) {
  if (useContext(Opening)) return null;
  return <ResourceProgress placement="story" compact={compact} />;
}

export function MVLoading({ compact = false, ready = false }: { compact?: boolean; ready?: boolean }) {
  if (compact) return <ResourceProgress placement="mv" compact />;
  const text = Array.from(t('加载中…').replace(/…$/, ''));
  return (
    <div className="scene-loading mv-intro" data-ready={ready} role="status" aria-label={t('加载中…')}>
      <div className="mv-intro-pattern" />
      <div
        className="mv-intro-label"
        aria-hidden="true"
        style={{ '--letters': text.length } as CSSProperties}
      >
        {text.map((char, i) => (
          <span key={i} style={{ animationDelay: i * 100 + 'ms' }}>
            {char}
          </span>
        ))}
      </div>
      <LoadingMini />
      <ResourceProgress placement="mv" ready={ready} />
    </div>
  );
}
