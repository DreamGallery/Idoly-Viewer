type Point = { clientX: number; clientY: number };
type Bounds = { left: number; top: number; width: number; height: number };

// Use visual left/right after the portrait viewport rotates a landscape story.
export function tapSide(point: Point, bounds: Bounds, turned: boolean) {
  const x = turned
    ? (point.clientY - bounds.top) / bounds.height
    : (point.clientX - bounds.left) / bounds.width;
  return x < 0.25 ? -1 : x > 0.75 ? 1 : 0;
}

type Cue = { start: number; end: number };

export function adjacentCue(time: number, direction: number, lines: Cue[], movies: Cue[], duration: number) {
  const current = movies.find((m) => m.start <= time && time < m.end);
  if (direction > 0 && current) return current.end;
  const anchor = current ?? lines.find((line) => line.start <= time && time < line.end);
  // Previous means the previous line even when waiting just before this
  // line ends. Between lines it goes to the most recently spoken line.
  let dest = direction < 0 ? 0 : duration;
  for (const cues of [lines, movies]) {
    for (const { start } of cues) {
      if (direction < 0 && start < (anchor?.start ?? time) && start > dest) dest = start;
      if (direction > 0 && start > time && start < dest) dest = start;
    }
  }
  return dest;
}
