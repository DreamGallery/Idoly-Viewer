import { useState } from 'react';
import { modelFilters, modelResolutions, storyQuality, type ModelQuality, type StoryQuality } from './viewport';

function useStoredQuality<T>(key: string, read: (saved?: T) => T) {
  const [quality, setQuality] = useState<T>(() => {
    try {
      return read(JSON.parse(localStorage.getItem(key) || 'null'));
    } catch {
      // Storage may be unavailable in a private tab.
      return read();
    }
  });
  function update(next: T) {
    setQuality(next);
    try {
      localStorage.setItem(key, JSON.stringify(next));
    } catch {
      // Keep the live setting for this session.
    }
  }
  return [quality, update] as const;
}

export function useQuality(key: string) {
  return useStoredQuality<ModelQuality>(key, (saved) => {
    if (saved && modelResolutions.includes(saved.resolution) && modelFilters.includes(saved.aa)) return saved;
    return { resolution: 'auto', aa: 'ssaa' };
  });
}

export function useStoryQuality() {
  const [quality, update] = useStoredQuality<StoryQuality>('idoly.replay.quality.v1', (saved) => {
    const phone =
      window.innerWidth <= 640 || window.matchMedia('(pointer: coarse) and (max-height: 640px)').matches;
    return storyQuality(saved, phone ? 720 : 1080);
  });
  return [quality, (patch: Partial<StoryQuality>) => update(storyQuality({ ...quality, ...patch }))] as const;
}
