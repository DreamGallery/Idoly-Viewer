import assert from 'node:assert/strict';
import test from 'node:test';
import { buildSpeakerAvatarMap, resolveSpeaker } from './speaker-avatars';

test('player placeholders resolve to Makino while ambiguous first names stay unresolved', () => {
  const catalog = { characters: [], speaker_avatars: [
    { id: 'koh', name: '牧野航平', aliases: ['牧野', '{user}'], avatar: '/koh.webp' },
    { id: 'konyui', name: '平泽唯', aliases: ['唯'], avatar: '/konyui.webp' },
    { id: 'kyui', name: '古手川唯', aliases: ['唯'], avatar: '/kyui.webp' },
  ] };
  assert.equal(resolveSpeaker(catalog, '{user}？')?.id, 'koh');
  assert.equal(resolveSpeaker(catalog, '牧 野')?.id, 'koh');
  assert.equal(resolveSpeaker(catalog, '唯'), undefined);
  assert.equal(resolveSpeaker(catalog, ''), undefined);
});

test('script thumbnails require matching row ID, speaker and original text', () => {
  const rows = [{ id: '1:text:1', name: '？？？', text: '一' }, { id: '2:text:1', name: '？？？', text: '二' }];
  const result = buildSpeakerAvatarMap(rows, [
    { row_id: '1:text:1', speaker: '？？？', text: '一', url: '/a.webp' },
    { row_id: '2:text:1', speaker: '？？？', text: '旧原文', url: '/b.webp' },
  ]);
  assert.deepEqual([...result], [['1:text:1', '/a.webp']]);
});
