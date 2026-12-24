import test from 'node:test';
import assert from 'node:assert/strict';
import { subtitleLines } from '../replay/dialogue';
import { modelBuffer, modelOutput } from '../replay/viewport';
import { talkCamera, type HomeCamera } from './camera';

test('an untranslated HomeTalk line always shows just the original with the Japanese title', () => {
  for (const mode of ['original', 'translation', 'bilingual'] as const) {
    const caption = subtitleLines('home', mode, '{user}さん！', '  \n ');
    assert.equal(caption.text, 'マネージャーさん！');
    assert.equal(caption.original, '');
    assert.equal(caption.translated, false);
    assert.deepEqual(caption.pairs, []);
  }
});

test('only the HomeTalk source substitutes the name, including in a bilingual caption', () => {
  const source = 'ねえ、{user}さん';
  assert.equal(subtitleLines('home', 'original', source, '经纪人').text, 'ねえ、マネージャーさん');
  for (const text of ['你好，经纪人', '你好，{user}']) {
    assert.equal(subtitleLines('home', 'translation', source, text).text, text);
    const both = subtitleLines('home', 'bilingual', source, text);
    assert.deepEqual(both.pairs, [{ source: 'ねえ、マネージャーさん', text }]);
  }
});

test('entrance pitch and actor height use the same lens in the room and actor views', () => {
  const track: HomeCamera = {
    rate: 30,
    pitch: [24, 20, 4],
    position: [-1, 1, -2],
    actorPosition: [1, 0, -2],
    yaw: 90,
    actorYaw: -90,
    focalLength: 35,
    scale: { ktn: 1.05 },
  };
  const { capture, camera } = talkCamera(track, 'ktn', 0.5 / 30);
  assert.equal(camera.focalLength, capture.focalLength);
  assert.equal(capture.transform.rotation.x, 22);
  assert.deepEqual(camera.transform.rotation, { x: 22, y: 180, z: 0 });
  assert.deepEqual(capture.transform.position, { x: -1.1, y: 1.05, z: -2 });
  assert.ok(Math.abs(camera.transform.position.x) < 1e-8);
  assert.equal(camera.transform.position.y, 1.05);
  assert.equal(camera.transform.position.z, 2.1);
  assert.equal(talkCamera(track, 'other', -1).camera.transform.rotation.x, 24);
  const end = talkCamera(track, 'other', 12);
  assert.equal(end.camera.transform.rotation.x, 4);
  assert.equal(end.capture.transform.rotation.x, 4);
  assert.equal(end.camera.transform.position.y, 1);
});

test('HomeTalk preserves the Test portrait aspect independently of fitting room quality', () => {
  const pane = { width: 325, height: 724 };
  assert.deepEqual(modelOutput(pane, 'auto', true), { width: 540, height: 1202 });
  assert.deepEqual(modelBuffer(pane, { resolution: 720, aa: 'fxaa' }, true), { width: 720, height: 1603 });
  assert.deepEqual(modelBuffer(pane, { resolution: 720, aa: 'ssaa-fxaa' }, true), {
    width: 1440,
    height: 3206,
  });
  assert.deepEqual(modelOutput({ width: 360, height: 640 }, 720, true), { width: 720, height: 1280 });
  assert.deepEqual(modelOutput(pane, 720), { width: 720, height: 1280 });
});
