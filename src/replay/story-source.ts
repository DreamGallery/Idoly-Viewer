import type { IdolyVoices } from '../story/StoryChapter';
import { resourceJson, resourceUrl } from '../shared/resource-snapshot';
import { buildSpeakerAvatarMap, type ChapterSpeakerAvatar } from '../shared/speaker-avatars';
import type { Document } from '../shared/idoly-types';
import type { CsvDataLine } from '../workbench/upstream/csv';
import { addSounds, type MovieLibrary } from './movies';
import { replayAsset, readReplay as read, readReplayMetadata, prepareReplayAssets } from '../shared/replay-assets';
import { compile, type ForegroundRects } from './timeline';
import { chapterRoute } from './love-route';
import { flarePreset, type FlarePreset } from './scene';

export async function loadReplayAudio(library?: MovieLibrary, voices?: IdolyVoices) {
  await prepareReplayAssets();
  const clips = new Map(voices?.lines.flatMap((row) => row.clips.map((c) => [c.label, c.url] as const)));
  const [extra, shared] = await Promise.all([
    read<string[]>('audio.json').catch(() => []),
    read<string[] | Record<string,string>>('audio-voices.json').catch(() => []),
  ]);
  if (Array.isArray(shared)) {
    for (const name of shared) clips.set(name, resourceUrl('/api/media/voice/' + name + '.flac'));
  } else {
    for (const [name, url] of Object.entries(shared)) clips.set(name, url);
  }
  for (const name of extra) clips.set(name, replayAsset('audio/' + name + '.flac'));
  addSounds(clips, library);
  return clips;
}

export async function buildPreview(
  txt: string,
  hash: string,
  rows: CsvDataLine[],
  avatars: Map<string, string>,
  library?: MovieLibrary,
  voices?: IdolyVoices,
  chapter = ''
) {
  const digest = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(txt));
  if (Array.from(new Uint8Array(digest), (b) => b.toString(16).padStart(2, '0')).join('') !== hash) {
    throw Error('Story source mismatch');
  }
  const [audio, presets, foregrounds] = await Promise.all([
    loadReplayAudio(library, voices),
    txt.includes('[proflare ') ? read<Record<string, FlarePreset>>('effects/proflare.json') : undefined,
    txt.includes('[foreground ') ? readReplayMetadata<ForegroundRects>('effects/foreground.json') : undefined,
  ]);
  const flares = Object.fromEntries(Object.entries(presets ?? {}).map(([k, v]) => [k, flarePreset(v)]));
  const make = compile(txt, rows, avatars, audio, chapterRoute(chapter), chapter, flares, foregrounds);
  make([]);
  return make;
}

// A continuation uses its own script, speaker map and voices. Keep the active
// editor and its unsaved translation scoped to the original script.
export async function loadContinuation(id: string, library: MovieLibrary) {
  const key = encodeURIComponent(id) + '.json';
  const [source, media] = await Promise.all([
    resourceJson<Document>('/data/stories/' + key),
    resourceJson<{ voices: IdolyVoices; speakerAvatars?: ChapterSpeakerAvatar[] }>('/data/media/' + key),
  ]);
  if (source.id !== id) throw Error('Unexpected story continuation');
  const rows = source.rows.map(({ id, name, text, trans }) => ({ id, name, text, trans }));
  const avatars = buildSpeakerAvatarMap(rows, media.speakerAvatars);
  return buildPreview(source.script, source.sourceHash, rows, avatars, library, media.voices, id);
}
