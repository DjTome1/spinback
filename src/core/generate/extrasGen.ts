/**
 * Euphoria phrases and knob effect zones (spec §11.1), generated after notes, scratches and
 * crossfader. Pure and deterministic.
 * - Euphoria: the kiai sections cut into phrases of `euphoriaPhraseBars` measures, every
 *   other one (so each phrase stands out); a phrase needs a few elements to play. Maps
 *   without kiai get one phrase every 32 measures (half way through), so euphoria exists.
 * - Effects (hard/expert): the longest holds (≥ 2 beats and ≥ 800 ms) become knob zones,
 *   at most one every `effectEveryBars` measures, never inside scratch segments.
 */
import { tr } from '../i18n';
import type { ChartNote, ChartScratch, EffectZone, ScratchSegment } from '../chart/types';
import type { ConverterParams } from '../convert/params';
import type { OsuBeatmap } from '../osu/types';
import { BeatGrid } from '../util/beatGrid';
import { kiaiSpans, measureStarts, SANE_BEAT_MS } from './faderGen';

export const EXTRAS_GEN_VERSION = '1.0.0';
/** A phrase needs at least this many notes/strokes to be charged by playing it. */
const MIN_PHRASE_ELEMENTS = 3;
/** Maps without kiai: one phrase every this many measures. */
const FALLBACK_EVERY_BARS = 32;
const MIN_EFFECT_BEATS = 2;
const MIN_EFFECT_MS = 800;

const round2 = (t: number) => Math.round(t * 100) / 100;

export interface ExtrasInput {
  map: OsuBeatmap;
  notes: readonly ChartNote[];
  scratches: readonly ChartScratch[];
  scratchSegments: readonly ScratchSegment[];
  params: ConverterParams;
}

function countIn(times: readonly number[], start: number, end: number): number {
  let lo = 0;
  let hi = times.length;
  while (lo < hi) {
    const m = (lo + hi) >> 1;
    if (times[m]! < start) lo = m + 1;
    else hi = m;
  }
  let n = 0;
  for (let i = lo; i < times.length && times[i]! < end; i++) n++;
  return n;
}

export function generateEuphoria(input: ExtrasInput): { start: number; end: number }[] {
  const times = [...input.notes.map((n) => n.time), ...input.scratches.map((s) => s.time)].sort(
    (a, b) => a - b,
  );
  if (times.length < MIN_PHRASE_ELEMENTS) return [];
  const first = times[0]!;
  const last = times[times.length - 1]!;
  const grid = new BeatGrid(input.map.timingPoints);
  const bars = Math.max(1, Math.round(input.params.euphoriaPhraseBars));
  const phrases: { start: number; end: number }[] = [];
  const add = (start: number, end: number) => {
    if (end - start < 1 || countIn(times, start, end) < MIN_PHRASE_ELEMENTS) return;
    phrases.push({ start: round2(start), end: round2(end) });
  };
  const kiai = kiaiSpans(input.map, last + 1).filter((k) => k.end > first && k.start < last);
  if (kiai.length > 0) {
    for (const span of kiai) {
      const ms = measureStarts(grid, Math.max(span.start, first - 1), Math.min(span.end, last));
      for (let i = 0; i < ms.length; i += 2 * bars) {
        const start = ms[i]!.time;
        const end = Math.min(span.end, ms[i + bars]?.time ?? start + bars * ms[i]!.length);
        add(start, end);
      }
    }
  } else {
    const ms = measureStarts(grid, first, last);
    for (let i = 0; i < ms.length; i++) {
      const m = ms[i]!;
      if (m.index % FALLBACK_EVERY_BARS !== FALLBACK_EVERY_BARS / 2) continue;
      add(m.time, ms[i + bars]?.time ?? m.time + bars * m.length);
    }
  }
  return phrases;
}

export function generateEffects(input: ExtrasInput): EffectZone[] {
  const every = input.params.effectEveryBars;
  if (every === null || every <= 0) return [];
  const grid = new BeatGrid(input.map.timingPoints);
  const inScratch = (a: number, b: number) =>
    input.scratchSegments.some((s) => a < s.end && s.start < b);
  const candidates = input.notes
    .filter((n) => {
      if (n.endTime === undefined) return false;
      const beat = grid.sectionAt(n.time).beatLength;
      if (beat < SANE_BEAT_MS.min || beat > SANE_BEAT_MS.max) return false;
      const len = n.endTime - n.time;
      return (
        len >= MIN_EFFECT_MS && len >= MIN_EFFECT_BEATS * beat && !inScratch(n.time, n.endTime)
      );
    })
    .sort((a, b) => b.endTime! - b.time - (a.endTime! - a.time) || a.time - b.time);
  const picked: ChartNote[] = [];
  for (const n of candidates) {
    const sec = grid.sectionAt(n.time);
    const gap = every * sec.beatLength * sec.meter;
    if (
      picked.some(
        (p) => Math.abs(p.time - n.time) < gap || (n.time < p.endTime! && p.time < n.endTime!),
      )
    )
      continue;
    picked.push(n);
  }
  return picked
    .sort((a, b) => a.time - b.time)
    .map((n, i) => ({ id: `e${i}`, start: n.time, end: n.endTime! }));
}

/** Invariants of euphoria phrases and effect zones; used by tests and the CLI. */
export function validateExtras(
  euphoria: readonly { start: number; end: number }[],
  effects: readonly EffectZone[],
  notes: readonly ChartNote[],
  scratches: readonly ChartScratch[],
  scratchSegments: readonly ScratchSegment[],
  params: ConverterParams,
): string[] {
  const errors: string[] = [];
  const times = [...notes.map((n) => n.time), ...scratches.map((s) => s.time)].sort(
    (a, b) => a - b,
  );
  euphoria.forEach((p, i) => {
    if (!(p.end > p.start))
      errors.push(tr('generate.euphoriaEndStart', { index: i, end: p.end, start: p.start }));
    const prev = euphoria[i - 1];
    if (prev && p.start < prev.end)
      errors.push(tr('generate.euphoriaOverlapsThePreviousOne', { index: i }));
    if (countIn(times, p.start, p.end) < MIN_PHRASE_ELEMENTS)
      errors.push(tr('generate.euphoriaFewerThanElements', { index: i, min: MIN_PHRASE_ELEMENTS }));
  });
  if (params.effectEveryBars === null && effects.length > 0)
    errors.push(tr('generate.effectZonesInTheProfile', { profile: params.profile }));
  const ids = new Set<string>();
  effects.forEach((z, i) => {
    if (ids.has(z.id)) errors.push(tr('generate.effectDuplicateId', { id: z.id }));
    ids.add(z.id);
    if (z.end - z.start < MIN_EFFECT_MS)
      errors.push(tr('generate.effectShorterThanMs', { id: z.id, min: MIN_EFFECT_MS }));
    const prev = effects[i - 1];
    if (prev && z.start < prev.end)
      errors.push(tr('generate.effectOverlapsThePreviousOne', { id: z.id }));
    if (scratchSegments.some((s) => z.start < s.end && s.start < z.end))
      errors.push(tr('generate.effectInsideAScratch', { id: z.id }));
    if (!notes.some((n) => n.time === z.start && n.endTime === z.end))
      errors.push(tr('generate.effectWithoutItsHold', { id: z.id }));
  });
  return errors;
}
