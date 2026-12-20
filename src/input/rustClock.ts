/** The clock of the Rust side, kept in step with the browser's (see `core/input/clockSync`). */
import { ClockSync } from '../core/input/clockSync';
import { nowUs } from './hidBridge';

const RESYNC_MS = 10_000;
const SYNC_SAMPLES = 6;

export class RustClock {
  private readonly sync = new ClockSync();
  private last = -Infinity;

  /** performance.now() time of an event timestamp from Rust. */
  toPerf(tUs: number): number {
    return this.sync.toPerf(tUs, performance.now());
  }

  get rttMs(): number {
    return this.sync.bestRttMs;
  }

  get stale(): boolean {
    return performance.now() - this.last > RESYNC_MS;
  }

  async resync(): Promise<void> {
    this.last = performance.now();
    for (let i = 0; i < SYNC_SAMPLES; i++) {
      const perfBefore = performance.now();
      const rustUs = await nowUs();
      this.sync.add({ perfBefore, rustUs, perfAfter: performance.now() });
    }
  }
}
