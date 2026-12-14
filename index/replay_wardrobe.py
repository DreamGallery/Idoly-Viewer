"""Build the local wardrobe from converted models and MasterDB default hairstyles."""
import argparse
from pathlib import Path
import re

from .message_index import read, save


def wardrobe(costumes, hairstyles, models, cast=None):
    available = set(models)
    hair_by_id = {row['id']: row for row in hairstyles}
    fittings = {}
    for hair in hairstyles:
        if hair.get('fittingCostumeId'):
            fittings.setdefault(hair['fittingCostumeId'], []).append(hair)
    result = []
    seen = set()

    def add(asset, hair, face, name='', variant=None):
        owner = asset.split('-')[0]
        if not all(part.startswith(owner+'-') for part in (hair, face)):
            return
        body = f'mdl_chr_{asset}_body'
        style = f'mdl_chr_{hair}_hair'
        head = f'mdl_chr_{face}_face'
        key = body, style, head
        if key in seen or not available.issuperset(key):
            return
        seen.add(key)
        entry = {'body': body, 'hair': style, 'face': head, 'name': name}
        if variant:
            entry['variant'] = variant
        result.append(entry)

    for costume in sorted(costumes, key=lambda row: (row['characterId'], row.get('order', 0), row['id'])):
        actor = costume['characterId']
        asset = costume['bodyAssetId']
        # Satomi's five live slots share a body but have distinct hair. Keep
        # the canonical slot for the duplicate casual set. Other aliases can
        # point to unrelated placeholder bodies.
        slot = re.fullmatch(r'char-stm([1-5])', actor)
        owner = 'stm' if slot else actor.removeprefix('char-')
        if not asset.startswith(owner + '-') or (cast is not None and owner not in cast):
            continue
        hair = hair_by_id.get(costume.get('defaultHairId'))
        if not hair or hair['characterId'] != actor:
            continue
        variant = int(slot[1]) if slot else (1 if actor == 'char-stm' else None)
        add(asset, hair['hairAssetId'], hair['faceAssetId'], costume['name'], variant)
        # Some separate hairstyles specify a fitting costume, e.g. Chino's bun.
        for style in fittings.get(costume['id'], []):
            if style['characterId'] == actor and style['id'] != hair['id']:
                add(asset, style['hairAssetId'], style['faceAssetId'], costume['name'], style['name'])
    return result


def players(characters, outfits):
    ids = {row['body'].split('-')[0][8:] for row in outfits}
    by_id = {c['id'][5:]: c for c in characters if c['id'].startswith('char-')}
    result = []
    for code in sorted(ids, key=lambda k: (by_id.get(k, {}).get('order', 9999), k)):
        data = by_id.get(code, {})
        name = data.get('name')
        if not name or not re.fullmatch('[a-z0-9]+', code):
            continue
        color = data.get('color') or by_id.get(code+'1', {}).get('color') or '779BB9'
        result.append(dict(id=code, name=name, originalName=name, enName=data.get('enName', ''),
                           group=data.get('characterGroupId', ''), color='#'+color,
                           image=f'players/{code}.png', profile={'height': data.get('height', '')}))
    return result


def photography_thumbnails(manifest):
    prefix = 'img_chr_thumb_sd_'
    return {row['name'][len(prefix):]: row for row in manifest['assetBundleList']
            if row.get('state') != 4 and row['name'].startswith(prefix)}


def export_players(characters, outfits, thumbnails, media, output):
    from .local_resources import check
    from .octo_source import decrypt_bundle
    from .unity import load_bundle

    roster = players(characters, outfits)
    target = output / 'players'
    target.mkdir(parents=True, exist_ok=True)
    for actor in roster:
        code = actor['id']
        icon = target / (code+'.png')
        row = thumbnails[code]
        name = row['name']
        if not re.fullmatch('[0-9a-f]{32}', row['md5']):
            raise ValueError(name)
        path = media / row['md5'] / 'source.bundle'
        if not check(path, row):
            raise FileNotFoundError(name)
        env = load_bundle(decrypt_bundle(path.read_bytes(), name))
        texture, = (o.read() for o in env.objects if o.type.name == 'Texture2D')
        texture.image.save(icon)
    save(output / 'players.json', roster)


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('--master', required=True, type=Path, help='Directory containing Costume.json and Hair.json')
    parser.add_argument('--models', type=Path, default=Path('.local/replay/models.json'))
    parser.add_argument('--output', type=Path, default=Path('.local/replay/wardrobe.json'))
    parser.add_argument('--manifest', type=Path, help='Also export the local cast and photography thumbnails')
    parser.add_argument('--media', type=Path, default=Path('.local/media'))
    args = parser.parse_args()
    thumbnails = photography_thumbnails(read(args.manifest)) if args.manifest else None
    items = wardrobe(read(args.master / 'Costume.json'), read(args.master / 'Hair.json'), read(args.models), thumbnails)
    if not items:
        parser.error('No complete body, face and hair combinations in the supplied models')
    if thumbnails is not None:
        export_players(read(args.master / 'Character.json'), items, thumbnails, args.media, args.output.parent)
    save(args.output, items)
    print(len(items), 'costumes')


if __name__ == '__main__':
    main()
