import type { Song, Venue } from '../mv/catalog';
import { concertLoader, type PreparedConcert } from '../mv/playback';
import { addCast, type EpisodePlan } from './episode-plan';
import { prepareVideo } from './episode-media';
import type { LiveCue } from './movies';
import { replayAsset, readReplay as read } from '../shared/replay-assets';
import { storyConcert, type FittingRooms } from './story-live-cast';

export type PerformanceData = ReturnType<typeof storyConcert> & Omit<PreparedConcert, 'stage'>;

export async function prepareConcert(
  cue: LiveCue,
  plan: EpisodePlan,
  context: AudioContext,
  signal: AbortSignal
): Promise<() => Promise<PerformanceData>> {
  if (!/^[a-z0-9]+-\d{3}(?:-[a-z0-9]+)*$/.test(cue.songId)) throw Error('Invalid story song');
  // Some authored mixes (e.g. the silent audience cut of Gratitude)
  // belong only to a story and are not selectable in the MV catalogue.
  const [song, venues, rooms] = await Promise.all([
    read<Song[]>('mv/songs.json', signal).then(
      (songs) =>
        songs.find((s) => s.id === cue.songId) ?? read<Song>('mv/' + cue.songId + '/metadata.json', signal)
    ),
    read<Venue[]>('mv/stages.json', signal),
    read<FittingRooms>('fitting.json', signal),
  ]);
  const show = storyConcert(cue, song, venues, rooms);
  const { settings } = show;
  plan.concert = true;
  plan.audience = !!settings.audience;
  plan.rooms.add(settings.venue.environment);
  settings.cast.forEach(({ body, face, hair }, i) => addCast(plan, { id: 'slot' + i, body, face, hair }));
  return async () => {
    const [scene, monitor] = await Promise.all([
      concertLoader(song, signal, context)(settings.venue, settings.quiet),
      settings.monitor && song.screen && settings.venue.screen
        ? prepareVideo(replayAsset('mv/' + song.id + '/screen.mp4'), signal).catch(() => {
            // Only the stage monitor is optional. Never refetch it during a story.
            signal.throwIfAborted();
            return undefined;
          })
        : undefined,
    ]);
    return { ...show, context, scene, monitor };
  };
}
