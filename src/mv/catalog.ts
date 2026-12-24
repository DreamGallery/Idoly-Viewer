import { presets, type Tier } from '../shared/site-settings';
import { replayAsset } from '../shared/replay-assets';
import type { LightingTimeline } from './lighting';
import type { Model, Outfit } from '../roster/model-library';
import { fit, type Fitting } from '../roster/fitting';
import { defaultCamera, type Member, type Settings } from './timeline';

export type Song = {
  id: string;
  name: string;
  singer: string;
  kind: 'live' | '360' | 'movie' | 'special';
  cast: string[];
  selectableStageIds: string[];
  notSelectableStageTypes: number[];
  duration: number;
  screen?: boolean;
  defaultStageId?: string;
  audience?: boolean;
  small?: string[];
  order?: number;
  category?: Category;
  categoryOrder?: number;
  quietVersion?: Song;
};

export type Venue = {
  id: string;
  name: string;
  type: number;
  environment: string;
  path: string;
  thumbnail?: string;
  profiles: LightingTimeline['profiles'];
  screen: boolean;
  stageIds: string[];
};

export const isFilm = (song: Song) => song.kind === 'movie' || song.kind === 'special';

// ShowcaseMusicFilter order, independent of the release order in Music.
export const categories = ['hsm', 'moon', 'sun', 'tri', 'liz', 'thrx', 'mna', 'other'] as const;
export type Category = (typeof categories)[number];

export function playableSongs(songs: Song[]) {
  const byId = new Map(songs.map((s) => [s.id, s]));
  return songs.flatMap((song) => {
    if (song.id.endsWith('-noaudience') && byId.has(song.id.replace(/-noaudience$/, ''))) return [];
    const quietVersion = byId.get(song.id + '-noaudience');
    return [quietVersion ? { ...song, quietVersion } : song];
  });
}

export type SongGroup = { name: string; versions: Song[] };
const priority = { live: 0, '360': 1, movie: 2, special: 3 };
function compareVersions(a: Song, b: Song) {
  return priority[a.kind] - priority[b.kind] || (a.order ?? 0) - (b.order ?? 0) || a.id.localeCompare(b.id);
}
export function groupSongs(songs: Song[]): SongGroup[] {
  const titles = new Map<string, Song[]>();
  for (const song of songs) {
    const existing = titles.get(song.name);
    if (existing) existing.push(song);
    else titles.set(song.name, [song]);
  }
  return Array.from(titles, ([name, versions]) => ({ name, versions: versions.sort(compareVersions) })).sort(
    (a, b) => {
      const x = a.versions[0],
        y = b.versions[0];
      return (
        categories.indexOf(x.category ?? 'other') - categories.indexOf(y.category ?? 'other') ||
        (x.categoryOrder ?? x.order ?? 0) - (y.categoryOrder ?? y.order ?? 0) ||
        x.id.localeCompare(y.id)
      );
    }
  );
}

const stageOrder = [
  'house-00',
  'house-01',
  'house-02',
  'house-03',
  'hall-00',
  'hall-01',
  'hall-02',
  'hall-03',
  'dome-00',
  'dome-01',
  'dome-03',
  'dome-02',
  'dome-04',
];
export function venuesFor(song: Song, stages: Venue[]) {
  if (isFilm(song)) return [];
  return stages
    .filter(
      (stage) =>
        !song.notSelectableStageTypes.includes(stage.type) &&
        (song.selectableStageIds.length
          ? stage.stageIds.some((id) => song.selectableStageIds.includes(id))
          : !stage.id.startsWith('unique-'))
    )
    .sort((a, b) => stageOrder.indexOf(a.id) - stageOrder.indexOf(b.id));
}

export function trackPath(song: Song, venue: Venue, file: string, quiet = false) {
  // The paired performances share motion and music. Keep small-stage blocking
  // when the quiet edition only supplies the full-size stage and a clean mix.
  if (
    quiet &&
    song.quietVersion &&
    !file.startsWith('motion/') &&
    !file.startsWith('sud_music_short_') &&
    (venue.type !== 1 || file === 'audio.json' || song.quietVersion.small?.includes(file))
  ) {
    song = song.quietVersion;
  }
  const small = venue.type === 1 && song.small?.includes(file);
  return 'mv/' + song.id + (small ? '-small/' : '/') + file;
}

export const order = (count: number) => {
  const indices = Array.from({ length: count }, (_, i) => i);
  return [...indices.filter((i) => i % 2).reverse(), ...indices.filter((i) => !(i % 2))];
};
export const clock = (v: number) => Math.floor(v / 60) + ':' + String(Math.floor(v % 60)).padStart(2, '0');
export const cover = (song: Song) => replayAsset('mv/' + song.id + '/cover.webp');
export const idol = (o: Outfit) => o.body.split('-')[0].slice(8);
export const defaultOutfit = (m: Model) => m.outfits.find((o) => o.body.includes('-idol-')) ?? m.outfits[0];
export const label = (m: Model) => m.character.originalName || m.character.name;

export function memberFit(room: Fitting, member: Member) {
  if (member.choice) return fit(room, member.choice);
  // Song defaults come from the basic wardrobe and can share a body across variants.
  const match =
    room.outfits.find((o) => o.body === member.body && o.hair === member.hair && o.face === member.face) ??
    room.outfits.find((o) => o.body === member.body);
  return fit(room, { body: match?.id });
}

export function replaceMember(members: Member[], slot: number, next: Member) {
  const cast = [...members];
  const other = cast.findIndex((o) => idol(o) === idol(next));
  if (other >= 0 && other !== slot) cast[other] = cast[slot];
  cast[slot] = next;
  return cast;
}

// Keep the camera on the same member across a swap. If she leaves the
// cast, the performer who took her place inherits the camera.
export function updateSettings(settings: Settings, patch: Partial<Settings>): Settings {
  const next = { ...settings, ...patch };
  if (patch.cast && patch.followSlot === undefined) {
    const target = idol(settings.cast[settings.followSlot]);
    const slot = patch.cast.findIndex((o) => idol(o) === target);
    if (slot >= 0) next.followSlot = slot;
  }
  return next;
}

export function defaults(song: Song, models: Model[], venues: Venue[], tier: Tier = 'high'): Settings {
  return {
    ...defaultCamera,
    effects: {},
    lights: true,
    monitor: song.screen !== false,
    audience: song.audience !== false,
    resolution: presets[tier].live,
    aa: presets[tier].aa,
    quiet: false,
    venue:
      venues.find((v) => v.id === song.defaultStageId || v.stageIds.includes(song.defaultStageId ?? '')) ??
      venues.find((v) => v.id === 'hall-00') ??
      venues[0],
    cast: song.cast.map((code) => defaultOutfit(models.find((m) => m.character.id === code)!)),
  };
}
