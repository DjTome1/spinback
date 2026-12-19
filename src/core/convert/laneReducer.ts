/**
 * Lane reduction (spec §7.2): Viterbi over rows. Each row has a small set of candidate
 * states (lane subset × which kept holds stay holds); hard constraints (min gap on the
 * same lane, hold occupancy, max simultaneous holds) are checked against the info
 * carried along the best path into the previous state, costs follow the spec.
 *
 * Choosing fewer notes than the row allows (down to none) is always possible, at a high
 * `drop` cost, so a path always exists.
 */
import type { Lane } from '../chart/types';
import type { Rng } from '../util/rng';
import type { ConverterParams } from './params';
import type { PrepNote, Row } from './rows';

export const LANE_POS: readonly number[] = [0, 0.5, 1];
const MOVE_EPS = 1e-6;

export interface LaneNote {
  time: number;
  lane: Lane;
  endTime?: number;
  /** Original column and row (for reports and tests). */
  column: number;
  rowIndex: number;
}

export type DropReason = 'minGap' | 'hold' | 'cost';

export interface RowDrop {
  rowIndex: number;
  time: number;
  /** Notes the row could hold (min(row size, maxChord)) and notes actually placed. */
  wanted: number;
  placed: number;
  reason: DropReason;
}

export interface ReduceResult {
  notes: LaneNote[];
  /** Notes removed only because the row was bigger than maxChord. */
  chordReduced: number;
  /** Rows where the DP placed fewer notes than allowed. */
  drops: RowDrop[];
  holdsToTaps: number;
  jacksCreated: number;
  cost: number;
}

/** A candidate state for one row, independent of the path. */
interface Candidate {
  /** Sorted lanes. */
  lanes: Lane[];
  /** Kept notes, sorted by position; notes[k] goes to lanes[k]. */
  notes: PrepNote[];
  /** Per kept note: stays a hold. */
  hold: boolean[];
  holdCount: number;
  /** Path-independent cost (map, drop, hold→tap). */
  staticCost: number;
  newCentroid: number;
  /** Per kept note: its column was a jack in the input. */
  origJack: boolean[];
}

/** What a path carries into a state. Small, copied on each step. */
interface PathInfo {
  lastStart: number[];
  /** Last time each lane was touched (tap time or hold end): for jacks. */
  lastTouch: number[];
  busyUntil: number[];
  holdEnd: number[];
  counts: number[];
  countsTime: number;
  /** Of the last non-empty row on the path. */
  origCentroid: number;
  newCentroid: number;
  hasPrev: boolean;
  /** Lane of the last / second-to-last row if it was a single note, else -1. */
  single1: number;
  single2: number;
  /** Positions (in the reduced row list) of those two rows, to check the path kept them. */
  row1: number;
  row2: number;
}

const NEG = -1e12;

function initialInfo(): PathInfo {
  return {
    lastStart: [NEG, NEG, NEG],
    lastTouch: [NEG, NEG, NEG],
    busyUntil: [NEG, NEG, NEG],
    holdEnd: [NEG, NEG, NEG],
    counts: [0, 0, 0],
    countsTime: 0,
    origCentroid: 0.5,
    newCentroid: 0.5,
    hasPrev: false,
    single1: -1,
    single2: -1,
    row1: -1,
    row2: -1,
  };
}

const LANE_SUBSETS: Lane[][] = [[], [0], [1], [2], [0, 1], [0, 2], [1, 2], [0, 1, 2]];

/** Notes kept when only `k` fit: holds first, then the outermost columns (ties: seeded). */
export function selectNotes(row: Row, k: number, tieBreak: number): PrepNote[] {
  if (k >= row.notes.length) return row.notes;
  const ranked = row.notes
    .map((n, i) => ({ n, i }))
    .sort((a, b) => {
      const ha = a.n.endTime !== undefined ? 1 : 0;
      const hb = b.n.endTime !== undefined ? 1 : 0;
      if (ha !== hb) return hb - ha;
      const oa = Math.abs(a.n.pos - 0.5);
      const ob = Math.abs(b.n.pos - 0.5);
      if (Math.abs(oa - ob) > MOVE_EPS) return ob - oa;
      // Same distance from the centre: left or right first, decided per row.
      return tieBreak < 0.5 ? a.i - b.i : b.i - a.i;
    });
  return ranked
    .slice(0, k)
    .map((r) => r.n)
    .sort((a, b) => a.pos - b.pos);
}

/** Per row and column: the same column was hit within `jackMs` before (input jack). */
function inputJacks(rows: readonly Row[], jackMs: number): Set<number>[] {
  const lastTouch = new Map<number, number>();
  return rows.map((row) => {
    const jacks = new Set<number>();
    for (const n of row.notes) {
      const prev = lastTouch.get(n.column);
      if (prev !== undefined && row.time - prev < jackMs) jacks.add(n.column);
    }
    for (const n of row.notes) lastTouch.set(n.column, n.endTime ?? row.time);
    return jacks;
  });
}

/** Input trill at row i: single notes A, B, A on rows i-2, i-1, i with fast steps. */
function inputTrills(rows: readonly Row[], trillMs: number): boolean[] {
  return rows.map((row, i) => {
    if (i < 2) return false;
    const a = rows[i - 2]!;
    const b = rows[i - 1]!;
    if (row.notes.length !== 1 || a.notes.length !== 1 || b.notes.length !== 1) return false;
    const ca = a.notes[0]!.column;
    const cb = b.notes[0]!.column;
    const cc = row.notes[0]!.column;
    return ca === cc && ca !== cb && b.time - a.time <= trillMs && row.time - b.time <= trillMs;
  });
}

function buildCandidates(
  row: Row,
  params: ConverterParams,
  jacks: Set<number>,
  tieBreak: number,
): Candidate[] {
  const w = params.weights;
  const want = Math.min(row.notes.length, params.maxChord);
  const out: Candidate[] = [];
  for (const lanes of LANE_SUBSETS) {
    const k = lanes.length;
    if (k > want) continue;
    const notes = k === 0 ? [] : selectNotes(row, k, tieBreak);
    let map = 0;
    for (let j = 0; j < k; j++) map += Math.abs(notes[j]!.pos - LANE_POS[lanes[j]!]!);
    const holdIdx: number[] = [];
    notes.forEach((n, j) => {
      if (n.endTime !== undefined) holdIdx.push(j);
    });
    const newCentroid = k === 0 ? 0 : lanes.reduce<number>((s, l) => s + LANE_POS[l]!, 0) / k;
    const origJack = notes.map((n) => jacks.has(n.column));
    // Every combination of kept holds staying holds or becoming taps.
    for (let mask = 0; mask < 1 << holdIdx.length; mask++) {
      const hold = notes.map(() => false);
      let holdCount = 0;
      holdIdx.forEach((j, b) => {
        if (mask & (1 << b)) {
          hold[j] = true;
          holdCount++;
        }
      });
      if (holdCount > params.maxHolds) continue;
      out.push({
        lanes,
        notes,
        hold,
        holdCount,
        staticCost: w.map * map + w.drop * (want - k) + w.holdToTap * (holdIdx.length - holdCount),
        newCentroid,
        origJack,
      });
    }
  }
  return out;
}

interface StepCtx {
  row: Row;
  params: ConverterParams;
  trill: boolean;
  prevRowIndex: number;
}

/** Why a lane cannot take a note at `t` on this path, or null if it can. */
function laneBlock(
  info: PathInfo,
  lane: Lane,
  t: number,
  params: ConverterParams,
): DropReason | null {
  if (t < info.busyUntil[lane]!) return 'hold';
  if (t - info.lastStart[lane]! < params.minGapSameLaneMs) return 'minGap';
  return null;
}

/** Transition cost into `c` from a path ending in `info`; Infinity if not allowed. */
function stepCost(info: PathInfo, c: Candidate, ctx: StepCtx): number {
  const { row, params } = ctx;
  const t = row.time;
  if (c.lanes.length === 0) return c.staticCost;
  let activeHolds = 0;
  for (let l = 0; l < 3; l++) if (info.holdEnd[l]! > t) activeHolds++;
  if (activeHolds + c.holdCount > params.maxHolds) return Infinity;
  const w = params.weights;
  let cost = c.staticCost;

  let jackPenalty = 0;
  for (let j = 0; j < c.lanes.length; j++) {
    const lane = c.lanes[j]!;
    if (laneBlock(info, lane, t, params)) return Infinity;
    const newJack = t - info.lastTouch[lane]! < params.jackMs;
    if (newJack !== c.origJack[j]) jackPenalty++;
  }
  cost += w.jack * jackPenalty;

  if (info.hasPrev) {
    const dOrig = row.centroid - info.origCentroid;
    const dNew = c.newCentroid - info.newCentroid;
    if (Math.abs(dOrig) > MOVE_EPS) {
      if (Math.abs(dNew) <= MOVE_EPS) cost += w.dir * 0.5;
      else if (Math.sign(dNew) !== Math.sign(dOrig)) cost += w.dir;
    }
  }

  if (ctx.trill) {
    // Keep the trill only if the path kept the two previous input rows as single notes.
    const intact = info.row1 === ctx.prevRowIndex && info.row2 === ctx.prevRowIndex - 1;
    const lane = c.lanes.length === 1 ? c.lanes[0]! : -1;
    const ok = intact && info.single1 >= 0 && info.single2 === lane && info.single1 !== lane;
    if (!ok) cost += w.trill;
  }

  // Balance: exponentially decayed counts, effective window ≈ balanceWindowMs.
  const decay = Math.exp(-(t - info.countsTime) / (params.balanceWindowMs / 2));
  const counts = [info.counts[0]! * decay, info.counts[1]! * decay, info.counts[2]! * decay];
  for (const l of c.lanes) counts[l]! += 1;
  const total = counts[0]! + counts[1]! + counts[2]!;
  if (total >= 4) {
    for (const l of c.lanes) {
      const excess = counts[l]! / total - params.balanceMaxShare;
      if (excess > 0) cost += w.balance * excess * 2;
    }
  }
  return cost;
}

function advance(
  info: PathInfo,
  c: Candidate,
  row: Row,
  pos: number,
  params: ConverterParams,
): PathInfo {
  if (c.lanes.length === 0) return info;
  const t = row.time;
  const next: PathInfo = {
    lastStart: info.lastStart.slice(),
    lastTouch: info.lastTouch.slice(),
    busyUntil: info.busyUntil.slice(),
    holdEnd: info.holdEnd.slice(),
    counts: info.counts.slice(),
    countsTime: t,
    origCentroid: row.centroid,
    newCentroid: c.newCentroid,
    hasPrev: true,
    single1: c.lanes.length === 1 ? c.lanes[0]! : -1,
    single2: info.single1,
    row1: pos,
    row2: info.row1,
  };
  const decay = Math.exp(-(t - info.countsTime) / (params.balanceWindowMs / 2));
  for (let l = 0; l < 3; l++) next.counts[l] = next.counts[l]! * decay;
  c.lanes.forEach((lane, j) => {
    const n = c.notes[j]!;
    next.counts[lane]! += 1;
    next.lastStart[lane] = t;
    if (c.hold[j] && n.endTime !== undefined) {
      next.holdEnd[lane] = n.endTime;
      next.busyUntil[lane] = n.endTime + params.holdGapMs;
      next.lastTouch[lane] = n.endTime;
    } else {
      next.lastTouch[lane] = t;
    }
  });
  return next;
}

export function reduceLanes(rows: readonly Row[], params: ConverterParams, rng: Rng): ReduceResult {
  const jacks = inputJacks(rows, params.jackMs);
  const trills = inputTrills(rows, params.trillMs);
  const candidates = rows.map((row, i) => buildCandidates(row, params, jacks[i]!, rng()));

  // Viterbi. back[i][c] = best predecessor candidate index in row i-1.
  const back: Int32Array[] = [];
  let prevCost = [0];
  let prevInfo = [initialInfo()];
  for (let i = 0; i < rows.length; i++) {
    const row = rows[i]!;
    const cands = candidates[i]!;
    const ctx: StepCtx = { row, params, trill: trills[i]!, prevRowIndex: i - 1 };
    const cost = new Array<number>(cands.length).fill(Infinity);
    const from = new Int32Array(cands.length).fill(-1);
    for (let c = 0; c < cands.length; c++) {
      for (let p = 0; p < prevCost.length; p++) {
        const base = prevCost[p]!;
        if (base === Infinity || base >= cost[c]!) continue;
        const total = base + stepCost(prevInfo[p]!, cands[c]!, ctx);
        if (total < cost[c]!) {
          cost[c] = total;
          from[c] = p;
        }
      }
    }
    back.push(from);
    prevInfo = cands.map((c, k) =>
      from[k]! >= 0 ? advance(prevInfo[from[k]!]!, c, row, i, params) : initialInfo(),
    );
    prevCost = cost;
  }

  // Backtrack.
  const chosen = new Array<number>(rows.length);
  let best = 0;
  for (let c = 1; c < prevCost.length; c++) if (prevCost[c]! < prevCost[best]!) best = c;
  const totalCost = rows.length ? prevCost[best]! : 0;
  for (let i = rows.length - 1; i >= 0; i--) {
    chosen[i] = best;
    best = back[i]![best]!;
  }

  // Replay the chosen path to produce notes and the report.
  const notes: LaneNote[] = [];
  const drops: RowDrop[] = [];
  let info = initialInfo();
  let chordReduced = 0;
  let holdsToTaps = 0;
  let jacksCreated = 0;
  rows.forEach((row, i) => {
    const c = candidates[i]![chosen[i]!]!;
    const want = Math.min(row.notes.length, params.maxChord);
    chordReduced += row.notes.length - want;
    if (c.lanes.length < want) {
      const reasons = ([0, 1, 2] as Lane[])
        .filter((l) => !c.lanes.includes(l))
        .map((l) => laneBlock(info, l, row.time, params));
      const reason: DropReason = reasons.includes('hold')
        ? 'hold'
        : reasons.includes('minGap')
          ? 'minGap'
          : 'cost';
      drops.push({
        rowIndex: row.index,
        time: row.time,
        wanted: want,
        placed: c.lanes.length,
        reason,
      });
    }
    c.lanes.forEach((lane, j) => {
      const n = c.notes[j]!;
      if (n.endTime !== undefined && !c.hold[j]) holdsToTaps++;
      if (row.time - info.lastTouch[lane]! < params.jackMs && !c.origJack[j]) jacksCreated++;
      notes.push({
        time: row.time,
        lane,
        ...(c.hold[j] ? { endTime: n.endTime } : {}),
        column: n.column,
        rowIndex: row.index,
      });
    });
    info = advance(info, c, row, i, params);
  });

  return { notes, chordReduced, drops, holdsToTaps, jacksCreated, cost: totalCost };
}
