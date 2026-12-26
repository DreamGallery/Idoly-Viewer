import { useLayoutEffect, useRef, useState } from 'react';

// Keep the outgoing content mounted but inert until its own transitions end.
// A fast reopen cancels the pending removal, even when the key has changed.
export function useExitPresence<T extends string | true>(value: T | undefined) {
  const ref = useRef<HTMLDivElement>(null);
  const [retained, setRetained] = useState(value);
  const present = value ?? retained;
  useLayoutEffect(() => {
    const node = ref.current;
    if (!present) return;
    if (node) node.inert = !value;
    if (value || !node) {
      setRetained(value);
      return;
    }
    let cancelled = false;
    const animations = node.getAnimations();
    if (!animations.length) setRetained(undefined);
    else void Promise.allSettled(animations.map(a => a.finished)).then(() => {
      if (!cancelled) setRetained(undefined);
    });
    return () => { cancelled = true; };
  }, [value, present]);
  return [ref, present] as const;
}
