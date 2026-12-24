import { createContext, useContext } from 'react';

export const tiers = ['low', 'medium', 'high', 'ultra'] as const;
export type Tier = (typeof tiers)[number];
export type SiteSettings = { threeD: boolean; tier: Tier };

// Width for portrait models, height for landscape players. The extra
// portrait samples at Ultra stay within a 4096 px render target.
export const presets = {
  low:    { model: 540,  story: 540,  live: 480,  aa: 'off',  modelAA: 'off' },
  medium: { model: 720,  story: 720,  live: 720,  aa: 'fxaa', modelAA: 'fxaa' },
  high:   { model: 1080, story: 1080, live: 1080, aa: 'fxaa', modelAA: 'fxaa' },
  ultra:  { model: 900,  story: 1344, live: 1440, aa: 'fxaa', modelAA: 'ssaa-fxaa' },
} as const;

const key = 'idoly.site.settings.v1';
export function parseSettings(value: unknown, mobile: boolean): SiteSettings {
  const saved = value as Partial<SiteSettings> | null;
  return {
    threeD: saved?.threeD === true,
    tier: tiers.find((t) => saved?.tier === t) ?? (mobile ? 'medium' : 'high'),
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
