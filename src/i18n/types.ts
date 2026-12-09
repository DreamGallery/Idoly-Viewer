export const localeNames = {
  ja: '日本語',
  'zh-CN': '简体中文',
  'zh-TW': '繁體中文',
  en: 'English',
  ko: '한국어',
} as const;

export type Locale = keyof typeof localeNames;
// The key is Simplified Chinese. Translations follow in Japanese, Traditional Chinese, English and Korean.
export type Messages = Record<string, readonly [ja: string, traditional: string, en: string, ko: string]>;
