import { t } from '../i18n';
import { useEffect, useLayoutEffect, useState } from 'react';
import { Moon, Sun } from 'lucide-react';

type Theme = 'light' | 'dark';
const themeKey = 'campus-theme-v1';

export default function ThemeSwitch({ compactMobile = false }: { compactMobile?: boolean }) {
  const [theme, setTheme] = useState<Theme>(() =>
    document.documentElement.dataset.theme === 'dark' ? 'dark' : 'light'
  );

  useLayoutEffect(() => {
    const root = document.documentElement;
    // The saved theme is already applied before first paint by theme-init.js.
    if (root.dataset.theme === theme) return;
    const animate = !document.hidden && !matchMedia('(prefers-reduced-motion: reduce)').matches;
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

  function choose(next: Theme) {
    if (next === theme) return;
    setTheme(next);
    try { localStorage.setItem(themeKey, next); } catch { /* The switch also works without storage. */ }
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
      <button type="button" aria-label={t('浅色主题')} aria-pressed={theme === 'light'} onClick={() => choose('light')}>
        <Sun size={17} aria-hidden="true" />
      </button>
      <button type="button" aria-label={t('深色主题')} aria-pressed={theme === 'dark'} onClick={() => choose('dark')}>
        <Moon size={17} aria-hidden="true" />
      </button>
      {compactMobile && (
        <button
          type="button"
          className="theme-mobile-toggle"
          aria-label={t(theme === 'dark' ? '切换为浅色主题' : '切换为深色主题')}
          onClick={() => choose(theme === 'dark' ? 'light' : 'dark')}
        >
          <Sun size={17} data-active={theme === 'light'} aria-hidden="true" />
          <Moon size={17} data-active={theme === 'dark'} aria-hidden="true" />
        </button>
      )}
    </div>
  );
}
