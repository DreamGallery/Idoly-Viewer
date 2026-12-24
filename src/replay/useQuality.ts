import { useState } from 'react';
import { presets, useSite, type Tier } from '../shared/site-settings';
import { modelFilters, modelResolutions, storyQuality, type ModelQuality, type StoryQuality } from './viewport';

// Per-player choices are scoped to the active site preset. Old independent
// preferences must not silently override a new global selection.
function useStoredQuality<T>(key: string, read: (preset: Tier, saved?: T) => T) {
  const { tier } = useSite();
  const [custom, setCustom] = useState(() => {
    try {
      const saved = JSON.parse(localStorage.getItem(key) || 'null');
      return { tier, value: read(tier, saved?.tier === tier ? saved.value : undefined) };
    } catch {
      return { tier, value: read(tier) };
    }
  });
  function update(value: T) {
    const next = { tier, value };
    setCustom(next);
    try {
      localStorage.setItem(key, JSON.stringify(next));
    } catch {
      // Keep the live setting for this session.
    }
  }
  return [custom.tier === tier ? custom.value : read(tier), update] as const;
}

export function useQuality(key: string) {
  return useStoredQuality<ModelQuality>(key, (tier, saved) => {
    if (saved && modelResolutions.includes(saved.resolution) && modelFilters.includes(saved.aa)) return saved;
    return { resolution: presets[tier].model, aa: presets[tier].modelAA };
  });
}

export function useStoryQuality() {
  const [quality, update] = useStoredQuality<StoryQuality>('idoly.replay.quality.v1', (tier, saved) =>
    storyQuality(saved ?? { resolution: presets[tier].story, aa: presets[tier].aa }));
  return [quality, (patch: Partial<StoryQuality>) => update(storyQuality({ ...quality, ...patch }))] as const;
}
