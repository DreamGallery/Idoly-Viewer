import { fetchNameDict } from '../workbench/upstream/workflow';
import { replayAsset, readReplay as read } from '../shared/replay-assets';

type Glyph = {
  page?: number;
  x: number;
  y: number;
  width: number;
  height: number;
  metricWidth: number;
  metricHeight: number;
  bearingX: number;
  bearingY: number;
  advance: number;
};
type Font = { pointSize: number; padding: number; pages?: string[]; glyphs: Record<number, Glyph> };
export type Letter = { glyph: Glyph; font: Font; source: HTMLImageElement } | string;
export const japanese = '"IBM Plex Sans JP", "Hiragino Sans", sans-serif';
let hanFont: Promise<Font> | undefined;
const pages = new Map<string, Promise<HTMLImageElement>>();
const pinned = new Map<string, Promise<HTMLImageElement>>();

export async function prepareTranslation(text: string, signal: AbortSignal) {
  const font = await metrics();
  const names = new Set<string>();
  const native = new Set<string>();
  for (const c of text) {
    const glyph = font.glyphs[c.codePointAt(0)!];
    if (glyph && font.pages) names.add(font.pages[glyph.page ?? 0]);
    else native.add(c);
  }
  signal.throwIfAborted();
  const owned = new Map<string, Promise<HTMLImageElement>>();
  signal.addEventListener('abort', () => {
    for (const [file, data] of owned) if (pinned.get(file) === data) pinned.delete(file);
  }, { once: true });
  for (const file of names) {
    if (!/^han-\d{1,3}\.png$/.test(file)) throw Error('Invalid atlas page');
    const data = page(file);
    owned.set(file, data);
    pinned.set(file, data);
  }
  await Promise.all([...owned.values(), document.fonts.load('600 54px ' + japanese, [...native].join(''))]);
}
function metrics() {
  hanFont ??= read<Font>('ui/han.json').catch((e) => {
    hanFont = undefined;
    throw e;
  });
  return hanFont;
}
function page(file: string) {
  const prepared = pinned.get(file);
  if (prepared) return prepared;
  const cached = pages.get(file);
  if (cached) {
    pages.delete(file);
    pages.set(file, cached);
    return cached;
  }
  const im = new Image();
  im.src = replayAsset('ui/' + file);
  const p = im
    .decode()
    .then(() => im)
    .catch((e) => {
      if (pages.get(file) === p) pages.delete(file);
      throw e;
    });
  if (pages.size >= 10) pages.delete(pages.keys().next().value!);
  pages.set(file, p);
  return p;
}
export async function letters(lines: string[]): Promise<Letter[][]> {
  const font = await metrics();
  // The translation atlas contains only Han characters. Load just the Plex
  // subsets needed for punctuation, kana and the player's display name.
  const native = Array.from(lines.join(''))
    .filter((c) => !font.glyphs[c.codePointAt(0)!])
    .join('');
  const rows = lines.map((text) =>
    Promise.all(
      Array.from(text, async (c) => {
        const glyph = font.glyphs[c.codePointAt(0)!];
        if (!glyph) return c;
        const file = font.pages?.[glyph.page ?? 0];
        if (!file || !/^han-\d{1,3}\.png$/.test(file)) throw Error('Missing atlas page');
        return { font, glyph, source: await page(file) };
      })
    )
  );
  const [result] = await Promise.all([
    Promise.all(rows),
    native && document.fonts.load('600 54px ' + japanese, native),
  ]);
  return result;
}

let glossary: Promise<Record<string, string>> | undefined;
export function speakerNames() {
  glossary ??= fetchNameDict().catch(() => ({}));
  return glossary;
}
