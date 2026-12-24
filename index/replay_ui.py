"""Export dialogue sprites and the fitting room loading texture from the supplied base APK."""
import argparse
from io import BytesIO
from pathlib import Path
from zipfile import ZipFile

import UnityPy

from .replay_apk import read_asset
from .replay_models import asset_name
from .unity import load_bundle


# Serialized atlas references in the supplied 6.1.1 player.
ATLASES = {
    '53b6e16c5099148eebc58d87dc16f54f',
    'e24ddd01717a2454787220c64b96decb',
}
SPRITES = {
    'ADVAtlas': {'cover', 'frame', 'icon_play', 'icon_replay', 'circle_56px'},
    'LoveADVAtlas': {'msg_bg', 'icon_break', 'label_auto', 'label_fastforward', 'label_log', 'menu'},
}
FITTING_ROOM_STRIP = 'cdacf84562c144cc99548b615f42a3bc'


def export_loading_strip(archive, output):
    env = UnityPy.Environment()
    bundle = env.load_file(read_asset(archive, FITTING_ROOM_STRIP), name=FITTING_ROOM_STRIP)
    texture = bundle.objects[1].read()
    if (texture.m_Name, texture.m_Width, texture.m_Height) != ('idolypride_repeat', 403, 45):
        raise ValueError('Unexpected fitting room loading texture')
    stream = texture.m_StreamData
    if stream.size:
        data = read_asset(archive, stream.path.split('/')[-1])
        texture.image_data = data[stream.offset:stream.offset + stream.size]
    output.mkdir(parents=True, exist_ok=True)
    texture.image.save(output / 'idolypride_repeat.png')


def extract(source, output):
    env = UnityPy.Environment()
    with ZipFile(source) as archive:
        export_loading_strip(archive, output)

        def load(key):
            return env.files.get(key) or env.load_file(archive.read('assets/bin/Data/' + key), name=key)

        for guid in ATLASES:
            bundle = load(guid)
            atlas = bundle.objects[1].read()
            name = asset_name(atlas.m_Name)
            wanted = SPRITES[name].copy()
            folder = output / name
            folder.mkdir(parents=True, exist_ok=True)
            for item in bundle.externals:
                load(item.name)
            for ref in atlas.m_PackedSprites:
                sprite = load(bundle.externals[ref.m_FileID - 1].name).objects[ref.m_PathID].read()
                if sprite.m_Name in wanted:
                    sprite.image.save(folder / (sprite.m_Name + '.png'))
                    wanted.remove(sprite.m_Name)
            if wanted:
                raise ValueError(f'Missing {name} sprites {sorted(wanted)}')


def export_webfont(data, target):
    """Union overlapping strokes before browser rasterization of either CFF font."""
    import pathops
    from fontTools.pens.t2CharStringPen import T2CharStringPen
    from fontTools.ttLib import TTFont

    font = TTFont(BytesIO(data), recalcBBoxes=False, recalcTimestamp=False)
    # Redraw CFF outlines only. Keep the per-language locl substitutions, metrics
    # and glyph order, including glyphs reachable only through GSUB.
    charstrings = font['CFF '].cff.topDictIndex[0].CharStrings
    for name in font.getGlyphOrder():
        original = charstrings[name]
        path = pathops.Path()
        original.draw(path.getPen())
        if not path:
            continue
        try:
            outline = pathops.simplify(path, clockwise=path.clockwise)
        except pathops.PathOpsError:
            # A coincident edge in 䰪 prevents Skia's sweep on the original axis.
            rotated = path.transform(0, 1, -1, 0, 0, 0)
            outline = pathops.simplify(rotated, clockwise=path.clockwise).transform(0, -1, 1, 0, 0, 0)
        if not outline:
            raise ValueError(f'Empty glyph after union: {name}')
        private = original.private
        width = None if original.width == private.defaultWidthX else original.width - private.nominalWidthX
        pen = T2CharStringPen(width, None)
        outline.draw(pen)
        charstrings[name] = pen.getCharString(private, original.globalSubrs)
    font.flavor = 'woff2'
    font.save(target)


def export_fonts(folder, output):
    for name, bundle in [('wide', 'resource-han-rounded'), ('love', 'love-rounded')]:
        assets = load_bundle((folder / (bundle + '.bundle')).read_bytes())
        font, = [obj.read() for obj in assets.objects if obj.type.name == 'Font']
        data = bytes(font.m_FontData)
        if data[:4] != b'OTTO':
            raise ValueError('Unexpected font format')
        if name == 'wide':
            # Unity's offline TMP atlas importer still expects an uncompressed OTF.
            (output / 'wide.otf').write_bytes(data)
        export_webfont(data, output / (name + '.woff2'))


def export_templates(apk, root):
    """Collect the other player-only assets without building a full scene or motion index."""
    from .message_index import save
    from .replay_home import choice_button
    from .replay_loading import export_art
    from .replay_motion import read_idle
    from .replay_talk import export

    choice_button(apk, root / 'ui')
    export_art(apk, root / 'ui')
    save(root / 'idle.json', read_idle(apk))
    export(apk, root / 'talk.json')


if __name__ == '__main__':
    cli = argparse.ArgumentParser(description=__doc__)
    cli.add_argument('apk', type=Path)
    cli.add_argument('--output', type=Path, default=Path('.local/replay/ui'))
    cli.add_argument('--localify', type=Path, help='Folder containing local translation font bundles')
    cli.add_argument('--templates', action='store_true',
                     help='Also export loading art, HomeTalk choice, idle.json and talk.json for the replay kit')
    args = cli.parse_args()
    if args.templates and args.output.name != 'ui':
        cli.error('--templates requires an output directory named ui under the replay root')
    extract(args.apk, args.output)
    if args.templates:
        export_templates(args.apk, args.output.parent)
    if args.localify:
        export_fonts(args.localify, args.output)
