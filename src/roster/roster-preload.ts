/** Follow the same wraparound order as the arrows, without repeating short rosters. */
export function nearbyMembers<T>(members: readonly T[], index: number): T[] {
  const count = members.length;
  if (count < 2) return [];
  const positions = [1, -1, 2, -2].map(delta => (index + count + delta) % count);
  return [...new Set(positions)].filter(i => i !== index).map(i => members[i]);
}

// Prepare the closest pair first. A fresh selection replaces the queue
// without discarding an in-flight request it may now need.
export function warmNeighbours<T>(members: readonly T[], prepare: (member: T) => Promise<unknown>) {
  const connection = (navigator as Navigator & { connection?: { saveData?: boolean; effectiveType?: string } }).connection;
  if (connection?.saveData || connection?.effectiveType?.endsWith('2g') || !members.length) return;
  let index = 0;
  let stopped = false;
  let running = false;
  let timer: number | undefined;
  async function next() {
    if (document.hidden || stopped || running || index >= members.length) return;
    running = true;
    const pair = members.slice(index, index + 2);
    index += pair.length;
    await Promise.allSettled(pair.map(prepare));
    running = false;
    if (index >= members.length) document.removeEventListener('visibilitychange', resume);
    else if (!stopped) timer = window.setTimeout(next, 80);
  }
  function resume() {
    if (!document.hidden) {
      window.clearTimeout(timer);
      timer = window.setTimeout(next, 240);
    }
  }
  document.addEventListener('visibilitychange', resume);
  resume();
  return () => {
    stopped = true;
    window.clearTimeout(timer);
    document.removeEventListener('visibilitychange', resume);
  };
}
