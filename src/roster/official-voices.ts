export type OfficialVoiceSample = { url: string; kind: 'voice' | 'title' };

// Each official character page lists three spoken samples followed by a title call.
const officialCharacters = {
  ktn: [1, 'kotono-nagase'],
  skr: [2, 'sakura-kawasaki'],
  rei: [3, 'rei-ichinose'],
  ngs: [4, 'nagisa-ibuki'],
  hrk: [5, 'haruko-saeki'],
  ski: [6, 'saki-shiraishi'],
  chs: [7, 'chisa-shiraishi'],
  suz: [8, 'suzu-narumiya'],
  mei: [9, 'mei-hayasaka'],
  szk: [10, 'shizuku-hyodo'],
  rui: [11, 'rui-tendo'],
  smr: [12, 'sumire-okuyama'],
  yu: [13, 'yu-suzumura'],
  rio: [14, 'rio-kanzaki'],
  aoi: [15, 'aoi-igawa'],
  ai: [16, 'ai-komiyama'],
  kkr: [17, 'kokoro-akazaki'],
  mna: [18, 'mana-nagase'],
  kor: [19, 'fran'],
  kan: [20, 'kana'],
  mhk: [21, 'miho'],
} as const;

const voices = new Map<string, { page: string; samples: readonly OfficialVoiceSample[] }>(
  Object.entries(officialCharacters).map(([id, [number, slug]]) => [
    id,
    {
      page: `https://idolypride.jp/character/${slug}/`,
      samples: [1, 2, 3, 4].map((slot): OfficialVoiceSample => ({
        url: `https://idolypride.jp/shared/voice/c${number}_${slot}.mp3`,
        kind: slot === 4 ? 'title' : 'voice',
      })),
    },
  ]),
);
const noSamples: readonly OfficialVoiceSample[] = [];

export function officialVoiceSamples(characterId: string): readonly OfficialVoiceSample[] {
  return voices.get(characterId)?.samples ?? noSamples;
}

export function officialVoicePage(characterId: string): string | undefined {
  return voices.get(characterId)?.page;
}
