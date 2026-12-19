/** Statistics of an osu!mania difficulty (used by the library details and the CLI). */
import { BeatGrid } from '../util/beatGrid';
import type { OsuBeatmap } from './types';

/** Window for the peak NPS (notes per second), as in the spec's density rules. */
export const NPS_WINDOW_MS = 2000;
/** Notes within this many ms are one chord row. */
export const ROW_TOLERANCE_MS = 2;

export interface MapStats {
  notes: number;
  holds: number;
  /** Rows with 2+ simultaneous notes. */
  chords: number;
  /** First note to last note/hold end. */
  durationMs: number;
  npsAvg: number;
  npsPeak: number;
  bpmMin: number;
  bpmMax: number;
  /** Time covered by kiai sections. */
  kiaiMs: number;
  /** Notes per column. */
  perColumn: number[];
}

export function computeStats(map: OsuBeatmap): MapStats {
  const notes = map.notes;
  const first = notes[0]?.time ?? 0;
  const last = notes.reduce((m, n) => Math.max(m, n.endTime ?? n.time), first);
  const durationMs = Math.max(0, last - first);

  let npsPeak = 0;
  let lo = 0;
  for (let hi = 0; hi < notes.length; hi++) {
    while (notes[hi]!.time - notes[lo]!.time >= NPS_WINDOW_MS) lo++;
    npsPeak = Math.max(npsPeak, ((hi - lo + 1) * 1000) / NPS_WINDOW_MS);
  }

  let chords = 0;
  for (let i = 0; i < notes.length;) {
    let j = i + 1;
    while (j < notes.length && notes[j]!.time - notes[i]!.time <= ROW_TOLERANCE_MS) j++;
    if (j - i >= 2) chords++;
    i = j;
  }

  const grid = new BeatGrid(map.timingPoints);
  const bpms = grid.sections.map((s) => 60000 / s.beatLength);

  let kiaiMs = 0;
  const tps = map.timingPoints;
  let kiaiStart: number | null = null;
  for (const tp of tps) {
    if (tp.kiai && kiaiStart === null) kiaiStart = tp.time;
    if (!tp.kiai && kiaiStart !== null) {
      kiaiMs += tp.time - kiaiStart;
      kiaiStart = null;
    }
  }
  if (kiaiStart !== null) kiaiMs += Math.max(0, last - kiaiStart);

  const perColumn = new Array<number>(Math.max(1, map.difficulty.keyCount)).fill(0);
  for (const n of notes) perColumn[n.column] = (perColumn[n.column] ?? 0) + 1;

  return {
    notes: notes.length,
    holds: notes.filter((n) => n.endTime !== undefined).length,
    chords,
    durationMs,
    npsAvg: durationMs > 0 ? (notes.length * 1000) / durationMs : 0,
    npsPeak,
    bpmMin: Math.min(...bpms),
    bpmMax: Math.max(...bpms),
    kiaiMs,
    perColumn,
  };
}
