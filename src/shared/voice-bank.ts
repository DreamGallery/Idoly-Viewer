import { resourceJson } from './resource-snapshot';
import { type Codebooks, wrapVorbis } from './vorbis';

type Cue = {
  url: string;
  total: number;
  start: number;
  end: number;
  skip: number;
  size: number;
  prefix: Uint8Array;
  blocks: number[];
};
export type VoiceRange = { bank: string; total: number; start: number; end: number; cues: Cue[] };
const maxCue = 16 * 1024 * 1024;

// Bounded raw LZ4 blocks (no frame header). The final literal run and an
// overlapping match both matter for short clips. Reject truncated input
// before reading or extending a block supplied by an untrusted index.
export function unpackLz4(source: Uint8Array, size: number) {
  if (!Number.isSafeInteger(size) || size <= 0 || size > maxCue) throw Error('Invalid audio block');
  const output = new Uint8Array(size);
  let read = 0,
    written = 0;
  function length(n: number) {
    if (n < 15) return n;
    for (;;) {
      if (read >= source.length) throw Error('Truncated LZ4 length');
      const more = source[read++];
      n += more;
      if (more !== 255) return n;
    }
  }
  while (read < source.length) {
    const token = source[read++];
    const literal = length(token >>> 4);
    if (written + literal > size || read + literal > source.length) throw Error('Invalid LZ4 literal');
    output.set(source.subarray(read, read + literal), written);
    written += literal;
    read += literal;
    if (read === source.length) break;
    if (read + 2 > source.length) throw Error('Truncated LZ4 block');
    const distance = source[read++] | (source[read++] << 8);
    const stop = written + 4 + length(token & 15);
    if (!distance || distance > written || stop > size) throw Error('Invalid LZ4 offset');
    while (written < stop) {
      output[written] = output[written - distance];
      written++;
    }
  }
  if (written !== size) throw Error('Incomplete LZ4 block');
  return output;
}

function parseCue(url: string) {
  const [bank, info, extra] = url.split('#ip1.');
  if (
    extra !== undefined ||
    !info ||
    info.length > 16384 ||
    !/^(?:https:\/\/[a-z0-9.-]+(?::\d+)?(?:\/[\w-]+)*)?\/media\/[a-f0-9]{64}\/voice(?:-large)?\.bin$/i.test(
      bank
    )
  )
    throw Error('Invalid bank reference');
  const [total, start, skip, size, patch, ...blocks] = JSON.parse(atob(info));
  if (
    ![total, start, skip, size, ...blocks].every((v) => Number.isSafeInteger(v) && v >= 0) ||
    total > 1024 * 1024 * 1024 ||
    !size ||
    size > maxCue ||
    typeof patch !== 'string' ||
    !/^(?:[a-f0-9]{2}){0,256}$/.test(patch) ||
    !blocks.length ||
    blocks.length % 3 ||
    skip >= blocks[0]
  )
    throw Error('Invalid voice metadata');
  let end = start,
    decoded = 0;
  for (let i = 0; i < blocks.length; i += 3) {
    const length = blocks[i],
      packed = blocks[i + 1],
      mode = blocks[i + 2];
    if (!length || !packed || ![0, 2, 3].includes(mode) || (!mode && length !== packed))
      throw Error('Unexpected voice block');
    end += packed;
    decoded += length;
  }
  if (
    end > total ||
    end - start > maxCue ||
    decoded > maxCue ||
    skip + size > decoded ||
    patch.length > 2 * (end - start)
  )
    throw Error('Invalid voice range');
  const prefix = Uint8Array.from(patch.match(/../g) ?? [], (s: string) => parseInt(s, 16));
  const cue: Cue = { url, total, start, end, skip, size, prefix, blocks };
  return { bank, cue };
}

// Adjacent slices from the same bank share a GET. A gap is never fetched
// just because another chapter's clip happens to sit in between.
export function planVoiceRanges(urls: Iterable<string>) {
  const byBank = new Map<string, Cue[]>();
  for (const url of new Set(urls)) {
    const { bank, cue } = parseCue(url);
    const entries = byBank.get(bank) ?? [];
    entries.push(cue);
    byBank.set(bank, entries);
  }
  const ranges: VoiceRange[] = [];
  for (const [bank, cues] of byBank) {
    let last: VoiceRange | undefined;
    for (const cue of cues.sort((a, b) => a.start - b.start)) {
      if (last && last.total !== cue.total) throw Error('Inconsistent bank');
      if (!last || last.end < cue.start || cue.end - last.start > maxCue) {
        last = { bank, total: cue.total, start: cue.start, end: cue.end, cues: [cue] };
        ranges.push(last);
      } else {
        last.cues.push(cue);
        last.end = Math.max(last.end, cue.end);
      }
    }
  }
  return ranges;
}

export function extractSample(cue: Cue, bytes: Uint8Array, start: number) {
  let index = cue.start - start;
  if (index < 0 || cue.end - start > bytes.length) throw Error('Incomplete bank');
  const sample = new Uint8Array(cue.size);
  let skip = cue.skip,
    written = 0;
  for (let i = 0; i < cue.blocks.length; i += 3) {
    const length = cue.blocks[i],
      packed = cue.blocks[i + 1],
      mode = cue.blocks[i + 2];
    const prefix = cue.prefix.subarray(index - (cue.start - start), index - (cue.start - start) + packed);
    let block = bytes.subarray(index, index + packed);
    if (prefix.length) {
      block = new Uint8Array(block);
      block.set(prefix);
    }
    index += packed;
    const raw = mode === 0 ? block : unpackLz4(block, length);
    const piece = raw.subarray(skip, skip + cue.size - written);
    sample.set(piece, written);
    written += piece.length;
    skip = 0;
  }
  if (written !== cue.size) throw Error('Incomplete sample');
  return sample;
}

let codebooks: Promise<Codebooks> | undefined;
function getCodebooks() {
  codebooks ??= resourceJson<Codebooks>('/data/voice-codecs.json').catch((e) => {
    codebooks = undefined;
    throw e;
  });
  return codebooks;
}
export async function loadRange(range: VoiceRange, signal?: AbortSignal) {
  const [bytes, setups] = await Promise.all([readRange(range, signal), getCodebooks()]);
  signal?.throwIfAborted();
  return range.cues.map((cue) => ({
    url: cue.url,
    vorbis: wrapVorbis(extractSample(cue, bytes, range.start), setups),
  }));
}

export async function readRange(range: VoiceRange, signal?: AbortSignal) {
  const { start, end, total, bank } = range;
  const response = await fetch(bank, { signal, headers: { Range: 'bytes=' + start + '-' + (end - 1) } });
  const partial = response.status === 206;
  if (!partial && response.status !== 200) throw Error('Voice bank unavailable');
  // Some CDNs deliver the whole object on the first cache miss.
  const expected = partial ? end - start : total;
  const span = response.headers.get('Content-Range');
  if (
    expected > maxCue ||
    (span && (!partial || span !== 'bytes ' + start + '-' + (end - 1) + '/' + total)) ||
    (response.headers.has('Content-Length') && Number(response.headers.get('Content-Length')) !== expected)
  ) {
    await response.body?.cancel();
    throw Error('Inconsistent bank response');
  }
  const bytes = new Uint8Array(await response.arrayBuffer());
  if (bytes.length !== expected) throw Error('Truncated voice bank');
  signal?.throwIfAborted();
  return partial ? bytes : bytes.subarray(start, end);
}
