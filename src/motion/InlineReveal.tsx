import type { ReactNode } from 'react';
import { useExitPresence } from './useExitPresence';

type Props = {
  id?: string;
  open: boolean;
  children: ReactNode | (() => ReactNode);
};

// Keep outgoing rows mounted only while their height is shrinking.
export default function InlineReveal({ id, open, children }: Props) {
  const [ref, present] = useExitPresence(open || undefined);

  return (
    <div id={id} className="inline-reveal" ref={ref} aria-hidden={!open}>
      {present && <div>{typeof children === 'function' ? children() : children}</div>}
    </div>
  );
}
