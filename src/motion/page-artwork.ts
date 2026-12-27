import { holdPageArtwork } from './page-motion';

const artwork = 'img[src], svg image[href], [data-page-mask]';

function source(element: Element) {
  if (element instanceof HTMLImageElement) return (element.srcset && element.currentSrc) || element.src;
  return element.getAttribute('data-page-mask') || element.getAttribute('href') || '';
}

async function decode(element: Element, signal: AbortSignal) {
  const image = element instanceof HTMLImageElement ? element : new Image();
  if (image !== element) {
    if (element.hasAttribute('data-page-mask')) image.crossOrigin = 'anonymous';
    image.src = source(element);
  }
  // Some engines reject decode() while a lazy image still has no current request.
  if (!image.complete) {
    await new Promise<void>(resolve => {
      const finish = () => resolve();
      image.addEventListener('load', finish, { once: true, signal });
      image.addEventListener('error', finish, { once: true, signal });
    });
  }
  if (!signal.aborted && image.naturalWidth) await image.decode();
}

// Observe only while the curtain is waiting. Scroll containers and carousel
// windows clip their children, so a viewport bounding box alone isn't enough.
export function waitForArtwork(root: HTMLElement) {
  const seen = new WeakMap<Element, string>();
  const measuring = new Map<Element, () => void>();
  const pending = new Set<() => void>();
  const controller = new AbortController();
  const { signal } = controller;
  let frame = 0;
  let fonts: Promise<FontFaceSet> | undefined;

  function waitFor(request: Promise<unknown>) {
    const release = holdPageArtwork();
    function done() {
      if (pending.delete(done)) release();
    }
    pending.add(done);
    void request.then(done, done);
  }
  function checkFonts() {
    if (document.fonts.status !== 'loading' || document.fonts.ready === fonts) return;
    fonts = document.fonts.ready;
    waitFor(fonts);
  }
  const visible = new IntersectionObserver(entries => {
    for (const { target, isIntersecting } of entries) {
      const release = measuring.get(target);
      if (isIntersecting && root.contains(target) && target.getClientRects().length) {
        visible.unobserve(target);
        waitFor(decode(target, signal));
      }
      measuring.delete(target);
      release?.();
    }
    checkFonts();
  });
  function check() {
    for (const element of root.querySelectorAll(`main :is(${artwork})`)) {
      if (element.closest('dialog:not([open]), [hidden]')) continue;
      const url = source(element);
      if (!url || seen.get(element) === url || url.startsWith('#')) continue;
      seen.set(element, url);
      // A small, explicitly eager set can extend past a phone's first screen.
      // Keep the normal timeout and leave long, lazy galleries viewport-bound.
      if (element.hasAttribute('data-page-artwork')) {
        waitFor(decode(element, signal));
        continue;
      }
      // Eager artwork can be in the very first layout after Suspense. WebKit
      // can report an empty intersection for that paint under the curtain.
      if (!(element instanceof HTMLImageElement && element.loading === 'lazy')) {
        const bounds = element.getBoundingClientRect();
        if (bounds.width && bounds.height && bounds.left < innerWidth && bounds.right > 0 &&
            bounds.top < innerHeight && bounds.bottom > 0) {
          waitFor(decode(element, signal));
          continue;
        }
      }
      if (!measuring.has(element)) {
        measuring.set(element, holdPageArtwork());
        visible.observe(element);
      }
    }
    checkFonts();
  }
  function scheduleCheck(changes: MutationRecord[]) {
    if (frame) return;
    // Text updates and list counters must not keep reserving an extra frame.
    if (!changes.some(change => change.type === 'attributes' || Array.from(change.addedNodes).some(
      node => node instanceof Element && (node.matches(artwork) || node.querySelector(artwork))
    ))) return;
    // Reserve the frame before a suspended component releases its loading token.
    const release = holdPageArtwork();
    pending.add(release);
    frame = requestAnimationFrame(() => {
      frame = 0;
      check();
      pending.delete(release);
      release();
    });
  }
  const observer = new MutationObserver(scheduleCheck);
  observer.observe(root, {
    subtree: true, childList: true, attributes: true, attributeFilter: ['src', 'srcset', 'href', 'hidden', 'data-page-mask'],
  });
  document.fonts.addEventListener('loading', checkFonts, { signal });
  // The shared background lives on body::before, outside the route subtree.
  for (const link of document.head.querySelectorAll<HTMLLinkElement>('link[rel="preload"][as="image"]')) {
    if (!link.media || matchMedia(link.media).matches) waitFor(decode(link, signal));
  }
  check();
  return () => {
    controller.abort();
    observer.disconnect();
    visible.disconnect();
    cancelAnimationFrame(frame);
    for (const release of measuring.values()) release();
    for (const done of pending) done();
  };
}
