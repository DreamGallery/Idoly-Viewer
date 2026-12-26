import { animate } from 'motion/mini';

// Times are relative to the curtain leaving, independent of DOM order and
// optional fields. Only the active identity participates, never its sizing rows.
const cues: [selector: string, start: number, duration: number, from?: string][] = [
  ['.roster-stage', 0, .54],
  ['.roster-mast h1', 0, .65, '0 8px'],
  ['.roster-portrait-link', .08, .94, '22px 0'],
  ['.roster-unit, .roster-emblem', .19, .64],
  ['.roster-identity h2', .26, .78, '-16px 0'],
  ['.roster-model-actions, .roster-choose-group', .28, .56],
  ['.roster-identity .roster-roman', .33, .7, '-12px 0'],
  ['.roster-identity .roster-cast', .4, .64, '0 7px'],
  ['.roster-identity blockquote', .48, .7, '0 9px'],
  ['.roster-stage-navigation', .48, .52],
  ['.roster-voices, .roster-outfits', .56, .6, '0 7px'],
  ['.roster-signature:not([hidden])', .56, .76],
  ['.roster-details', .34, .34],
  ['.roster-biography, .roster-mini-tools', .61, .72, '0 12px'],
  ['.roster-facts', .75, .68, '0 10px'],
];

export function stageRosterEntrance(root: HTMLElement) {
  if (window.matchMedia('(prefers-reduced-motion: reduce)').matches) return;
  // Read all bounds before preparing the first frame. A cropped or restored
  // page should not animate anything outside the visible area.
  const { innerWidth, innerHeight } = window;
  const visible = cues.flatMap(([selector, delay, duration, from]) =>
    Array.from(root.querySelectorAll<HTMLElement>(selector)).flatMap(element => {
      const rect = element.getBoundingClientRect();
      if (!rect.width || !rect.height || rect.bottom <= 0 || rect.top >= innerHeight ||
          rect.left >= innerWidth || rect.right <= 0) return [];
      return [{ element, delay, duration, from }];
    }));

  const animations = visible.map(({ element, delay, duration, from }) => {
    // Keep the original signature opacity and tilt in both themes.
    const signature = element.classList.contains('roster-signature');
    const frames = signature
      ? { clipPath: ['inset(0 100% 0 0)', 'inset(0 0% 0 0)'] }
      : { opacity: [0, 1], ...(from && { translate: [from, 'none'] }) };
    const animation = animate(element, frames, {
      autoplay: false, delay, duration, ease: [.3, .12, .26, 1],
    });
    void animation.finished.then(() => {
      if (signature) element.style.removeProperty('clip-path');
      else element.style.removeProperty('opacity');
      if (from) element.style.removeProperty('translate');
    });
    return animation;
  });

  // A quick selection belongs to the next character's normal crossfade.
  const events = new AbortController();
  const cancel = () => {
    events.abort();
    animations.forEach(animation => animation.cancel());
  };
  return {
    play() {
      root.addEventListener('focusin', cancel, { signal: events.signal });
      root.addEventListener('click', event => {
        if (event.target instanceof Element && event.target.closest('a, button')) cancel();
      }, { signal: events.signal });
      animations.forEach(animation => animation.play());
      void Promise.all(animations.map(animation => animation.finished)).then(() => events.abort());
    },
    cancel,
  };
}
