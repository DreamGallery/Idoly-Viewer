import { useEffect, useState, type RefObject } from 'react';

export function usePlayerVolume(player: 'mv' | 'story') {
  const key = 'idoly.' + player + '.volume';
  const [gain, setGain] = useState(() => {
    try {
      const value = player === 'story' && localStorage.getItem(key);
      if (value && +value > 0 && +value <= 1) return +value;
    } catch {
      // Storage may be disabled.
    }
    return player === 'mv' ? 0.6 : 1;
  });
  const [muted, mute] = useState(() => {
    try {
      return player === 'story' && localStorage.getItem(key + '.muted') === 'true';
    } catch {
      return false;
    }
  });
  useEffect(() => {
    if (player === 'mv') return;
    try {
      localStorage.setItem(key, String(gain));
      localStorage.setItem(key + '.muted', String(muted));
    } catch {
      // Keep the setting for this session.
    }
  }, [key, gain, muted, player]);
  return {
    gain,
    muted,
    toggle: () => mute(!muted),
    set(value: number) {
      if (value > 0) setGain(value);
      mute(value === 0);
    },
  };
}

// Listen to activity without intercepting taps on the scene or its choices.
export function usePlaybackIdle(host: RefObject<HTMLElement>, playing: boolean, mode: 'hover' | 'click' | 'disabled' = 'hover') {
  const revealOnClick = mode !== 'hover';
  const [idle, setIdle] = useState(revealOnClick);
  useEffect(() => {
    const root = host.current?.closest('dialog') ?? host.current;
    if (mode === 'disabled') {
      setIdle(true);
      return;
    }
    if (!root || (!playing && !revealOnClick)) return;
    const controller = new AbortController();
    const events = { signal: controller.signal, capture: true };
    let timer: number;
    let pressed = false;
    function wake() {
      window.clearTimeout(timer);
      setIdle(false);
      if (pressed || !playing) return;
      timer = window.setTimeout(() => {
        const focus = document.activeElement;
        if (!document.documentElement.hasAttribute('data-pointer-input') &&
          root?.contains(focus) && focus?.matches(':focus-visible')) return;
        if (CSS.supports('selector(:open)') && root?.querySelector('select:open')) return;
        setIdle(true);
      }, 2500);
    }
    function release() {
      if (!pressed) return;
      pressed = false;
      wake();
    }
    root.addEventListener(
      'pointerdown',
      (event) => {
        // A touch browser hit-tests the synthetic click again after touchend.
        // Let that click reach the original scene before showing the buttons.
        if (root.querySelector('[data-idle="true"]')) {
          if (revealOnClick || event.pointerType === 'touch') return;
          if (event.target instanceof Element) event.target.setPointerCapture(event.pointerId);
        }
        pressed = event.target instanceof HTMLInputElement && event.target.type === 'range';
        wake();
      },
      events
    );
    window.addEventListener('pointerup', release, events);
    window.addEventListener('pointercancel', release, events);
    window.addEventListener('blur', release, events);
    root.addEventListener(
      'pointermove',
      (event) => {
        if (!revealOnClick && event.pointerType !== 'touch') wake();
      },
      events
    );
    function onFocus() {
      if (!root?.querySelector('[data-idle="true"]') || root.querySelector(':focus-visible')) wake();
    }
    root.addEventListener('focusin', onFocus, events);
    root.addEventListener('focusout', onFocus, events);
    // A click on the initial still starts playback. A later click on the
    // playing picture asks for the toolbar.
    if (playing) root.addEventListener('click', wake, events);
    for (const event of ['keydown', 'input', 'change', 'fullscreenchange'])
      root.addEventListener(event, wake, events);
    // Only restart the timer for an already visible bar. A new MV can be
    // ready for a few frames before the video or concert clock starts.
    if (!revealOnClick || root.querySelector('[data-idle="false"]')) wake();
    return () => {
      window.clearTimeout(timer);
      controller.abort();
    };
  }, [host, playing, mode, revealOnClick]);
  return (revealOnClick || playing) && idle;
}
