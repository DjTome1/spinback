/** Moving the focus in the direction of the d-pad, by where the controls are on screen. */

export interface Box {
  left: number;
  top: number;
  right: number;
  bottom: number;
}
export type Direction = 'up' | 'down' | 'left' | 'right';

/** One pixel off to the side counts as this many pixels of distance (up and down). */
const SIDE_WEIGHT = 0.35;
/** Between two equally near controls, the better centred one. */
const CENTRE_WEIGHT = 0.02;

/** A box seen along the direction of the move: `start`..`end` ahead, `low`..`high` sideways. */
const along = (b: Box, dir: Direction) => {
  switch (dir) {
    case 'down':
      return { start: b.top, end: b.bottom, low: b.left, high: b.right };
    case 'up':
      return { start: -b.bottom, end: -b.top, low: b.left, high: b.right };
    case 'right':
      return { start: b.left, end: b.right, low: b.top, high: b.bottom };
    case 'left':
      return { start: -b.right, end: -b.left, low: b.top, high: b.bottom };
  }
};

/** Index of the control to go to from `from`, or -1. Left and right stay on the same row. */
export function nextBox(from: Box, boxes: readonly Box[], dir: Direction): number {
  const f = along(from, dir);
  const sideways = dir === 'left' || dir === 'right';
  let best = -1;
  let bestScore = Infinity;
  boxes.forEach((box, i) => {
    const b = along(box, dir);
    // Ahead: controls of a row may overlap a little (focus rings, negative margins).
    const slack = Math.min(f.end - f.start, b.end - b.start) / 2;
    if (b.start < f.end - slack || b.start + b.end <= f.start + f.end) return;
    const aside = Math.max(0, b.low - f.high, f.low - b.high);
    if (sideways && Math.min(b.high, f.high) - Math.max(b.low, f.low) < 1) return;
    const centre = Math.abs(b.low + b.high - f.low - f.high) / 2;
    const score = Math.max(0, b.start - f.end) + aside * SIDE_WEIGHT + centre * CENTRE_WEIGHT;
    if (score < bestScore) {
      best = i;
      bestScore = score;
    }
  });
  return best;
}

/** Index of the control closest to a place, for when the focused one is gone; -1 if none. */
export function nearestBox(to: Box, boxes: readonly Box[]): number {
  let best = -1;
  let bestScore = Infinity;
  boxes.forEach((b, i) => {
    const dx = Math.max(0, b.left - to.right, to.left - b.right);
    const dy = Math.max(0, b.top - to.bottom, to.top - b.bottom);
    const off = Math.hypot(b.left - to.left, b.top - to.top);
    const score = Math.hypot(dx, dy) + off * CENTRE_WEIGHT;
    if (score < bestScore) {
      best = i;
      bestScore = score;
    }
  });
  return best;
}
