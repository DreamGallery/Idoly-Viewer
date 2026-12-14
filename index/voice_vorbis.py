"""Remux a single Unity Vorbis sample without changing its compressed audio packets.

The three supported libvorbis setups use the same short/long block modes.
Generate the setup headers once with FFmpeg and match by FMOD's CRC.
"""
from pathlib import Path
from struct import pack, unpack_from, pack_into
import subprocess
import zlib

PROFILES = {
    0x84199294: (44100, 1),
    0x910d8ea5: (48000, 1),
    0x30efa143: (48000, 2),
}


def iter_packets(raw):
    pos, packet = 0, bytearray()
    while pos < len(raw):
        if pos+27 > len(raw) or raw[pos:pos+5] != b'OggS\0':
            raise ValueError('Missing Ogg capture pattern')
        segments = raw[pos+26]
        start = pos+27
        pos = start+segments
        for length in raw[start:pos]:
            packet.extend(raw[pos:pos+length])
            pos += length
            if length < 255:
                yield bytes(packet)
                packet.clear()
    if pos != len(raw) or packet:
        raise ValueError('Truncated Ogg stream')


def make_templates(ffmpeg, output=None):
    templates = {}
    for key, (rate, channels) in PROFILES.items():
        result = subprocess.run([str(ffmpeg), '-nostdin', '-v', 'error', '-f', 's16le',
            '-ar', str(rate), '-ac', str(channels), '-i', 'pipe:0', '-c:a', 'libvorbis',
            '-q:a', '1', '-f', 'ogg', 'pipe:1'], input=bytes(channels*rate//50),
            capture_output=True, timeout=12, check=True)
        ident, _, setup, *_ = iter_packets(result.stdout)
        if zlib.crc32(setup) != key or ident[28] != 0xb8 or setup[:7] != b'\x05vorbis':
            raise ValueError(f'Unexpected libvorbis setup for {rate} Hz and {channels} channels')
        templates[key] = setup
        if output:
            (Path(output)/f'{key:08x}.setup').write_bytes(setup)
    return templates


def read_bank(raw):
    if len(raw) < 68:
        raise ValueError("Truncated FSB5 header")
    magic, version, count, hs, ns, size, mode = unpack_from('<4s6I', raw)
    if (magic,version,count,mode) != (b'FSB5',1,1,15) or 60+hs+ns+size > len(raw):
        raise ValueError('Unsupported FSB5 stream')
    info, = unpack_from('<Q', raw, 60)
    length, channels = info >> 34, (info >> 5 & 3) + 1
    rate = {8:44100, 9:48000}.get(info >> 1 & 15)
    if info >> 7 & 0x7ffffff:
        raise ValueError('Unexpected offset')
    pos, more, key = 68, info & 1, None
    while more:
        if pos+4 > 60+hs:
            raise ValueError("Truncated FSB5 chunk")
        code, = unpack_from('<I', raw, pos)
        pos += 4
        n, more = code >> 1 & 0xffffff, code & 1
        if pos+n > 60+hs:
            raise ValueError('Unexpected FSB5 chunk')
        if code >> 25 == 11 and n >= 4:
            key, = unpack_from('<I', raw, pos)
        pos += n
    if PROFILES.get(key) != (rate,channels):
        raise ValueError('Unknown setup CRC or format')
    pos = 60+hs+ns
    stop = pos+size
    packets = []
    while pos+2 <= stop:
        n, = unpack_from('<H',raw,pos)
        pos += 2
        if n == 0:
            break
        if n > 254 or pos+n > stop or raw[pos] & 1:
            raise ValueError('Unsupported or incomplete Vorbis packet')
        packets.append(raw[pos:pos+n])
        pos += n
    if len(packets) < 4:
        raise ValueError('Unexpected packet count')
    return key, length, packets


def _entry(x):
    x <<= 24
    for _ in range(8):
        x = ((x << 1) ^ (0x04c11db7 if x & 0x80000000 else 0)) & 0xffffffff
    return x


TABLE = tuple(_entry(i) for i in range(256))


def _page(packets,flags,position,serial,sequence):
    segments = bytearray()
    for packet in packets:
        full, tail = divmod(len(packet),255)
        segments.extend(b'\xff'*full)
        segments.append(tail)
    data = bytearray(pack('<4sBBQIIIB', b'OggS',0,flags,position,serial,sequence,0,len(segments)))
    data.extend(segments)
    data.extend(b''.join(packets))
    crc = 0
    for byte in data:
        crc = ((crc << 8) & 0xffffffff) ^ TABLE[(crc >> 24) ^ byte]
    pack_into('<I',data,22,crc)
    return data


def remux(raw, read_template):
    key, length, packets = read_bank(raw)
    setup = read_template(key)
    if zlib.crc32(setup) != key:
        raise ValueError('Unexpected Vorbis header')
    rate, channels = PROFILES[key]
    ident = b'\x01vorbis'+pack('<IBIiiiBB',0,channels,rate,0,0,0,0xb8,1)
    comment = b'\x03vorbis'+pack('<I',9)+b'libvorbis'+pack('<IB',0,1)
    serial = zlib.crc32(raw)
    data = _page([ident],2,0,serial,0)+_page([comment,setup],0,0,serial,1)
    position,prev,sequence,start = 0,0,2,0
    for i,p in enumerate(packets):
        block = 2048 if p[0] & 2 else 256
        advance = (prev+block)//4 if prev else 0
        position += advance
        prev = block
        last = i+1 == len(packets)
        if last and not 0 <= position-length <= advance:
            raise ValueError('Unexpected end trim')
        # One pre-roll page makes the first granule explicit even for short sounds.
        if i == 1 or last or (i-start+1 == 40 and i+2 < len(packets)):
            data += _page(packets[start:i+1],4 if last else 0,length if last else position,serial,sequence)
            start = i+1
            sequence += 1
    return bytes(data)
