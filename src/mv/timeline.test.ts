import test from 'node:test';
import assert from 'node:assert/strict';
import { cameraAt, cueAt, ikAt, poses, defaultCamera, type Camera } from './timeline';
import {
  order,
  groupSongs,
  memberFit,
  playableSongs,
  replaceMember,
  updateSettings,
  trackPath,
  venuesFor,
  type Song,
  type Venue,
} from './catalog';

test('stage permissions honor the music master, including stage aliases and special shows', () => {
  const venues = ['house-01', 'hall-00', 'dome-03', 'unique-01'].map((id, index) => ({
    id,
    type: Math.min(index + 1, 3),
    stageIds: [id + '-00', id + '-01'],
  })) as Venue[];
  const song: Song = {
    id: 'track-001',
    kind: 'live',
    name: '',
    singer: '',
    duration: 10,
    cast: ['a'],
    notSelectableStageTypes: [],
    selectableStageIds: [],
    small: ['layout.json'],
  };
  assert.deepEqual(venuesFor(song, venues), venues.slice(0, 3));
  assert.deepEqual(venuesFor({ ...song, notSelectableStageTypes: [1] }, venues), venues.slice(1, 3));
  assert.deepEqual(venuesFor({ ...song, kind: '360', selectableStageIds: ['unique-01-01'] }, venues), [
    venues[3],
  ]);
  assert.deepEqual(venuesFor({ ...song, kind: 'movie' }, venues), []);
  assert.deepEqual(venuesFor({ ...song, kind: 'special' }, venues), []);
  assert.equal(trackPath(song, venues[0], 'layout.json'), 'mv/track-001-small/layout.json');
  assert.equal(trackPath(song, venues[1], 'layout.json'), 'mv/track-001/layout.json');
  assert.equal(trackPath(song, venues[0], 'motion/frames.bin'), 'mv/track-001/motion/frames.bin');
});

test('concert casts center slot zero and include each member exactly once', () => {
  assert.deepEqual(order(1), [0]);
  assert.deepEqual(order(5), [3, 1, 0, 2, 4]);
  assert.deepEqual(order(6), [5, 3, 1, 0, 2, 4]);
  for (let n = 1; n <= 6; n++)
    assert.deepEqual(
      order(n).sort(),
      Array.from({ length: n }, (_, i) => i)
    );
});

test('LIVE keeps each member’s compatible wardrobe when swapping positions and re-sampling a frame', () => {
  const first = { body: 'mdl_chr_ktn-idol-03', hair: 'plain', face: 'plain-face' };
  const second = { body: 'mdl_chr_skr-idol-01', hair: 'bob', face: 'bob-face' };
  const pin = { id: 'pin', hair: 'pinned', face: 'pinned-face', allow: ['stage'] };
  const room = {
    outfits: [
      { ...first, id: 'variant', hair: 'other' },
      { ...first, id: 'stage' },
      { ...first, id: 'casual', body: 'mdl_chr_ktn-casl-01' },
    ],
    styles: [{ id: 'braid', hair: 'braid', face: 'braid-face', ornaments: [pin] }],
    reactions: [],
  };
  assert.equal(memberFit(room, first).selected.body, 'stage');
  const choice = { body: 'stage', style: 'braid', ornament: 'pin' };
  const dressed = memberFit(room, { ...first, choice });
  const cast = replaceMember([first, second], 0, { ...dressed.outfit, choice: dressed.selected });
  const swapped = replaceMember(cast, 1, cast[0]);
  assert.equal(cast[1], second);
  assert.equal(swapped[0], second);
  const tracking = {
    ...defaultCamera, effects: {}, cameraMode: 'follow' as const, cast, venue: {} as Venue,
    lights: true, monitor: true, audience: true, resolution: 1080,
  };
  const afterSwap = updateSettings(tracking, { cast: swapped });
  assert.equal(afterSwap.followSlot, 1);
  assert.equal(updateSettings(afterSwap, { cast }).followSlot, 0);
  assert.equal(updateSettings(afterSwap, tracking).followSlot, 0);
  const guest = { ...first, body: 'mdl_chr_ngs-idol-01' };
  assert.equal(updateSettings(afterSwap, { cast: [second, guest] }).followSlot, 1);
  assert.deepEqual(memberFit(room, swapped[1]).selected, choice);
  const motion = { actors: 2, rate: 60, frames: 1, duration: 1 / 60, stride: 141, hashes: [] };
  const layout = { frames: [[[0, 0, 0, 0, 0, 0], [1, 0, 0, 0, 0, 0]]] };
  const sample = poses(motion, layout, new Float32Array(282));
  const actors = sample(0, swapped, -1);
  assert.equal(actors[1].hair, pin.hair);
  assert.equal(actors[1].face, pin.face);
  assert.equal(actors[0].hair, second.hair);
  const casual = memberFit(room, { ...first, choice: { ...choice, body: 'casual' } });
  assert.equal(casual.selected.ornament, undefined);
  assert.equal(casual.outfit.hair, 'braid');
  assert.equal(sample(0, [second, casual.outfit], -1)[1].face, 'braid-face');
});

const track = { name: 'short', start: 2, clipIn: 0, duration: 100, speed: 1, properties: { volume: 1 } };
test('a seek before music preserves the intro, and one in the applause skips the song', () => {
  assert.deepEqual(cueAt(track, 1.5), { delay: 0.5, offset: 0, length: 100 });
  assert.deepEqual(cueAt(track, 23), { delay: 0, offset: 21, length: 79 });
  assert.equal(cueAt(track, 102), undefined);
  assert.deepEqual(cueAt({ ...track, clipIn: 0.3, speed: 2 }, 4), { delay: 0, offset: 4.3, length: 196 });
});
test('story live speed changes scale delays without changing the source audio range', () => {
  assert.deepEqual(cueAt(track, 1, 2), { delay: 0.5, offset: 0, length: 100 });
  assert.deepEqual(cueAt(track, 1, 0.5), { delay: 2, offset: 0, length: 100 });
  assert.deepEqual(cueAt(track, 23, 1.5), cueAt(track, 23));
  assert.equal(cueAt(track, 102, 2), undefined);
});
test('camera cuts select the incoming lens, with no character adjustment in manual mode', () => {
  const options = {
    ...defaultCamera,
    effects: {},
    lights: true,
    monitor: true,
    audience: true,
    cast: [],
    resolution: 720,
  };
  const camera: Camera = {
    fps: 60,
    referenceHumanScale: 0.898,
    shots: [30, 50].map((lens, i) => ({
      startFrame: i,
      count: 1,
      frames: [[0, 1, -5, 0, 0, 0, 1, lens]],
      near: 0.1,
      far: 1000,
      heightWeight: 1,
      heightActor: i,
    })),
  };
  assert.equal(cameraAt(camera, 0, options).camera.focalLength, 30);
  assert.equal(cameraAt(camera, 1, options).camera.focalLength, 50);
  assert.equal(cameraAt(camera, 1, options).concert.heightActor, 1);
  assert.equal(cameraAt(camera, 1, { ...options, cameraMode: 'manual' }).concert.heightActor, -1);
  assert.throws(() => cameraAt(camera, 2, options));
});

test('follow uses the selected eyes through cuts and restores the original shot for an absent performer', () => {
  const options = {
    ...defaultCamera, effects: {}, cameraMode: 'follow' as const, followSlot: 2, solo: true,
    lights: true, monitor: true, audience: true, cast: [], resolution: 720,
  };
  const camera: Camera = {
    fps: 60, referenceHumanScale: 0.9,
    shots: [30, 70].map((focal, i) => ({
      startFrame: i, count: 1, frames: [[0, 0, 0, 0, 0, 0, 1, focal]],
      heightActor: i, heightWeight: 1, near: .1, far: 200,
      focus: { actor: i, bone: 'RightHand' }, focusOffset: 0.14,
    })),
  };
  const tracked = cameraAt(camera, 0, options, 0);
  assert.deepEqual(tracked.concert, cameraAt(camera, 1, options, 0).concert);
  assert.equal(tracked.concert.focusActor, 2);
  assert.equal(tracked.concert.focusBone, 'FocusedEye');
  assert.equal(tracked.concert.focusOffset, 0);
  assert.equal(tracked.concert.heightActor, -1);
  assert.equal(tracked.concert.solo, true);
  assert.equal(tracked.concert.followFraming, 2);
  assert.equal(cameraAt(camera, 1, { ...options, framing: 'close' }, 0).concert.followFraming, 3);
  assert.notDeepEqual(cameraAt(camera, 1, { ...options, followAngle: 90 }, 0).concert.rotation, tracked.concert.rotation);
  const absent = cameraAt(camera, 1, options, -5);
  assert.equal(absent.concert.solo, false);
  assert.equal(absent.concert.followFraming, 0);
  assert.deepEqual(absent, cameraAt(camera, 1, { ...options, cameraMode: 'auto' }));
});
test('hand targets affect only their actor and exact frame span', () => {
  const hand = [0.25, 0.4, 0.35, 0, 0, 0, 1, 0.3, 0];
  const ik = [{ actor: 0, target: 'IKGoal_LeftHand', start: 1, frames: [hand] }];
  assert.equal(ikAt(ik, 1, 1), undefined);
  assert.equal(ikAt(ik, 0, 0), undefined);
  assert.equal(ikAt(ik, 2, 0), undefined);
  assert.deepEqual(ikAt(ik, 1, 0)?.slice(27, 36), hand);
});
test('interleaved poses select one position per cast member and retain secondary-motion steps on seek', () => {
  const motion = { actors: 2, rate: 60, frames: 10, duration: 10 / 60, stride: 142, hashes: ['9'] };
  const layout = {
    frames: Array.from({ length: 10 }, () => [
      [0, 1, 2, 3, 4, 5],
      [6, 7, 8, 9, 10, 11],
    ]),
  };
  const data = new Float32Array(10 * 142 * 2);
  data[19 * 142 + 141] = 0.75;
  const outfit = { body: 'body', hair: 'hair', face: 'face' };
  const actors = poses(motion, layout, data)(9, [outfit, outfit], -1);
  assert.deepEqual(actors[1].values, [0.75]);
  assert.deepEqual(actors[0].values, [0]);
  assert.equal(actors[1].history.length, 6);
  assert.equal(actors[1].transform.position.z, 8);
  assert.throws(() => poses(motion, layout, data.slice(1)));
});

test('the carousel follows showcase category and song order without losing films and alternate casts', () => {
  const base: Song = {
    id: 'hsm-001',
    kind: 'live',
    name: 'First',
    singer: 'A',
    category: 'hsm',
    categoryOrder: 100,
    order: 10,
    cast: [],
    duration: 30,
    selectableStageIds: [],
    notSelectableStageTypes: [],
  };
  const film: Song = { ...base, id: 'mv-001', kind: 'movie', order: 1 };
  const alternate: Song = { ...base, id: 'hsm-001-unit', category: 'other', singer: 'B', order: 11 };
  const quiet = { ...base, id: 'hsm-001-noaudience', audience: false };
  const moon: Song = { ...base, id: 'moon-001', name: 'Third', category: 'moon', categoryOrder: 5 };
  const second = { ...base, id: 'hsm-002', name: 'Second', categoryOrder: 200 };
  const tracks = playableSongs([film, alternate, moon, second, quiet, base]);
  const groups = groupSongs(tracks);
  assert.deepEqual(
    groups.map((g) => g.name),
    ['First', 'Second', 'Third']
  );
  assert.deepEqual(
    groups[0].versions.map((s) => s.id),
    [base.id, alternate.id, film.id]
  );
  assert.equal(groups[0].versions[0].quietVersion, quiet);
  assert.equal(groupSongs(tracks.filter((s) => s.category === 'other'))[0].versions[0], alternate);
  assert.equal(groupSongs(tracks.filter((s) => s.kind === 'movie'))[0].versions[0], film);
  assert.deepEqual(playableSongs([quiet]), [quiet]);
});
test('quiet mixes share motion and music and keep small-stage blocking without crowd audio', () => {
  const venue = { id: 'hall-00', type: 2 } as Venue;
  const house = { id: 'house-00', type: 1 } as Venue;
  const song = {
    id: 'moon-001',
    small: ['camera.json', 'layout.json', 'audio.json', 'lighting.json'],
    quietVersion: { id: 'moon-001-noaudience' },
  } as Song;
  for (const file of ['audio.json', 'camera.json', 'lighting.json', 'layout.json']) {
    assert.equal(trackPath(song, venue, file, true), 'mv/moon-001-noaudience/' + file);
    assert.equal(
      trackPath(song, house, file, true),
      'mv/moon-001-' + (file === 'audio.json' ? 'noaudience' : 'small') + '/' + file
    );
  }
  for (const file of ['motion/index.json', 'motion/frames.bin', 'sud_music_short_moon-001.flac'])
    assert.equal(trackPath(song, venue, file, true), trackPath(song, venue, file, false));
});
