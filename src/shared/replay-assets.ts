// Only a complete catalog or roster can enable the player. A legacy snapshot
// still supports the editor, even when opened through a direct preview URL.
const localRoot = '/replay-local/';
export let replayBase = import.meta.env?.DEV ? localRoot : '';
let initialized = false;

export function configureReplay(release: string | null, manifest: { replay?: { schema?: number } }) {
  if (initialized) return;
  if (release) replayBase = manifest.replay?.schema === 1 ? '/catalog/releases/' + release + '/replay/' : '';
  initialized = true;
  if (!replayBase || typeof document === 'undefined') return;
  const ui = replayBase + 'ui/';
  for (const file of [
    'loading_ip',
    'talk_selection',
    'love_bg',
    'love_loading_logo',
    'love_loading_heart',
    'extra_background_icon',
    'extra_load_logo',
    'extra_load_icon',
  ]) {
    document.documentElement.style.setProperty(
      '--replay-' + file.replace(/_/g, '-'),
      'url("' + ui + file + '.png")'
    );
  }
  for (const [family, file, weight] of [
    ['ReplayHan', 'wide', '600'],
    ['ReplayRounded', 'love', '700'],
  ]) {
    // Register a source without downloading fonts for pages that do not use them.
    document.fonts.add(
      new FontFace(family, 'url("' + ui + file + '.woff2") format("woff2")', { weight, display: 'swap' })
    );
  }
}

export function replayAsset(path: string) {
  const entry = table?.files[path];
  if (!entry || !table || path.startsWith('Build/')) return replayBase + path;
  const digest = entry.slice(0, 64);
  const span = entry.slice(64);
  if (span && (!path.endsWith('.ktx') || !/^#\d{1,7},\d{1,7}$/.test(span)))
    throw Error('Invalid texture span');
  const type = path.split('.').pop()!;
  if (!/^[a-f0-9]{64}$/.test(digest) || !/^(?:json|ktx|bin|bundle|png|webp|ogg|flac|mp4)$/.test(type))
    throw Error('Invalid replay asset');
  const suffix = /^(?:json|ktx|bin|bundle)$/.test(type) ? type + '.gz' : type;
  const shared = table.names?.[digest];
  if (shared && (suffix !== 'flac' || !/^sud_music_short_[\w-]+\.flac$/.test(shared)))
    throw Error('Invalid replay alias');
  // Only the WebGL loader consumes the fragment. The CDN sees the same
  // content hash for each member of a co-loaded set of mip chains.
  return table.media + digest + '/' + (shared || 'replay.' + suffix) + span;
}

// Models, lights, movement tracks and movies use content hashes shared across
// releases. Only read the lookup table on the first visit to a player.
// The WebGL executable and its scripts always load from the pinned site root.
type FileTable = {
  schema: number;
  media: string;
  files: Record<string, string>;
  names?: Record<string, string>;
};
let table: FileTable | undefined;
let loading: Promise<void> | undefined;

export async function prepareReplayAssets() {
  if (table || !replayBase || replayBase === localRoot) return;
  loading ??= fetch(replayBase + 'files.json')
    .then(async (response) => {
      if (!response.ok) throw Error('Replay index unavailable');
      const value: FileTable = await response.json();
      if (
        value?.schema !== 1 ||
        !value.files ||
        Array.isArray(value.files) ||
        typeof value.files !== 'object' ||
        (value.media !== '/media/' &&
          !/^https:\/\/[a-z0-9.-]+(?::\d{1,5})?\/(?:[\w-]+\/)+media\/$/i.test(value.media))
      )
        throw Error('Invalid replay index');
      table = value;
    })
    .catch((error) => {
      loading = undefined;
      throw error;
    });
  return loading;
}

// Optional metadata can be absent on an earlier snapshot. A failed request
// for a listed file must still surface as a load error.
export async function readReplayMetadata<T>(path: string): Promise<T | undefined> {
  await prepareReplayAssets();
  if (table && !Object.prototype.hasOwnProperty.call(table.files, path)) return;
  return readReplay<T>(path);
}

export async function readReplay<T>(path: string, signal?: AbortSignal): Promise<T> {
  if (path !== 'movies/index.json') await prepareReplayAssets();
  signal?.throwIfAborted();
  const response = await fetch(replayAsset(path), { signal });
  if (!response.ok) throw Error(path);
  return response.json();
}

export function unityResource(url: string) {
  const root = location.origin + replayBase;
  if (!url.startsWith(root)) return '';
  const resolved = replayAsset(url.slice(root.length));
  return resolved.startsWith('/') ? location.origin + resolved : resolved;
}
