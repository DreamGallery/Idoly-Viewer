"""Export a story-only AdvLiveMovie from the local game snapshot."""
import argparse
from pathlib import Path
from tempfile import TemporaryDirectory

from .replay_mv_catalog import (
    REFERENCE_STAGE, SONG, export_live, performances, prepare_sources, read, validate_live, write,
)
from .replay_mv_media import jacket


def story_live(music, live):
    source, = [entry for entry in music if entry['id'] == live['musicId']]
    song = source['assetId']
    if not SONG.fullmatch(song):
        raise ValueError('Invalid story performance: ' + song)
    if (source['is3DAvailable'] or source['is360LiveExist'] or source['mvAssetId']
            or any(row['id'] == song for row, _, _ in performances(music))):
        raise ValueError('Already in the MV catalog: ' + song)
    cast = [actor.removeprefix('char-') for actor in source['originalCharacterIds']]
    if not cast or len(cast) != source['displayCharacterAmount'] or len(cast) != len(live['costumeIds']):
        raise ValueError('Missing story cast: ' + song)
    # The story names a fixed venue, which may differ from the selectable
    # venues for the same music in the regular 360° viewer.
    venue = live['stageId']
    base = song.removesuffix('-noaudience')
    row = {k: source[k] for k in ('name', 'singer', 'order', 'colorVariation', 'notSelectableStageTypes')}
    row.update(id=song, kind='360' if base.endswith('-360') else 'live', cast=cast,
               selectableStageIds=[venue], defaultStageId=venue,
               audience=live['audiencePercent'] > 0)
    return row, 'img_music_jacket_' + base.removesuffix('-360')


def export(master, live_id, manifest, cache, output, work):
    live, = [entry for entry in read(master / 'AdvLiveMovie.json') if entry['id'] == live_id]
    row, cover = story_live(read(master / 'Music.json'), live)
    directory = output / row['id']
    if directory.exists():
        raise FileExistsError(directory)
    work.mkdir(parents=True, exist_ok=True)
    with TemporaryDirectory(dir=work) as tmp:
        raw = Path(tmp)
        target = raw / row['id']
        target.mkdir()
        _, link, get_scene = prepare_sources(read(manifest), cache, raw)
        link(cover)
        jacket(raw, cover, target / 'cover.webp')
        link(REFERENCE_STAGE)
        export_live(row, raw, target, get_scene, has_small=False)
        validate_live(row, target)
        write(target / 'metadata.json', row)
        output.mkdir(parents=True, exist_ok=True)
        target.rename(directory)
    return row


if __name__ == '__main__':
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('master', type=Path, help='Directory containing the decoded game tables')
    parser.add_argument('live_id', help='AdvLiveMovie ID from Story.advAssetIds')
    parser.add_argument('--manifest', type=Path, default=Path('.local/OctoManifest.json'))
    parser.add_argument('--cache', type=Path, default=Path('.local/media'))
    parser.add_argument('--output', type=Path, default=Path('.local/replay/mv'))
    parser.add_argument('--work', type=Path, default=Path('.agent-local/tmp'))
    args = parser.parse_args()
    result = export(args.master, args.live_id, args.manifest, args.cache, args.output, args.work)
    print(result['id'], result['duration'], 's')
