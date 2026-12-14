// Preserve the game's compressed Vorbis packets. Only the FSB wrapper is
// exchanged for Ogg pages. See index/voice_vorbis.py for the reference muxer.
export type Codebooks = Record<string, string>;

function table(reversed: boolean) {
  return Uint32Array.from({ length: 256 }, (_, index) => {
    let value = reversed ? index : index << 24;
    for (let i = 0; i < 8; i++) {
      value = reversed
        ? (value >>> 1) ^ (value & 1 ? 0xedb88320 : 0)
        : (value << 1) ^ (value & 0x80000000 ? 0x04c11db7 : 0);
    }
    return value;
  });
}
const check = table(true);
const ogg = table(false);
const text = new TextEncoder();
const comment = text.encode('\x03vorbis\x09\0\0\0libvorbis\0\0\0\0\x01');
const profiles: Record<string, [number, number]> = {
  '84199294': [44100, 1],
  '910d8ea5': [48000, 1],
  '30efa143': [48000, 2],
};
function crc32(data: Uint8Array) {
  let crc = -1;
  for (const x of data) crc = (crc >>> 8) ^ check[(crc ^ x) & 255];
  return ~crc >>> 0;
}

// The codebooks are shared by all clips in a release. Verify each distinct
// setup once, avoiding repeated base64 work on a long chapter.
const verified = new Map<number, { encoded: string; book: Uint8Array }>();
function codebook(setup: number, encoded: string) {
  const cached = verified.get(setup);
  if (cached?.encoded === encoded) return cached.book;
  const book = Uint8Array.from(atob(encoded), (c) => c.charCodeAt(0));
  if (crc32(book) !== setup) throw Error('Invalid Vorbis setup');
  verified.set(setup, { encoded, book });
  return book;
}

export function wrapVorbis(sample: Uint8Array, setups: Codebooks) {
  const raw = new DataView(sample.buffer, sample.byteOffset, sample.byteLength);
  const word = (at: number) => raw.getUint32(at, true);
  if (sample.length < 68 || word(0) !== 0x35425346 || word(4) !== 1 || word(8) !== 1 || word(24) !== 15)
    throw Error('Unsupported game audio');
  const headerEnd = 60 + word(12);
  const payload = headerEnd + word(16);
  const stop = payload + word(20);
  if (stop > sample.length || word(60) >>> 7 || word(64) & 3) throw Error('Invalid voice extent');
  const length = word(64) >>> 2;
  let more = word(60) & 1;
  let setup = 0;
  let pos = 68;
  while (more) {
    if (pos + 4 > headerEnd) throw Error('Truncated sample header');
    const code = word(pos);
    const bytes = (code >>> 1) & 0xffffff;
    pos += 4;
    more = code & 1;
    if (pos + bytes > headerEnd) throw Error('Invalid voice setup');
    if (code >>> 25 === 11 && bytes >= 4) setup = word(pos);
    pos += bytes;
  }
  const id = setup.toString(16).padStart(8, '0');
  const profile = profiles[id];
  const hz = [44100, 48000][((word(60) >>> 1) & 15) - 8];
  const channels = 1 + ((word(60) >>> 5) & 3);
  if (!profile || profile[0] !== hz || profile[1] !== channels || !setups[id] || setups[id].length > 16384)
    throw Error('Invalid voice format');
  const book = codebook(setup, setups[id]);
  const ident = new Uint8Array(30);
  ident.set(text.encode('\x01vorbis'));
  ident[11] = channels;
  new DataView(ident.buffer).setUint32(12, hz, true);
  ident.set([0xb8, 1], 28);

  pos = payload;
  const packets: Uint8Array[] = [];
  while (pos + 2 <= stop) {
    const n = raw.getUint16(pos, true);
    pos += 2;
    if (n === 0) break;
    if (n > 254 || pos + n > stop || sample[pos] & 1 || packets.length >= 100000)
      throw Error('Unsupported Vorbis packet');
    packets.push(sample.subarray(pos, pos + n));
    pos += n;
  }
  if (packets.length < 4) throw Error('Incomplete voice');
  // The FSB lengths take two bytes per packet. With Ogg lacing at one byte
  // per packet and at most one header per 40 packets the same budget fits.
  const output = new Uint8Array(sample.length + book.length + 512);
  const data = new DataView(output.buffer);
  const serial = crc32(sample);
  let sequence = 0,
    offset = 0;
  function page(chunks: Uint8Array[], flags: number, frames: number) {
    const start = offset;
    data.setUint32(start, 0x5367674f, true);
    output[start + 5] = flags;
    data.setUint32(start + 6, frames, true);
    data.setUint32(start + 14, serial, true);
    data.setUint32(start + 18, sequence++, true);
    offset += 27;
    for (const p of chunks) {
      let remaining = p.length;
      while (remaining >= 255) {
        output[offset++] = 255;
        remaining -= 255;
      }
      output[offset++] = remaining;
    }
    output[start + 26] = offset - start - 27;
    for (const p of chunks) {
      output.set(p, offset);
      offset += p.length;
    }
    let crc = 0;
    for (let j = start; j < offset; j++) crc = (crc << 8) ^ ogg[(crc >>> 24) ^ output[j]];
    data.setUint32(start + 22, crc, true);
  }
  page([ident], 2, 0);
  page([comment, book], 0, 0);
  let position = 0,
    previous = 0,
    from = 0;
  for (let i = 0; i < packets.length; i++) {
    const block = packets[i][0] & 2 ? 2048 : 256;
    const advance = previous ? (previous + block) / 4 : 0;
    position += advance;
    previous = block;
    const last = i === packets.length - 1;
    if (last && !(length > 0 && length <= position && position - length <= advance))
      throw Error('Unexpected Vorbis end trim');
    if (i === 1 || last || (i - from === 39 && i + 2 < packets.length)) {
      page(packets.slice(from, i + 1), last ? 4 : 0, last ? length : position);
      from = i + 1;
    }
  }
  return output.slice(0, offset);
}
