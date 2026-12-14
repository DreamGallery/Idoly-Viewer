import assert from 'node:assert/strict';
import test from 'node:test';
import { buildSpeakerAvatarMap, loveSpeakerAvatar, resolveSpeaker } from './speaker-avatars';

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

test('love uses the HomeTalk chibi after a name is revealed, including nicknames', () => {
  const source = '/api/media/image/img_chr_adv_ngs-00.webp?release=1';
  for (const name of ['？？？', '???', '? ？', '{user}', '']) {
    assert.equal(loveSpeakerAvatar(name, source), undefined);
  }
  for (const name of ['伊吹渚', '渚']) {
    assert.equal(loveSpeakerAvatar(name, source), '/images/characters/chibi/ngs.png');
  }
  const guest = '/api/media/image/img_mob_adv_mmob2_mmob2-00.webp';
  assert.equal(loveSpeakerAvatar('？？？', guest), undefined);
  assert.equal(loveSpeakerAvatar('鈴木', guest), guest);
});

test('love history shows the scripted thumbnail for a masked speaker only in the log', () => {
  const silhouette = '/api/media/image/img_mob_adv_wmob1_wmob1-00.webp';
  const character = '/api/media/image/img_chr_adv_yu-00.webp';
  for (const name of ['？？？', '???', '? ？']) {
    for (const thumbnail of [silhouette, character, undefined]) {
      assert.equal(loveSpeakerAvatar(name, thumbnail), undefined);
      assert.equal(loveSpeakerAvatar(name, thumbnail, true), thumbnail);
    }
  }
  assert.equal(loveSpeakerAvatar('優', character, true), '/images/characters/chibi/yu.png');
  assert.equal(loveSpeakerAvatar('{user}', character, true), undefined);
  assert.equal(loveSpeakerAvatar('', character, true), undefined);
});
