from io import BytesIO
from pathlib import Path
from struct import pack, pack_into, unpack_from
from unittest import TestCase
from unittest.mock import patch
from zlib import crc32

from lz4.block import compress

from index import voice_bank as bank
from index import voice_vorbis as codec


def bundle():
    blocks = [b'abcd', b'efgh' * 20, b'ijkl', b'mnop']
    table = bytes(16) + pack('>I', len(blocks))
    payload = bytearray()
    for i, block in enumerate(blocks):
        data = compress(block, store_size=False) if i == 1 else block
        table += pack('>IIH', len(block), len(data), 3 if i == 1 else 0)
        payload.extend(data)
    table += pack('>IQQI', 1, 0, sum(map(len, blocks)), 0) + b'sample.resS\0'
    raw = bytearray(b'UnityFS\0' + pack('>I', 7) + b'game\0engine\0')
    index = len(raw)
    raw.extend(pack('>QIII', 0, len(table), len(table), 512))
    raw.extend(bytes(-len(raw) % 16) + table)
    raw.extend(bytes(-len(raw) % 16) + payload)
    pack_into('>Q', raw, index, len(raw))
    return raw, b''.join(blocks)


def sample(key, length, packets):
    payload = b''.join(pack('<H', len(p)) + p for p in packets) + bytes(2)
    header = pack('<4s6I', b'FSB5', 1, 1, 16, 0, len(payload), 15)
    return header.ljust(60, b'\0') + pack('<QII', length << 34 | 8 << 1 | 1, 11 << 25 | 8, key) + payload


class VoiceBankTest(TestCase):
    def test_only_required_blocks_are_read(self):
        raw, plain = bundle()
        blocks, files = bank.layout(raw)
        self.assertEqual(files['sample.resS'], (0, len(plain)))
        start = blocks[0][2]
        prefix = raw[start:start + 9]
        raw[start:start + 9] = bytes(9)
        meta = {'blocks': blocks, 'clips': {'line': (6, 80)}, 'prefix': prefix.hex()}
        stream = BytesIO(raw)
        self.assertEqual(bank.extract(stream, meta, 'line'), plain[6:86])
        self.assertEqual(stream.tell(), blocks[-1][2])
        with self.assertRaises(ValueError):
            bank.extract(BytesIO(raw[:-7]), meta, 'line')
        with self.assertRaises(ValueError):
            bank.layout(raw[:-1])

    def test_preserves_packets_and_exact_end_trim(self):
        setup = b'\x05vorbis' + bytes(510)
        key = crc32(setup)
        packets = [b'\x00' + bytes([i]) for i in range(89)]
        frames = 128 * (len(packets) - 1) - 7
        with patch.dict(codec.PROFILES, {key: (44100, 1)}):
            raw = sample(key, frames, packets)
            ogg = codec.remux(raw, {key: setup}.__getitem__)
            self.assertEqual(list(codec.iter_packets(ogg))[2:], [setup, *packets])
            last = ogg.rindex(b'OggS')
            self.assertEqual(unpack_from('<BQ', ogg, last + 5), (4, frames))
            with self.assertRaises(ValueError):
                codec.remux(sample(key, frames + 8, packets), lambda _: setup)
            with self.assertRaises(ValueError):
                codec.remux(raw, lambda _: b'invalid')

    def test_rejects_unsupported_banks_and_identifiers(self):
        with self.assertRaises(ValueError):
            codec.read_bank(sample(0xdeadbeef, 12, [b'\0'] * 5))
        with self.assertRaises(ValueError):
            bank.segment(Path('.'), 'a' * 32, '../audio')
        with self.assertRaises(ValueError):
            bank.segment(Path('.'), '../bundle', 'sud_vo_test')

