import { chibiAvatarUrl } from './resource-snapshot';
import type { Catalog } from './idoly-types';

export type SpeakerAvatar = { id: string; name: string; aliases: string[]; avatar: string };
export type ChapterSpeakerAvatar = { row_id: string; speaker: string; text: string; url: string };
const normalize = (value: string) => value.normalize('NFKC').replace(/\s+/g, '');

export function createSpeakerResolver(catalog: Pick<Catalog, 'speakerAvatars' | 'characters'>) {
  const speakers = catalog.speakerAvatars ?? catalog.characters.map(({ id, name, originalName, image }) => ({
    id, name, aliases: [name, originalName], avatar: image,
  }));
  const players = speakers.filter(speaker => speaker.id === 'koh');
  const player = players.length === 1 ? players[0] : undefined;
  const byName = new Map<string, SpeakerAvatar | undefined>();
  for (const speaker of speakers) {
    // The same normalized alias may occur twice for one person. Only a
    // collision between different people makes the thumbnail ambiguous.
    for (const key of new Set(speaker.aliases.map(normalize))) {
      if (key) byName.set(key, byName.has(key) ? undefined : speaker);
    }
  }
  return (name: string) => name.includes('{user}') ? player : byName.get(normalize(name));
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
