"""Export frequency-ranked Chinese ADV glyphs with Unity's bundled TextMeshPro."""
import argparse
from collections import Counter
from contextlib import contextmanager
import csv
import json
import os
from pathlib import Path
import re
import shutil
import subprocess
import tarfile
import tempfile

from PIL import Image

from .replay_editor_env import editor_environment


ROOT = Path(__file__).resolve().parents[1]
TMP_PACKAGE = 'com.unity.textmeshpro-3.0.7.tgz'
# Punctuation and kana use the site's IBM Plex Sans JP webfont.
HAN = re.compile(r'[\u3400-\u4dbf\u4e00-\u9fff\uf900-\ufaff\U00020000-\U000323af]')


def dialogue(corpus):
    """Count each distinct translation and speaker once across revisions of a row."""
    names = json.loads((corpus / 'glossary/names.json').read_text(encoding='utf-8-sig'))
    story = corpus / 'story'
    stages = [story / name for name in ('ai', 'reviewed', 'human')]
    paths = sorted({path.relative_to(stage) for stage in stages for path in stage.rglob('*.csv')})
    if not paths:
        raise ValueError(f'No story CSV files under {story}')
    for path in paths:
        translations, speakers = set(), set()
        for stage in stages:
            source = stage / path
            if not source.is_file():
                continue
            with source.open(encoding='utf-8-sig', newline='') as stream:
                rows = csv.DictReader(stream)
                if not {'id', 'name', 'trans'} <= set(rows.fieldnames or ()):
                    raise ValueError(f'Missing ADV columns in {source}')
                for row in rows:
                    key = row['id']
                    if key.partition(':')[2].partition(':')[0] not in ('text', 'narration', 'choice', 'title'):
                        continue
                    text, name = row['trans'], row['name']
                    if text and (key, text) not in translations:
                        translations.add((key, text))
                        yield text
                    if name in names and (key, name) not in speakers:
                        speakers.add((key, name))
                        yield names[name]
    yield from names.values()


def codepoints(corpus):
    texts = dialogue(corpus) if corpus.is_dir() else [corpus.read_text(encoding='utf-8-sig')]
    counts = Counter(ord(char) for text in texts for char in HAN.findall(text))
    if not counts:
        raise ValueError(f'No Han characters in {corpus}')
    return sorted(counts, key=lambda code: (-counts[code], code))


def editor_paths(editor):
    editor = editor.expanduser().resolve()
    if editor.suffix == '.app':
        editor /= 'Contents/MacOS/Unity'
    if not editor.is_file():
        raise FileNotFoundError(editor)
    data = editor.parents[1] if editor.parent.name == 'MacOS' else editor.parent / 'Data'
    package = data / 'Resources/PackageManager/Editor' / TMP_PACKAGE
    if not package.is_file():
        raise FileNotFoundError(package)
    return editor, package


def install_tmp(package, project):
    # Use the SDK shipped with the editor. Its NUnit tests are not required in
    # this project, which has no external package dependencies.
    target = project / 'Packages/com.unity.textmeshpro'
    with tarfile.open(package) as archive:
        for member in archive:
            if not member.isfile():
                continue
            path = Path(member.name).relative_to('package')
            if '..' in path.parts:
                raise ValueError(f'Invalid package path: {path}')
            if path.parts[0] in ('Tests', 'Tests.meta', 'Documentation~'):
                continue
            (target / path).parent.mkdir(parents=True, exist_ok=True)
            (target / path).write_bytes(archive.extractfile(member).read())

    # TMP's material factory needs the mobile SDF shader and its settings.
    resources = target / 'Package Resources/TMP Essential Resources.unitypackage'
    with tarfile.open(resources) as archive:
        members = {item.name: item for item in archive if item.isfile()}
        for key, entry in members.items():
            if not key.endswith('/pathname'):
                continue
            path = Path(archive.extractfile(entry).read().decode('utf-8'))
            if not path.parts or path.parts[0] != 'Assets' or '..' in path.parts:
                raise ValueError(f'Invalid resource path: {path}')
            for suffix in ('', '.meta'):
                item = members.get(key.removesuffix('pathname') + 'asset' + suffix)
                if item:
                    dest = project / (str(path) + suffix)
                    dest.parent.mkdir(parents=True, exist_ok=True)
                    dest.write_bytes(archive.extractfile(item).read())


@contextmanager
def editor_temp(work):
    # Unity Bee creates a named pipe below TMPDIR. Unix requires a short
    # absolute socket path. Only a transient alias lives outside the project.
    if os.name == 'posix' and len(os.fsencode(work)) > 64:
        with tempfile.TemporaryDirectory(prefix='unity-', dir='/tmp') as short:
            alias = Path(short) / 'ipc'
            alias.symlink_to(work, target_is_directory=True)
            yield alias
    else:
        yield work


def run_editor(work, editor, package, font, codes):
    project = work / 'Project'
    install_tmp(package, project)
    dependencies = {name: '1.0.0' for name in (
        'com.unity.ugui', 'com.unity.modules.animation',
        'com.unity.modules.jsonserialize', 'com.unity.modules.imageconversion')}
    (project / 'Packages/manifest.json').write_text(json.dumps({'dependencies': dependencies}), encoding='utf-8')
    (project / 'ProjectSettings').mkdir()
    version = Path('ProjectSettings/ProjectVersion.txt')
    shutil.copyfile(ROOT / 'unity/Replay' / version, project / version)
    (project / 'Assets/Editor').mkdir(parents=True, exist_ok=True)
    shutil.copyfile(ROOT / 'index/replay_editor/ExportStoryHan.cs', project / 'Assets/Editor/ExportStoryHan.cs')
    shutil.copyfile(font, project / ('Assets/Story' + font.suffix.lower()))
    (work / 'codes.txt').write_text(''.join(f'{code}\n' for code in codes), encoding='ascii')
    log = work / 'editor.log'
    try:
        with editor_temp(work) as tmp:
            subprocess.run([editor, '-batchmode', '-nographics', '-quit', '-noanalytics',
                            '-projectPath', project, '-executeMethod', 'ExportStoryHan.Run', '-logFile', log],
                           cwd=work, env={**editor_environment(), 'TMPDIR': str(tmp)}, check=True)
    except subprocess.CalledProcessError as error:
        if not log.is_file():
            raise
        saved = log.replace(work.with_suffix('.log'))
        raise RuntimeError(f'Unity export failed. See {saved}') from error


def encode(work, codes):
    data = json.loads((work / 'metrics.json').read_text(encoding='utf-8'))
    if data['missing']:
        raise ValueError('Missing glyphs: ' + ', '.join(f'U+{c:04X}' for c in data['missing']))
    if [row['code'] for row in data['glyphs']] != codes:
        raise ValueError('Unity returned a different character set')
    w, h, pad = data['width'], data['height'], data['padding']
    if (w, h, pad, data['pointSize'], data['scale'], data['gradientScale'], data['renderMode']) != (
            1024, 1024, 16, 90, 1, 17, 'SDFAA'):
        raise ValueError('Unexpected story font metrics')
    data['glyphs'] = {row.pop('code'): row for row in data['glyphs']}
    data['pages'] = [f'han-{i}.png' for i in range(data.pop('count'))]
    pages = [[] for _ in data['pages']]
    for code, glyph in data['glyphs'].items():
        x, y, width, height, page = (glyph[k] for k in ('x', 'y', 'width', 'height', 'page'))
        if (not 0 <= page < len(pages) or min(width, height) <= 0
                or min(x, y, w - x - width, h - y - height) < pad):
            raise ValueError(f'Invalid glyph rectangle for U+{code:04X}')
        pages[page].append((x, y, x + width, y + height))
    for i, rectangles in enumerate(pages):
        raw = (work / f'{i}.a8').read_bytes()
        if len(raw) != w * h or not rectangles:
            raise ValueError(f'Invalid Alpha8 atlas {i}')
        # Match the top-left coordinates emitted by the editor script.
        image = Image.frombytes('L', (w, h), raw).transpose(Image.Transpose.FLIP_TOP_BOTTOM)
        if any(image.crop(rect).getextrema()[1] < 128 for rect in rectangles):
            raise ValueError(f'Empty glyph on atlas {i}')
        image.save(work / data['pages'][i])
    (work / 'han.json').write_text(json.dumps(data, ensure_ascii=False, separators=(',', ':'), allow_nan=False),
                                   encoding='utf-8')
    return data['pages']


def extract(editor, corpus, font, output):
    editor, package = editor_paths(editor)
    if not font.is_file() or font.suffix.lower() not in ('.otf', '.ttf'):
        raise ValueError(f'Expected an OTF or TTF font: {font}')
    codes = codepoints(corpus)
    local = ROOT / '.agent-local'
    scratch = Path(os.environ.get('TMPDIR', '')).resolve()
    if not scratch.is_relative_to(local):
        scratch = local / 'tmp'
    scratch.mkdir(parents=True, exist_ok=True)
    with tempfile.TemporaryDirectory(prefix='story-han-', dir=scratch) as temp:
        work = Path(temp)
        run_editor(work, editor, package, font, codes)
        pages = encode(work, codes)
        # Publish only after checking every atlas. Keep unrelated UI assets intact.
        output.mkdir(parents=True, exist_ok=True)
        for name in [*pages, 'han.json']:
            shutil.move(work / name, output / name)
    print(f'{len(codes)} Han glyphs, {len(pages)} pages in {output}')


if __name__ == '__main__':
    cli = argparse.ArgumentParser(description=__doc__)
    cli.add_argument('--editor', type=Path, required=True, help='Unity 2022.3 executable or Unity.app with TMP 3.0.7')
    cli.add_argument('--corpus', type=Path, required=True, help='Translation repository root or UTF-8 text file')
    cli.add_argument('--font', type=Path, required=True, help='Ordinary-story OTF or TTF source font')
    cli.add_argument('--output', type=Path, required=True, help='Destination for han.json and han-*.png')
    args = cli.parse_args()
    extract(args.editor, args.corpus, args.font, args.output)
