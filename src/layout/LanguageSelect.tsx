import { ChevronDown, Languages } from 'lucide-react';
import { localeNames, setLocale, t, useLocale, type Locale } from '../i18n';

export default function LanguageSelect({ open }: { open: boolean }) {
  const locale = useLocale();
  return <label className="menu-language">
    <Languages size={19} aria-hidden="true" />
    <span lang="en">LANGUAGE</span>
    <span className="menu-language-value">
      <select aria-label={t('界面语言')} value={locale} tabIndex={open ? 0 : -1}
        onChange={event => setLocale(event.target.value as Locale)}>
        {Object.entries(localeNames).map(([code, name]) =>
          <option key={code} value={code} lang={code}>{name}</option>)}
      </select>
      <ChevronDown size={15} aria-hidden="true" />
    </span>
  </label>;
}
