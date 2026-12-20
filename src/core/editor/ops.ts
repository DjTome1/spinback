/**
 * Editor operations (spec §11.3) on a chart: pure functions returning a new chart. Every
 * element touched by hand becomes `locked`; a generated element deleted or moved leaves a
 * `removed` mark so that regenerating does not bring it back. Selections are sets of ids
 * (ids are unique across kinds: n… notes, x… strokes, s… segments, f… fader events).
 */
import { tr } from '../i18n';
import type {
  ChartNote,
  ChartScratch,
  FaderEvent,
  FaderPos,
  Lane,
  RemovedMark,
  ScratchSegment,
  SpinbackChart,
  TimingEntry,
} from '../chart/types';
import { byTimeLane, fixFaderSequence } from '../generate/regenerate';
import type { BeatGrid } from '../util/beatGrid';

export type Selection = ReadonlySet<string>;

export interface EditResult {
  chart: SpinbackChart;
  /** Ids to select after the edit. */
  select?: string[];
  /** Message when the edit was refused (chart unchanged). */
  error?: string;
}

/** Same tolerance as the scratch generator for "inside a segment". */
const TOL = 3;
/** Holds shorter than this become taps. */
export const MIN_HOLD_MS = 30;
/** Spike return: 1/4 beat, 1/2 if 1/4 is shorter than this (as the generator). */
const SPIKE_MIN_RETURN_MS = 120;

const round2 = (t: number) => Math.round(t * 100) / 100;

function idMaker(ids: Iterable<string>, prefix: string): () => string {
  let max = -1;
  for (const id of ids) {
    if (!id.startsWith(prefix)) continue;
    const n = Number(id.slice(prefix.length));
    if (Number.isInteger(n)) max = Math.max(max, n);
  }
  return () => `${prefix}${++max}`;
}

const refuse = (chart: SpinbackChart, error: string): EditResult => ({ chart, error });

function withMarks(chart: SpinbackChart, marks: RemovedMark[]): RemovedMark[] | undefined {
  const all = [...(chart.removed ?? []), ...marks];
  return all.length > 0 ? all : undefined;
}

/** Chart with every list sorted and the removed marks added. */
function finish(
  chart: SpinbackChart,
  parts: Partial<Pick<SpinbackChart, 'notes' | 'scratches' | 'scratchSegments' | 'fader'>>,
  marks: RemovedMark[] = [],
): SpinbackChart {
  const out: SpinbackChart = { ...chart };
  if (parts.notes) out.notes = [...parts.notes].sort(byTimeLane);
  if (parts.scratches) out.scratches = [...parts.scratches].sort((a, b) => a.time - b.time);
  if (parts.scratchSegments)
    out.scratchSegments = [...parts.scratchSegments].sort((a, b) => a.start - b.start);
  if (parts.fader)
    out.fader = fixFaderSequence([...parts.fader].sort((a, b) => a.time - b.time)).events;
  const removed = withMarks(chart, marks);
  if (removed) out.removed = removed;
  else delete out.removed;
  return out;
}

const noteMark = (n: ChartNote): RemovedMark => ({ kind: 'note', time: n.time, lane: n.lane });
const segMark = (s: ScratchSegment): RemovedMark => ({
  kind: 'segment',
  start: s.start,
  end: s.end,
});

function overlapping(segments: readonly ScratchSegment[]): boolean {
  const sorted = [...segments].sort((a, b) => a.start - b.start);
  return sorted.some((s, i) => i > 0 && s.start < sorted[i - 1]!.end - 0.5);
}

const strokesOf = (chart: SpinbackChart, segId: string) =>
  chart.scratches.filter((s) => s.segmentId === segId);

/** Segment whose strokes are on `lane` and contains `time`. */
export function segmentAt(
  chart: SpinbackChart,
  time: number,
  lane?: Lane,
): ScratchSegment | undefined {
  return chart.scratchSegments.find(
    (seg) =>
      time >= seg.start - TOL &&
      time < seg.end &&
      (lane === undefined || segmentLane(chart, seg.id) === lane),
  );
}

export function segmentLane(chart: SpinbackChart, segId: string): 0 | 2 {
  return chart.scratches.find((s) => s.segmentId === segId)?.lane ?? 0;
}

const freeDirection = (chart: SpinbackChart) =>
  chart.meta.profile === 'easy' || chart.meta.profile === 'medium';

// ---------------------------------------------------------------- notes

export function addNote(
  chart: SpinbackChart,
  n: { time: number; lane: Lane; endTime?: number },
): EditResult {
  const time = round2(n.time);
  if (time < 0) return refuse(chart, tr('edit.beforeTheStartOfTheSong'));
  if (chart.notes.some((m) => m.lane === n.lane && Math.abs(m.time - time) < 1))
    return refuse(chart, tr('edit.thereIsAlreadyANoteThere'));
  const id = idMaker(
    chart.notes.map((m) => m.id),
    'n',
  )();
  const note: ChartNote = { id, time, lane: n.lane, locked: true };
  if (n.endTime !== undefined && n.endTime - time >= MIN_HOLD_MS) note.endTime = round2(n.endTime);
  return { chart: finish(chart, { notes: [...chart.notes, note] }), select: [id] };
}

/** Changes a note's hold end (undefined or too short = tap). */
export function setHoldEnd(chart: SpinbackChart, id: string, endTime?: number): EditResult {
  const notes = chart.notes.map((n) => {
    if (n.id !== id) return n;
    const tap = { ...n };
    delete tap.endTime;
    return endTime !== undefined && endTime - n.time >= MIN_HOLD_MS
      ? { ...tap, endTime: round2(endTime), locked: true }
      : { ...tap, locked: true };
  });
  return { chart: finish(chart, { notes }), select: [id] };
}

// ---------------------------------------------------------------- scratches

/** Adds a stroke to the segment on `lane` that contains `time`. */
export function addStroke(chart: SpinbackChart, time: number, lane: Lane): EditResult {
  const seg = segmentAt(chart, time, lane);
  if (!seg) return refuse(chart, tr('edit.noScratchSegmentHere'));
  const t = round2(Math.max(seg.start, Math.min(seg.end - 1, time)));
  const strokes = strokesOf(chart, seg.id);
  if (strokes.some((s) => Math.abs(s.time - t) < 1))
    return refuse(chart, tr('edit.thereIsAlreadyAStrokeThere'));
  const prev = strokes.filter((s) => s.time < t).pop();
  const dir: ChartScratch['dir'] = freeDirection(chart)
    ? 'any'
    : prev?.dir === 'up'
      ? 'down'
      : 'up';
  const id = idMaker(
    chart.scratches.map((s) => s.id),
    'x',
  )();
  const stroke: ChartScratch = {
    id,
    time: t,
    lane: segmentLane(chart, seg.id),
    dir,
    segmentId: seg.id,
    locked: true,
  };
  return {
    chart: finish(chart, {
      scratches: [...chart.scratches, stroke],
      scratchSegments: chart.scratchSegments.map((s) =>
        s.id === seg.id ? { ...s, locked: true } : s,
      ),
    }),
    select: [id],
  };
}

/** Start of the beat at or before t, and the beat after t. */
function beatFloor(grid: BeatGrid, t: number): number {
  const s = grid.snap(t, 1);
  return s > t + TOL ? s - grid.sectionAt(t).beatLength : s;
}
function beatAfter(grid: BeatGrid, t: number): number {
  const s = grid.snap(t, 1);
  return s <= t + TOL ? s + grid.sectionAt(t).beatLength : s;
}

/** Selected notes → a locked scratch segment (one stroke per distinct time). */
export function notesToScratch(chart: SpinbackChart, sel: Selection, grid: BeatGrid): EditResult {
  const picked = chart.notes.filter((n) => sel.has(n.id));
  const times = [...new Set(picked.map((n) => n.time))].sort((a, b) => a - b);
  if (times.length < 2) return refuse(chart, tr('edit.selectAtLeast2NotesAt'));
  const start = round2(beatFloor(grid, times[0]!));
  const end = round2(beatAfter(grid, times[times.length - 1]!));
  if (chart.scratchSegments.some((s) => start < s.end && s.start < end))
    return refuse(chart, tr('edit.itOverlapsAnotherScratch'));
  const left = picked.filter((n) => n.lane === 0).length;
  const right = picked.filter((n) => n.lane === 2).length;
  const lane: 0 | 2 = right > left ? 2 : 0;
  const minGap = chart.generator.params.scratchMinIntervalMs;
  const kept: number[] = [];
  for (const t of times) {
    const prev = kept[kept.length - 1];
    if (prev === undefined || t - prev >= minGap - 0.5) kept.push(t);
  }
  const segId = idMaker(
    chart.scratchSegments.map((s) => s.id),
    's',
  )();
  const nextStroke = idMaker(
    chart.scratches.map((s) => s.id),
    'x',
  );
  const free = freeDirection(chart);
  const strokes: ChartScratch[] = kept.map((time, i) => ({
    id: nextStroke(),
    time,
    lane,
    dir: free ? 'any' : i % 2 === 0 ? 'up' : 'down',
    segmentId: segId,
    locked: true,
  }));
  const beat = grid.sectionAt(start).beatLength;
  const segment: ScratchSegment = {
    id: segId,
    start,
    end,
    sample: {
      source: 'song',
      anchorMs: Math.round(start),
      lengthMs: Math.round(beat <= 700 ? beat : beat / 2),
    },
    locked: true,
  };
  // The selected notes go, and so does anything else on the scratch lane inside.
  const marks: RemovedMark[] = [];
  const notes: ChartNote[] = [];
  for (const n of chart.notes) {
    const inside = n.time >= start - TOL && n.time < end - TOL;
    if (sel.has(n.id) || (inside && n.lane === lane)) {
      if (!n.locked) marks.push(noteMark(n));
      continue;
    }
    if (n.lane === lane && n.endTime !== undefined && n.time < start && n.endTime > start - TOL) {
      const tap = { ...n };
      delete tap.endTime;
      notes.push({ ...tap, locked: true });
    } else notes.push(n);
  }
  return {
    chart: finish(
      chart,
      {
        notes,
        scratches: [...chart.scratches, ...strokes],
        scratchSegments: [...chart.scratchSegments, segment],
      },
      marks,
    ),
    select: [segId],
  };
}

/** Segments touched by the selection (selected segments and segments of selected strokes). */
function touchedSegments(chart: SpinbackChart, sel: Selection): Set<string> {
  const ids = new Set<string>();
  for (const s of chart.scratchSegments) if (sel.has(s.id)) ids.add(s.id);
  for (const x of chart.scratches) if (sel.has(x.id)) ids.add(x.segmentId);
  return ids;
}

/** Scratch segments → locked taps on their lane, one per stroke. */
export function scratchToNotes(chart: SpinbackChart, sel: Selection): EditResult {
  const segIds = touchedSegments(chart, sel);
  if (segIds.size === 0) return refuse(chart, tr('edit.selectAScratchSegment'));
  const nextNote = idMaker(
    chart.notes.map((n) => n.id),
    'n',
  );
  const added: ChartNote[] = chart.scratches
    .filter((s) => segIds.has(s.segmentId))
    .filter((s) => !chart.notes.some((n) => n.lane === s.lane && Math.abs(n.time - s.time) < 1))
    .map((s) => ({ id: nextNote(), time: s.time, lane: s.lane, locked: true }));
  const marks = chart.scratchSegments.filter((s) => segIds.has(s.id) && !s.locked).map(segMark);
  return {
    chart: finish(
      chart,
      {
        notes: [...chart.notes, ...added],
        scratches: chart.scratches.filter((s) => !segIds.has(s.segmentId)),
        scratchSegments: chart.scratchSegments.filter((s) => !segIds.has(s.id)),
      },
      marks,
    ),
    select: added.map((n) => n.id),
  };
}

const NEXT_DIR: Record<ChartScratch['dir'], ChartScratch['dir']> = {
  up: 'down',
  down: 'any',
  any: 'up',
};

/** Selected strokes: up → down → any → up. */
export function cycleStrokeDir(chart: SpinbackChart, sel: Selection): EditResult {
  const picked = chart.scratches.filter((s) => sel.has(s.id));
  if (picked.length === 0) return refuse(chart, tr('edit.selectSomeScratchStrokes'));
  const segIds = new Set(picked.map((s) => s.segmentId));
  return {
    chart: finish(chart, {
      scratches: chart.scratches.map((s) =>
        sel.has(s.id) ? { ...s, dir: NEXT_DIR[s.dir], locked: true } : s,
      ),
      scratchSegments: chart.scratchSegments.map((s) =>
        segIds.has(s.id) ? { ...s, locked: true } : s,
      ),
    }),
    select: picked.map((s) => s.id),
  };
}

export function setSegmentSample(
  chart: SpinbackChart,
  segId: string,
  sample: ScratchSegment['sample'],
): EditResult {
  return {
    chart: finish(chart, {
      scratchSegments: chart.scratchSegments.map((s) =>
        s.id === segId ? { ...s, sample, locked: true } : s,
      ),
    }),
    select: [segId],
  };
}

// ---------------------------------------------------------------- crossfader

/** Where the fader is just before `time` (null before the first move). */
export function faderPositionAt(events: readonly FaderEvent[], time: number): FaderPos | null {
  let pos: FaderPos | null = null;
  for (const e of events) {
    if (e.time >= time) break;
    if (e.kind === 'move') pos = e.to;
    else if (e.returnTo) pos = e.returnTo;
  }
  return pos;
}

export function spikeReturnMs(grid: BeatGrid, time: number): number {
  const beat = grid.sectionAt(time).beatLength;
  return beat / 4 < SPIKE_MIN_RETURN_MS ? beat / 2 : beat / 4;
}

export function addFader(
  chart: SpinbackChart,
  time: number,
  kind: FaderEvent['kind'],
  to: FaderPos,
  grid: BeatGrid,
): EditResult {
  const t = round2(time);
  if (chart.fader.some((e) => Math.abs(e.time - t) < 1))
    return refuse(chart, tr('edit.thereIsAlreadyACrossfaderEvent'));
  const pos = faderPositionAt(chart.fader, t);
  const id = idMaker(
    chart.fader.map((e) => e.id),
    'f',
  )();
  let event: FaderEvent;
  if (kind === 'move') {
    if (pos === to) return refuse(chart, tr('edit.theCrossfaderIsAlreadyAt', { to }));
    event = { id, time: t, kind, to, locked: true };
  } else {
    if (pos === null) return refuse(chart, tr('edit.aSpikeNeedsAMoveBefore'));
    if (pos === to) return refuse(chart, tr('edit.theSpikeMustMoveAwayFrom', { pos }));
    event = {
      id,
      time: t,
      kind,
      to,
      returnTo: pos,
      returnTime: round2(t + spikeReturnMs(grid, t)),
      locked: true,
    };
  }
  return { chart: finish(chart, { fader: [...chart.fader, event] }), select: [id] };
}

// ---------------------------------------------------------------- selection-wide

export function deleteItems(chart: SpinbackChart, sel: Selection): EditResult {
  if (sel.size === 0) return refuse(chart, tr('edit.nothingSelected'));
  const marks: RemovedMark[] = [];
  const notes = chart.notes.filter((n) => {
    if (!sel.has(n.id)) return true;
    if (!n.locked) marks.push(noteMark(n));
    return false;
  });
  const deadSegs = new Set(chart.scratchSegments.filter((s) => sel.has(s.id)).map((s) => s.id));
  const scratches = chart.scratches.filter((x) => !deadSegs.has(x.segmentId) && !sel.has(x.id));
  const touched = new Set(chart.scratches.filter((x) => sel.has(x.id)).map((x) => x.segmentId));
  const scratchSegments: ScratchSegment[] = [];
  for (const s of chart.scratchSegments) {
    const empty = !scratches.some((x) => x.segmentId === s.id);
    if (deadSegs.has(s.id) || empty) {
      // A segment deleted (or emptied) by hand must not come back.
      marks.push(segMark(s));
      continue;
    }
    scratchSegments.push(touched.has(s.id) ? { ...s, locked: true } : s);
  }
  const fader = chart.fader.filter((e) => {
    if (!sel.has(e.id)) return true;
    if (!e.locked) marks.push({ kind: 'fader', time: e.time });
    return false;
  });
  return { chart: finish(chart, { notes, scratches, scratchSegments, fader }, marks), select: [] };
}

/**
 * Moves the selection by `dt` ms and `dLane` lanes (notes only; clamped so every note stays
 * on the highway). Strokes stay inside their segment; a selected segment carries its strokes.
 */
export function moveItems(chart: SpinbackChart, sel: Selection, dt: number, dLane = 0): EditResult {
  if (sel.size === 0 || (dt === 0 && dLane === 0)) return { chart, select: [...sel] };
  const marks: RemovedMark[] = [];
  const picked = chart.notes.filter((n) => sel.has(n.id));
  if (picked.length > 0) {
    const lo = Math.min(...picked.map((n) => n.lane));
    const hi = Math.max(...picked.map((n) => n.lane));
    dLane = Math.max(-lo, Math.min(2 - hi, dLane));
  }
  const notes = chart.notes.map((n) => {
    if (!sel.has(n.id)) return n;
    if (!n.locked) marks.push(noteMark(n));
    const moved: ChartNote = {
      ...n,
      time: round2(n.time + dt),
      lane: (n.lane + dLane) as Lane,
      locked: true,
    };
    if (n.endTime !== undefined) moved.endTime = round2(n.endTime + dt);
    return moved;
  });
  if (notes.some((n) => n.time < 0)) return refuse(chart, tr('edit.beforeTheStartOfTheSong'));

  const movedSegs = new Set(chart.scratchSegments.filter((s) => sel.has(s.id)).map((s) => s.id));
  const scratchSegments = chart.scratchSegments.map((s) => {
    if (!movedSegs.has(s.id)) return s;
    if (!s.locked) marks.push(segMark(s));
    return { ...s, start: round2(s.start + dt), end: round2(s.end + dt), locked: true };
  });
  if (overlapping(scratchSegments)) return refuse(chart, tr('edit.overlappingScratchSegments'));
  if (scratchSegments.some((s) => s.start < 0))
    return refuse(chart, tr('edit.beforeTheStartOfTheSong'));
  const segById = new Map(scratchSegments.map((s) => [s.id, s]));
  const touched = new Set<string>();
  const scratches = chart.scratches.map((x) => {
    if (movedSegs.has(x.segmentId)) return { ...x, time: round2(x.time + dt), locked: true };
    if (!sel.has(x.id)) return x;
    touched.add(x.segmentId);
    const seg = segById.get(x.segmentId)!;
    const time = round2(Math.max(seg.start, Math.min(seg.end - 1, x.time + dt)));
    return { ...x, time, locked: true };
  });
  const segsOut = scratchSegments.map((s) => (touched.has(s.id) ? { ...s, locked: true } : s));

  const fader = chart.fader.map((e) => {
    if (!sel.has(e.id)) return e;
    if (!e.locked) marks.push({ kind: 'fader', time: e.time });
    const moved: FaderEvent = { ...e, time: round2(e.time + dt), locked: true };
    if (e.returnTime !== undefined) moved.returnTime = round2(e.returnTime + dt);
    return moved;
  });
  if (fader.some((e) => e.time < 0)) return refuse(chart, tr('edit.beforeTheStartOfTheSong'));
  return {
    chart: finish(chart, { notes, scratches, scratchSegments: segsOut, fader }, marks),
    select: [...sel],
  };
}

const MIRROR_POS: Record<FaderPos, FaderPos> = { L: 'R', C: 'C', R: 'L' };

/** Green ↔ blue (and crossfader L ↔ R) for the selection. */
export function mirrorItems(chart: SpinbackChart, sel: Selection): EditResult {
  if (sel.size === 0) return refuse(chart, tr('edit.nothingSelected'));
  const marks: RemovedMark[] = [];
  const notes = chart.notes.map((n) => {
    if (!sel.has(n.id) || n.lane === 1) return n;
    if (!n.locked) marks.push(noteMark(n));
    return { ...n, lane: (2 - n.lane) as Lane, locked: true };
  });
  const segIds = touchedSegments(chart, sel);
  const scratches = chart.scratches.map((x) =>
    segIds.has(x.segmentId) ? { ...x, lane: (2 - x.lane) as 0 | 2, locked: true } : x,
  );
  const scratchSegments = chart.scratchSegments.map((s) =>
    segIds.has(s.id) ? { ...s, locked: true } : s,
  );
  const fader = chart.fader.map((e) => {
    if (!sel.has(e.id)) return e;
    const out: FaderEvent = { ...e, to: MIRROR_POS[e.to], locked: true };
    if (e.returnTo) out.returnTo = MIRROR_POS[e.returnTo];
    return out;
  });
  return {
    chart: finish(chart, { notes, scratches, scratchSegments, fader }, marks),
    select: [...sel],
  };
}

// ---------------------------------------------------------------- clipboard

export interface Clipboard {
  notes: { dt: number; lane: Lane; length?: number }[];
  fader: { dt: number; kind: FaderEvent['kind']; to: FaderPos; returnDt?: number }[];
}

/** Notes and fader events of the selection, relative to the earliest (scratches stay out). */
export function copyItems(chart: SpinbackChart, sel: Selection): Clipboard | null {
  const notes = chart.notes.filter((n) => sel.has(n.id));
  const fader = chart.fader.filter((e) => sel.has(e.id));
  if (notes.length + fader.length === 0) return null;
  const base = Math.min(...notes.map((n) => n.time), ...fader.map((e) => e.time));
  return {
    notes: notes.map((n) => ({
      dt: n.time - base,
      lane: n.lane,
      ...(n.endTime !== undefined ? { length: n.endTime - n.time } : {}),
    })),
    fader: fader.map((e) => ({
      dt: e.time - base,
      kind: e.kind,
      to: e.to,
      ...(e.returnTime !== undefined ? { returnDt: e.returnTime - e.time } : {}),
    })),
  };
}

export function pasteItems(chart: SpinbackChart, clip: Clipboard, at: number): EditResult {
  const nextNote = idMaker(
    chart.notes.map((n) => n.id),
    'n',
  );
  const nextFader = idMaker(
    chart.fader.map((e) => e.id),
    'f',
  );
  const notes: ChartNote[] = [];
  for (const c of clip.notes) {
    const time = round2(at + c.dt);
    if (chart.notes.some((n) => n.lane === c.lane && Math.abs(n.time - time) < 1)) continue;
    notes.push({
      id: nextNote(),
      time,
      lane: c.lane,
      ...(c.length !== undefined ? { endTime: round2(time + c.length) } : {}),
      locked: true,
    });
  }
  const fader: FaderEvent[] = [];
  for (const c of clip.fader) {
    const time = round2(at + c.dt);
    if (chart.fader.some((e) => Math.abs(e.time - time) < 1)) continue;
    fader.push({
      id: nextFader(),
      time,
      kind: c.kind,
      to: c.to,
      ...(c.returnDt !== undefined ? { returnTime: round2(time + c.returnDt) } : {}),
      locked: true,
    });
  }
  // Pasted spikes return to wherever the fader is at their new place.
  const all = [...chart.fader, ...fader].sort((a, b) => a.time - b.time);
  for (const e of fader)
    if (e.kind === 'spike') e.returnTo = faderPositionAt(all, e.time) ?? undefined;
  if (notes.length + fader.length === 0) return refuse(chart, tr('edit.nothingToPasteHere'));
  return {
    chart: finish(chart, { notes: [...chart.notes, ...notes], fader: all }),
    select: [...notes.map((n) => n.id), ...fader.map((e) => e.id)],
  };
}

// ---------------------------------------------------------------- queries

export interface RangeFilter {
  lanes?: readonly Lane[];
  segments?: boolean;
  fader?: boolean;
}

/** Ids of the elements between two times (box selection). */
export function itemsInRange(
  chart: SpinbackChart,
  from: number,
  to: number,
  filter: RangeFilter,
): string[] {
  const lo = Math.min(from, to);
  const hi = Math.max(from, to);
  const ids: string[] = [];
  const lanes = new Set(filter.lanes ?? []);
  for (const n of chart.notes)
    if (lanes.has(n.lane) && n.time >= lo && n.time <= hi) ids.push(n.id);
  for (const x of chart.scratches)
    if (lanes.has(x.lane) && x.time >= lo && x.time <= hi) ids.push(x.id);
  if (filter.segments)
    for (const s of chart.scratchSegments) if (s.start <= hi && s.end >= lo) ids.push(s.id);
  if (filter.fader) for (const e of chart.fader) if (e.time >= lo && e.time <= hi) ids.push(e.id);
  return ids;
}

/** Every id in the chart. */
export function allIds(chart: SpinbackChart): string[] {
  return [
    ...chart.notes.map((n) => n.id),
    ...chart.scratches.map((x) => x.id),
    ...chart.fader.map((e) => e.id),
  ];
}

/** How many elements are locked (shown in the editor). */
export function lockedCount(chart: SpinbackChart): number {
  return (
    chart.notes.filter((n) => n.locked).length +
    chart.scratchSegments.filter((s) => s.locked).length +
    chart.fader.filter((e) => e.locked).length
  );
}

/** Removes the lock from the selection: regenerating may change those elements again. */
export function unlockItems(chart: SpinbackChart, sel: Selection): EditResult {
  if (sel.size === 0) return refuse(chart, tr('edit.nothingSelected'));
  const unlock = <T extends { id: string; locked?: boolean }>(x: T): T => {
    if (!sel.has(x.id) || !x.locked) return x;
    const rest = { ...x };
    delete rest.locked;
    return rest;
  };
  const segIds = touchedSegments(chart, sel);
  return {
    chart: finish(chart, {
      notes: chart.notes.map(unlock),
      // A segment is locked as a whole: unlocking one stroke unlocks all of it.
      scratches: chart.scratches.map((x) => (segIds.has(x.segmentId) ? stripLock(x) : x)),
      scratchSegments: chart.scratchSegments.map((s) => (segIds.has(s.id) ? stripLock(s) : s)),
      fader: chart.fader.map(unlock),
    }),
    select: [...sel],
  };
}

function stripLock<T extends { locked?: boolean }>(x: T): T {
  const rest = { ...x };
  delete rest.locked;
  return rest;
}

// ---------------------------------------------------------------- timing (maps made here)

/**
 * New tempo for a map made in Spinback. What is on a line of the grid stays on a line, and
 * moves as little as possible: a small correction of BPM or start carries the notes with it;
 * double or half time, or a start moved by whole quarters of a beat, leaves them where they are.
 */
export function retimeChart(
  chart: SpinbackChart,
  timing: { bpm: number; offsetMs: number },
): SpinbackChart {
  const old = chart.timing[0];
  const beat = 60000 / timing.bpm;
  const entry: TimingEntry = { time: timing.offsetMs, beatLength: beat, meter: 4, kiai: false };
  if (!old) return { ...chart, timing: [entry] };
  if (old.time === entry.time && Math.abs(old.beatLength - beat) < 1e-9) return chart;
  const octave = 2 ** Math.round(Math.log2(old.beatLength / beat));
  const scale = (beat * octave) / old.beatLength;
  const quarter = beat / 4;
  const moved = entry.time - old.time;
  const shift = moved - Math.round(moved / quarter) * quarter;
  const at = (t: number) => round2(Math.max(0, old.time + shift + (t - old.time) * scale));
  return {
    ...chart,
    timing: [entry],
    notes: chart.notes.map((n) => ({
      ...n,
      time: at(n.time),
      ...(n.endTime !== undefined ? { endTime: at(n.endTime) } : {}),
    })),
    scratches: chart.scratches.map((s) => ({
      ...s,
      time: at(s.time),
      ...(s.sustainEnd !== undefined ? { sustainEnd: at(s.sustainEnd) } : {}),
    })),
    scratchSegments: chart.scratchSegments.map((s) => ({
      ...s,
      start: at(s.start),
      end: at(s.end),
    })),
    fader: chart.fader.map((e) => ({
      ...e,
      time: at(e.time),
      ...(e.returnTime !== undefined ? { returnTime: at(e.returnTime) } : {}),
    })),
    ...(chart.removed
      ? {
          removed: chart.removed.map((m) =>
            m.kind === 'segment'
              ? { ...m, start: at(m.start), end: at(m.end) }
              : { ...m, time: at(m.time) },
          ),
        }
      : {}),
  };
}
