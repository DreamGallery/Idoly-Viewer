import test from 'node:test';
import assert from 'node:assert/strict';
import { exportTranslations, importTranslations, type Line, type Mapping, type Talk } from './translations';

const line = (id: string, text: string, manager = false): Line => ({
  id,
  text,
  manager,
  zh: '旧译文',
  voice: '',
  motion: '',
  face: '',
});
const talk: Talk = {
  id: 'talk-01',
  actor: 'abc',
  title: '挨拶',
  zhTitle: '问候',
  lines: [
    line('managerCallText', 'おはよう', true),
    line('characterArrivalText', '{user}さん！'),
    line('managerText', '元気？', true),
    line('voice-one', 'はい！\nありがとう'),
  ],
};
const patternKey = 'bk1:[["characterId","char-abc"],["patternId","call-01"]]';
const talkKey = 'bk1:[["homeTalkId","talk-01"]]';
const selector = 'characterTalks[key={"voiceAssetId":"voice-one"}].text';
const mapping: Mapping = {
  HomeTalkCallPattern: {
    key: patternKey,
    fields: { managerCallText: ['managerCallText'], characterArrivalText: ['characterArrivalText'] },
  },
  HomeTalk: {
    key: talkKey,
    fields: { managerText: ['managerText', 'choiceText'], 'voice-one': [selector] },
  },
};
const load = (data: unknown) => importTranslations(talk, mapping, JSON.stringify(data));
const changes = {
  managerCallText: { text: 'おはよう', zh: '早上好' },
  characterArrivalText: { text: '{user}さん！', zh: '{user}！' },
  managerText: { text: '元気？', zh: '还好吗？' },
  'voice-one': { text: 'はい！\nありがとう', zh: '嗯！\n谢谢' },
};

test('HomeTalk round trips all fields with the original pattern, voice selectors and player tokens', () => {
  const raw = exportTranslations(talk, mapping, changes);
  assert.deepEqual(JSON.parse(raw), {
    HomeTalkCallPattern: { [patternKey]: { managerCallText: '早上好', characterArrivalText: '{user}！' } },
    HomeTalk: { [talkKey]: { managerText: '还好吗？', choiceText: '还好吗？', [selector]: '嗯！\n谢谢' } },
  });
  assert.deepEqual(importTranslations(talk, mapping, '\uFEFF' + raw), changes);
});

test('editor line breaks become single JSON escapes and round trip as LF', () => {
  for (const newline of ['\n', '\r\n', '\r']) {
    const value = { text: changes['voice-one'].text, zh: '辛苦了。' + newline + '谢谢！' };
    const raw = exportTranslations(talk, mapping, { 'voice-one': value });
    assert.ok(raw.includes('辛苦了。\\n谢谢！'));
    assert.equal(JSON.parse(raw).HomeTalk[talkKey][selector], '辛苦了。\n谢谢！');
    assert.equal(importTranslations(talk, mapping, raw)['voice-one'].zh, '辛苦了。\n谢谢！');
  }
});

test('empty fields stay untranslated even with legacy translations or old source-filled exports', () => {
  const raw = exportTranslations(talk, mapping, {});
  const data = JSON.parse(raw);
  assert.deepEqual(data.HomeTalk[talkKey], { managerText: '', choiceText: '', [selector]: '' });
  const empty = Object.fromEntries(talk.lines.map((l) => [l.id, { text: l.text, zh: '' }]));
  assert.deepEqual(load(data), empty);
  data.HomeTalkCallPattern[patternKey].managerCallText = '   ';
  data.HomeTalkCallPattern[patternKey].characterArrivalText = '{user}さん！';
  data.HomeTalk[talkKey][selector] = 'はい！\r\nありがとう';
  assert.deepEqual(load(data), empty);
});

test('one full project table updates only the current conversation and supplied dialogue fields', () => {
  const data = {
    [talkKey]: { choiceText: '还好吗？', title: '问候', displayConditionDescription: '条件' },
    'bk1:[["homeTalkId","talk-02"]]': { managerText: '另一段对话' },
  };
  assert.deepEqual(load(data), { managerText: changes.managerText });
  assert.deepEqual(load({ HomeTalk: data }), { managerText: changes.managerText });
  assert.deepEqual(load({ [patternKey]: { managerCallText: '早上好' } }), {
    managerCallText: changes.managerCallText,
  });
  assert.deepEqual(load({ [talkKey]: { managerText: '', choiceText: '还好吗？' } }), {
    managerText: changes.managerText,
  });
  assert.deepEqual(load({ [talkKey]: { [selector]: '嗯！\r\n谢谢' } }), {
    'voice-one': changes['voice-one'],
  });
});

test('broken, mixed and unrelated input never silently overrides the current text', () => {
  assert.throws(() => importTranslations(talk, mapping, '{'), /格式/);
  for (const bad of [
    null,
    [],
    {},
    { HomeTalk: null },
    { HomeTalk: [] },
    { [talkKey]: [1] },
    { [talkKey]: {} },
    { [talkKey]: { choiceText: 1 } },
    { [talkKey]: { title: '只有标题' } },
    { [talkKey]: { choiceText: '好' }, 'bk1:[["homeTalkId","talk-02"]]': [] },
    { [talkKey]: { wrongSelector: '未知行' } },
    { [talkKey + '-wrong']: { managerText: '另一段' } },
    { HomeTalk: { [talkKey]: { choiceText: '好' } }, HomeTalkCallPattern: { [patternKey + '-wrong']: {} } },
    { HomeTalk: { [talkKey]: { choiceText: '好' } }, wrongTable: {} },
  ])
    assert.throws(() => load(bad), /格式|不匹配/);
  assert.throws(() => load({ [talkKey]: { managerText: '好', choiceText: '不好' } }), /冲突/);
  assert.throws(
    () => exportTranslations(talk, mapping, { managerText: { text: '旧原文', zh: '好' } }),
    /不匹配/
  );
  assert.throws(() => exportTranslations({ ...talk, id: 'talk-02' }, mapping, changes), /不匹配/);
});

test('HomeTalk accepts a translated title and preserves the original token in the draft', () => {
  const imported = load({ [patternKey]: { characterArrivalText: '经纪人！' } });
  assert.deepEqual(imported, { characterArrivalText: { text: '{user}さん！', zh: '经纪人！' } });
  const data = JSON.parse(exportTranslations(talk, mapping, imported));
  assert.equal(data.HomeTalkCallPattern[patternKey].characterArrivalText, '经纪人！');
});

test('HomeTalk cannot add or duplicate player tokens', () => {
  assert.throws(() => load({ [patternKey]: { managerCallText: '{user}！' } }), /占位符/);
  assert.throws(
    () =>
      exportTranslations(talk, mapping, {
        characterArrivalText: { ...changes.characterArrivalText, zh: '{user}{user}！' },
      }),
    /占位符/
  );
});
