import { useEffect, useState } from 'react';
import type { MessageLine } from './types';

/** Replay incoming messages with the game's typing phase; player replies are immediate. */
export function useMessagePlayback(lines: MessageLine[], replay: number) {
  const [progress, setProgress] = useState({ replay, count: 0, typing: false });
  const count = progress.replay === replay ? progress.count : 0;
  const next = lines[count];
  useEffect(() => {
    if (!next) return;
    const reduced = matchMedia('(prefers-reduced-motion: reduce)').matches;
    const own = !next.characterId || next.characterId === 'user';
    const typingTimer = !reduced && !own && !next.phoneId
      ? setTimeout(() => setProgress({ replay, count, typing: true }), 1500) : undefined;
    const timer = setTimeout(() => setProgress({ replay, count: reduced ? lines.length : count + 1, typing: false }), reduced || own ? 0 : 3000);
    return () => { clearTimeout(typingTimer); clearTimeout(timer); };
  }, [next, count, replay, lines.length]);
  const waiting = progress.replay === replay && progress.typing ? next : undefined;
  return { visible: lines.slice(0, count), waiting, complete: count >= lines.length };
}
