import { createContext, useContext } from 'react';

export const tiers = ['low', 'medium', 'high'] as const;
export type Tier = (typeof tiers)[number];
export type SiteSettings = { threeD: boolean; tier: Tier };

// Width for portrait models, height for landscape players.
export const presets = {
  low:    { model: 540,  story: 540,  live: 480,  aa: 'off',  modelAA: 'off' },
  medium: { model: 720,  story: 720,  live: 720,  aa: 'fxaa', modelAA: 'fxaa' },
  high:   { model: 1080, story: 1080, live: 1080, aa: 'fxaa', modelAA: 'fxaa' },
} as const;

const key = 'idoly.site.settings.v1';
export function parseSettings(value: unknown, mobile: boolean): SiteSettings {
  const saved = value as { threeD?: unknown; tier?: unknown } | null;
  const tier = saved?.tier === 'ultra' ? 'high' : saved?.tier;
  return {
    threeD: saved?.threeD === true,
    tier: tiers.find((t) => tier === t) ?? (mobile ? 'medium' : 'high'),
  };
}

export function readSettings() {
  const mobile = matchMedia('(pointer: coarse), (max-width: 720px)').matches;
  try {
    return parseSettings(JSON.parse(localStorage.getItem(key) || 'null'), mobile);
  } catch {
    return parseSettings(null, mobile);
  }
}

export function saveSettings(value: SiteSettings) {
  try {
    localStorage.setItem(key, JSON.stringify(value));
  } catch {
    // In a private tab the current React state still applies.
  }
}

export const SiteContext = createContext<SiteSettings>({ threeD: false, tier: 'high' });
export const useSite = () => useContext(SiteContext);
