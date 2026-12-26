import { createContext, useCallback, useContext, useLayoutEffect, useRef, useState, type ReactNode } from 'react';
import { Maximize, Minimize } from 'lucide-react';
import { t } from '../i18n';
import { activeSlide } from '../motion/entrance';
import { fullscreenFrames } from './opening-turn';
import './player-viewport.css';

const Fullscreen = createContext<{ expanded: boolean; toggle: () => void } | null>(null);

export function FullscreenButton() {
  const player = useContext(Fullscreen);
  if (!player) return null;
  const label = t(player.expanded ? '退出全屏' : '全屏');
  const Icon = player.expanded ? Minimize : Maximize;
  return (
    <button
      type="button"
      className="player-fullscreen"
      title={label}
      aria-label={label}
      onClick={player.toggle}
    >
      <Icon />
    </button>
  );
}

// Measure the picture, not the black bars or the reserved toolbar space.
function measure(root: HTMLElement) {
  const frame = root.querySelector<HTMLElement>(':scope > .mv-screen, :scope > .replay-content');
  const picture = frame?.querySelector<HTMLElement>('.replay-stage, .mv-surface');
  if (!frame || !picture || !picture.offsetWidth) return;
  const bounds = picture.getBoundingClientRect();
  return {
    frame,
    x: bounds.left + bounds.width / 2,
    y: bounds.top + bounds.height / 2,
    width: parseFloat(getComputedStyle(picture).width),
    turned: getComputedStyle(frame).getPropertyValue('--player-turn').trim() === '90deg',
  };
}

// The browser owns the window transition. Animate the live content inside it,
// keeping the same video, WebGL context, subtitles and playback clock.
export function PlayerViewport({ children }: { children: ReactNode }) {
  const root = useRef<HTMLDivElement>(null);
  const before = useRef<ReturnType<typeof measure>>();
  const motion = useRef<Animation>();
  const pending = useRef(false);
  const [expanded, expand] = useState(false);

  function change(next: boolean) {
    motion.current?.cancel();
    before.current = root.current ? measure(root.current) : undefined;
    // Keep the current picture as the origin if fullscreen is requested
    // during entry. Measure the destination without the remaining slide.
    if (next && before.current?.frame.matches('.mv-screen')) activeSlide(before.current.frame)?.finish();
    expand(next);
  }

  const toggle = useCallback(async () => {
    const node = root.current;
    if (!node || pending.current) return;
    if (expanded && document.fullscreenElement !== node) {
      change(false);
      return;
    }
    pending.current = true;
    try {
      if (expanded) {
        await document.exitFullscreen();
      } else {
        change(true);
        if (document.fullscreenEnabled && node.requestFullscreen) {
          await node.requestFullscreen({ navigationUI: 'hide' });
        }
      }
    } catch {
      // A denied request still has a usable in-page player. A failed exit
      // must leave the exit control available while the browser is fullscreen.
      if (expanded && document.fullscreenElement !== node) change(false);
    } finally {
      pending.current = false;
    }
  }, [expanded]);

  useLayoutEffect(() => {
    const node = root.current;
    if (!node) return;
    const from = before.current;
    before.current = undefined;
    const toolbarMotion: Animation[] = [];
    if (from && !matchMedia('(prefers-reduced-motion: reduce)').matches) {
      const to = measure(node);
      if (to && from.frame === to.frame) {
        const box = to.frame.getBoundingClientRect();
        const origin = expanded ? 'center' : (to.x - box.left) + 'px ' + (to.y - box.top) + 'px';
        const turning = from.turned !== to.turned;
        const duration = turning ? 480 : 300;
        motion.current = to.frame.animate(
          fullscreenFrames(from, to).map((frame) => ({ ...frame, transformOrigin: origin })),
          { duration, easing: turning ? 'linear' : 'cubic-bezier(.32, 0, .16, 1)' }
        );
        // Controls move between letterboxing and the picture. Reveal them
        // after the turn so they don't sweep past the edge of the screen.
        if (turning) {
          // During the turn the picture can pass under a tap aimed at the
          // returning toolbar. Do not treat that tap as play or pause.
          const surface = to.frame.querySelector('.mv-surface');
          if (surface) toolbarMotion.push(surface.animate({ pointerEvents: ['none', 'none'] }, duration));
          for (const bar of to.frame.querySelectorAll('.mv-controls, .replay-controls, .story-live-skip')) {
            toolbarMotion.push(bar.animate([{ opacity: 0, offset: 0 }, { opacity: 0, offset: 0.64 }], duration));
          }
        }
      }
    }
    const orientation = matchMedia('(orientation: portrait)');
    const stop = () => {
      motion.current?.cancel();
      for (const animation of toolbarMotion) animation.cancel();
    };
    orientation.addEventListener('change', stop);
    return () => {
      orientation.removeEventListener('change', stop);
      stop();
    };
  }, [expanded]);

  useLayoutEffect(() => {
    const node = root.current;
    if (!node || !expanded) return;
    const dialog = node.closest('dialog');
    // In-page fullscreen has no native focus boundary around the MV.
    const outside: HTMLElement[] = [];
    if (!dialog) {
      for (let child: HTMLElement = node; child.parentElement && child !== document.body; child = child.parentElement) {
        for (const sibling of child.parentElement.children) {
          if (sibling instanceof HTMLElement && sibling !== child && !sibling.inert) {
            sibling.inert = true;
            outside.push(sibling);
          }
        }
      }
    }
    const sync = () => {
      if (document.fullscreenElement !== node) change(false);
    };
    const dismiss = (event: Event) => {
      if (event.defaultPrevented || node.querySelector('.replay-popover:not([inert])')) return;
      event.preventDefault();
      void toggle();
    };
    const escape = (event: KeyboardEvent) => {
      if (event.key === 'Escape' && !event.repeat) dismiss(event);
    };
    // The native fullscreen close request must not dismiss the underlying
    // story dialog as well. The settings popover has first refusal on Esc.
    dialog?.setAttribute('closedby', 'none');
    node.addEventListener('fullscreenchange', sync);
    dialog?.addEventListener('cancel', dismiss, true);
    document.addEventListener('keydown', escape);
    return () => {
      for (const element of outside) element.inert = false;
      node.removeEventListener('fullscreenchange', sync);
      dialog?.removeEventListener('cancel', dismiss, true);
      if (dialog && !dialog.inert) dialog.removeAttribute('closedby');
      document.removeEventListener('keydown', escape);
    };
  }, [expanded, toggle]);

  return (
    <Fullscreen.Provider value={{ expanded, toggle }}>
      <div className="player-slot">
        <div ref={root} className="player-viewport" data-expanded={expanded}>
          {children}
          {expanded && (
            <div className="player-exit">
              <FullscreenButton />
            </div>
          )}
        </div>
      </div>
    </Fullscreen.Provider>
  );
}
