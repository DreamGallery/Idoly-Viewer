function encode(canvas: HTMLCanvasElement): Promise<Blob> {
  return new Promise((resolve, reject) => {
    canvas.toBlob(blob => blob ? resolve(blob) : reject(Error('No image')), 'image/png');
  });
}

function currentFrame(video: HTMLVideoElement) {
  return !video.seeking && video.readyState >= video.HAVE_CURRENT_DATA &&
    video.videoWidth > 0 && video.videoHeight > 0;
}

export async function captureMovie(video: HTMLVideoElement) {
  // A paused seek updates currentTime before its frame has been decoded.
  // Wait for that frame without starting playback or capturing the old one.
  if (video.error) throw Error('No frame');
  if (!currentFrame(video)) {
    await new Promise<void>((resolve, reject) => {
      const controller = new AbortController();
      const timer = setTimeout(fail, 5000);
      function finish() {
        controller.abort();
        clearTimeout(timer);
      }
      function fail() {
        finish();
        reject(Error('No frame'));
      }
      function ready() {
        if (!currentFrame(video)) return;
        finish();
        resolve();
      }
      const options = { signal: controller.signal };
      for (const event of ['seeked', 'loadeddata', 'canplay']) video.addEventListener(event, ready, options);
      for (const event of ['emptied', 'error', 'abort']) video.addEventListener(event, fail, options);
    });
  }
  const canvas = video.ownerDocument.createElement('canvas');
  canvas.width = video.videoWidth;
  canvas.height = video.videoHeight;
  canvas.getContext('2d')!.drawImage(video, 0, 0);
  return encode(canvas);
}

// ReplayPresented is dispatched at WaitForEndOfFrame. Take the snapshot before
// the browser composites and discards the WebGL back buffer. This also works
// with the original input kit, without preserving every frame on the GPU.
export function captureConcert(canvas: HTMLCanvasElement, signal: AbortSignal, requestFrame: () => void) {
  return new Promise<Blob>((resolve, reject) => {
    signal.throwIfAborted();
    const observer = new MutationObserver(() => {
      cleanup();
      resolve(encode(canvas));
    });
    function cleanup() {
      observer.disconnect();
      window.clearTimeout(timer);
      signal.removeEventListener('abort', cancel);
    }
    function cancel() {
      cleanup();
      reject(signal.reason ?? Error('Frame unavailable'));
    }
    const timer = window.setTimeout(cancel, 4000);
    signal.addEventListener('abort', cancel, { once: true });
    observer.observe(canvas, { attributeFilter: ['data-presented-us'] });
    try {
      requestFrame();
    } catch (error) {
      cleanup();
      reject(error);
    }
  });
}

export function downloadShot(image: Blob, song: string, seconds: number) {
  const link = document.createElement('a');
  const stamp = Math.round(seconds * 1000);
  link.download = song.replace(/[^a-z0-9_-]/gi, '_') + '-' + stamp + 'ms.png';
  const url = URL.createObjectURL(image);
  link.href = url;
  document.body.append(link);
  try {
    link.click();
    return url;
  } finally {
    link.remove();
    // The animation and the browser's asynchronous download share this PNG.
    window.setTimeout(() => URL.revokeObjectURL(url), 30_000);
  }
}

type Frame = Pick<HTMLElement, 'offsetLeft' | 'offsetTop' | 'offsetWidth' | 'offsetHeight'>;

// Measure in the player's own coordinates, before the portrait fullscreen turn.
// The rendered surface can be letterboxed inside the player.
export function shotOrigin(surface: Frame | null, thumbnail: Frame) {
  if (!surface || !surface.offsetWidth || !surface.offsetHeight || !thumbnail.offsetWidth || !thumbnail.offsetHeight) {
    return 'none';
  }
  const x = surface.offsetLeft - thumbnail.offsetLeft;
  const y = surface.offsetTop - thumbnail.offsetTop;
  const sx = surface.offsetWidth / thumbnail.offsetWidth;
  const sy = surface.offsetHeight / thumbnail.offsetHeight;
  return `translate(${x}px, ${y}px) scale(${sx}, ${sy})`;
}
