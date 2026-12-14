"""Collect local music, crowd audio and the monitor texture for a LIVE stage."""
import argparse
import json
from pathlib import Path
import re
import shutil
import subprocess

from .audio import encode_flac
from .media import select_voice_clips
from .replay_motion import bundle
from .replay_mv_timeline import Timeline, audio, ref
from .textures import select_texture


def movie_duration(path, ffmpeg):
    probe = subprocess.run([ffmpeg, '-nostdin', '-hide_banner', '-protocol_whitelist', 'file', '-f', 'mov', '-i', str(path),
                            '-t', '0.01', '-f', 'null', '-'], capture_output=True, check=True, timeout=60)
    streams = probe.stderr.decode('utf-8', 'replace')
    stamp = re.search(r'Duration: (\d+):(\d+):([\d.]+)', streams)
    if not stamp or 'Video: h264' not in streams or 'Audio: aac' not in streams:
        raise ValueError('Unsupported original MV: ' + path.name)
    return round(int(stamp[1]) * 3600 + int(stamp[2]) * 60 + float(stamp[3]), 3)


def jacket(source, name, target):
    texture = select_texture(bundle(source / name), name)
    picture = texture.image
    picture.thumbnail((1000, 1000))
    picture.save(target, 'WEBP', quality=94)


def sound(source, name, output):
    if not re.fullmatch('sud_(music_short|se_live)_[a-zA-Z0-9_-]+', name):
        raise ValueError('Unexpected LIVE sound name: ' + name)
    clips = [obj.read() for obj in bundle(source / name).objects if obj.type.name == 'AudioClip']
    clip = select_voice_clips(clips, {name})[name]
    pcm, = clip.samples.values()
    encode_flac(pcm, output)



def volume_envelope(track):
    """Unity's unweighted Hermite tangents, expressed on the FFmpeg audio clock."""
    keys = next((row['curve']['m_Curve'] for row in track['curves'] if row['attribute'] == 'volume'), [])
    if not keys:
        return str(track['properties']['volume'])
    tail = str(keys[-1]['value'])
    for left, right in reversed(list(zip(keys, keys[1:]))):
        a, b = left['value'], right['value']
        out, incoming = left['outSlope'], right['inSlope']
        dt = right['time'] - left['time']
        if dt <= 0:
            raise ValueError('Non-increasing live audio key times')
        if isinstance(out, str) or isinstance(incoming, str):
            segment = str(a)
        else:
            u = f"((t-{left['time']})/{dt})"
            c = 3 * (b - a) - dt * (2 * out + incoming)
            d = 2 * (a - b) + dt * (out + incoming)
            segment = f'({a}+{u}*({out * dt}+{u}*({c}+{u}*{d})))'
        tail = f"if(lt(t,{right['time']}),{segment},{tail})"
    return f"if(lt(t,{keys[0]['time']}),{keys[0]['value']},{tail})"


def illustration_movie(timeline, cues, directory, work, ffmpeg):
    """The April Fool performance uses an unanimated image plane in front of the camera."""
    material, = [obj.read_typetree() for obj in timeline.shared.objects.values()
                 if obj.type.name == 'Material' and obj.read_typetree()['m_Name'] == 'eff_ps_live_mat_aprilfool']
    texture = dict(material['m_SavedProperties']['m_TexEnvs'])['_BaseMap']['m_Texture']
    image = timeline.shared.objects[ref(texture)].read()
    if image.m_Name != 'eff_ps_live_tex_aprilfool':
        raise ValueError('Missing April Fool illustration')
    picture = work / 'illustration.png'
    image.image.save(picture)
    command = [ffmpeg, '-nostdin', '-loglevel', 'error', '-y', '-loop', '1', '-framerate', '15', '-i', str(picture)]
    filters, labels = [], []
    for track in cues['tracks']:
        gain = volume_envelope(track)
        for clip in track['clips']:
            name = clip['name']
            if not re.fullmatch('sud_(music_short|se_live)_[a-zA-Z0-9_-]+', name) or clip['speed'] != 1:
                raise ValueError('Unexpected illustration sound')
            command.extend(['-i', str(directory / (name + '.flac'))])
            index = len(labels) + 1
            labels.append(f'[mix{index}]')
            delay = round(48000 * clip['start'])
            filters.append(f"[{index}:a]aresample=48000,atrim=start={clip['clipIn']}:duration={clip['duration']},"
                           f"asetpts=PTS-STARTPTS,adelay={delay}S:all=1,asetnsamples=n=96:p=0,"
                           f"volume='{gain}*{clip['properties']['volume']}':eval=frame{labels[-1]}")
    filters.append(''.join(labels) + f'amix=inputs={len(labels)}:normalize=0:duration=longest[a]')
    # The source texture covers the full 12 by 6.75 metre plane at UV scale 1.
    target = work / 'illustration.mp4'
    subprocess.run([*command, '-filter_complex', ';'.join(filters), '-map', '0:v', '-map', '[a]',
                    '-vf', 'scale=1920:1080,setsar=1', '-t', str(cues['duration']), '-pix_fmt', 'yuv420p',
                    '-c:v', 'libx264', '-tune', 'stillimage', '-preset', 'veryfast', '-threads', '2',
                    '-crf', '16', '-g', '75', '-c:a', 'aac', '-b:a', '256k', '-movflags', '+faststart',
                    str(target)], check=True, timeout=240)
    if abs(movie_duration(target, ffmpeg) - cues['duration']) > .05:
        raise ValueError('Illustration clock mismatch')
    target.replace(directory / 'movie.mp4')


def audio_sources(source, dependencies):
    """Resolve source names by AudioClip reference, never by timeline label."""
    pointers = {}
    for name in dependencies:
        if not name.startswith(('sud_music_short_', 'sud_se_live_')):
            continue
        if not re.fullmatch('[a-zA-Z0-9_-]+', name):
            raise ValueError('Invalid LIVE sound asset')
        for obj in bundle(source / name).objects:
            if obj.type.name == 'AudioClip':
                if obj.path_id in pointers:
                    raise ValueError('Ambiguous LIVE sound asset: ' + name)
                pointers[obj.path_id] = name
    return pointers


def screen(source, song, timeline):
    from UnityPy.helpers.ResourceReader import get_resource_data

    # This is the silent texture displayed by the stage's monitor camera.
    (key, clip, _), = [row for row in timeline.clips('Monitor')
                       if timeline.shared.kind(row[0]) == 'SolisVideoPlayerTrack']
    player = timeline.scene.objects[timeline.bindings[key]].read_typetree()
    if clip['m_Start'] or clip['m_ClipIn'] or clip['m_TimeScale'] != 1 or player['m_PlaybackSpeed'] != 1:
        raise ValueError('Unsupported monitor clock: ' + song)
    path = source / ('eff_cav_mov_' + song)
    video, = [obj for obj in bundle(path).objects if obj.type.name == 'VideoClip'
              and obj.path_id == ref(player['m_VideoClip'])]
    info = video.read_typetree()
    if info['m_Name'] != path.name or info['m_AudioChannelCount'] or info['m_HasSplitAlpha']:
        raise ValueError('Unexpected monitor clip: ' + song)
    resource = info['m_ExternalResources']
    data = get_resource_data(resource['m_Source'], video.assets_file, resource['m_Offset'], resource['m_Size'])
    if len(data) != resource['m_Size'] or data[4:8] != b'ftyp':
        raise ValueError('Invalid monitor MP4: ' + song)
    return data


def cached_music(cache, asset, filename):
    digest = json.loads((cache / 'plan.json').read_text())['assets'][asset]['md5']
    if not re.fullmatch('[0-9a-f]{32}', digest):
        raise ValueError('Invalid music cache identifier')
    path = cache / digest / filename
    with path.open('rb') as file:
        header = file.read(12)
    if not (header.startswith(b'fLaC') if filename == 'audio.flac' else header[8:12] == b'WEBP'):
        raise ValueError('Unexpected cached media: ' + asset)
    return path


def prepare(source, song, output, cache=Path('.local/music')):
    if not re.fullmatch('[a-z0-9-]+', song):
        raise ValueError('Invalid song identifier')
    timeline = Timeline(source / ('tln_live_' + song))
    tracks = audio(timeline, song)['tracks']
    names = {clip['name'] for track in tracks for clip in track['clips']}
    bgm = 'sud_music_short_' + song
    names.remove(bgm)
    music = cached_music(cache, bgm, 'audio.flac')
    cover = cached_music(cache, 'img_music_jacket_' + song, 'cover.webp')
    monitor = screen(source, song, timeline)
    output.mkdir(parents=True, exist_ok=True)
    for name in sorted(names):
        if not re.fullmatch('sud_se_live_[a-zA-Z0-9_-]+', name):
            raise ValueError('Unexpected LIVE effect name: ' + name)
        sound(source, name, output / (name + '.flac'))
    shutil.copyfile(cover, output / 'cover.webp')
    shutil.copyfile(music, output / (bgm + '.flac'))
    (output / 'screen.mp4').write_bytes(monitor)


if __name__ == '__main__':
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('source', type=Path)
    parser.add_argument('songs', nargs='+')
    parser.add_argument('--music', type=Path, default=Path('.local/music'))
    parser.add_argument('--output', type=Path, default=Path('.local/replay/mv'))
    args = parser.parse_args()
    for song_id in args.songs:
        prepare(args.source, song_id, args.output / song_id, args.music)
