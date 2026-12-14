import { useEffect, useRef, useState } from 'react';
import { soundGain, soundPosition, type Sound, type Timeline } from './timeline';

export type EpisodeAudio = {
  context: AudioContext;
  buffers: ReadonlyMap<string, AudioBuffer>;
};

// The backing store stays alive until the episode closes. Preloading a remote
// video element alone only buffers the first few seconds on mobile browsers.
export async function prepareVideo(url: string, signal: AbortSignal) {
  const response = await fetch(url, { signal });
  if (!response.ok) throw Error('Movie unavailable');
  const bytes = await response.blob();
  signal.throwIfAborted();
  const video = document.createElement('video');
  const source = URL.createObjectURL(bytes);
  video.preload = 'auto';
  video.playsInline = true;
  video.disablePictureInPicture = true;
  video.muted = true;
  signal.addEventListener(
    'abort',
    () => {
      video.pause();
      video.removeAttribute('src');
      video.load();
      URL.revokeObjectURL(source);
    },
    { once: true }
  );
  await new Promise<void>((resolve, reject) => {
    function finish(error?: Error) {
      signal.removeEventListener('abort', cancel);
      video.onloadeddata = video.onerror = null;
      if (error) reject(error);
      else resolve();
    }
    function cancel() {
      finish(signal.reason);
    }
    signal.addEventListener('abort', cancel, { once: true });
    video.onloadeddata = () => finish();
    video.onerror = () => finish(Error('Movie decoding failed'));
    video.src = source;
  });
  return video;
}

type Channel = {
  node: AudioBufferSourceNode;
  gain: GainNode;
  origin: number;
  offset: number;
  rate: number;
};
function stop(channel: Channel) {
  channel.node.stop();
  channel.node.disconnect();
  channel.gain.disconnect();
}

// Decode once on the loading screen. Seeks and branch changes only create
// lightweight source nodes over the same buffers, including overlapping cues.
export function useVoices(
  audio: EpisodeAudio,
  path: Timeline,
  time: number,
  running: boolean,
  speed: number,
  volume: number
) {
  const channels = useRef(new Map<Sound, Channel>());
  const [failed, fail] = useState(false);
  const { context, buffers } = audio;
  useEffect(() => {
    const active = channels.current;
    return () => {
      for (const channel of active.values()) stop(channel);
      active.clear();
    };
  }, [context, path]);
  useEffect(() => {
    if (!running || !volume || context.state === 'closed') return;
    if (context.state !== 'running')
      void context.resume().then(
        () => fail(false),
        () => fail(true)
      );
  }, [context, running, volume]);
  useEffect(() => {
    const active = channels.current;
    const now = context.currentTime;
    const audible = (s: Sound) => running && volume > 0 && time >= s.start && time < s.end;
    for (const [cue, channel] of active)
      if (!audible(cue)) {
        stop(channel);
        active.delete(cue);
      }
    for (const cue of path.sounds) {
      if (!audible(cue)) continue;
      const buffer = buffers.get(cue.url);
      if (!buffer) continue;
      const offset = soundPosition(cue, time);
      if (!cue.loop && offset >= buffer.duration) continue;
      const rate = Math.min(16, Math.max(0.25, speed * (cue.rate ?? 1)));
      let channel = active.get(cue);
      if (
        channel &&
        (channel.rate !== rate ||
          Math.abs(channel.offset + (now - channel.origin) * rate - offset) >
            (cue.synchronized ? 0.07 : 0.18))
      ) {
        stop(channel);
        channel = undefined;
      }
      if (!channel) {
        const node = context.createBufferSource(),
          gain = context.createGain();
        node.buffer = buffer;
        node.loop = !!cue.loop;
        node.playbackRate.value = rate;
        node.connect(gain).connect(context.destination);
        channel = { node, gain, origin: now, rate, offset };
        active.set(cue, channel);
        gain.gain.value = volume * soundGain(cue, time);
        node.start(now, Math.max(0, offset % buffer.duration));
      } else {
        channel.gain.gain.setTargetAtTime(volume * soundGain(cue, time), now, 0.005);
      }
    }
  }, [context, buffers, path, time, running, speed, volume]);
  return failed;
}
