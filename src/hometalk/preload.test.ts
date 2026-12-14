import test from 'node:test';
import assert from 'node:assert/strict';
import { talkPlan, room } from './preload';
import { linePlayback } from './voice';

test('HomeTalk plans only the selected conversation, including arrival, facial and standby clips', () => {
  const idle = 'mot_all_chr_ktn_idle-001_pose';
  const line = {
    manager: false,
    text: '',
    zh: '',
    voice: 'sample',
    motion: '',
    face: '',
    voiceUrl: '/a/voice.bin#ip1.a',
  };
  const plan = talkPlan(
    {
      id: 'selected',
      actor: 'ktn',
      title: '',
      zhTitle: '',
      lines: [
        { ...line, id: 'managerCallText', manager: true, voiceUrl: 'unused' },
        { ...line, id: 'characterArrivalText', motion: 'arrive', face: 'smile' },
        { ...line, id: 'managerText', manager: true, voiceUrl: 'unused' },
        { ...line, id: 'answer', motion: 'reply', voiceUrl: '/a/voice.bin#ip1.b' },
      ],
    },
    [idle, 'arrive', 'smile', 'reply', 'other']
  );
  assert.equal(plan.cast.size, 1);
  assert.deepEqual([...plan.rooms], [room]);
  assert.deepEqual(plan.motions, new Set([idle, 'arrive', 'smile', 'reply']));
  assert.deepEqual(plan.speech, new Set(['/a/voice.bin#ip1.a', '/a/voice.bin#ip1.b']));
  assert.deepEqual(plan.audio, plan.speech);
  assert.ok(plan.stage);
});

test('pausing a HomeTalk line preserves its offset and skips stale completion callbacks', () => {
  const starts: number[] = [];
  const nodes: { onended?: () => void }[] = [];
  const context = {
    currentTime: 10,
    createBufferSource: () => {
      const node = {
        onended: undefined,
        connect() {},
        disconnect() {},
        start(_time: number, offset: number) {
          starts.push(offset);
        },
        stop() {},
      };
      nodes.push(node);
      return node;
    },
  };
  const voice = linePlayback(
    { context: context as unknown as AudioContext, buffers: new Map([['cue', {} as AudioBuffer]]) },
    'cue'
  );
  let done = 0;
  voice.play(() => done++);
  const stale = nodes[0].onended!;
  context.currentTime = 10.5;
  voice.pause();
  context.currentTime = 30;
  assert.equal(voice.position(), 0.5);
  voice.play(() => done++);
  stale();
  assert.equal(done, 0);
  context.currentTime += 1;
  assert.equal(voice.position(), 1.5);
  nodes[1].onended!();
  assert.equal(done, 1);
  voice.rewind();
  voice.play(() => done++);
  assert.deepEqual(starts, [0, 0.5, 0]);
  voice.pause();
});
