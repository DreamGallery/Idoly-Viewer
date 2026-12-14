import { useLayoutEffect, useRef, useState, type ReactNode } from 'react';

type Props = {
  id?: string;
  open: boolean;
  children: ReactNode | (() => ReactNode);
};

// Keep the outgoing rows only while their height is shrinking. Directory branches
// can defer building their descendants until the first open.
export default function InlineReveal({ id, open, children }: Props) {
  const ref = useRef<HTMLDivElement>(null);
  const [retained, setRetained] = useState(open);
  const present = open || retained;
  useLayoutEffect(() => {
    const node = ref.current;
    if (!node || !present) return;
    node.inert = !open;
    if (open) {
      setRetained(true);
      return;
    }
    let cancelled = false;
    const animations = node.getAnimations().map((animation) => animation.finished);
    void Promise.allSettled(animations).then(() => {
      if (!cancelled) setRetained(false);
    });
    return () => { cancelled = true; };
  }, [open, present]);

  return (
    <div id={id} className="inline-reveal" ref={ref} aria-hidden={!open}>
      {present && <div>{typeof children === 'function' ? children() : children}</div>}
    </div>
  );
}
