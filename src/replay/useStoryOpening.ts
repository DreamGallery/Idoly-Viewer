import { createContext, useContext, useEffect } from 'react';
import type { LoveEnding } from './love-route';

type Gate = { ready: (ok: boolean) => void; unlock: () => void };
export const LoveColors = createContext<Record<string, string> | undefined>(undefined);
export const LoveEndings = createContext<LoveEnding[] | undefined>(undefined);
export const EpisodeImages = createContext<ReadonlyMap<string, string> | undefined>(undefined);
export const Opening = createContext<Gate | null>(null);

// One start prompt per episode. A continuation (even a LIVE) is already unlocked.
export function useStoryOpening(ready: boolean, failed = false) {
  const gate = useContext(Opening);
  useEffect(() => {
    if (failed) gate?.unlock();
    else gate?.ready(ready);
  }, [gate, ready, failed]);
  return !!gate;
}
