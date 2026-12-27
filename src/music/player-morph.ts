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

function pose(rect: DOMRect, box: DOMRect, scale = 1) {
  return `translate(${centerX(rect) - centerX(box)}px, ${centerY(rect) - centerY(box)}px) scale(${scale})`;
}

// The full layout hangs below the artwork, the mini controls to its right.
// Keep both attached to those edges even halfway through a change of aspect.
function coverTransforms(big: DOMRect, art: DOMRect, small: DOMRect, cover: DOMRect) {
  const zoom = cover.width / art.width;
  const fit = Math.min(1, (big.right - art.right) / (small.right - cover.right));
  const dy = centerY(art) - centerY(big);
  const y = centerY(cover) - centerY(small);
  const left = centerX(cover) - centerX(small) - zoom * (centerX(art) - centerX(big));
  const right = art.right - centerX(big) - fit * (cover.right - centerX(small));
  return {
    body: `translate(${left}px, ${y - dy * zoom}px) scale(${zoom})`,
    preview: `translate(${right}px, ${dy - y * fit}px) scale(${fit})`,
  };
}

export function morphPlayer(frame: HTMLElement | null, small: HTMLElement | null, opening: boolean) {
  if (!frame || !small) return;
  const current = moving.get(frame);
  if (current) return current.reverse();
  if (document.hidden || matchMedia('(prefers-reduced-motion: reduce)').matches) return;

  const modal = frame instanceof HTMLDialogElement;
  const viewport = frame.querySelector<HTMLElement>('.music-window');
  const body = viewport?.firstElementChild;
  const face = small.querySelector<HTMLElement>(modal ? '.music-dock-body' : '.music-orb-face');
  if (!viewport || !(body instanceof HTMLElement) || !face) return;

  // Measure both resting layouts once. In particular, a scrolled music library
  // must not jump back to the top when the user dismisses it.
  const big = frame.getBoundingClientRect();
  const end = small.getBoundingClientRect();
  if (!big.width || !big.height || !end.width || !end.height) return;
  const compact = appearance(small, end);
  const full = appearance(frame, big);
  const dx = (big.width - end.width) / 2;
  const dy = (big.height - end.height) / 2;
  const controls = face.getBoundingClientRect();
  const art = body.querySelector<HTMLElement>('.music-artwork');
  const cover = face.querySelector<HTMLElement>('.music-dock-cover');
  const artwork = art?.getBoundingClientRect();
  const thumb = cover?.getBoundingClientRect();
  const shared = art && cover && artwork?.width && thumb?.width && art.querySelector('img') && artwork.bottom > big.top;
  const path = shared ? [
    { transform: pose(thumb, end, thumb.width / artwork.width),
      borderRadius: `${appearance(cover, thumb).radius * artwork.width / thumb.width}px` },
    { transform: pose(artwork, big), borderRadius: getComputedStyle(art).borderRadius },
  ] : null;
  const poses = shared ? coverTransforms(big, artwork, end, thumb) : null;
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
  const tile = path && art ? art.cloneNode(true) as HTMLElement : null;
  // The real player keeps its final layout, including the library scrollport.
  // Move its center and reveal it through a rounded aperture. Only the shadow
  // is stretched, so neither the controls nor the one-pixel rim are distorted.
  const shadow = document.createElement('div');
  shadow.className = 'music-morph-shadow';
  const smallShadow = shadow.cloneNode() as HTMLElement;
  smallShadow.style.inset = `${dy - 1}px ${dx - 1}px`;
  smallShadow.style.borderRadius = `${compact.radius}px`;
  smallShadow.style.boxShadow = compact.boxShadow;
  shadow.style.boxShadow = full.boxShadow;
  const fill = document.createElement('div');
  fill.className = 'music-morph-fill';
  frame.dataset.morphing = '';
  frame.prepend(shadow, smallShadow);
  viewport.prepend(fill);
  viewport.append(preview);
  tween(frame, [
    { translate: `${centerX(end) - centerX(big)}px ${centerY(end) - centerY(big)}px` },
    { translate: '0px 0px' },
  ]);
  tween(shadow, [
    { transform: `scale(${end.width / big.width}, ${end.height / big.height})`, opacity: 0 },
    { opacity: 1, offset: .25 },
    { transform: 'scale(1, 1)', opacity: 1 },
  ]);
  tween(smallShadow, [{ opacity: 1 }, { opacity: 0, offset: .25 }, { opacity: 0 }]);
  const clip = (x: number, y: number, r: number) => `inset(${y}px ${x}px round ${r}px)`;
  tween(viewport, [
    { clipPath: clip(dx, dy, compact.radius), backgroundColor: compact.borderColor },
    { clipPath: clip(0, 0, full.radius), backgroundColor: full.borderColor },
  ]);
  tween(fill, [
    { clipPath: clip(dx, dy, compact.radius - 1), backgroundColor: compact.backgroundColor },
    { clipPath: clip(0, 0, full.radius - 1), backgroundColor: full.backgroundColor },
  ]);
  const start = poses?.body ?? `translate(0px, 0px) scale(${modal ? .7 : .001})`;
  tween(body, [
    { opacity: 0, transform: start },
    { opacity: 0, offset: modal ? .31 : .46 },
    { opacity: 1, offset: modal ? .84 : .96 },
    { opacity: 1, transform: 'translate(0px, 0px) scale(1)' },
  ]);
  if (disc && button && play?.firstElementChild && preview.firstElementChild) {
    const icon = play.firstElementChild.cloneNode(true) as SVGElement;
    const note = preview.firstElementChild;
    preview.append(icon);
    tween(preview, [
      { transform: 'translate(0px, 0px) scale(1)' },
      { backgroundColor: disc.backgroundColor, transform: pose(button, big, button.width / controls.width) },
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
  if (tile && path && artwork) {
    tile.setAttribute('aria-hidden', 'true');
    tile.style.width = `${artwork.width}px`;
    frame.dataset.sharedCover = '';
    viewport.append(tile);
    // Hand off to the unscaled thumbnail before the final frame. Otherwise
    // a downsampled layer snaps back to a sharper image as the dialog closes.
    const original = preview.querySelector('.music-dock-cover');
    if (original) tween(original, [{ opacity: 1 }, { opacity: 1, offset: .025 }, { opacity: 0, offset: .05 }, { opacity: 0 }]);
    tween(tile, [{ ...path[0], opacity: 0 }, { offset: .025, opacity: 1 }, { ...path[1], opacity: 1 }]);
    const badge = tile.querySelector<HTMLElement>('.music-version');
    if (badge) tween(badge, [{ opacity: 0 }, { opacity: 0, offset: .64 }, { opacity: 1 }]);
  }

  const finish = () => {
    if (moving.get(frame)?.finish !== finish) return;
    moving.delete(frame);
    window.removeEventListener('resize', finish);
    preview.remove();
    tile?.remove();
    shadow.remove();
    smallShadow.remove();
    fill.remove();
    delete frame.dataset.morphing;
    delete frame.dataset.sharedCover;
    animations.forEach(animation => animation.cancel());
  };
  moving.set(frame, { reverse: () => animations.forEach(a => a.reverse()), finish });
  window.addEventListener('resize', finish);
  void animations[0].finished.then(finish, finish);
}
