import { replayAsset, readReplay as read } from '../shared/replay-assets';
import type { Movie } from './timeline';

export type Film = { id: string; title: string; script: string; group: string; episode?: number; opening?: string };
export type LiveCue = {
  id: string;
  musicId: string;
  songId: string;
  stageId: string;
  costumeIds: string[];
  audiencePercent: number;
  playStartMillisecond: number;
  playEndMillisecond: number;
};
export type StorySegment = string | LiveCue;
export type MovieLibrary = {
  revision?: number;
  videos: Record<string, { width: number; height: number; duration: number; audio: boolean }>;
  sounds: Record<string, string>;
  episodes?: Film[];
  openings?: Record<string, string>;
  groups?: { id: string; parent?: string; label: string; sortTime: number | null; stories: string[]; cover?: string }[];
  groupOrder?: string[];
  sequences?: Record<string, StorySegment[]>;
};

let pending: Promise<MovieLibrary> | undefined;
export function readMovies() {
  pending ??= read<MovieLibrary>('movies/index.json').catch((error) => {
    pending = undefined;
    throw error;
  });
  return pending;
}

export function addSounds(clips: Map<string, string>, library?: MovieLibrary) {
  for (const [key, file] of Object.entries(library?.sounds ?? {})) {
    if (/^sud_(?:bgm_adv|bgm_campaign|se_adv)_[\w-]+\.(?:flac|ogg)$/.test(file))
      clips.set(key, replayAsset('movies/' + file));
  }
}

export function filmLayout(movie: Movie, library?: MovieLibrary) {
  const info = library?.videos[movie.key];
  return info && info.height > info.width ? 'love' : 'wide';
}
