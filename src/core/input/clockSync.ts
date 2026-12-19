/**
 * Maps the Rust HID clock (`clock::now_us`, µs since app start) onto `performance.now()`
 * (spec §10.1). Each sample is a round trip: perf before → Rust time → perf after. The
 * sample with the shortest round trip among the recent ones gives the offset (the Rust
 * reading is assumed to sit in the middle of the round trip).
 */

export interface SyncSample {
  perfBefore: number;
  rustUs: number;
  perfAfter: number;
}

interface Kept {
  at: number;
  rtt: number;
  /** Rust ms − perf ms. */
  offset: number;
}

/** Samples older than this are dropped, so slow drift is followed. */
const KEEP_MS = 60_000;

export class ClockSync {
  private samples: Kept[] = [];

  add(s: SyncSample): void {
    const rtt = s.perfAfter - s.perfBefore;
    if (!(rtt >= 0)) return;
    this.samples.push({
      at: s.perfAfter,
      rtt,
      offset: s.rustUs / 1000 - (s.perfBefore + s.perfAfter) / 2,
    });
    this.samples = this.samples.filter((k) => s.perfAfter - k.at <= KEEP_MS);
  }

  get ready(): boolean {
    return this.samples.length > 0;
  }

  /** Round trip of the sample in use (an upper bound of the error × 2), ms. */
  get bestRttMs(): number {
    return this.best()?.rtt ?? Infinity;
  }

  /** Rust ms − perf ms (0 before the first sample). */
  get offsetMs(): number {
    return this.best()?.offset ?? 0;
  }

  /** performance.now() time of a Rust timestamp; never later than `perfNow`. */
  toPerf(rustUs: number, perfNow: number): number {
    if (!this.ready) return perfNow;
    return Math.min(perfNow, rustUs / 1000 - this.offsetMs);
  }

  private best(): Kept | undefined {
    let b: Kept | undefined;
    for (const k of this.samples) if (!b || k.rtt < b.rtt) b = k;
    return b;
  }
}
