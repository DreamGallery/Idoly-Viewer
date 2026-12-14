#!/bin/sh
set -eu
image=${1:?Usage: check_updater_image.sh IMAGE [PLATFORM]}
platform=${2:-linux/amd64}
docker run --rm --network none --read-only -i --platform "$platform" --entrypoint python "$image" - <<'CHECK'
import importlib, json, pathlib, subprocess
subprocess.run(['python','-m','pip','check'],check=True)
for name in ['requests','UnityPy','PIL','Crypto.Cipher.AES','google.protobuf','boto3','index.runtime','index.publish','index.game_archive','index.master_source','index.music_index','index.textures','index.replay_pipeline','index.replay_kit','index.replay_story_assets','index.replay_mv_catalog','index.voice_snapshot']:
    importlib.import_module(name)
importlib.import_module('fmod_toolkit')
subprocess.run(['flac','--version'],check=True)
encoders=subprocess.run(['ffmpeg','-hide_banner','-encoders'],check=True,text=True,stdout=subprocess.PIPE).stdout
assert all(tag in encoders for tag in ('libvorbis', 'libx264', ' aac ')), 'Missing concert or Vorbis support'
from index.voice_vorbis import PROFILES, make_templates
assert set(make_templates('ffmpeg')) == set(PROFILES), 'Unexpected Vorbis setup'
subprocess.run(['ffprobe','-version'],check=True,stdout=subprocess.DEVNULL)
assert pathlib.Path('/app/scripts/build-idoly-data.py').is_file()
for name in ('image-assets.json', 'character-portraits.json'):
    assert json.loads((pathlib.Path('/app/deploy/docker')/name).read_text()), 'Missing deployment resource map: '+name
tables = importlib.import_module('index.master_source').TABLES
assert {'PhotoAllInOne','HomeTalk','Stage','Hair','Costume'} <= set(tables), 'Missing MasterDB table'
from PIL import Image
with Image.open('/app/public/images/photos/photo_frame_5.png') as frame:
    frame.verify()
assert not list(pathlib.Path('/app').glob('.env*')), 'Unexpected environment file in image'
assert not pathlib.Path('/app/data').exists(), 'Downloaded assets must not be bundled'
assert not list(pathlib.Path('/app').rglob('config.ini')), 'Unexpected private toolkit config'
assert not pathlib.Path('/app/.local').exists(), 'Unexpected local cache'
assert not pathlib.Path('/app/.agent-local').exists(), 'Unexpected agent-local records'
for module in ('index.voice_migration', 'index.voice_encoding', 'index.legacy_voice_report'):
    assert importlib.util.find_spec(module) is None, 'Retired per-line processing found in image'
for name in ('.git', 'runtime', 'unity', 'replay-inputs', 'public/data', 'public/catalog'):
    assert not (pathlib.Path('/app')/name).exists(), 'Unexpected runtime content: '+name
assert not list(pathlib.Path('/app').rglob('*.bank')), 'Voice data included in image'
help_text=subprocess.run(['python','-m','index.runtime','--help'],check=True,text=True,stdout=subprocess.PIPE).stdout
assert '--prepare-only' in help_text and '--once' in help_text, 'Missing local preflight or single update'
print('Updater image checks passed: dependencies, WebGL conversion, Vorbis profiles, entrypoint, runtime exclusions')
CHECK
