import { configureReplay } from './replay-assets';

/** A browser session follows one published snapshot. Local APIs omit the header. */
let release: string | null = null;
let supportsVorbis: boolean | undefined;
export function localVoiceUrl(path: string) {
  if (!import.meta.env?.DEV || release || typeof document === 'undefined') return path;
  const match = /^\/(?:api\/media|replay-local)\/voice\/(sud_vo_[\w-]+)\.flac$/.exec(path);
  if (!match) return path;
  supportsVorbis ??= !!document.createElement('audio').canPlayType('audio/ogg; codecs="vorbis"');
  return supportsVorbis ? '/api/media/voice/' + match[1] + '.ogg' : path;
}
export function acceptResourceSnapshot(response: Response) {
  const value = response.headers.get('X-Idoly-Release');
  if (value && /^[A-Za-z0-9_-]{1,80}$/.test(value)) release ??= value;
}
export function resourceCatalogBase(): string { return release ? '/catalog/releases/' + release : '/catalog'; }
export function resourceUrl(path: string): string {
  if (!path.startsWith('/')) return path;
  if (import.meta.env?.DEV && !release) return localVoiceUrl(path);
  if (!release || !/^\/(?:data\/|images\/|api\/(?:media|source|original|script)\/|catalog\/)/.test(path) || path.startsWith('/catalog/releases/')) return path;
  const url = new URL(path, 'https://snapshot.invalid');
  if (url.pathname.startsWith('/api/script/') && url.searchParams.get('work') === '1') {
    url.searchParams.delete('release');
    return url.pathname + url.search + url.hash;
  }
  url.searchParams.set('release', release);
  return url.pathname + url.search + url.hash;
}
export function chibiAvatarUrl(id: string, filterImages?: Record<string, string>): string {
  const path = '/images/characters/chibi/' + id + '.png';
  return filterImages?.[path] || resourceUrl(path);
}
export function snapshotJson<T>(value: T): T {
  if (typeof value === 'string') return resourceUrl(value) as T;
  if (!value || typeof value !== 'object') return value;
  // Most story rows contain only text. Copy only branches that contain a URL
  // which actually changes, keeping both input data and array order intact.
  if (Array.isArray(value)) {
    let result: unknown[] | undefined;
    for (let i = 0; i < value.length; i++) {
      const item = snapshotJson(value[i]);
      if (item === value[i]) continue;
      result ??= value.slice();
      result[i] = item;
    }
    return (result ?? value) as T;
  }
  const original = value as Record<string, unknown>;
  let result: Record<string, unknown> | undefined;
  for (const key in original) {
    if (!Object.prototype.hasOwnProperty.call(original, key)) continue;
    const item = snapshotJson(original[key]);
    if (item === original[key]) continue;
    result ??= { ...original };
    result[key] = item;
  }
  return (result ?? value) as T;
}
export async function resourceJson<T>(path: string, init?: RequestInit): Promise<T> {
  let response = await fetch(resourceUrl(path), init);
  if (!response.ok) throw new Error(`HTTP ${response.status}`);
  acceptResourceSnapshot(response);
  // Concurrent bootstrap requests may straddle publication; the first response wins.
  if (release && response.headers.get('X-Idoly-Release') !== release) {
    response = await fetch(resourceUrl(path), init);
    if (!response.ok || response.headers.get('X-Idoly-Release') !== release) throw new Error('资源版本不一致，请刷新页面');
  }
  const data = await response.json();
  if (/^\/data\/(?:catalog|roster)\.json(?:\?|$)/.test(path)) configureReplay(release, data);
  return snapshotJson(data) as T;
}
