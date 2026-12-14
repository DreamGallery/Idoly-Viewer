/// <reference lib="es2022.intl" />
import { defaultLoveName, defaultManagerName, resolveManagerName } from '../shared/manager';

export type SubtitleMode = 'original' | 'translation' | 'bilingual';
export type DialogueFormat = 'wide' | 'love' | 'home' | 'choice';
export type CaptionPair = { source: string; text: string };

function cleanText(value: string) {
  return value
    .replace(/\\n/g, '\n')
    .replace(/\r|\\r/g, '')
    .replace(/<\/?(?:em|r)(?:\\?=[^>]*)?>/g, '');
}

export function dialogue(value: string, player = defaultManagerName) {
  return resolveManagerName(cleanText(value), player);
}

export function usesLoveName(format: DialogueFormat) {
  return format === 'love' || format === 'choice';
}

const graphemes = typeof Intl.Segmenter === 'function' ? new Intl.Segmenter() : undefined;
export function playerInitial(name: string) {
  const text = name.trim() || defaultLoveName;
  return graphemes?.segment(text).containing(0)?.segment ?? Array.from(text)[0];
}

const stop = /[。！？、，；：…!?.,;:]/u;
const closing = /[、。！？…，）」』】；：,.!?]/u;
const opening = /[（「『【(]/u;
const size = (value: string) => Array.from(value).length;

// Prefer the editor's breaks. If a line overflows, choose a nearby pause
// without leaving a closing mark at the beginning of the following line.
function split(value: string, targets: number[], max = Infinity) {
  const chars = Array.from(value);
  const rows: string[] = [];
  let at = 0;
  let remaining = targets.reduce((a, b) => a + b, 0);
  for (const [i, weight] of targets.entries()) {
    const after = targets.length - 1 - i;
    if (!after) {
      rows.push(chars.slice(at).join(''));
      break;
    }
    const ideal = at + ((chars.length - at) * weight) / remaining;
    remaining -= weight;
    const lo = Math.max(at + 1, chars.length - max * after);
    const hi = Math.min(chars.length - after, at + max);
    if (lo > hi) {
      rows.push(chars[at++] ?? '');
      continue;
    }
    let cut = lo,
      best = Infinity;
    for (let j = lo; j <= hi; j++) {
      let cost = Math.abs(j - ideal);
      if (stop.test(chars[j - 1])) cost -= 3;
      if (closing.test(chars[j]) || opening.test(chars[j - 1])) cost += 12;
      if (/^[\w]$/.test(chars[j]) && /^[\w]$/.test(chars[j - 1])) cost += 5;
      if (cost < best) {
        best = cost;
        cut = j;
      }
    }
    rows.push(chars.slice(at, cut).join(''));
    at = cut;
  }
  return rows;
}

function pairLines(source: string, translation: string, width: number, ratio: number): CaptionPair[] {
  const bodies = translation.split('\n');
  const originals = source.split('\n');
  const aligned = bodies.length === originals.length;
  const paired = aligned
    ? originals
    : split(
        originals.join(''),
        bodies.map((s) => Math.max(1, size(s)))
      );
  return bodies.flatMap((body, index) => {
    const jp = paired[index];
    const count = Math.max(1, Math.ceil(size(body) / width), Math.ceil((size(jp) * ratio) / width));
    if (count === 1) return [{ text: body, source: jp }];
    const parts = split(body, Array(count).fill(1), width);
    const labels = split(
      jp,
      parts.map((s) => Math.max(1, size(s))),
      Math.floor(width / ratio)
    );
    return parts.map((text, i) => ({ text, source: labels[i] }));
  });
}

export function subtitleLines(
  format: DialogueFormat,
  mode: SubtitleMode,
  source: string,
  translation: string,
  setting?: string
) {
  // Both layers of a bilingual story refer to the same player. HomeTalk
  // translations are final text, independent of the story preference.
  const player = usesLoveName(format)
    ? setting?.trim() || defaultLoveName
    : format === 'home' || mode === 'original'
      ? defaultManagerName
      : setting?.trim() || defaultManagerName;
  const translated = mode !== 'original' && !!translation.trim();
  let original = dialogue(source, player);
  let text = original;
  if (translated) text = format === 'home' ? cleanText(translation) : dialogue(translation, player);
  const inner = (s: string) => s.replace(/^（([\s\S]*)）$/, '$1');
  const monologue = format === 'wide' && /^（[\s\S]*）$/.test(original);
  if (monologue) {
    original = inner(original);
    text = inner(text);
  }
  let below = 100;
  const paired = translated && mode === 'bilingual' && original.trim() && original.trim() !== text.trim();
  if (!paired) return { text, original: '', player, translated, above: 0, below, monologue, pairs: [] };

  const wide = format === 'wide';
  const ratio = wide ? 24 / 56 : 24 / 40;
  const capacity = { wide: 21, love: 20, home: 19, choice: 16 }[format];
  if (format === 'choice') below = 78;
  const pairs = pairLines(original, text, capacity, ratio);
  // Retain 40pt in the vertical panel for up to three paired rows.
  if (format === 'home' && pairs.length >= 3) below = 87;
  if (pairs.length > 3) below = Math.max(72, Math.floor((below * 3) / pairs.length));
  const above = below * ratio;
  return {
    text: pairs.map((p) => p.text).join('\n'),
    original: pairs.map((p) => p.source).join('\n'),
    player,
    translated,
    above,
    below,
    monologue,
    pairs,
  };
}
