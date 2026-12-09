import { t } from '../i18n';
import { useEffect, useState } from 'react';
import { Moon, Sun } from 'lucide-react';

export default function ThemeSwitch({ compactMobile = false }: { compactMobile?: boolean }) {
  const [theme, setTheme] = useState(() => document.documentElement.dataset.theme === 'dark' ? 'dark' : 'light');
  useEffect(() => {
    document.documentElement.dataset.theme = theme;
    document.documentElement.style.colorScheme = theme;
    try { localStorage.setItem('campus-theme-v1', theme); } catch { /* The switch also works without storage. */ }
  }, [theme]);
  useEffect(() => {
    const sync = (event: StorageEvent) => {
      if (event.key === 'campus-theme-v1') setTheme(event.newValue === 'dark' ? 'dark' : 'light');
    };
    window.addEventListener('storage', sync);
    return () => window.removeEventListener('storage', sync);
  }, []);
  return <div className="header-theme" role="group" aria-label={t('网页主题')}>
    <button type="button" aria-label={t('浅色主题')} aria-pressed={theme === 'light'} onClick={() => setTheme('light')}><Sun size={17} aria-hidden="true" /></button>
    <button type="button" aria-label={t('深色主题')} aria-pressed={theme === 'dark'} onClick={() => setTheme('dark')}><Moon size={17} aria-hidden="true" /></button>
    {compactMobile && <button type="button" className="theme-mobile-toggle" aria-label={t(theme === 'dark' ? '切换为浅色主题' : '切换为深色主题')} onClick={() => setTheme(theme === 'dark' ? 'light' : 'dark')}>{theme === 'dark' ? <Moon size={17} aria-hidden="true" /> : <Sun size={17} aria-hidden="true" />}</button>}
  </div>;
}
