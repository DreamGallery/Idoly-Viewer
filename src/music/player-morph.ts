// Keep one opaque frame on screen. The larger player owns the animation so
// that the compact controls and cover can also move inside the modal top layer.
const moving = new WeakMap<HTMLElement, { reverse: () => void; finish: () => void }>();

export function finishMorph(frame: HTMLElement | null) {
  if (frame) moving.get(frame)?.finish();
}

function appearance(el: HTMLElement, rect: DOMRect) {
  const css = getComputedStyle(el);
  return {
    width: `${rect.width}px`, height: `${rect.height}px`,
    borderRadius: css.borderRadius === '50%' ? `${rect.height / 2}px` : css.borderRadius,
    borderColor: css.borderColor, backgroundColor: css.backgroundColor, boxShadow: css.boxShadow,
  };
}

function coverPosition(cover: HTMLElement, rect: DOMRect, parent: HTMLElement, box: DOMRect) {
  return {
    left: `${rect.left - box.left - parent.clientLeft}px`,
    top: `${rect.top - box.top - parent.clientTop}px`,
    ...appearance(cover, rect),
  };
}

const centerX = (rect: DOMRect) => rect.left + rect.width / 2;
const centerY = (rect: DOMRect) => rect.top + rect.height / 2;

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
  const body = frame.firstElementChild;
  const face = small.firstElementChild;
  if (!(body instanceof HTMLElement && face instanceof HTMLElement)) return;

  // Measure both resting layouts once. In particular, a scrolled music library
  // must not jump back to the top when the user dismisses it.
  const big = frame.getBoundingClientRect();
  const end = small.getBoundingClientRect();
  if (!big.width || !end.width) return;
  const x = end.left - big.left + (end.width - big.width) / 2;
  const y = end.bottom - big.bottom + (modal ? (big.height - end.height) / 2 : 0);
  const compact = { ...appearance(small, end), translate: `${x}px ${y}px` };
  const full = { ...appearance(frame, big), translate: '0px 0px' };
  const content = body.getBoundingClientRect();
  const controls = face.getBoundingClientRect();
  const art = body.querySelector<HTMLElement>('.music-artwork');
  const cover = face.querySelector<HTMLElement>('.music-dock-cover');
  const artwork = art?.getBoundingClientRect();
  const thumb = cover?.getBoundingClientRect();
  const shared = art && cover && artwork && thumb && art.querySelector('img') && artwork.bottom > big.top;
  const path = shared ? [coverPosition(cover, thumb, small, end), coverPosition(art, artwork, frame, big)] : null;
  const poses = shared ? coverTransforms(big, artwork, end, thumb) : null;
  const play = body.querySelector<HTMLElement>('.music-dock-play');
  const button = play?.getBoundingClientRect();
  const disc = play && button ? appearance(play, button) : null;

  const animations: Animation[] = [];
  function tween(element: Element, frames: Keyframe[]) {
    animations.push(element.animate(frames, {
      duration: modal ? 517 : 450, fill: 'both',
      direction: opening ? 'normal' : 'reverse',
      easing: opening ? 'cubic-bezier(.32,.08,.27,1)' : 'cubic-bezier(.7,0,.64,.96)',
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
  frame.dataset.morphing = '';
  frame.append(preview);
  tween(frame, [compact, full]);
  const start = poses?.body ?? `translate(0px, 0px) scale(${modal ? .7 : .001})`;
  tween(body, [
    { opacity: 0, transform: start },
    { opacity: 0, offset: modal ? .31 : .46 },
    { opacity: 1, offset: modal ? .84 : .96 },
    { opacity: 1, transform: 'translate(0px, 0px) scale(1)' },
  ]);
  body.style.width = `${content.width}px`;
  body.style.height = `${content.height}px`;
  if (disc && button && play?.firstElementChild && preview.firstElementChild) {
    const icon = play.firstElementChild.cloneNode(true) as SVGElement;
    const note = preview.firstElementChild;
    preview.append(icon);
    const transform = `translate(${centerX(button) - centerX(big)}px, ${centerY(button) - centerY(big)}px)`;
    tween(preview, [{ transform: 'translate(0px, 0px)' }, { ...disc, transform }]);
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
  if (tile && path) {
    tile.setAttribute('aria-hidden', 'true');
    frame.dataset.sharedCover = '';
    frame.append(tile);
    tween(tile, path);
    const badge = tile.querySelector<HTMLElement>('.music-version');
    if (badge) tween(badge, [{ opacity: 0 }, { opacity: 0, offset: .64 }, { opacity: 1 }]);
  }

  const finish = () => {
    if (moving.get(frame)?.finish !== finish) return;
    moving.delete(frame);
    window.removeEventListener('resize', finish);
    preview.remove();
    tile?.remove();
    body.style.removeProperty('width');
    body.style.removeProperty('height');
    delete frame.dataset.morphing;
    delete frame.dataset.sharedCover;
    animations.forEach(animation => animation.cancel());
  };
  moving.set(frame, { reverse: () => animations.forEach(a => a.reverse()), finish });
  window.addEventListener('resize', finish);
  void animations[0].finished.then(finish, finish);
}
