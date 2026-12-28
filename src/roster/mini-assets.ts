import { replayAsset } from '../shared/replay-assets';
import type { Costume, Track } from './mini-pose';

export type Wardrobe = { personality: string; default: string; outfits: Record<string, string> };
export type MiniIndex = Record<string, Wardrobe | string[]>;

// Bound the whole request, including a body that stalls after the headers.
// The page can reveal earlier; a timed-out figure can still be retried.
async function file<T>(name: string, read: (response: Response) => Promise<T>, signal?: AbortSignal, priority: RequestPriority = 'high') {
  signal?.throwIfAborted();
  const controller = new AbortController();
  const abort = () => controller.abort();
  signal?.addEventListener('abort', abort, { once: true });
  const timeout = setTimeout(abort, 15_000);
  try {
    const response = await fetch(replayAsset('sd/' + name), { signal: controller.signal, priority });
    if (!response.ok) throw Error(name);
    return await read(response);
  } finally {
    clearTimeout(timeout);
    signal?.removeEventListener('abort', abort);
  }
}

// Like the pinned replay release, these two small tables are shared for the
// life of the page. Never cache an error or hold up the index for the motions.
function sharedTable<T>(name: string) {
  let pending: Promise<T> | undefined;
  return () => pending ??= file<T>(name, async response => {
    const data = await response.json();
    if (!data || typeof data !== 'object' || Array.isArray(data)) throw Error(name);
    return data;
  }).catch(error => {
    pending = undefined;
    throw error;
  });
}

export const miniIndex = sharedTable<MiniIndex>('index.json');
export const miniMotions = sharedTable<Record<string, Track>>('common.json');

export function warmMiniData() {
  void Promise.allSettled([miniIndex(), miniMotions()]);
}

export async function outfitFiles(key: string, signal: AbortSignal, priority: RequestPriority = 'auto') {
  if (!/^[a-z]+-[a-z]+-\d\d$/.test(key)) throw Error('Unknown outfit');
  return Promise.all([
    file<Costume>(key + '.json', r => r.json(), signal, priority),
    file(key + '.png', r => r.blob(), signal, priority),
  ]);
}

// Keep just the compressed atlases and rig data, never four extra GPU textures.
const prepared = new Map<string, { request: ReturnType<typeof outfitFiles>; controller: AbortController }>();
export function discardMini(key: string, request: ReturnType<typeof outfitFiles>) {
  const entry = prepared.get(key);
  if (entry?.request !== request) return;
  prepared.delete(key);
  entry.controller.abort();
}

export function prepareMini(key: string, priority: RequestPriority = 'low') {
  const cached = prepared.get(key);
  if (cached) return cached.request;
  const controller = new AbortController();
  const request = outfitFiles(key, controller.signal, priority);
  prepared.set(key, { request, controller });
  void request.catch(() => discardMini(key, request));
  return request;
}
export function retainMini(keys: readonly string[]) {
  for (const [key, entry] of prepared) {
    if (!keys.includes(key)) discardMini(key, entry.request);
  }
}
