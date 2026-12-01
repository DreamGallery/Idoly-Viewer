import test from 'node:test';
import assert from 'node:assert/strict';
import { emptyMessageDraft, exportMessageTranslations, messageDraftKey, parseMessageDraft } from './drafts';
import type { MessageThread } from './types';

const thread: MessageThread = { id: 'message-test', contactId: 'group-test', title: 'Test', rootId: '1', sourceSha256: 'source-v1',
  messages: [{ id: '1', characterId: '', text: 'はい', choiceText: 'はい', nextIds: [], imageUrl: null, stampUrl: null, phoneId: null }],
  phones: [{ id: 'phone-test', assetId: 'phone-asset', characterId: 'char-szk', title: 'Test', audioUrl: null, sourceSha256: 'audio-v1', cues: [] }],
};
test('message drafts retain edits and temporary invalid timings without modifying original data', () => {
  const draft = emptyMessageDraft(thread);
  draft.messages['1'] = { text: '好的', choiceText: '好' };
  draft.phones['phone-test'] = [{ startMs: 2000, endMs: 1000, text: '', translation: '正在调时间' }];
  assert.deepEqual(parseMessageDraft(JSON.stringify(draft), thread), draft);
  assert.equal(thread.messages[0].text, 'はい');
  assert.deepEqual(thread.phones[0].cues, []);
});
test('a changed original or audio snapshot does not overwrite the old draft key', () => {
  const raw = JSON.stringify(emptyMessageDraft(thread));
  const updated = { ...thread, sourceSha256: 'source-v2' };
  assert.notEqual(messageDraftKey(thread), messageDraftKey(updated));
  assert.throws(() => parseMessageDraft(raw, updated), /不匹配/);
});
test('imports reject unrelated message and telephone edits and invalid types', () => {
  const draft = emptyMessageDraft(thread);
  draft.messages.unknown = { text: 'wrong', choiceText: '' };
  assert.throws(() => parseMessageDraft(JSON.stringify(draft), thread), /格式/);
  draft.messages = {}; draft.phones.unknown = [];
  assert.throws(() => parseMessageDraft(JSON.stringify(draft), thread), /格式/);
});
test('message export uses MasterDB field selectors and omits unfinished empty translations', () => {
  const draft = emptyMessageDraft(thread);
  assert.deepEqual(JSON.parse(exportMessageTranslations(thread, draft)), { 'message-test': {} });
  draft.messages['1'] = { text: '好的\n', choiceText: '好' };
  assert.deepEqual(JSON.parse(exportMessageTranslations(thread, draft)), { 'message-test': {
    'details[key={"messageDetailId":"1"}].text': '好的',
    'details[key={"messageDetailId":"1"}].choiceText': '好',
  } });
});
