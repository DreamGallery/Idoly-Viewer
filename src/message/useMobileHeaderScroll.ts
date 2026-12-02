import { useEffect, useRef } from 'react';

// Nested panels keep their native scrolling; an upward gesture also reveals
// the full workspace by scrolling the site header out of view.
export function useMobileHeaderScroll(mobile: boolean, ready: boolean) {
  const workspace = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const element = workspace.current;
    if (!mobile || !ready || !element) return;
    const header = document.querySelector<HTMLElement>('.message-topbar');
    if (!header) return;
    let touch: { x: number; y: number } | null = null;

    function scrollHeader(target: EventTarget | null, delta: number) {
      if (!(target instanceof Element) || target.closest('dialog,[role="dialog"],input[type="range"],.phone-timeline-scroll')) return;
      let scroller: Element | null = target;
      while (scroller && scroller !== element) {
        if (/auto|scroll/.test(getComputedStyle(scroller).overflowY)) break;
        scroller = scroller.parentElement;
      }
      // Outside an inner scroll area, the browser scrolls the document itself.
      if (!scroller || scroller === element) return;
      const visible = header!.getBoundingClientRect().bottom;
      if (delta > 0 && visible > 0) window.scrollBy({ top: Math.min(delta, visible), behavior: 'instant' });
      else if (delta < 0 && scroller.scrollTop <= 0 && window.scrollY > 0) window.scrollBy({ top: Math.max(delta, -window.scrollY), behavior: 'instant' });
    }
    function wheel(event: WheelEvent) {
      if (event.ctrlKey || Math.abs(event.deltaX) >= Math.abs(event.deltaY)) return;
      scrollHeader(event.target, event.deltaY * (event.deltaMode === 1 ? 16 : event.deltaMode === 2 ? innerHeight : 1));
    }
    function start(event: TouchEvent) {
      touch = event.touches.length === 1 ? { x: event.touches[0].clientX, y: event.touches[0].clientY } : null;
    }
    function move(event: TouchEvent) {
      if (!touch || event.touches.length !== 1) { touch = null; return; }
      const next = { x: event.touches[0].clientX, y: event.touches[0].clientY };
      if (Math.abs(next.y - touch.y) > Math.abs(next.x - touch.x)) scrollHeader(event.target, touch.y - next.y);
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
  return workspace;
}
