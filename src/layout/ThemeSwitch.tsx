import { t } from '../i18n';
import { useEffect, useLayoutEffect, useRef, useState, type MouseEvent } from 'react';
import { flushSync } from 'react-dom';
import { Moon, Sun } from 'lucide-react';
import { hasPageTransition } from '../motion/page-motion';

type Theme = 'light' | 'dark';
const themeKey = 'campus-theme-v1';

export default function ThemeSwitch({ compactMobile = false }: { compactMobile?: boolean }) {
  const active = useRef<ViewTransition>();
  const [theme, setTheme] = useState<Theme>(() =>
    document.documentElement.dataset.theme === 'dark' ? 'dark' : 'light'
  );

  useLayoutEffect(() => {
    const root = document.documentElement;
    // The saved theme is already applied before first paint by theme-init.js.
    if (root.dataset.theme === theme) return;
    const animate = !root.hasAttribute('data-theme-reveal') && !document.hidden &&
      !matchMedia('(prefers-reduced-motion: reduce)').matches;
    if (animate) root.dataset.themeSwitching = '';
    root.dataset.theme = theme;
    root.style.colorScheme = theme;
    if (!animate) return;

    const clear = () => {
      delete root.dataset.themeSwitching;
    };
    const timer = window.setTimeout(clear, 320);
    return () => {
      window.clearTimeout(timer);
      clear();
    };
  }, [theme]);

  function choose(next: Theme, event: MouseEvent<HTMLButtonElement>) {
    if (next === theme) return;
    const apply = () => {
      setTheme(next);
      try { localStorage.setItem(themeKey, next); } catch { /* The switch also works without storage. */ }
    };
    if (!document.startViewTransition || document.hidden || hasPageTransition() ||
        matchMedia('(prefers-reduced-motion: reduce), (forced-colors: active)').matches) {
      apply();
      return;
    }

    const root = document.documentElement;
    const rect = event.currentTarget.getBoundingClientRect();
    const x = event.detail ? event.clientX : rect.left + rect.width / 2;
    const y = event.detail ? event.clientY : rect.top + rect.height / 2;
    // Allow the reveal to clear the far corner before the snapshot disappears.
    const width = Math.max(innerWidth, root.clientWidth);
    const height = Math.max(innerHeight, root.clientHeight);
    const radius = Math.hypot(Math.max(x, width - x), Math.max(y, height - y)) * 1.04;
    active.current?.skipTransition();
    root.dataset.themeReveal = '';
    root.style.setProperty('--theme-origin', `${x}px ${y}px`);
    root.style.setProperty('--theme-radius', `${Math.ceil(radius)}px`);
    const transition = document.startViewTransition(() => flushSync(apply));
    active.current = transition;
    // A second gesture may supersede this snapshot before it becomes visible.
    void transition.ready.catch(() => {});
    const clear = () => {
      if (active.current !== transition) return;
      active.current = undefined;
      delete root.dataset.themeReveal;
      root.style.removeProperty('--theme-origin');
      root.style.removeProperty('--theme-radius');
    };
    void transition.finished.then(clear, clear);
  }

  useEffect(() => {
    const sync = (event: StorageEvent) => {
      if (event.key === themeKey) setTheme(event.newValue === 'dark' ? 'dark' : 'light');
    };
    window.addEventListener('storage', sync);
    return () => window.removeEventListener('storage', sync);
  }, []);

  return (
    <div className="header-theme" role="group" aria-label={t('网页主题')}>
      <button type="button" aria-label={t('浅色主题')} aria-pressed={theme === 'light'} onClick={e => choose('light', e)}>
        <Sun size={17} aria-hidden="true" />
      </button>
      <button type="button" aria-label={t('深色主题')} aria-pressed={theme === 'dark'} onClick={e => choose('dark', e)}>
        <Moon size={17} aria-hidden="true" />
      </button>
      {compactMobile && (
        <button
          type="button"
          className="theme-mobile-toggle"
          aria-label={t(theme === 'dark' ? '切换为浅色主题' : '切换为深色主题')}
          onClick={e => choose(theme === 'dark' ? 'light' : 'dark', e)}
        >
          <Sun size={17} data-active={theme === 'light'} aria-hidden="true" />
          <Moon size={17} data-active={theme === 'dark'} aria-hidden="true" />
        </button>
      )}
    </div>
  );
}
