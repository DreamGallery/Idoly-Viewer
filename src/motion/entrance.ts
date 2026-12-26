import { stagger } from 'motion';
import { animate } from 'motion/mini';

// The LIVE picker and player share a URL path and can also open directly.
export const liveEntrance = [
  '.mv-feature', '.mv-library-bar', '.mv-picker > .mv-songs', '.mv-stage-stack',
  '.mv-toolbar', '.mv-concert .mv-screen', '.mv-grid > .mv-panel',
].join(', ');

export const entranceLists = '.directory-card-grid, .updates-grid, .work-rows';

// A floating menu or a fullscreen transition needs the position animation,
// which is separate from the simultaneous fade.
export function activeSlide(element: Element | null) {
  return element?.getAnimations().find(({ effect }) =>
    effect instanceof KeyframeEffect && effect.getKeyframes().some(frame => 'translate' in frame || 'transform' in frame)
  );
}

const timing = {
  page: { step: 90, limit: 680, offset: 12 },
  view: { step: 90, limit: 360, offset: 12 },
  section: { step: 50, limit: 240, offset: 8 },
};

export function stagePageEntrance(elements: Iterable<Element>) {
  return animateBlocks(elements, 'page');
}

export function revealVisibleBlocks(elements: Iterable<Element>, kind: 'view' | 'section') {
  return animateBlocks(elements, kind)?.cancel;
}

// Measure before starting animations. Lists are in row order, so stop at the
// viewport edge without assuming a particular screen size or column count.
function animateBlocks(elements: Iterable<Element>, kind: keyof typeof timing) {
  if (window.matchMedia('(prefers-reduced-motion: reduce)').matches) return;
  const { innerWidth, innerHeight } = window;
  const { step, limit, offset } = timing[kind];
  const staged = kind === 'page';
  const visible: Element[] = [];
  function collect(blocks: Iterable<Element>, ordered: boolean) {
    for (const block of blocks) {
      if (staged && !ordered && block.matches(entranceLists)) {
        collect(block.children, true);
        continue;
      }
      const { width, height, top, bottom, left, right } = block.getBoundingClientRect();
      if (ordered && top >= innerHeight) break;
      if (!width || !height || bottom <= 0 || top >= innerHeight || left >= innerWidth || right <= 0) continue;
      visible.push(block);
    }
  }
  collect(elements, kind === 'section');
  const delay = stagger(step / 1000);
  const animations = visible.map((block, index) => {
    // Move the picture inside the fullscreen container, never its outer slot.
    // Model gestures and their anchored menus keep a stationary surface.
    const fixed = block.matches('.model-stage, .model-fields');
    const player = block.matches('.mv-screen, .mv-panel');
    const animation = animate(block, {
      opacity: [staged || player ? 0 : .18, 1],
      ...(!fixed && { translate: [`0 ${player ? 16 : offset}px`, 'none'] }),
    }, {
      autoplay: !staged,
      delay: Math.min(delay(index, visible.length), limit / 1000),
      duration: .74, ease: [.30, .14, .26, 1],
    });
    // Motion commits its final frame inline. Give hover and subsequent
    // transitions back to the stylesheet as soon as this entrance finishes.
    animation.finished.then(() => {
      if (!(block instanceof HTMLElement)) return;
      if (block.style.opacity === '1') block.style.removeProperty('opacity');
      if (!fixed && block.style.translate === 'none') block.style.removeProperty('translate');
    });
    return animation;
  });
  return {
    play: () => animations.forEach(animation => animation.play()),
    cancel: () => animations.forEach(animation => animation.cancel()),
  };
}
