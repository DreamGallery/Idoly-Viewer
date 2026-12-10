import { createInstance } from 'i18next';
import { useSyncExternalStore } from 'react';
import core from './core';
import errors from './errors';
import media from './media';
import story from './story';
import roster from './roster';
import workbench from './workbench';
import { localeNames, type Locale, type Messages } from './types';

export { localeNames, type Locale };
const texts: Messages = { ...roster, ...media, ...workbench, ...story, ...errors, ...core };
const columns = { ja: 0, 'zh-TW': 1, en: 2, ko: 3 } as const;
const storageKey = 'idoly.ui.language';
const engine = createInstance();
type Values = Record<string, string | number>;

function preferredLocale(): Locale {
  if (typeof window === 'undefined') return 'zh-CN';
  try {
    const saved = window.localStorage.getItem(storageKey);
    if (saved && Object.prototype.hasOwnProperty.call(localeNames, saved)) return saved as Locale;
  } catch { /* Use browser preferences if storage is unavailable. */ }
  for (const language of window.navigator.languages ?? [window.navigator.language]) {
    const tag = language.toLowerCase();
    if (/^zh(?:-|$)/.test(tag)) return /-(?:hant|tw|hk|mo)(?:-|$)/.test(tag) ? 'zh-TW' : 'zh-CN';
    const primary = tag.split('-')[0];
    if (primary === 'ja' || primary === 'en' || primary === 'ko') return primary;
  }
  return 'zh-CN';
}

function dictionary(locale: Locale) {
  return Object.fromEntries(Object.entries(texts).map(([source, translations]) =>
    [source, locale === 'zh-CN' ? source : translations[columns[locale]]]));
}

const initial = preferredLocale();
void engine.init({
  lng: initial, fallbackLng: false, load: 'currentOnly', initImmediate: false, showSupportNotice: false,
  resources: { [initial]: { translation: dictionary(initial) } },
  keySeparator: false, nsSeparator: false,
  interpolation: { prefix: '{', suffix: '}', escapeValue: false },
});

export function t(source: string, values?: Values): string {
  if (!Object.prototype.hasOwnProperty.call(texts, source)) return source;
  return engine.t(source, { replace: values ?? {}, defaultValue: source });
}

function syncDocument() {
  if (typeof document === 'undefined') return;
  document.documentElement.lang = engine.language;
  document.title = t('星见事务所');
  document.querySelector('meta[name="description"]')?.setAttribute('content', t('偶像荣耀角色名簿、剧情目录与翻译协作'));
  document.querySelector('#root > .page-curtain .loading-indicator')?.setAttribute('aria-label', t('正在加载星见事务所'));
}
engine.on('languageChanged', syncDocument);
syncDocument();

function applyLanguage(locale: Locale) {
  if (locale === engine.language) return;
  if (!engine.hasResourceBundle(locale, 'translation')) engine.addResourceBundle(locale, 'translation', dictionary(locale));
  void engine.changeLanguage(locale);
}

export function setLocale(locale: Locale) {
  applyLanguage(locale);
  try { window.localStorage.setItem(storageKey, locale); } catch { /* Session selection still applies. */ }
}

if (typeof window !== 'undefined') window.addEventListener('storage', event => {
  if (event.key === storageKey || event.key === null) applyLanguage(preferredLocale());
});

function subscribe(notify: () => void) {
  engine.on('languageChanged', notify);
  return () => { engine.off('languageChanged', notify); };
}
export function useLocale(): Locale {
  return useSyncExternalStore(subscribe, () => engine.language as Locale, () => 'zh-CN' as const);
}

// API responses and stored notices may already contain the interpolated Simplified Chinese text.
// Match whole, known messages at their display boundary. Drafts, titles and dialogue never use this path.
const placeholder = /\{(\w+)\}/g;
const patterns = Object.keys({ ...errors, ...workbench, ...media })
  .filter(source => /\{\w+\}/.test(source) && /[\u3400-\u9fff]/.test(source.replace(placeholder, '')))
  .sort((a, b) => b.replace(placeholder, '').length - a.replace(placeholder, '').length)
  .map(source => {
    const names = Array.from(source.matchAll(placeholder), match => match[1]);
    const chunks = source.split(/\{\w+\}/).map(part => part.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'));
    const expression = names.reduce((result, name, i) => {
      const nested = /^(error|errors|failures|reason|problem)$/.test(name);
      const numeric = /^(count|failedCount|sourceBreaks|valueBreaks|length|row|line|issueNumber)$/.test(name);
      const capture = nested ? '([\\s\\S]+?)' : numeric ? '(\\d+)' : '([^\\n；]+?)';
      return result + capture + chunks[i + 1];
    }, chunks[0]);
    return { source, names, pattern: new RegExp('^' + expression + '$') };
  });

export function feedback(text: string): string {
  if (!text || engine.language === 'zh-CN') return text;
  if (Object.prototype.hasOwnProperty.call(texts, text)) return t(text);
  for (const { source, pattern, names } of patterns) {
    const match = pattern.exec(text);
    if (!match) continue;
    const values = Object.fromEntries(names.map((key, index) => {
      const value = match[index + 1];
      return [key, /^(error|errors|failures|problem|reason|state|stage|role|label|sourceLabel)$/.test(key) ? feedback(value) : value];
    }));
    return t(source, values);
  }
  if (text.includes('\n')) return text.split('\n').map(feedback).join('\n');
  if (text.includes('；')) return text.split('；').map(feedback).join(engine.language === 'en' ? '; ' : '；');
  const lineError = /^(#?[\w.:/-]+)：(.+)$/s.exec(text);
  if (lineError) return t('{id}：{error}', { id: lineError[1], error: feedback(lineError[2]) });
  return text;
}
