import { useLayoutEffect, useRef, useSyncExternalStore, type CSSProperties, type ReactNode } from 'react';
import { Link, useLinkClickHandler, useResolvedPath, type LinkProps } from 'react-router-dom';
import LoadingIndicator from './LoadingIndicator';
import { cancelPageTransition, getPageMotion, PAGE_COVER_MS, PAGE_REVEAL_MS, pageNavigationCommitted, registerPageLoading, subscribePageMotion, transitionPage } from './page-motion';

// Lazy pages mount their first images after the route has already changed.
// Keep the same curtain while the visible artwork decodes, without forcing
// offscreen thumbnails, video or the separate WebGL loader to start.
function waitForArtwork(root: HTMLElement) {
  const seen = new WeakMap<HTMLImageElement, string>();
  const pending = new Set<() => void>();
  const measuring = new Map<Element, () => void>();
  let frame = 0;
  function waitFor(request: Promise<unknown>) {
    const release = registerPageLoading();
    function done() {
      if (pending.delete(done)) release();
    }
    pending.add(done);
    void request.then(done, done);
  }
  // Viewport bounds alone include hidden carousel neighbours. Their lazy
  // requests may never start. Ask the browser to clip against every ancestor.
  const visible = new IntersectionObserver(entries => {
    for (const { target, intersectionRect } of entries) {
      const release = measuring.get(target);
      if (!release) continue;
      visible.unobserve(target);
      measuring.delete(target);
      if (target instanceof HTMLImageElement && root.contains(target) &&
          intersectionRect.width > 0 && intersectionRect.height > 0) waitFor(target.decode());
      release();
    }
  });
  function check() {
    for (const image of root.querySelectorAll<HTMLImageElement>('main img[src]')) {
      const url = image.src;
      if (!url || seen.get(image) === url || image.closest('dialog:not([open]), [hidden]')) continue;
      seen.set(image, url);
      if (!measuring.has(image)) {
        measuring.set(image, registerPageLoading());
        visible.observe(image);
      }
    }
    if (document.fonts.status === 'loading') waitFor(document.fonts.ready);
  }
  const observer = new MutationObserver((changes) => {
    if (frame || !changes.some((change) => change.target instanceof HTMLImageElement ||
      Array.from(change.addedNodes).some((node) =>
        node instanceof Element && (node.matches('img') || node.querySelector('img'))))) return;
    // Reserve the frame before the suspended page releases its loading token.
    const release = registerPageLoading();
    pending.add(release);
    frame = requestAnimationFrame(() => {
      frame = 0;
      check();
      pending.delete(release);
      release();
    });
  });
  observer.observe(root, { subtree: true, childList: true, attributes: true, attributeFilter: ['src', 'srcset'] });
  check();
  function stop() {
    observer.disconnect();
    visible.disconnect();
    for (const release of measuring.values()) release();
    measuring.clear();
    cancelAnimationFrame(frame);
    clearTimeout(limit);
    for (const done of pending) done();
    pending.clear();
  }
  // A broken CDN connection must not trap the user behind the curtain.
  const limit = window.setTimeout(stop, 6000);
  return stop;
}

export default function PageTransition({ pageKey, pathname, children }: { pageKey: string; pathname: string; children: ReactNode }) {
  const element = useRef<HTMLDivElement>(null);
  const previous = useRef({ pageKey, pathname });
  const motion = useSyncExternalStore(subscribePageMotion, getPageMotion);
  useLayoutEffect(() => {
    const before = previous.current;
    previous.current = { pageKey, pathname };
    const expected = pageNavigationCommitted(pathname);
    // History navigation has already committed; cover before the next paint.
    if (before.pageKey !== pageKey && !expected) {
      transitionPage(() => {}, pathname, true);
    }
  }, [pageKey, pathname]);
  useLayoutEffect(() => {
    if (element.current) element.current.inert = Boolean(motion);
  }, [motion]);
  useLayoutEffect(() => {
    if (motion?.phase === 'waiting' && element.current) return waitForArtwork(element.current);
  }, [motion, pageKey]);
  useLayoutEffect(() => cancelPageTransition, []);
  return <>
    <div className="page-transition" ref={element} aria-busy={Boolean(motion)}>{children}</div>
    {motion && <div key={motion.id} className="page-curtain" data-phase={motion.phase}
      style={{ '--page-cover-duration': `${PAGE_COVER_MS}ms`, '--page-reveal-duration': `${PAGE_REVEAL_MS}ms` } as CSSProperties}>
      <LoadingIndicator />
    </div>}
  </>;
}

export function PageLink({ to, onClick, target, replace, state, preventScrollReset, relative, ...props }: LinkProps) {
  const destination = useResolvedPath(to, { relative });
  const navigate = useLinkClickHandler(to, { target, replace, state, preventScrollReset, relative });
  return <Link {...props} to={to} target={target} replace={replace} state={state} preventScrollReset={preventScrollReset} relative={relative} onClick={event => {
    onClick?.(event);
    if (event.defaultPrevented || event.button !== 0 || event.metaKey || event.ctrlKey || event.altKey || event.shiftKey || (target && target !== '_self') || props.download) return;
    event.preventDefault();
    transitionPage(() => navigate(event), destination.pathname);
  }} />;
}
