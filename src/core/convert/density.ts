/**
 * Density thinning (spec §7.3): while a window of `npsWindowMs` holds more than
 * `maxNps` notes, remove the row with the weakest metric strength. Downbeats and rows
 * starting a hold are never removed. Ties are broken with the seeded RNG.
 */
import { MetricStrength } from '../util/beatGrid';
import type { Rng } from '../util/rng';
import type { ConverterParams } from './params';
import type { Row } from './rows';

export interface ThinResult {
  kept: Row[];
  removed: Row[];
  /** Windows still above the limit because only protected rows were left. */
  overflowWindows: number;
}

/** Notes a row will contribute after chord reduction. */
export const rowWeight = (r: Row, maxChord: number) => Math.min(r.notes.length, maxChord);

export function isProtected(r: Row): boolean {
  return r.strength === MetricStrength.Downbeat || r.hasHoldStart;
}

export function thinRows(
  rows: readonly Row[],
  params: Pick<ConverterParams, 'maxNps' | 'npsWindowMs' | 'maxChord'>,
  rng: Rng,
): ThinResult {
  if (params.maxNps === null) return { kept: [...rows], removed: [], overflowWindows: 0 };
  const limit = (params.maxNps * params.npsWindowMs) / 1000;
  const kept: Row[] = [];
  const removed: Row[] = [];
  let overflowWindows = 0;
  // Rows of `kept` inside the current window: kept[windowStart..].
  let windowStart = 0;
  let sum = 0;

  for (const row of rows) {
    kept.push(row);
    sum += rowWeight(row, params.maxChord);
    while (kept[windowStart] && row.time - kept[windowStart]!.time >= params.npsWindowMs) {
      sum -= rowWeight(kept[windowStart]!, params.maxChord);
      windowStart++;
    }
    while (sum > limit) {
      let weakest: MetricStrength | null = null;
      let candidates: number[] = [];
      for (let k = windowStart; k < kept.length; k++) {
        const r = kept[k]!;
        if (isProtected(r)) continue;
        if (weakest === null || r.strength < weakest) {
          weakest = r.strength;
          candidates = [k];
        } else if (r.strength === weakest) candidates.push(k);
      }
      if (candidates.length === 0) {
        overflowWindows++;
        break;
      }
      const pick = candidates[Math.floor(rng() * candidates.length)]!;
      const [r] = kept.splice(pick, 1);
      sum -= rowWeight(r!, params.maxChord);
      removed.push(r!);
    }
  }
  return { kept, removed, overflowWindows };
}
