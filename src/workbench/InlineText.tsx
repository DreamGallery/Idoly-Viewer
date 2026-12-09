import type { ReactNode } from 'react';
import { t } from '../i18n';

/** Keep a link or an emphasized value in its translated position inside a sentence. */
export function InlineText({ source, slot, children }: { source: string; slot: string; children: ReactNode }) {
  const marker = '\uFFFC';
  const [before, after] = t(source, { [slot]: marker }).split(marker);
  return <>{before}{children}{after}</>;
}
