import { useEffect, useRef, useState } from 'react';

const mobileLayout = '(max-width: 960px)';

export function useMobileLayout() {
  const [mobile, setMobile] = useState(() => window.matchMedia(mobileLayout).matches);
  useEffect(() => {
    const media = window.matchMedia(mobileLayout);
    const change = () => setMobile(media.matches);
    media.addEventListener('change', change);
    return () => media.removeEventListener('change', change);
  }, []);
  return mobile;
}

// Nested panels keep their native scrolling; an upward gesture also reveals
// the full workspace by scrolling the site header out of view.
export function useMobileHeaderScroll(ready: boolean) {
  const workspace = useRef<HTMLDivElement>(null);
  const mobile = useMobileLayout();
  useEffect(() => {
    const element = workspace.current;
    if (!mobile || !ready || !element) return;
    const header = document.querySelector<HTMLElement>('.compact-topbar');
    if (!header) return;
    let touch: { x: number; y: number } | null = null;

    function scrollHeader(target: EventTarget | null, delta: number) {
      if (
        !(target instanceof Element) ||
        target.closest('dialog,[role="dialog"],input[type="range"],.phone-timeline-scroll')
      )
        return;
      let insideScrollArea = false;
      for (
        let scroller: Element | null = target;
        scroller && scroller !== element;
        scroller = scroller.parentElement
      ) {
        if (!/auto|scroll/.test(getComputedStyle(scroller).overflowY)) continue;
        insideScrollArea = true;
        // A textarea at its own top can still belong to a list scrolled midway.
        // Reveal the header only after every scrolling ancestor reaches its top.
        if (delta < 0 && scroller.scrollHeight > scroller.clientHeight && scroller.scrollTop > 0) return;
      }
      // Outside an inner scroll area, the browser scrolls the document itself.
      if (!insideScrollArea) return;
      const visible = header!.getBoundingClientRect().bottom;
      if (delta > 0 && visible > 0) window.scrollBy({ top: Math.min(delta, visible), behavior: 'instant' });
      else if (delta < 0 && window.scrollY > 0)
        window.scrollBy({ top: Math.max(delta, -window.scrollY), behavior: 'instant' });
    }
    function wheel(event: WheelEvent) {
      if (event.ctrlKey || Math.abs(event.deltaX) >= Math.abs(event.deltaY)) return;
      scrollHeader(
        event.target,
        event.deltaY * (event.deltaMode === 1 ? 16 : event.deltaMode === 2 ? innerHeight : 1)
      );
    }
    function start(event: TouchEvent) {
      touch =
        event.touches.length === 1 ? { x: event.touches[0].clientX, y: event.touches[0].clientY } : null;
    }
    function move(event: TouchEvent) {
      if (!touch || event.touches.length !== 1) {
        touch = null;
        return;
      }
      const next = { x: event.touches[0].clientX, y: event.touches[0].clientY };
      if (Math.abs(next.y - touch.y) > Math.abs(next.x - touch.x))
        scrollHeader(event.target, touch.y - next.y);
      touch = next;
    }
    element.addEventListener('wheel', wheel, { passive: true });
    element.addEventListener('touchstart', start, { passive: true });
    element.addEventListener('touchmove', move, { passive: true });
    return () => {
      element.removeEventListener('wheel', wheel);
      element.removeEventListener('touchstart', start);
      element.removeEventListener('touchmove', move);
      window.scrollTo({ top: 0, behavior: 'instant' });
    };
  }, [mobile, ready]);
  return { workspace, mobile };
}
