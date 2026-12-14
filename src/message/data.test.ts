import assert from 'node:assert/strict';
import test from 'node:test';
import { messageText, orderMessageLines, resolveMessageRoute } from './data';
import type { MessageLine } from './types';

const line = (id: string, nextIds: string[], choiceText = ''): MessageLine => ({
  id, nextIds, choiceText, text: id, characterId: '', stampUrl: null, imageUrl: null, phoneId: null,
});

test('message, reply and phone previews expand the manager name only on Japanese lines', () => {
  const source = '{user}さん、\\n{user}さん！';
  assert.equal(messageText(source), 'マネージャーさん、\nマネージャーさん！');
  assert.equal(messageText(source, '  \n '), messageText(source));
  assert.equal(messageText(source, '经纪人！'), '经纪人！');
  assert.equal(messageText(source, '您好，\\n{user}'), '您好，\n{user}');
});

test('message preview follows graph order and waits for each reply', () => {
  const messages = [line('10', []), line('2-b', ['10'], '乙'), line('1', ['2-a', '2-b']), line('2-a', ['10'], '甲')];
  const waiting = resolveMessageRoute(messages, '1');
  assert.deepEqual(waiting.lines.map(item => item.id), ['1']);
  assert.equal(waiting.choiceAt, '1');
  assert.deepEqual(waiting.choices.map(item => item.id), ['2-a', '2-b']);
  assert.deepEqual(resolveMessageRoute(messages, '1', { '1': '2-b' }).lines.map(item => item.id), ['1', '2-b', '10']);
  assert.deepEqual(resolveMessageRoute(messages, '1', { '1': 'wrong' }).choices, waiting.choices);
});

test('single reply still waits for user selection and handles a telephone-only thread', () => {
  assert.equal(resolveMessageRoute([line('1', ['2']), line('2', [], '好')], '1').choices[0].id, '2');
  assert.deepEqual(resolveMessageRoute([], null), { lines: [], choices: [], choiceAt: null });
});

test('corrupt references and cycles cannot hang the preview', () => {
  assert.throws(() => resolveMessageRoute([line('1', ['2'])], '1'), /接续/);
  assert.throws(() => resolveMessageRoute([line('1', ['1'])], '1'), /接续/);
});

test('editor order keeps reply options together before their shared continuation', () => {
  const messages = [line('10', ['11']), line('11', []), line('2-b', ['4-b'], '乙'),
    line('1', ['2-a', '2-b']), line('2-a', ['3-a'], '甲'), line('4-b', ['10']),
    line('3-a', ['4-a']), line('4-a', ['10'])];
  const ordered = orderMessageLines(messages, '1').map(item => item.id);
  assert.deepEqual(ordered, ['1', '2-a', '2-b', '3-a', '4-b', '4-a', '10', '11']);
  assert.deepEqual(orderMessageLines([...messages].reverse(), '1').map(item => item.id), ordered);
  assert.deepEqual(orderMessageLines([], null), []);
});

test('editor order rejects a disconnected graph instead of silently losing lines', () => {
  assert.throws(() => orderMessageLines([line('1', []), line('2', [])], '1'), /接续/);
  assert.throws(() => orderMessageLines([line('1', ['2']), line('2', ['1'])], '1'), /接续/);
  assert.throws(() => orderMessageLines([line('1', ['2'])], '1'), /接续/);
});
