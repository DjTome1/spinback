/**
 * "Rigenera intorno ai blocchi" (spec §6, §11.3). Locked elements (edited by hand) are kept
 * exactly; everything else is generated again and adapts around them:
 * - generated notes clashing with a locked note on its lane move to another lane if they fit,
 *   otherwise they are dropped; rows never exceed `maxChord` because of a locked note;
 * - a segment with any locked stroke is locked as a whole; generated notes inside locked
 *   segments go, new segments keep their distance and never cover a locked note;
 * - generated fader events too close to a locked one go, and the others are retargeted so
 *   that every move goes somewhere new and every spike returns where the fader is;
 * - `removed` marks (generated elements deleted by hand) are not brought back.
 * Pure and deterministic: same chart + same parameters = same result.
 */
import type { AudioAnalysis } from '../audio/analysis';
import type {
  ChartNote,
  ChartScratch,
  FaderEvent,
  FaderPos,
  Lane,
  RemovedMark,
  ScratchSegment,
  SpinbackChart,
} from '../chart/types';
import {
  buildChart,
  convertBeatmap,
  type ChartSource,
  type ConversionReport,
  type ConversionResult,
  type ConvertOptions,
} from '../convert/convert';
import type { ConverterParams, Profile } from '../convert/params';
import type { OsuBeatmap } from '../osu/types';
import { createRng } from '../util/rng';
import { generateEffects, generateEuphoria } from './extrasGen';
import { FADER_MIN_GAP_MS, generateFader } from './faderGen';
import { FADER_SEED_SALT, generateChart, SCRATCH_SEED_SALT, type GeneratedChart } from './generate';
import { generateScratches } from './scratchGen';

/** A generated note this close (same lane) to a removed mark is the removed one. */
const NOTE_MARK_TOL = 3;
const FADER_MARK_TOL = 5;
/** Same tolerance the scratch generator uses for "inside a segment". */
const SEG_TOL = 3;

type NoteParams = Pick<
  ConverterParams,
  'maxChord' | 'minGapSameLaneMs' | 'holdGapMs' | 'rowToleranceMs'
>;

/** Two notes on the same lane too close, or one inside the other's hold. */
export function notesClash(
  a: Pick<ChartNote, 'time' | 'endTime'>,
  b: Pick<ChartNote, 'time' | 'endTime'>,
  p: Pick<ConverterParams, 'minGapSameLaneMs' | 'holdGapMs'>,
): boolean {
  if (Math.abs(a.time - b.time) < p.minGapSameLaneMs) return true;
  if (b.endTime !== undefined && a.time >= b.time && a.time < b.endTime + p.holdGapMs) return true;
  if (a.endTime !== undefined && b.time >= a.time && b.time < a.endTime + p.holdGapMs) return true;
  return false;
}

/** Lanes to try when a generated note must leave its own, nearest first. */
const OTHER_LANES: Record<Lane, Lane[]> = { 0: [1, 2], 1: [0, 2], 2: [1, 0] };

export const byTimeLane = (a: ChartNote, b: ChartNote) => a.time - b.time || a.lane - b.lane;

/** First index with time ≥ t in a time-sorted array. */
function lowerBound(arr: readonly { time: number }[], t: number): number {
  let lo = 0;
  let hi = arr.length;
  while (lo < hi) {
    const m = (lo + hi) >> 1;
    if (arr[m]!.time < t) lo = m + 1;
    else hi = m;
  }
  return lo;
}

/** Whether `n` clashes with any note of a time-sorted, internally valid lane. */
function clashesSorted(
  n: Pick<ChartNote, 'time' | 'endTime'>,
  lane: readonly ChartNote[],
  p: NoteParams,
): boolean {
  const end = (n.endTime ?? n.time) + p.holdGapMs;
  let i = lowerBound(lane, n.time - p.minGapSameLaneMs);
  // The note just before the window may be a hold still going.
  if (i > 0 && notesClash(n, lane[i - 1]!, p)) return true;
  for (; i < lane.length && lane[i]!.time < Math.max(end, n.time + p.minGapSameLaneMs); i++)
    if (notesClash(n, lane[i]!, p)) return true;
  return false;
}

export interface NoteMergeResult {
  notes: ChartNote[];
  /** Generated notes moved to another lane to make room. */
  moved: number;
  /** Generated notes dropped (no room, or removed by hand). */
  dropped: number;
}

/** Generated notes around the locked ones (both lists sorted by time). */
export function mergeLockedNotes(
  generated: readonly ChartNote[],
  locked: readonly ChartNote[],
  params: NoteParams,
  removed: readonly RemovedMark[] = [],
): NoteMergeResult {
  const marks = removed.filter((m) => m.kind === 'note');
  const lockedByLane: ChartNote[][] = [[], [], []];
  for (const l of locked) lockedByLane[l.lane]!.push(l);
  for (const lane of lockedByLane) lane.sort(byTimeLane);
  // Notes per rounded ms: chord sizes (locked + kept + moved).
  const rows = new Map<number, number>();
  const rowCount = (t: number) => {
    let c = 0;
    for (
      let k = Math.round(t - params.rowToleranceMs);
      k <= Math.round(t + params.rowToleranceMs);
      k++
    )
      c += rows.get(k) ?? 0;
    return c;
  };
  const addRow = (t: number) => rows.set(Math.round(t), (rows.get(Math.round(t)) ?? 0) + 1);
  for (const l of locked) addRow(l.time);

  let dropped = 0;
  const kept: ChartNote[] = [];
  const homeless: ChartNote[] = [];
  for (const g of generated) {
    if (marks.some((m) => m.lane === g.lane && Math.abs(m.time - g.time) <= NOTE_MARK_TOL)) {
      dropped++;
      continue;
    }
    if (clashesSorted(g, lockedByLane[g.lane]!, params)) homeless.push(g);
    else if (rowCount(g.time) >= params.maxChord) dropped++;
    else {
      kept.push(g);
      addRow(g.time);
    }
  }

  const keptByLane: ChartNote[][] = [[], [], []];
  for (const k of kept) keptByLane[k.lane]!.push(k);
  const movedByLane: ChartNote[][] = [[], [], []];
  let moved = 0;
  for (const g of homeless) {
    if (rowCount(g.time) >= params.maxChord) {
      dropped++;
      continue;
    }
    const lane = OTHER_LANES[g.lane].find(
      (l) =>
        !clashesSorted(g, lockedByLane[l]!, params) &&
        !clashesSorted(g, keptByLane[l]!, params) &&
        !movedByLane[l]!.some((m) => notesClash(g, m, params)),
    );
    if (lane === undefined) {
      dropped++;
      continue;
    }
    const n = { ...g, lane };
    movedByLane[lane]!.push(n);
    addRow(n.time);
    moved++;
  }
  const notes = [...locked, ...kept, ...movedByLane.flat()].sort(byTimeLane);
  return { notes, moved, dropped };
}

const POSITIONS: readonly FaderPos[] = ['L', 'C', 'R'];

/**
 * Makes a time-sorted fader sequence consistent, changing only unlocked events: a move
 * never goes where the fader is (nor where the next locked move goes), the move before a
 * locked spike brings the fader to the spike's return position, a spike returns to the
 * current position. Unfixable unlocked events are dropped.
 */
export function fixFaderSequence(events: readonly FaderEvent[]): {
  events: FaderEvent[];
  dropped: number;
} {
  const out: FaderEvent[] = [];
  let pos: FaderPos | null = null;
  let dropped = 0;
  for (let i = 0; i < events.length; i++) {
    const e = events[i]!;
    if (e.locked) {
      out.push(e);
      if (e.kind === 'move') pos = e.to;
      else if (e.returnTo) pos = e.returnTo;
      continue;
    }
    if (e.kind === 'spike') {
      if (pos === null) {
        dropped++;
        continue;
      }
      const to: FaderPos = e.to !== pos ? e.to : pos === 'R' ? 'L' : 'R';
      out.push({ ...e, to, returnTo: pos });
      continue;
    }
    // The next locked event this move must prepare (unlocked spikes in between don't move).
    let next: FaderEvent | undefined;
    for (let j = i + 1; j < events.length; j++) {
      const f = events[j]!;
      if (f.locked) {
        next = f;
        break;
      }
      if (f.kind === 'move') break;
    }
    let allowed = POSITIONS.filter((p) => p !== pos);
    if (next?.kind === 'move') allowed = allowed.filter((p) => p !== next.to);
    else if (next?.kind === 'spike' && next.returnTo)
      allowed = allowed.filter((p) => p === next.returnTo);
    if (allowed.length === 0) {
      dropped++;
      continue;
    }
    const to = allowed.includes(e.to) ? e.to : allowed[0]!;
    out.push(to === e.to ? e : { ...e, to });
    pos = to;
  }
  return { events: out, dropped };
}

/** Generated fader events around the locked ones. */
export function mergeLockedFader(
  generated: readonly FaderEvent[],
  locked: readonly FaderEvent[],
  removed: readonly RemovedMark[] = [],
): { events: FaderEvent[]; dropped: number } {
  const marks = removed.filter((m) => m.kind === 'fader');
  const end = (e: FaderEvent) => e.returnTime ?? e.time;
  const free = generated.filter(
    (g) =>
      !marks.some((m) => Math.abs(m.time - g.time) <= FADER_MARK_TOL) &&
      locked.every(
        (l) =>
          end(g) + FADER_MIN_GAP_MS <= l.time + 0.5 || end(l) + FADER_MIN_GAP_MS <= g.time + 0.5,
      ),
  );
  const merged = [...free, ...locked].sort((a, b) => a.time - b.time);
  const fixed = fixFaderSequence(merged);
  return { events: fixed.events, dropped: generated.length - free.length + fixed.dropped };
}

/** Removes generated notes inside locked segments; generated holds crossing one become taps. */
function clearLockedSegments(
  notes: readonly ChartNote[],
  segments: readonly { seg: ScratchSegment; strokes: ChartScratch[] }[],
): ChartNote[] {
  const out: ChartNote[] = [];
  for (const n of notes) {
    if (n.locked) {
      out.push(n);
      continue;
    }
    let keep = true;
    let note = n;
    for (const { seg, strokes } of segments) {
      if (note.time >= seg.start - SEG_TOL && note.time < seg.end - SEG_TOL) keep = false;
      else if (
        note.endTime !== undefined &&
        note.time < seg.start - SEG_TOL &&
        note.endTime > seg.start - SEG_TOL &&
        strokes.some((s) => s.lane === note.lane)
      ) {
        const tap = { ...note };
        delete tap.endTime;
        note = tap;
      }
    }
    if (keep) out.push(note);
  }
  return out;
}

export interface RegenerateInput {
  map: OsuBeatmap;
  chart: SpinbackChart;
  osuMd5: string;
  profile: Profile;
  overrides?: Partial<ConverterParams>;
  analysis?: AudioAnalysis | null;
}

export interface RegenerateReport {
  lockedNotes: number;
  lockedSegments: number;
  lockedFader: number;
  movedNotes: number;
  droppedNotes: number;
  droppedFader: number;
  conversion: ConversionReport;
}

/** Stable ids in time order (n…, s…, x…, f…). */
function renumber(
  notes: ChartNote[],
  pairs: { seg: ScratchSegment; strokes: ChartScratch[] }[],
  fader: FaderEvent[],
): Pick<SpinbackChart, 'notes' | 'scratches' | 'scratchSegments' | 'fader'> {
  pairs.sort((a, b) => a.seg.start - b.seg.start);
  const scratchSegments: ScratchSegment[] = [];
  const scratches: ChartScratch[] = [];
  pairs.forEach((p, i) => {
    const id = `s${i}`;
    scratchSegments.push({ ...p.seg, id });
    for (const s of p.strokes) scratches.push({ ...s, segmentId: id });
  });
  scratches.sort((a, b) => a.time - b.time);
  return {
    notes: notes.sort(byTimeLane).map((n, i) => ({ ...n, id: `n${i}` })),
    scratchSegments,
    scratches: scratches.map((s, i) => ({ ...s, id: `x${i}` })),
    fader: fader.sort((a, b) => a.time - b.time).map((f, i) => ({ ...f, id: `f${i}` })),
  };
}

/** Segments with their strokes; a segment is locked if it or any of its strokes is. */
export function segmentPairs(
  chart: Pick<SpinbackChart, 'scratches' | 'scratchSegments'>,
): { seg: ScratchSegment; strokes: ChartScratch[]; locked: boolean }[] {
  return chart.scratchSegments.map((seg) => {
    const strokes = chart.scratches.filter((s) => s.segmentId === seg.id);
    return { seg, strokes, locked: !!seg.locked || strokes.some((s) => s.locked) };
  });
}

export function regenerateChart(input: RegenerateInput): {
  chart: SpinbackChart;
  report: RegenerateReport;
} {
  const { map, chart, analysis } = input;
  const removed = chart.removed ?? [];
  const conversion = convertBeatmap(map, {
    osuMd5: input.osuMd5,
    profile: input.profile,
    overrides: input.overrides,
  });
  const params = conversion.params;

  const lockedNotes = chart.notes.filter((n) => n.locked).sort(byTimeLane);
  const lockedPairs = segmentPairs(chart)
    .filter((p) => p.locked)
    .map(({ seg, strokes }) => ({
      seg: { ...seg, locked: true },
      strokes: strokes.map((s) => ({ ...s, locked: true })),
    }));
  const lockedFader = chart.fader.filter((f) => f.locked);

  const merged = mergeLockedNotes(conversion.notes, lockedNotes, params, removed);
  const cleared = clearLockedSegments(merged.notes, lockedPairs);

  const avoid = [
    ...lockedNotes.map((n) => ({ start: n.time, end: n.endTime ?? n.time })),
    ...removed.flatMap((m) => (m.kind === 'segment' ? [{ start: m.start, end: m.end }] : [])),
  ];
  const scratch = generateScratches({
    map,
    notes: cleared,
    params,
    rng: createRng((conversion.seed ^ SCRATCH_SEED_SALT) >>> 0),
    analysis,
    fixedSegments: lockedPairs.map((p) => p.seg),
    avoid,
  });
  const pairs = [
    ...lockedPairs,
    ...scratch.segments.map((seg) => ({
      seg,
      strokes: scratch.scratches.filter((s) => s.segmentId === seg.id),
    })),
  ];
  const allSegments = pairs.map((p) => p.seg).sort((a, b) => a.start - b.start);

  const fader = generateFader({
    map,
    params,
    scratchSegments: allSegments,
    rng: createRng((conversion.seed ^ FADER_SEED_SALT) >>> 0),
    analysis,
  });
  const faderMerged = mergeLockedFader(fader.events, lockedFader, removed);

  const parts = renumber(scratch.notes, pairs, faderMerged.events);
  const extras = { map, params, ...parts };
  const source: ChartSource = {
    osuPath: chart.source.osuPath,
    osuMd5: chart.source.osuMd5,
    audioPath: chart.audio.path,
    audioMd5: chart.audio.md5,
  };
  const built = buildChart(map, conversion, source, {
    ...parts,
    euphoria: generateEuphoria(extras),
    effects: generateEffects(extras),
  });
  return {
    chart: {
      ...built,
      audio: { ...built.audio, offsetMs: chart.audio.offsetMs },
      ...(removed.length > 0 ? { removed } : {}),
    },
    report: {
      lockedNotes: lockedNotes.length,
      lockedSegments: lockedPairs.length,
      lockedFader: lockedFader.length,
      movedNotes: merged.moved,
      droppedNotes: merged.dropped,
      droppedFader: faderMerged.dropped,
      conversion: conversion.report,
    },
  };
}

/** A complete chart as played when nothing was edited (conversion + generators, ids renumbered). */
export function createChart(
  map: OsuBeatmap,
  source: ChartSource,
  options: ConvertOptions,
  analysis?: AudioAnalysis | null,
): { chart: SpinbackChart; conversion: ConversionResult; generated: GeneratedChart } {
  const conversion = convertBeatmap(map, options);
  const generated = generateChart(map, conversion, analysis);
  const pairs = generated.scratchSegments.map((seg) => ({
    seg,
    strokes: generated.scratches.filter((s) => s.segmentId === seg.id),
  }));
  const parts = renumber([...generated.notes], pairs, [...generated.fader]);
  const chart = buildChart(map, conversion, source, {
    ...parts,
    euphoria: generated.euphoria,
    effects: generated.effects,
  });
  return { chart, conversion, generated };
}
