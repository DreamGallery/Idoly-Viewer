import { useState } from 'react';
import type { SubtitleMode } from './dialogue';

const key = 'idoly.replay.subtitles';
export function useSubtitles() {
  const [mode, update] = useState<SubtitleMode>(() => {
    try {
      const value = localStorage.getItem(key);
      if (value === 'original' || value === 'bilingual') return value;
    } catch {
      /* Private session without persistent preferences. */
    }
    return 'translation';
  });
  return [
    mode,
    (value: SubtitleMode) => {
      update(value);
      try {
        localStorage.setItem(key, value);
      } catch {
        /* Keep the choice for this player. */
      }
    },
  ] as const;
}
