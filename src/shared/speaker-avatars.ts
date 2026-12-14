import { chibiAvatarUrl } from './resource-snapshot';
import type { Catalog } from './catalog';

export type SpeakerAvatar = { id: string; name: string; aliases: string[]; avatar: string };
export type ChapterSpeakerAvatar = { row_id: string; speaker: string; text: string; url: string };
const normalize = (value: string) => value.normalize('NFKC').replace(/\s+/g, '');

export function resolveSpeaker(catalog: Pick<Catalog, 'speaker_avatars' | 'characters'>, name: string) {
  const speakers = catalog.speaker_avatars || catalog.characters.map(character => ({
    ...character, aliases: [character.name, character.first_name],
  }));
  const key = normalize(name);
  const matches = speakers.filter(speaker => name.includes('{user}')
    ? speaker.id === 'koh'
    : speaker.aliases.some(alias => normalize(alias) === key));
  return matches.length === 1 ? matches[0] : undefined;
}

export function loveSpeakerAvatar(name: string, thumbnail?: string, inHistory = false) {
  if (!name.trim() || name === '{user}') return;
  // The nameplate hides masked speakers. The log uses the exact thumbnail
  // assigned to that line, which may be a silhouette or a character.
  if (/^[?？\s]+$/u.test(name)) return inHistory ? thumbnail : undefined;
  const id = thumbnail?.match(/\/img_chr_adv_([a-z0-9]+)-\d+\.webp(?:[?#]|$)/)?.[1];
  return id ? chibiAvatarUrl(id) : thumbnail;
}

export function buildSpeakerAvatarMap(rows: { id: string; name: string; text: string }[], avatars: ChapterSpeakerAvatar[] = []) {
  const identity = (id: string, name: string, text: string) => JSON.stringify([id, name, text]);
  const sources = new Map(rows.map(row => [identity(row.id, row.name, row.text), row.id]));
  const result = new Map<string, string>();
  for (const avatar of avatars) {
    const id = sources.get(identity(avatar.row_id, avatar.speaker, avatar.text));
    if (id) result.set(id, avatar.url);
  }
  return result;
}
