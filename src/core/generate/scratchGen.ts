/**
 * Automatic scratch segments (spec §8.1–8.2). Candidates are 2–4 beat windows on the beat
 * grid, scored on the ORIGINAL N-key pattern (fast streams on one or two adjacent columns,
 * fills before a phrase change or a kiai) and, when available, on the audio analysis (high
 * band transients matching the notes). The best ones are taken until `scratchCoverage` of
 * the song is covered, at least 2 measures apart; their 3-lane notes are replaced by
 * scratch strokes (free direction below hard). Pure and deterministic.
 */
import { tr } from '../i18n';
import { onsetsIn, type AudioAnalysis } from '../audio/analysis';
import type { ChartNote, ChartScratch, ScratchSegment } from '../chart/types';
import type { ConverterParams } from '../convert/params';
import type { OsuBeatmap } from '../osu/types';
import { BeatGrid } from '../util/beatGrid';
import type { Rng } from '../util/rng';

export const SCRATCH_GEN_VERSION = '1.0.0';

const TOL = 3;
const ROW_TOLERANCE_MS = 2;
/** Shorter windows give two-stroke blips, not a scratch moment. */
const MIN_BEATS = 2;
const MAX_BEATS = 4;
/** Strokes a segment needs (easy: on the beats, so fewer). */
const MIN_STROKES = 3;
const MIN_STROKES_EASY = 2;
const PHRASE_BARS = 8;
const SEGMENT_GAP_BARS = 2;
const FILL_BARS = 2;
const MIN_SCORE = 0.25;
const ANCHOR_SEARCH_BARS = 2;
/** The anchor fragment starts this much before the onset (so the attack is complete). */
const ANCHOR_PRE_MS = 10;
const ANCHOR_MAX_MS = 700;
/** A row and a high-band onset closer than this "coincide". */
const ONSET_MATCH_MS = 35;

export interface ScratchGenInput {
  /** Original beatmap (the pattern source). */
  map: OsuBeatmap;
  /** 3-lane notes after conversion. */
  notes: readonly ChartNote[];
  params: ConverterParams;
  rng: Rng;
  analysis?: AudioAnalysis | null;
  /**
   * Segments kept as they are (locked in the editor): they count towards the coverage and
   * new segments keep the usual distance from them.
   */
  fixedSegments?: readonly ScratchSegment[];
  /** Time ranges no new segment may touch (locked notes, segments removed by hand). */
  avoid?: readonly { start: number; end: number }[];
}

/** What the CLI and the UI show for each chosen segment. */
export interface SegmentInfo {
  id: string;
  start: number;
  end: number;
  beats: number;
  lane: 0 | 2;
  hits: number;
  score: number;
  /** Notes of the 3-lane chart replaced by the strokes. */
  replaced: number;
  reasons: string[];
  anchorMs: number;
  lengthMs: number;
  anchorWhy: string;
}

export interface ScratchGenResult {
  notes: ChartNote[];
  scratches: ChartScratch[];
  segments: ScratchSegment[];
  info: SegmentInfo[];
  /** Fraction of the song (first to last note) covered by segments. */
  coverage: number;
  replaced: number;
}

interface Row {
  time: number;
  cols: number[];
  holdStart: boolean;
}

interface Candidate {
  start: number;
  end: number;
  beats: number;
  beatLength: number;
  barLength: number;
  rows: Row[];
  score: number;
  reasons: string[];
  /** Random tie-break. */
  key: number;
}

function buildOriginalRows(map: OsuBeatmap): Row[] {
  const rows: Row[] = [];
  for (const n of map.notes) {
    const last = rows[rows.length - 1];
    if (last && n.time - last.time <= ROW_TOLERANCE_MS) {
      if (!last.cols.includes(n.column)) last.cols.push(n.column);
      last.holdStart ||= n.endTime !== undefined;
    } else rows.push({ time: n.time, cols: [n.column], holdStart: n.endTime !== undefined });
  }
  return rows;
}

/** Beat times from `from` to `to` following every section of the grid. */
export function beatTimes(grid: BeatGrid, from: number, to: number): number[] {
  const out: number[] = [];
  let t = grid.snap(from, 1);
  if (t < from - TOL) t += grid.sectionAt(t).beatLength;
  for (let guard = 0; t <= to + TOL && guard < 100_000; guard++) {
    out.push(t);
    const s = grid.sectionAt(t);
    let next = t + s.beatLength;
    const following = grid.sections.find((x) => x.time > t + TOL);
    if (following && following.time < next - TOL) next = following.time;
    t = next;
  }
  return out;
}

function kiaiStarts(map: OsuBeatmap): number[] {
  const out: number[] = [];
  let on = false;
  for (const tp of [...map.timingPoints].sort((a, b) => a.time - b.time)) {
    if (tp.kiai && !on) out.push(tp.time);
    on = tp.kiai;
  }
  return out;
}

function rowsIn(rows: readonly Row[], from: number, to: number): Row[] {
  let lo = 0;
  let hi = rows.length;
  while (lo < hi) {
    const m = (lo + hi) >> 1;
    if (rows[m]!.time < from) lo = m + 1;
    else hi = m;
  }
  const out: Row[] = [];
  for (let i = lo; i < rows.length && rows[i]!.time < to; i++) out.push(rows[i]!);
  return out;
}

function patternScore(rows: readonly Row[], beats: number): { score: number; reason: string } {
  const density = rows.length / beats;
  const cols = [...new Set(rows.flatMap((r) => r.cols))].sort((a, b) => a - b);
  const adjacent = cols.length === 2 && cols[1]! - cols[0]! === 1;
  let colFactor: number;
  let what: string;
  if (cols.length === 1) {
    colFactor = 1;
    what = tr('generate.onOneColumnJackRoll');
  } else if (adjacent) {
    colFactor = 1;
    what = tr('generate.onTwoNeighbouringColumnsTrill');
  } else if (cols.length === 2) {
    colFactor = 0.85;
    what = tr('generate.onTwoDistantColumns');
  } else if (cols.length === 3) {
    colFactor = 0.7;
    what = tr('generate.onThreeColumns');
  } else {
    // Real mania streams roll over every column: still a good run, just less "scratchy".
    colFactor = 0.55;
    what = tr('generate.onColumns', { count: cols.length });
  }
  const chordFrac = rows.filter((r) => r.cols.length > 1).length / rows.length;
  const holdFrac = rows.filter((r) => r.holdStart).length / rows.length;
  const p = Math.min(1, density / 4) ** 1.5;
  const score = p * colFactor * (1 - 0.5 * chordFrac) * (1 - 0.6 * holdFrac);
  const step =
    density >= 3.5
      ? 'stream 1/4'
      : density >= 2.5
        ? tr('generate.denseNotes')
        : density >= 1.5
          ? tr('generate.halfNotes')
          : tr('generate.sparseNotes');
  return { score, reason: `${step} ${what}` };
}

const round2 = (t: number) => Math.round(t * 100) / 100;

/** 1/4 or 1/3 grid time nearest to t (strokes follow the original rhythm, quantised). */
function quantize(grid: BeatGrid, t: number): number {
  const q4 = grid.snap(t, 4);
  const q3 = grid.snap(t, 3);
  return Math.abs(q3 - t) < Math.abs(q4 - t) ? q3 : q4;
}

export function generateScratches(input: ScratchGenInput): ScratchGenResult {
  const { map, params, rng, analysis } = input;
  const fixed = input.fixedSegments ?? [];
  const avoid = input.avoid ?? [];
  let notes = [...input.notes];
  const empty: ScratchGenResult = {
    notes,
    scratches: [],
    segments: [],
    info: [],
    coverage: 0,
    replaced: 0,
  };
  const rows = buildOriginalRows(map);
  if (rows.length < 2 || params.scratchCoverage <= 0) return empty;
  const first = rows[0]!.time;
  const last = rows[rows.length - 1]!.time;
  const span = last - first;
  if (span <= 0) return empty;

  const grid = new BeatGrid(map.timingPoints);
  const kiai = kiaiStarts(map);
  const beats = beatTimes(grid, first, last);
  const easy = params.profile === 'easy';

  // --- candidates
  const candidates: Candidate[] = [];
  for (let i = 0; i < beats.length - 1; i++) {
    for (let len = MIN_BEATS; len <= MAX_BEATS && i + len < beats.length; len++) {
      // Rounded once: the chart stores these, and the "inside" tests must agree with it.
      const start = round2(beats[i]!);
      const end = round2(beats[i + len]!);
      const segRows = rowsIn(rows, start - TOL, end - TOL);
      if (segRows.length < 2) continue;
      const pattern = patternScore(segRows, len);
      // Longer windows are better scratch moments: 2 beats ×1, 3 ×1.15, 4 ×1.3.
      let score = pattern.score * (0.7 + 0.15 * len);
      const reasons = [pattern.reason];
      const section = grid.sectionAt(start);
      const barLength = section.beatLength * section.meter;
      // Fill: the segment ends shortly before a phrase change or a kiai.
      const pos = grid.position(end - TOL);
      const phrase = grid.measureTime(Math.ceil((pos.measure + 1e-6) / PHRASE_BARS) * PHRASE_BARS);
      if (phrase - end >= -TOL && phrase - end <= FILL_BARS * barLength) {
        score *= 1.3;
        reasons.push(tr('generate.fillBeforeThePhraseChange'));
      }
      const k = kiai.find((t) => t >= end - TOL);
      if (k !== undefined && k - end <= FILL_BARS * barLength) {
        score *= 1.3;
        reasons.push(tr('generate.fillBeforeTheKiai'));
      }
      if (analysis) {
        const high = onsetsIn(analysis, 'high', start - ONSET_MATCH_MS, end);
        const matched = segRows.filter((r) =>
          high.some((o) => Math.abs(o.t - r.time) <= ONSET_MATCH_MS),
        ).length;
        const frac = matched / segRows.length;
        if (frac > 0) {
          score *= 1 + 0.5 * frac;
          reasons.push(tr('generate.highTransientsOnOfTheNotes', { frac: Math.round(frac * 100) }));
        }
      }
      candidates.push({
        start,
        end,
        beats: len,
        beatLength: section.beatLength,
        barLength,
        rows: segRows,
        score,
        reasons,
        key: rng(),
      });
    }
  }
  candidates.sort((a, b) => b.score - a.score || a.key - b.key);

  // --- selection
  const target = params.scratchCoverage * span;
  const picked: {
    cand: Candidate;
    seg: ScratchSegment;
    strokes: ChartScratch[];
    info: SegmentInfo;
  }[] = [];
  let covered = fixed.reduce((sum, f) => sum + (f.end - f.start), 0);
  for (const cand of candidates) {
    if (covered >= target || cand.score < MIN_SCORE) break;
    const gap = SEGMENT_GAP_BARS * cand.barLength;
    const near = (seg: { start: number; end: number }) =>
      cand.start < seg.end + gap && seg.start < cand.end + gap;
    if (picked.some((p) => near(p.seg)) || fixed.some(near)) continue;
    if (avoid.some((a) => a.start < cand.end - TOL && a.end >= cand.start - TOL)) continue;
    const built = buildSegment(cand, notes, grid, params, easy, analysis, picked.length);
    if (!built) continue;
    notes = built.notes;
    picked.push({ cand, seg: built.segment, strokes: built.strokes, info: built.info });
    covered += cand.end - cand.start;
  }

  picked.sort((a, b) => a.seg.start - b.seg.start);
  // Stable ids in time order.
  const scratches: ChartScratch[] = [];
  const segments: ScratchSegment[] = [];
  const info: SegmentInfo[] = [];
  picked.forEach((p, i) => {
    const id = `s${i}`;
    segments.push({ ...p.seg, id });
    info.push({ ...p.info, id });
    for (const s of p.strokes) scratches.push({ ...s, id: `x${scratches.length}`, segmentId: id });
  });
  return {
    notes,
    scratches,
    segments,
    info,
    coverage: covered / span,
    replaced: info.reduce((n, s) => n + s.replaced, 0),
  };
}

function buildSegment(
  cand: Candidate,
  notes: readonly ChartNote[],
  grid: BeatGrid,
  params: ConverterParams,
  easy: boolean,
  analysis: AudioAnalysis | null | undefined,
  index: number,
): {
  notes: ChartNote[];
  segment: ScratchSegment;
  strokes: ChartScratch[];
  info: SegmentInfo;
} | null {
  const { start, end } = cand;
  const inside = (n: ChartNote) => n.time >= start - TOL && n.time < end - TOL;
  const replaced = notes.filter(inside);
  // A hold started before the segment and still going blocks its lane.
  const blocked = new Set<number>();
  for (const n of notes)
    if (n.endTime !== undefined && n.time < start - TOL && n.endTime > start - TOL)
      blocked.add(n.lane);

  const count = [0, 0, 0];
  for (const n of replaced) count[n.lane]!++;
  let lane: 0 | 2;
  if (count[0] !== count[2]) lane = count[0]! > count[2]! ? 0 : 2;
  else {
    // Mostly red (or nothing): follow the nearest green/blue note around the segment.
    let best: ChartNote | undefined;
    for (const n of notes) {
      if (n.lane === 1 || inside(n)) continue;
      const d = Math.min(Math.abs(n.time - start), Math.abs(n.time - end));
      if (!best || d < Math.min(Math.abs(best.time - start), Math.abs(best.time - end))) best = n;
    }
    lane = best?.lane === 0 ? 0 : best?.lane === 2 ? 2 : index % 2 ? 2 : 0;
  }
  if (blocked.has(lane)) lane = lane === 0 ? 2 : 0;
  if (blocked.has(lane)) return null;

  // Strokes: one per original row, quantised; easy: on the beats only.
  const times = cand.rows
    .map((r) => round2(easy ? grid.snap(r.time, 1) : quantize(grid, r.time)))
    .filter((t) => t >= start - TOL && t < end - TOL)
    .sort((a, b) => a - b);
  const kept: number[] = [];
  for (const t of times) {
    const prev = kept[kept.length - 1];
    if (prev === undefined || t - prev >= params.scratchMinIntervalMs - 0.5) kept.push(t);
  }
  if (kept.length < (easy ? MIN_STROKES_EASY : MIN_STROKES)) return null;
  // Below hard the direction is free: any stroke counts.
  const free = easy || params.profile === 'medium';
  const strokes: ChartScratch[] = kept.map((time, i) => ({
    id: '',
    time,
    lane,
    dir: free ? 'any' : i % 2 === 0 ? 'up' : 'down',
    segmentId: '',
  }));

  // Sound anchor: strongest mid-band onset in the 2 measures before, else the segment start.
  const lengthMs = Math.round(
    cand.beatLength <= ANCHOR_MAX_MS ? cand.beatLength : cand.beatLength / 2,
  );
  let anchorMs = start;
  let anchorWhy = tr('generate.startOfTheSegmentNoAudio');
  if (analysis) {
    const mids = onsetsIn(
      analysis,
      'mid',
      start - ANCHOR_SEARCH_BARS * cand.barLength,
      start - lengthMs / 2,
    );
    const strongest = mids.reduce<(typeof mids)[number] | undefined>(
      (b, o) => (!b || o.s > b.s ? o : b),
      undefined,
    );
    if (strongest) {
      anchorMs = Math.max(0, strongest.t - ANCHOR_PRE_MS);
      anchorWhy = tr('generate.strongestMidBandOnsetInThe', {
        bars: ANCHOR_SEARCH_BARS,
        strength: strongest.s.toFixed(2),
      });
    } else anchorWhy = tr('generate.startOfTheSegmentNoMid');
  }
  anchorMs = Math.round(anchorMs);

  return {
    notes: notes.filter((n) => !inside(n)),
    segment: {
      id: '',
      start,
      end,
      sample: { source: 'song', anchorMs, lengthMs },
    },
    strokes,
    info: {
      id: '',
      start,
      end,
      beats: cand.beats,
      lane,
      hits: strokes.length,
      score: Math.round(cand.score * 1000) / 1000,
      replaced: replaced.length,
      reasons: cand.reasons,
      anchorMs,
      lengthMs,
      anchorWhy,
    },
  };
}

/** Scratch invariants (spec §8.2); messages, empty = valid. Used by tests and the CLI. */
export function validateScratches(
  notes: readonly ChartNote[],
  scratches: readonly ChartScratch[],
  segments: readonly ScratchSegment[],
  minIntervalMs: number,
): string[] {
  const errors: string[] = [];
  const byId = new Map(segments.map((s) => [s.id, s]));
  for (let i = 1; i < segments.length; i++)
    if (segments[i]!.start < segments[i - 1]!.end)
      errors.push(tr('generate.overlappingSegmentsAtMs', { start: segments[i]!.start }));
  for (let i = 0; i < scratches.length; i++) {
    const s = scratches[i]!;
    const seg = byId.get(s.segmentId);
    if (!seg) errors.push(tr('generate.scratchWithoutASegment', { id: s.id }));
    else if (s.time < seg.start - TOL || s.time >= seg.end)
      errors.push(tr('generate.scratchOutsideItsSegment', { id: s.id }));
    if (s.lane !== 0 && s.lane !== 2)
      errors.push(tr('generate.scratchOnLane', { id: s.id, lane: s.lane }));
    const prev = scratches[i - 1];
    if (prev && s.time < prev.time)
      errors.push(tr('generate.scratchesOutOfOrderAtMs', { time: s.time }));
    if (prev && prev.segmentId === s.segmentId && s.time - prev.time < minIntervalMs - 1)
      errors.push(tr('generate.scratchesTooCloseAtMs', { time: s.time }));
  }
  for (const seg of segments) {
    const lanes = new Set(scratches.filter((s) => s.segmentId === seg.id).map((s) => s.lane));
    for (const n of notes) {
      if (!lanes.has(n.lane as 0 | 2)) continue;
      const inside = n.time >= seg.start - TOL && n.time < seg.end - TOL;
      const holdAcross =
        n.endTime !== undefined && n.time < seg.start - TOL && n.endTime > seg.start - TOL;
      if (inside || holdAcross)
        errors.push(tr('generate.noteOnTheScratchLaneIn', { note: n.id, segment: seg.id }));
    }
  }
  return errors.slice(0, 20);
}
