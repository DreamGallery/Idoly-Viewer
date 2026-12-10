import { useCallback, useEffect, useRef, useState, type ReactNode, type RefObject, type TouchEvent } from 'react';
import { useLocation } from 'react-router-dom';

const dismissalKey = 'idoly.music.orbHidden';
const holdMs = 600;

type Props = {
  buttonRef: RefObject<HTMLButtonElement>;
  collapsed: boolean;
  expanded: boolean;
  playing: boolean;
  label: string;
  onOpen: () => void;
  children: ReactNode;
};

export default function MusicOrb({buttonRef, collapsed, expanded, playing, label, onOpen, children}: Props) {
  const { pathname } = useLocation();
  const [visibility, setVisibility] = useState<'visible' | 'held' | 'hidden'>(() => {
    try { return pathname !== '/' && sessionStorage.getItem(dismissalKey) === '1' ? 'hidden' : 'visible'; }
    catch { return 'visible'; }
  });
  const press = useRef<{ x: number; y: number; timer: number } | null>(null);
  const ignoreClick = useRef(false);

  function cancelHold() {
    if (press.current) window.clearTimeout(press.current.timer);
    press.current = null;
  }

  const endGesture = useCallback(() => {
    cancelHold();
    setVisibility(current => current === 'held' ? 'hidden' : current);
  }, []);

  useEffect(() => {
    function restoreOnHome() {
      if (pathname !== '/') return;
      ignoreClick.current = false;
      setVisibility('visible');
      try { sessionStorage.removeItem(dismissalKey); } catch { /* In-memory state still works. */ }
    }
    function resumePage(event: PageTransitionEvent) {
      if (event.persisted) restoreOnHome();
    }
    restoreOnHome();
    window.addEventListener('pageshow', resumePage);
    window.addEventListener('blur', endGesture);
    return () => {
      cancelHold();
      window.removeEventListener('pageshow', resumePage);
      window.removeEventListener('blur', endGesture);
    };
  }, [pathname, endGesture]);

  function startHold(event: TouchEvent<HTMLButtonElement>) {
    cancelHold();
    ignoreClick.current = event.touches.length !== 1;
    if (ignoreClick.current) return;
    const touch = event.touches[0];
    const timer = window.setTimeout(() => {
      ignoreClick.current = true;
      press.current = null;
      buttonRef.current?.blur();
      setVisibility('held');
      try { sessionStorage.setItem(dismissalKey, '1'); } catch { /* In-memory state still works. */ }
    }, holdMs);
    press.current = {x: touch.clientX, y: touch.clientY, timer};
  }

  function move(event: TouchEvent<HTMLButtonElement>) {
    const start = press.current;
    const touch = event.touches[0];
    if (start && (event.touches.length !== 1 || Math.hypot(touch.clientX - start.x, touch.clientY - start.y) > 10)) {
      ignoreClick.current = true;
      cancelHold();
    }
  }

  if (visibility === 'hidden') return null;
  const inaccessible = !collapsed || expanded || visibility === 'held';
  return <button ref={buttonRef} type="button" className={`music-orb ${playing ? 'is-playing' : ''}`}
    data-held-hidden={visibility === 'held' || undefined} aria-controls="music-mini-dock" aria-expanded={!collapsed}
    aria-hidden={inaccessible} tabIndex={inaccessible ? -1 : undefined} aria-label={label}
    onTouchStart={startHold} onTouchMove={move} onTouchCancel={endGesture}
    onTouchEnd={event => {
      // Consume the native tap before removing its target, or it may click through to the page.
      if (ignoreClick.current && event.cancelable) event.preventDefault();
      endGesture();
    }}
    onContextMenu={event => { if (press.current || visibility === 'held') event.preventDefault(); }}
    onClick={() => { if (visibility === 'visible') onOpen(); }}>
    <span className="music-orb-face" aria-hidden="true">{children}</span>
  </button>;
}
