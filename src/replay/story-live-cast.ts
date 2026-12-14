import { isFilm, type Song, type Venue } from '../mv/catalog';
import { defaultCamera, type Settings } from '../mv/timeline';
import { fit, type Fitting } from '../roster/fitting';
import type { LiveCue } from './movies';

export type FittingRooms = Record<string, Fitting>;

// Story casts use Costume IDs, not the default members on the MV selection screen.
function costume(rooms: FittingRooms, id: string) {
  // Gyo's costume and default hair both point to Sakura's base parts.
  const body = id === 'cos-gyo-casl-00' ? 'cos-skr-casl-00' : id;
  // The five Satomi actors share a body but each has a distinct hair binding.
  const satomi = /^cos-stm[1-5]-/.test(body);
  const room = rooms[satomi ? 'stm' : body.split('-')[1]];
  const outfit = room?.outfits.find((o) => o.id === body);
  if (outfit) return outfit;
  if (room && satomi) {
    const fitted = fit(room, {
      body: body.replace(/^cos-stm[2-5]-/, 'cos-stm1-'),
      style: body.replace(/^cos-/, 'hair-'),
    });
    if (fitted.style) return fitted.outfit;
  }
  throw Error('Missing story costume: ' + id);
}

export function storyConcert(cue: LiveCue, song: Song, venues: Venue[], rooms: FittingRooms) {
  const venue = venues.find((v) => v.stageIds.includes(cue.stageId));
  if (!venue || song.id !== cue.songId || isFilm(song) || song.cast.length !== cue.costumeIds.length)
    throw Error('Invalid story performance: ' + cue.id);
  const start = cue.playStartMillisecond / 1000;
  const end = cue.playEndMillisecond ? Math.min(song.duration, cue.playEndMillisecond / 1000) : song.duration;
  if (!(start >= 0 && end > start)) throw Error('Invalid story cue range: ' + cue.id);
  const settings: Settings = {
    ...defaultCamera,
    effects: {},
    lights: true,
    monitor: song.screen !== false,
    audience: cue.audiencePercent > 0 && song.audience !== false,
    resolution: 720,
    cast: cue.costumeIds.map((id) => costume(rooms, id)),
    venue,
  };
  return { song, settings, range: { start, end } };
}
