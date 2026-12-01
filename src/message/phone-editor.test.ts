import test from 'node:test';
import assert from 'node:assert/strict';
import { cueIssues, exportPhoneJson, exportPhoneSrt, phoneSubtitleAt, phoneTime, splitPhoneCue } from './phone-editor';

test('subtitle split retains ASR context and divides the translation at the caret', () => {
  const original = { startMs: 500, endMs: 5500, text: 'こんにちは。元気？', translation: '你好。还好吗？' };
  assert.deepEqual(splitPhoneCue(original, 2600, 3), [
    { startMs: 500, endMs: 2600, text: 'こんにちは。元気？', translation: '你好。' },
    { startMs: 2600, endMs: 5500, text: '', translation: '还好吗？' },
  ]);
  assert.equal(original.endMs, 5500);
  assert.equal(splitPhoneCue(original, 5500, 3), null);
  assert.equal(splitPhoneCue(original, 520, 3), null);
});

test('invalid, overlapping and out-of-audio timing cannot be exported', () => {
  const cues = [
    { startMs: -20, endMs: 300, text: 'a' },
    { startMs: 200, endMs: 400, text: 'b' },
    { startMs: 500, endMs: 800, text: 'c' },
    { startMs: 900, endMs: Number.NaN, text: 'd' },
  ];
  assert.equal(cueIssues(cues, 600).size, 4);
  assert.throws(() => exportPhoneSrt(cues, 600), /修正字幕时间/);
});

test('SRT exports exact milliseconds, translated text and source fallback', () => {
  assert.equal(exportPhoneSrt([
    { startMs: 625, endMs: 7705, text: '原文', translation: '第一行\n第二行\n\n' },
    { startMs: 9000, endMs: 10650, text: '次の文' },
    { startMs: 11000, endMs: 12000, text: '', translation: '' },
  ]), '1\n00:00:00,625 --> 00:00:07,705\n第一行\n第二行\n\n2\n00:00:09,000 --> 00:00:10,650\n次の文\n');
  assert.equal(phoneTime(61235, true), '01:01.235');
  assert.deepEqual(JSON.parse(exportPhoneJson([{ startMs: 0, endMs: 500, text: '原文', translation: '译文\n\n' }])), [{ startMs: 0, endMs: 500, text: '译文' }]);
});

test('subtitle selection respects gaps and shared boundaries', () => {
  const cues = [{ startMs: 200, endMs: 1000, text: 'a' }, { startMs: 1000, endMs: 2000, text: 'b' }];
  assert.equal(phoneSubtitleAt(cues, 0), undefined);
  assert.equal(phoneSubtitleAt(cues, 999)?.text, 'a');
  assert.equal(phoneSubtitleAt(cues, 1000)?.text, 'b');
  assert.equal(phoneSubtitleAt(cues, 2000), undefined);
});
