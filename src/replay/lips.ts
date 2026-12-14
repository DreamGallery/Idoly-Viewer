import { bankVoice, voiceBlob } from './voice-source';

// The talk controller reads the left output channel. Decode at the mixer rate
// of the reference device so that the same 16 bins cover the same frequencies.
const rate = 60;
const mixerHz = 48000;
const size = 256;
const hamming = Float32Array.from({ length: size }, (_, n) => 0.54 - 0.46 * Math.cos(2 * Math.PI * n / size));
const bins = Float64Array.from({ length: 16 }, (_, k) => 2 * Math.cos(2 * Math.PI * k / size));

// The player requests 257 samples and transforms the first 256. Goertzel
// computes just the 16 unnormalised DFT powers used by its speech gate.
function speaking(samples: Float32Array, start: number, input: Float32Array) {
  let previous = 0;
  for (let j = 0; j < size; j++) {
    previous = (samples[start + j] ?? 0) - 0.97 * previous;
    input[j] = previous * hamming[j];
  }
  for (const c of bins) {
    let a = 0, b = 0;
    for (let j = 0; j < size; j++) {
      const next = c * a - b + input[j];
      b = a;
      a = next;
    }
    if (a * a + b * b - c * a * b > 0.33) return true;
  }
  return false;
}

function advance(weight: number, active: boolean, delta: number) {
  return Math.max(0, Math.min(1, weight + (active ? delta : -delta) / 0.2));
}

export function mouthTrack(samples: Float32Array, hz: number) {
  const track = new Float32Array(Math.ceil(samples.length * rate / hz));
  const input = new Float32Array(size);
  let weight = 0;
  for (let i = 1; i < track.length; i++) {
    const start = Math.round(i * hz / rate) - (size + 1);
    track[i] = weight = advance(weight, speaking(samples, start, input), 1 / rate);
  }
  return track;
}

function at(track: Float32Array, time: number) {
  const cursor = Math.max(0, time * rate);
  const index = Math.floor(cursor);
  const value = track[index] ?? 0;
  return value + (cursor - index) * ((track[index + 1] ?? value) - value);
}

export type SpeechTick = { time: number; weight: number; active: boolean };

// Reconstruct the input to the mouth mixer on a seek, including its release
// direction when the envelope has already reached zero or one.
export function speechTicks(track: Float32Array, offset: number) {
  const end = offset * rate;
  const ticks: SpeechTick[] = [];
  for (let i = Math.ceil(end) - 30; i <= Math.ceil(end); ++i) {
    const time = Math.min(offset, i / rate);
    const weight = at(track, time);
    const active = weight === 1 || weight > (track[i - 1] ?? 0);
    ticks.push({ time, weight, active });
  }
  return ticks;
}

export type Voice = { track: Float32Array; samples: Float32Array; hz: number };

// Ticks are newest first, in script seconds. Before the earliest available
// tick we only have the regular playback envelope. Never sample another cue.
export function recordedMouth(
  voice: Voice, offset: number, now: number, ticks: readonly number[], history?: SpeechTick[], duration = Infinity
) {
  const { track, samples, hz } = voice;
  const stop = Math.min(duration, samples.length / hz);
  if (!track.length || offset <= 0 || offset >= stop + 0.2) return 0;
  const start = now - offset;
  const first = ticks.length ? Math.max(0, ticks[ticks.length - 1] - start) : offset;
  // The last PCM tick can fall just before the actual cue boundary. Hold
  // its value until StopTalk, then release the remaining weight at 5/s.
  const end = Math.min(first, stop);
  const seed = Math.min(end, (track.length - 1) / rate);
  let weight = at(track, seed);
  if (history) {
    history.push(...speechTicks(track, seed));
    if (seed < end) history.push({ ...history[history.length - 1], time: end });
  }
  if (first > end) {
    weight = advance(weight, false, first - end);
    history?.push({ time: first, weight, active: false });
  }
  if (!ticks.length) return weight;
  const input = new Float32Array(size);
  let previous = first;
  for (let i = ticks.length - 2; i >= -1; --i) {
    const t = i < 0 ? offset : ticks[i] - start;
    if (t <= previous) continue;
    const active = t < stop && speaking(samples, Math.round(t * hz) - (size + 1), input);
    weight = advance(weight, active, t - previous);
    history?.push({ time: t, weight, active });
    previous = t;
  }
  return weight;
}

export function decodedVoice(audio: AudioBuffer): Voice {
  const samples = audio.getChannelData(0);
  return { samples, hz: audio.sampleRate, track: mouthTrack(samples, audio.sampleRate) };
}

export function voices(prepared?: ReadonlyMap<string, Voice>) {
  // Keep only recent decoded PCM. Five speakers may be active together.
  const cache = new Map<string, Voice | null>();
  const controller = new AbortController();
  const decoding = new Set<string>();
  let decoder: OfflineAudioContext | undefined;
  async function load(url: string) {
    const response = bankVoice(url) ? await voiceBlob(url) : await fetch(url, { signal: controller.signal });
    if (controller.signal.aborted || ('ok' in response && !response.ok)) return;
    const bytes = await response.arrayBuffer();
    decoder ??= new OfflineAudioContext(1, 1, mixerHz);
    const audio = await decoder.decodeAudioData(bytes);
    if (controller.signal.aborted) return;
    cache.set(url, decodedVoice(audio));
  }
  return {
    sample(url: string, time: number, now?: number, ticks?: readonly number[], history?: SpeechTick[], duration?: number) {
      const voice = (prepared ?? cache).get(url);
      if (prepared && !voice) return 0;
      if (voice === undefined) {
        if (cache.size >= 12) {
          const oldest = Array.from(cache.keys()).find((key) => !decoding.has(key));
          if (oldest) cache.delete(oldest);
        }
        cache.set(url, null);
        // Audio playback stays independent on browsers lacking a FLAC decoder.
        decoding.add(url);
        void load(url)
          .catch(() => {})
          .finally(() => decoding.delete(url));
      }
      if (!voice) return 0;
      if (!prepared) {
        cache.delete(url);
        cache.set(url, voice);
      }
      if (now !== undefined) return recordedMouth(voice, time, now, ticks ?? [], history, duration);
      if (history) history.push(...speechTicks(voice.track, time));
      return at(voice.track, time);
    },
    pending(url: string) {
      return decoding.has(url);
    },
    dispose() {
      controller.abort();
      cache.clear();
    },
  };
}
