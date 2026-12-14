// Loaded only on engines where <audio> cannot play Vorbis. Emit a short-lived
// WAV for the existing player so seeking and the phone timeline remain native.
import { OggVorbisDecoder } from '@wasm-audio-decoders/ogg-vorbis';

export async function decodeVorbis(bytes: Uint8Array) {
  const decoder = new OggVorbisDecoder();
  await decoder.ready;
  try {
    const { channelData, samplesDecoded, sampleRate, errors } = await decoder.decodeFile(bytes);
    const channels = channelData.length;
    if (!samplesDecoded || errors.length || channels < 1 || channels > 2) throw Error('Invalid Vorbis data');
    return { channelData, samplesDecoded, sampleRate };
  } finally {
    decoder.free();
  }
}

export async function wave(bytes: Uint8Array) {
  const { channelData, samplesDecoded, sampleRate } = await decodeVorbis(bytes);
  const channels = channelData.length;
  const dataLength = samplesDecoded * channels * 2;
  const output = new ArrayBuffer(44 + dataLength);
  const header = new DataView(output);
  function tag(offset: number, value: string) {
    new Uint8Array(output, offset, value.length).set(new TextEncoder().encode(value));
  }
  tag(0, 'RIFF');
  header.setUint32(4, dataLength + 36, true);
  tag(8, 'WAVEfmt ');
  header.setUint32(16, 16, true);
  header.setUint16(20, 1, true);
  header.setUint16(22, channels, true);
  header.setUint32(24, sampleRate, true);
  header.setUint32(28, sampleRate * channels * 2, true);
  header.setUint16(32, channels * 2, true);
  header.setUint16(34, 16, true);
  tag(36, 'data');
  header.setUint32(40, dataLength, true);
  let at = 44;
  for (let i = 0; i < samplesDecoded; i++) {
    for (const channel of channelData) {
      header.setInt16(at, Math.max(-32768, Math.min(32767, Math.round(channel[i] * 32768))), true);
      at += 2;
    }
  }
  return new Blob([output], { type: 'audio/wav' });
}
