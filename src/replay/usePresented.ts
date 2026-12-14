import { useEffect, useState, type RefObject } from 'react';

export function usePresented(host: RefObject<HTMLElement>, ready: boolean) {
  const [revealing, reveal] = useState(false);
  useEffect(() => {
    if (!ready) {
      reveal(false);
      return;
    }
    // ReplayStatus can precede WaitForEndOfFrame. Keep the field opaque until
    // ReplayPresented updates the canvas, including when motion is reduced.
    const canvas = host.current?.querySelector('canvas');
    if (!canvas || canvas.dataset.presentedUs !== undefined) {
      reveal(true);
      return;
    }
    const observer = new MutationObserver(() => {
      observer.disconnect();
      reveal(true);
    });
    observer.observe(canvas, { attributeFilter: ['data-presented-us'] });
    // Partial scenes and pending voice decodes intentionally omit the timestamp.
    const fallback = window.setTimeout(() => reveal(true), 500);
    return () => {
      observer.disconnect();
      window.clearTimeout(fallback);
    };
  }, [ready, host]);

  return ready && revealing;
}
