import type { EpisodeAudio } from '../replay/episode-media';

// AudioBufferSourceNodes are single-use. Keep a sample clock across pauses
// so the mouth and pose continue at the same offset without another decode.
export function linePlayback(audio: EpisodeAudio, url: string) {
  const { context, buffers } = audio;
  const buffer = buffers.get(url);
  let node: AudioBufferSourceNode | undefined;
  let offset = 0;
  let start = 0;
  const position = () => offset + (node ? Math.max(0, context.currentTime - start) : 0);
  function pause() {
    if (!node) return;
    offset = position();
    node.onended = null;
    node.stop();
    node.disconnect();
    node = undefined;
  }
  function play(onEnd: () => void) {
    if (!buffer || node) return;
    const next = context.createBufferSource();
    next.buffer = buffer;
    next.connect(context.destination);
    next.onended = () => {
      if (node !== next) return;
      pause();
      onEnd();
    };
    start = context.currentTime;
    node = next;
    next.start(start, offset);
  }
  return {
    position,
    pause,
    play,
    rewind() {
      pause();
      offset = 0;
    },
  };
}
