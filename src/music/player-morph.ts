// Keep one opaque frame on screen. The larger player owns the animation so
// that the compact controls and cover can also move inside the modal top layer.
const moving = new WeakMap<HTMLElement, { reverse: () => void; finish: () => void }>();

export function finishMorph(frame: HTMLElement | null) {
  if (frame) moving.get(frame)?.finish();
}

function appearance(el: HTMLElement, rect: DOMRect) {
  const css = getComputedStyle(el);
  return {
    radius: css.borderRadius === '50%' ? rect.height / 2 : parseFloat(css.borderRadius),
    borderColor: css.borderColor, backgroundColor: css.backgroundColor, boxShadow: css.boxShadow,
  };
}

const centerX = (rect: DOMRect) => rect.left + rect.width / 2;
const centerY = (rect: DOMRect) => rect.top + rect.height / 2;

function pose(x: number, y: number, scale: number) {
  return `translate(${x}px, ${y}px) scale(${scale})`;
}

// The full layout hangs below the artwork, the mini controls to its right.
// Keep both attached to those edges even halfway through a change of aspect.
function coverTransforms(big: DOMRect, art: DOMRect, small: DOMRect, cover: DOMRect, origin: DOMRect) {
  const zoom = cover.width / art.width;
  const fit = Math.min(1, (big.right - art.right) / (small.right - cover.right));
  const dx = origin.left - big.left;
  const dy = origin.top - big.top;
  return {
    body: pose(
      centerX(cover) - centerX(origin) - zoom * (centerX(art) - centerX(big)),
      centerY(cover) - centerY(origin) - zoom * (centerY(art) - centerY(big)),
      zoom,
    ),
    preview: pose(
      art.right + dx - centerX(small) - fit * (cover.right - centerX(small)),
      centerY(art) + dy - centerY(small) - fit * (centerY(cover) - centerY(small)),
      fit,
    ),
  };
}

export function morphPlayer(frame: HTMLElement | null, small: HTMLElement | null, opening: boolean) {
  if (!frame || !small) return;
  const current = moving.get(frame);
  if (current) return current.reverse();
  if (document.hidden || matchMedia('(prefers-reduced-motion: reduce)').matches) return;

  const modal = frame instanceof HTMLDialogElement;
  const viewport = frame.querySelector<HTMLElement>('.music-window');
  const stage = viewport?.querySelector<HTMLElement>('.music-stage');
  const body = (stage ?? viewport)?.querySelector<HTMLElement>(':scope > :is(.music-surface, .music-dock-body)');
  const face = small.querySelector<HTMLElement>(modal ? '.music-dock-body' : '.music-orb-face');
  if (!viewport || !(body instanceof HTMLElement) || !face) return;

  // Measure both resting layouts once. In particular, a scrolled music library
  // must not jump back to the top when the user dismisses it.
  const big = frame.getBoundingClientRect();
  const end = small.getBoundingClientRect();
  if (!big.width || !big.height || !end.width || !end.height) return;
  const compact = appearance(small, end);
  // The modal keeps its painted backing and shadow when the animations end.
  // Replacing either on the last frame can briefly expose the page underneath.
  const panelShadow = frame.querySelector<HTMLElement>(':scope > .music-morph-shadow');
  const full = appearance(frame, big);
  // Round the moving frame only once. On odd-height screens the two insets
  // can differ by one pixel, keeping the dock at its exact resting position.
  const shiftX = Math.round(centerX(end) - centerX(big));
  const shiftY = Math.round(centerY(end) - centerY(big));
  const origin = new DOMRect(big.left + shiftX, big.top + shiftY, big.width, big.height);
  const edges = [end.top - origin.top, origin.right - end.right, origin.bottom - end.bottom, end.left - origin.left];
  const inset = (border: number) => edges.map(edge => (edge - border) + 'px').join(' ');
  const controls = face.getBoundingClientRect();
  const art = body.querySelector<HTMLElement>('.music-artwork');
  const cover = face.querySelector<HTMLElement>('.music-dock-cover');
  const artwork = art?.getBoundingClientRect();
  const thumb = cover?.getBoundingClientRect();
  const shared = art && cover && artwork?.width && thumb?.width && art.querySelector('img') &&
    artwork.top >= big.top && artwork.bottom <= big.bottom;
  const poses = shared ? coverTransforms(big, artwork, end, thumb, origin) : null;
  const artRadius = shared ? appearance(art, artwork).radius : 0;
  const thumbRadius = shared ? appearance(cover, thumb).radius : 0;
  const play = body.querySelector<HTMLElement>('.music-dock-play');
  const button = play?.getBoundingClientRect();
  const disc = play && button ? appearance(play, button) : null;

  const animations: Animation[] = [];
  function tween(element: Element, frames: Keyframe[]) {
    animations.push(element.animate(frames, {
      duration: modal ? 517 : 450, fill: 'both',
      direction: opening ? 'normal' : 'reverse',
      easing: 'cubic-bezier(.37,0,.63,1)',
    }));
  }

  // Copy just the compact face and shared icon. Audio, search and scroll
  // position stay live. No copy can receive input.
  const preview = face.cloneNode(true) as HTMLElement;
  preview.inert = true;
  preview.setAttribute('aria-hidden', 'true');
  preview.style.width = `${controls.width}px`;
  preview.style.height = `${controls.height}px`;
  const rim = stage ? 1 : 0;
  preview.style.left = `${controls.left - origin.left - rim}px`;
  preview.style.top = `${controls.top - origin.top - rim}px`;
  // The real player keeps its final layout, including the library scrollport.
  // Move its center and reveal it through a rounded aperture. Only the shadow
  // is stretched, so neither the controls nor the one-pixel rim are distorted.
  const shadow = panelShadow ?? document.createElement('div');
  shadow.className = 'music-morph-shadow';
  const smallShadow = shadow.cloneNode() as HTMLElement;
  smallShadow.style.inset = inset(1);
  smallShadow.style.borderRadius = `${compact.radius}px`;
  smallShadow.style.boxShadow = compact.boxShadow;
  if (!panelShadow) shadow.style.boxShadow = full.boxShadow;
  const fill = stage ? null : document.createElement('div');
  frame.dataset.morphing = '';
  if (!panelShadow) frame.prepend(shadow);
  frame.prepend(smallShadow);
  if (fill) {
    fill.className = 'music-morph-fill';
    viewport.prepend(fill);
  }
  (stage ?? viewport).append(preview);
  tween(frame, [
    { translate: `${shiftX}px ${shiftY}px` },
    { translate: '0px 0px' },
  ]);
  tween(shadow, [
    { transform: `scale(${end.width / big.width}, ${end.height / big.height})`, opacity: 0 },
    { opacity: 1, offset: .25 },
    { transform: 'scale(1, 1)', opacity: 1 },
  ]);
  tween(smallShadow, [{ opacity: 1 }, { opacity: 0, offset: .25 }, { opacity: 0 }]);
  if (stage) {
    // Keep the upper and lower edges on the same animation clock as the
    // cover. A painted inset can fall behind and cut through it on mobile.
    const ratio = end.width / big.width;
    tween(viewport, [
      { transform: `translateY(${-edges[2]}px) scaleX(${ratio})` },
      { transform: 'translateY(0px) scaleX(1)' },
    ]);
    tween(stage, [
      { transform: `translateY(${big.height - end.height}px)` },
      { transform: 'translateY(0px)' },
    ]);
    // Undo the narrow window on both layouts without stretching the artwork.
    const undo = Array.from({ length: 17 }, (_, i) => {
      const offset = i / 16;
      const x = 1 / (ratio + (1 - ratio) * offset);
      return { offset, scale: `${x} 1`, translate: `0px ${-edges[0] * (1 - offset)}px` };
    });
    tween(body, undo);
    tween(preview, undo);
    const tint = stage.querySelector('.music-morph-fill');
    if (tint) tween(tint, [{ opacity: 0 }, { opacity: 1 }]);
  } else if (fill) {
    const clip = (edges: string, r: number) => `inset(${edges} round ${r}px)`;
    tween(viewport, [
      { clipPath: clip(inset(0), compact.radius), backgroundColor: compact.borderColor },
      { clipPath: clip('0px', full.radius), backgroundColor: full.borderColor },
    ]);
    tween(fill, [
      { clipPath: clip(inset(0), compact.radius - 1), backgroundColor: compact.backgroundColor },
      { clipPath: clip('0px', full.radius - 1), backgroundColor: full.backgroundColor },
    ]);
  }
  const start = poses?.body ?? `translate(0px, 0px) scale(${modal ? .7 : .001})`;
  const fade = [
    { opacity: 0 }, { opacity: 0, offset: modal ? .31 : .46 },
    { opacity: 1, offset: modal ? .84 : .96 }, { opacity: 1 },
  ];
  tween(body, [{ transform: start }, { transform: 'none' }]);
  if (poses && art && artwork && thumb) {
    // Only the full-size artwork moves. A fading copy of the still-small
    // thumbnail creates a second edge as the two layouts diverge.
    const duplicate = preview.querySelector<HTMLElement>('.music-dock-cover');
    if (duplicate) duplicate.style.visibility = 'hidden';
    // Preserve the thumbnail corners until the full cover's own radius is
    // large enough. Linear interpolation would round them and then shrink them.
    const zoom = thumb.width / artwork.width;
    tween(art, [0, .1, .25, .4, .55, .7, 1].map(offset => {
      const scale = zoom + (1 - zoom) * offset;
      return { offset, borderRadius: Math.max(artRadius, thumbRadius / scale) + 'px' };
    }));
    for (const part of body.querySelectorAll('.music-header, .music-controls, .music-library')) tween(part, fade);
    const badge = art.querySelector('.music-version');
    if (badge) tween(badge, [{ opacity: 0 }, { opacity: 0, offset: .64 }, { opacity: 1 }]);
  } else tween(body, fade);
  if (disc && button && play?.firstElementChild && preview.firstElementChild) {
    const icon = play.firstElementChild.cloneNode(true) as SVGElement;
    const note = preview.firstElementChild;
    preview.append(icon);
    tween(preview, [
      { transform: 'translate(0px, 0px) scale(1)' },
      { backgroundColor: disc.backgroundColor, transform: pose(
        centerX(button) + shiftX - centerX(controls),
        centerY(button) + shiftY - centerY(controls),
        button.width / controls.width,
      ) },
    ]);
    tween(note, [{ opacity: 1 }, { opacity: 1, offset: .24 }, { opacity: 0, offset: .54 }, { opacity: 0 }]);
    tween(icon, [{ opacity: 0 }, { opacity: 0, offset: .42 }, { opacity: 1, offset: .74 }, { opacity: 1 }]);
  } else {
    tween(preview, [
      { opacity: 1, transform: 'translate(0px, 0px) scale(1)' },
      { opacity: 1, offset: .08 },
      { opacity: 0, offset: .43 },
      { opacity: 0, transform: poses?.preview ?? 'scale(.86)' },
    ]);
  }
  const initialWidth = window.innerWidth;
  const onResize = () => {
    // A mobile browser can report a resize when just the address bar moves.
    if (window.innerWidth !== initialWidth) finish();
  };
  const finish = () => {
    if (moving.get(frame)?.finish !== finish) return;
    moving.delete(frame);
    window.removeEventListener('resize', onResize);
    preview.remove();
    if (!panelShadow) shadow.remove();
    smallShadow.remove();
    fill?.remove();
    delete frame.dataset.morphing;
    animations.forEach(animation => animation.cancel());
  };
  moving.set(frame, { reverse: () => animations.forEach(a => a.reverse()), finish });
  window.addEventListener('resize', onResize);
  void animations[0].finished.then(finish, finish);
}
