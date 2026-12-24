import assert from 'node:assert/strict';
import test from 'node:test';
import { captureConcert, captureMovie, shotOrigin } from './screenshot';

test('the screenshot starts at the rendered picture, even with fullscreen letterboxing', () => {
  const preview = { offsetLeft: 16, offsetTop: 265, offsetWidth: 160, offsetHeight: 90 };
  const picture = { offsetLeft: 80, offsetTop: 0, offsetWidth: 640, offsetHeight: 360 };
  assert.equal(shotOrigin(picture, preview), 'translate(64px, -265px) scale(4, 4)');
  assert.equal(shotOrigin({ ...picture, offsetLeft: 0, offsetTop: 60 }, preview),
    'translate(-16px, -205px) scale(4, 4)');
});

test('a hidden or detached player cannot yield a non-finite screenshot transform', () => {
  const box = { offsetLeft: 0, offsetTop: 0, offsetWidth: 640, offsetHeight: 360 };
  assert.equal(shotOrigin(null, box), 'none');
  assert.equal(shotOrigin(box, { ...box, offsetWidth: 0 }), 'none');
  assert.equal(shotOrigin({ ...box, offsetHeight: 0 }, box), 'none');
});

function movie() {
  const frames: number[] = [];
  const canvas = {
    width: 0, height: 0,
    getContext: () => ({ drawImage: (video: HTMLVideoElement) => frames.push(video.currentTime) }),
    toBlob: (send: BlobCallback, type: string) => send(new Blob(['image'], { type })),
  };
  const source = Object.assign(new EventTarget(), {
    videoWidth: 1920, videoHeight: 1080, currentTime: 12, readyState: 2, HAVE_CURRENT_DATA: 2,
    seeking: false, ownerDocument: { createElement: () => canvas },
  });
  return { video: source as unknown as HTMLVideoElement, source, frames, canvas };
}

test('a paused 2D MV can be captured immediately at its native resolution', async () => {
  const { video, frames, canvas } = movie();
  const shot = await captureMovie(video);
  assert.equal(shot.type, 'image/png');
  assert.deepEqual([canvas.width, canvas.height], [1920, 1080]);
  assert.deepEqual(frames, [12]);
});

test('a screenshot while seeking waits for the new decoded frame', async () => {
  const { video, source, frames } = movie();
  source.seeking = true;
  const pending = captureMovie(video);
  source.dispatchEvent(new Event('canplay'));
  source.readyState = 1;
  source.seeking = false;
  source.dispatchEvent(new Event('seeked'));
  await Promise.resolve();
  assert.deepEqual(frames, []);
  source.readyState = 2;
  source.currentTime = 63;
  source.dispatchEvent(new Event('loadeddata'));
  await pending;
  source.dispatchEvent(new Event('canplay'));
  assert.deepEqual(frames, [63]);
});

test('changing songs or unloading a video never captures the following song', async () => {
  for (const event of ['emptied', 'error', 'abort']) {
    const { video, source, frames } = movie();
    source.seeking = true;
    const pending = captureMovie(video);
    source.dispatchEvent(new Event(event));
    source.seeking = false;
    source.dispatchEvent(new Event('seeked'));
    await assert.rejects(pending, /No frame/);
    assert.deepEqual(frames, []);
  }
});

test('leaving a concert prevents requesting another WebGL frame', async () => {
  const controller = new AbortController();
  controller.abort(Error('closed'));
  await assert.rejects(captureConcert({} as HTMLCanvasElement, controller.signal, () => assert.fail()), /closed/);
});
