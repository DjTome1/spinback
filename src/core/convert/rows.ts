/** Preparation (spec §7.1): short holds become taps, notes are grouped into rows. */
import type { OsuNote } from '../osu/types';
import { BeatGrid, MetricStrength } from '../util/beatGrid';
import type { ConverterParams } from './params';

export interface PrepNote {
  time: number;
  column: number;
  /** Normalised column position in [0, 1] (K = 1 → 0.5). */
  pos: number;
  endTime?: number;
}

export interface Row {
  /** Index in the full row list (stable id for explanations). */
  index: number;
  /** Time of the earliest note of the row (all notes of the row are output at this time). */
  time: number;
  /** Sorted by column. */
  notes: PrepNote[];
  /** Mean position of the row's notes. */
  centroid: number;
  strength: MetricStrength;
  hasHoldStart: boolean;
}

export function columnPos(column: number, keyCount: number): number {
  return keyCount <= 1 ? 0.5 : column / (keyCount - 1);
}

/** Holds shorter than max(minHoldMs, minHoldBeats beats) become taps. */
export function shortenHolds(
  notes: readonly OsuNote[],
  grid: BeatGrid,
  params: Pick<ConverterParams, 'minHoldMs' | 'minHoldBeats'>,
): { notes: OsuNote[]; shortened: number } {
  let shortened = 0;
  const out = notes.map((n) => {
    if (n.endTime === undefined) return n;
    const beat = grid.sectionAt(n.time).beatLength;
    const min = Math.max(params.minHoldMs, params.minHoldBeats * beat);
    if (n.endTime - n.time >= min) return n;
    shortened++;
    return { time: n.time, column: n.column };
  });
  return { notes: out, shortened };
}

/** Groups notes (sorted by time) into rows; duplicate columns in a row are merged. */
export function buildRows(
  notes: readonly OsuNote[],
  keyCount: number,
  grid: BeatGrid,
  toleranceMs: number,
): Row[] {
  const rows: Row[] = [];
  for (let i = 0; i < notes.length;) {
    const t0 = notes[i]!.time;
    const byColumn = new Map<number, PrepNote>();
    let j = i;
    while (j < notes.length && notes[j]!.time - t0 <= toleranceMs) {
      const n = notes[j]!;
      const prev = byColumn.get(n.column);
      // Two notes on the same column at the same time: keep the longer one.
      if (!prev || (n.endTime ?? 0) > (prev.endTime ?? 0))
        byColumn.set(n.column, {
          time: n.time,
          column: n.column,
          pos: columnPos(n.column, keyCount),
          ...(n.endTime !== undefined ? { endTime: n.endTime } : {}),
        });
      j++;
    }
    const rowNotes = [...byColumn.values()].sort((a, b) => a.column - b.column);
    rows.push({
      index: rows.length,
      time: t0,
      notes: rowNotes,
      centroid: rowNotes.reduce((s, n) => s + n.pos, 0) / rowNotes.length,
      strength: grid.metricStrength(t0),
      hasHoldStart: rowNotes.some((n) => n.endTime !== undefined),
    });
    i = j;
  }
  return rows;
}
