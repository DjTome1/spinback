/**
 * Platter strokes (spec §4.4): a stroke starts when |v| passes the scratch threshold and
 * ends when v goes back into the dead zone or changes sign (a new stroke may start there).
 * Velocity events arrive on change only. A value lasting a single report is an isolated
 * spike (seen on the real dongle), so a start is confirmed only when the movement goes on:
 * another value beyond the dead zone with the same sign, or no change for `SPIKE_MS`.
 * The stroke keeps the time of its first sample.
 */

export interface StrokeParams {
  deadzone: number;
  threshold: number;
  /** Flip the sign so that "up" is positive. */
  invert: boolean;
}

export interface Stroke {
  /** Time of the first sample of the stroke (same clock as the input). */
  t: number;
  /** +1 = up, -1 = down. */
  dir: 1 | -1;
}

/** One report lasts ~8 ms: a value still there after this is not a spike. */
export const SPIKE_MS = 12;

export class StrokeDetector {
  /** Sign of the current movement beyond the dead zone (0 = still). */
  private sign: 0 | 1 | -1 = 0;
  /** A stroke was already emitted for the current movement. */
  private emitted = false;
  private candidate: Stroke | null = null;

  constructor(private readonly p: StrokeParams) {}

  /** Feeds a velocity sample; returns the strokes confirmed by it. */
  feed(t: number, value: number): Stroke[] {
    const out: Stroke[] = [];
    const v = this.p.invert ? -value : value;
    const s: 0 | 1 | -1 = Math.abs(v) <= this.p.deadzone ? 0 : v > 0 ? 1 : -1;
    if (this.candidate) {
      // Confirmed if the movement continues, or if the spike value lasted long enough.
      if ((s !== 0 && s === this.candidate.dir) || t - this.candidate.t >= SPIKE_MS)
        out.push(this.candidate);
      else this.emitted = false;
      this.candidate = null;
    }
    if (s !== this.sign) {
      this.sign = s;
      this.emitted = false;
    }
    if (s !== 0 && !this.emitted && Math.abs(v) >= this.p.threshold) {
      this.emitted = true;
      this.candidate = { t, dir: s };
    }
    return out;
  }

  /** Call regularly: confirms a stroke whose value has lasted `SPIKE_MS` without changes. */
  poll(now: number): Stroke[] {
    const c = this.candidate;
    if (c && now - c.t >= SPIKE_MS) {
      this.candidate = null;
      return [c];
    }
    return [];
  }
}
