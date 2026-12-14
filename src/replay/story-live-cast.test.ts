import assert from 'node:assert/strict';
import test from 'node:test';
import type { Song, Venue } from '../mv/catalog';
import type { LiveCue } from './movies';
import { storyConcert, type FittingRooms } from './story-live-cast';

const song: Song = {
  id: 'demo-001',
  kind: 'live',
  name: '',
  singer: '',
  duration: 90,
  cast: ['a', 'b'],
  notSelectableStageTypes: [],
  selectableStageIds: [],
};
const cue: LiveCue = {
  id: 'adv-live-demo',
  songId: song.id,
  musicId: 'music-demo-001',
  stageId: 'stage-alias',
  costumeIds: ['cos-b-idol-00', 'cos-a-idol-01'],
  audiencePercent: 0,
  playStartMillisecond: 2500,
  playEndMillisecond: 26000,
};
const venue: Venue = {
  id: 'hall-00',
  stageIds: ['stage-first', 'stage-alias'],
  type: 2,
  name: '',
  path: '',
  environment: '',
  profiles: [],
  screen: true,
};
const rooms: FittingRooms = Object.fromEntries(
  ['a', 'b'].map((id) => [
    id,
    {
      outfits: ['00', '01'].map((number) => ({
        id: 'cos-' + id + '-idol-' + number,
        body: id + number,
        hair: id + '-hair',
        face: id + '-face',
      })),
      styles: [],
      reactions: [],
    },
  ])
);

test('story Live respects the scripted stage alias, positions, costumes, audience and cut', () => {
  const { settings, range } = storyConcert(cue, song, [venue], rooms);
  assert.equal(settings.venue.id, 'hall-00');
  assert.deepEqual(
    settings.cast.map((member) => member.body),
    ['b00', 'a01']
  );
  assert.equal(settings.audience, false);
  assert.deepEqual(range, { start: 2.5, end: 26 });
});

test('a zero end plays the rest of the performance and absent crowd footage stays disabled', () => {
  const { settings, range } = storyConcert(
    { ...cue, playEndMillisecond: 0, audiencePercent: 100 },
    { ...song, audience: false, screen: false },
    [venue],
    rooms
  );
  assert.equal(range.end, song.duration);
  assert.equal(settings.audience, false);
  assert.equal(settings.monitor, false);
});

test('unknown stages and mismatched casts fail instead of choosing an unrelated default', () => {
  assert.throws(() => storyConcert(cue, song, [], rooms));
  assert.throws(() => storyConcert({ ...cue, costumeIds: ['cos-a-idol-00'] }, song, [venue], rooms));
  assert.throws(() => storyConcert(cue, song, [venue], {}));
  assert.throws(() => storyConcert({ ...cue, playEndMillisecond: 500 }, song, [venue], rooms));
});

test('Satomi actors can share the same body with distinct scripted hairstyles', () => {
  const cast = storyConcert({ ...cue, costumeIds: ['cos-stm1-idol-02', 'cos-stm3-idol-02'] }, song, [venue], {
    stm: {
      outfits: [{ id: 'cos-stm1-idol-02', body: 'uniform', hair: 'base', face: 'smile' }],
      styles: [{ id: 'hair-stm3-idol-02', face: 'smile', hair: 'short', allow: ['cos-stm1-idol-02'] }],
      reactions: [],
    },
  }).settings.cast;
  assert.deepEqual(
    cast.map(({ body, hair }) => [body, hair]),
    [
      ['uniform', 'base'],
      ['uniform', 'short'],
    ]
  );
});
