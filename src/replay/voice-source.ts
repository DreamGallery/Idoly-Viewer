import { replayBase } from '../shared/replay-assets';

const recent = new Map<string, Promise<Blob>>();
let supportsOgg: boolean | undefined;
export function indexedVoice(url: string) {
  return /\/voice(?:-large)?\.bin#ip1\./.test(url);
}

export function bankVoice(url: string) {
  return (
    indexedVoice(url) ||
    ((url.startsWith('/api/media/voice/') || url.startsWith(replayBase + 'fitting/')) && url.endsWith('.ogg'))
  );
}

async function playableVorbis(bytes: Uint8Array) {
  supportsOgg ??= !!document.createElement('audio').canPlayType('audio/ogg; codecs="vorbis"');
  return supportsOgg
    ? new Blob([bytes], { type: 'audio/ogg' })
    : (await import('../shared/vorbis-fallback')).wave(bytes);
}

async function loadVoice(url: string) {
  if (indexedVoice(url)) {
    const { planVoiceRanges, loadRange } = await import('../shared/voice-bank');
    const [range] = planVoiceRanges([url]);
    const [cue] = await loadRange(range);
    return playableVorbis(cue.vorbis);
  }
  const response = await fetch(url);
  if (!response.ok) throw Error('Voice unavailable');
  if (response.headers.get('Content-Type')?.startsWith('audio/ogg'))
    return playableVorbis(new Uint8Array(await response.arrayBuffer()));
  return response.blob();
}

// The lips and the audio element can ask for the same cue in one frame.
// Keep a few compressed clips, releasing failed reads for an immediate retry.
export function voiceBlob(url: string): Promise<Blob> {
  const hit = recent.get(url);
  if (hit) {
    recent.delete(url);
    recent.set(url, hit);
    return hit;
  }
  const job = loadVoice(url);
  recent.set(url, job);
  job.catch(() => {
    if (recent.get(url) === job) recent.delete(url);
  });
  if (recent.size > 12) recent.delete(recent.keys().next().value!);
  return job;
}

export function releaseVoice(node: HTMLAudioElement) {
  node.pause();
  if (node.src.startsWith('blob:')) URL.revokeObjectURL(node.src);
  node.removeAttribute('src');
  node.load();
}

// One element may be primed on mount and played while its first fetch is in
// progress. Reuse the same object URL and never bind to a discarded element.
export async function attachVoice(node: HTMLAudioElement, url: string) {
  if (!bankVoice(url) || (node.src && !node.error)) return;
  if (node.error) releaseVoice(node);
  const blob = await voiceBlob(url);
  if (!node.isConnected) throw new DOMException('Discarded player', 'AbortError');
  if (!node.src) node.src = URL.createObjectURL(blob);
}
