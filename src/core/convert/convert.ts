/** osu!mania difficulty → Spinback notes on 3 lanes (spec §7). Pure and deterministic. */
import { tr } from '../i18n';
import type { ChartNote, SpinbackChart, TimingEntry } from '../chart/types';
import { CHART_FORMAT_VERSION } from '../chart/types';
import type { OsuBeatmap } from '../osu/types';
import { BeatGrid } from '../util/beatGrid';
import { createRng, seedFromMd5 } from '../util/rng';
import { thinRows } from './density';
import { reduceLanes, type RowDrop } from './laneReducer';
import { maniaStarRating } from '../osu/starRating';
import { paramsFor, profileForStars, type ConverterParams, type Profile } from './params';
import { buildRows, shortenHolds } from './rows';

export const CONVERTER_VERSION = '1.0.0';

export interface ConvertOptions {
  /** MD5 of the .osu file: seeds the RNG. */
  osuMd5: string;
  /** 'auto' (default) picks the profile from the original map's star rating. */
  profile?: Profile | 'auto';
  overrides?: Partial<ConverterParams>;
}

export interface Nps {
  avg: number;
  peak: number;
}

export interface ExplainEntry {
  time: number;
  kind: 'thinned' | 'dropped';
  detail: string;
}

export interface ConversionReport {
  keyCount: number;
  profile: Profile;
  notesBefore: number;
  notesAfter: number;
  holdsBefore: number;
  holdsAfter: number;
  /** Holds shorter than the minimum, turned into taps. */
  holdsShortened: number;
  /** Holds turned into taps by the lane reducer (maxHolds or blocked lanes). */
  holdsToTaps: number;
  /** Notes removed by density thinning. */
  thinned: number;
  /** Windows still above maxNps (only downbeats/hold starts left). */
  overflowWindows: number;
  /** Notes removed because the row exceeded maxChord. */
  chordReduced: number;
  /** Notes the reducer could not place (lanes blocked). */
  droppedByReducer: number;
  /** Rows with no note at all after reduction. */
  rowsDropped: number;
  jacksCreated: number;
  chordsBefore: number;
  chordsAfter: number;
  laneCounts: [number, number, number];
  npsBefore: Nps;
  npsAfter: Nps;
  /** Only filled with `explain: true`. */
  explain: ExplainEntry[];
}

export interface ConversionResult {
  notes: ChartNote[];
  params: ConverterParams;
  seed: number;
  report: ConversionReport;
}

export function npsOf(times: readonly number[], windowMs: number): Nps {
  if (times.length === 0) return { avg: 0, peak: 0 };
  let peak = 0;
  let lo = 0;
  for (let hi = 0; hi < times.length; hi++) {
    while (times[hi]! - times[lo]! >= windowMs) lo++;
    peak = Math.max(peak, ((hi - lo + 1) * 1000) / windowMs);
  }
  const span = times[times.length - 1]! - times[0]!;
  return { avg: span > 0 ? (times.length * 1000) / span : times.length, peak };
}

function countChords(times: readonly number[]): number {
  let chords = 0;
  for (let i = 1; i < times.length; i++)
    if (times[i] === times[i - 1] && (i < 2 || times[i - 2] !== times[i])) chords++;
  return chords;
}

export function convertBeatmap(
  map: OsuBeatmap,
  options: ConvertOptions,
  explain = false,
): ConversionResult {
  const keyCount = Math.max(1, map.difficulty.keyCount);
  const grid = new BeatGrid(map.timingPoints);
  const params0 = paramsFor('expert', options.overrides);
  const npsBefore = npsOf(
    map.notes.map((n) => n.time),
    params0.npsWindowMs,
  );
  const profile =
    !options.profile || options.profile === 'auto'
      ? profileForStars(maniaStarRating(map))
      : options.profile;
  const params = paramsFor(profile, options.overrides);
  const seed = seedFromMd5(options.osuMd5);
  const rng = createRng(seed);

  const { notes: prepared, shortened } = shortenHolds(map.notes, grid, params);
  const rows = buildRows(prepared, keyCount, grid, params.rowToleranceMs);
  const thin = thinRows(rows, params, rng);
  const reduced = reduceLanes(thin.kept, params, rng);

  const notes: ChartNote[] = reduced.notes.map((n, i) => ({
    id: `n${i}`,
    time: n.time,
    lane: n.lane,
    ...(n.endTime !== undefined ? { endTime: n.endTime } : {}),
  }));
  const times = notes.map((n) => n.time);
  const laneCounts: [number, number, number] = [0, 0, 0];
  for (const n of notes) laneCounts[n.lane]++;
  const droppedByReducer = reduced.drops.reduce((s, d) => s + d.wanted - d.placed, 0);
  const thinned = thin.removed.reduce((s, r) => s + r.notes.length, 0);

  const report: ConversionReport = {
    keyCount,
    profile,
    notesBefore: map.notes.length,
    notesAfter: notes.length,
    holdsBefore: map.notes.filter((n) => n.endTime !== undefined).length,
    holdsAfter: notes.filter((n) => n.endTime !== undefined).length,
    holdsShortened: shortened,
    holdsToTaps: reduced.holdsToTaps,
    thinned,
    overflowWindows: thin.overflowWindows,
    chordReduced: reduced.chordReduced,
    droppedByReducer,
    rowsDropped: reduced.drops.filter((d) => d.placed === 0).length,
    jacksCreated: reduced.jacksCreated,
    chordsBefore: countChords(map.notes.map((n) => n.time)),
    chordsAfter: countChords(times),
    laneCounts,
    npsBefore,
    npsAfter: npsOf(times, params.npsWindowMs),
    explain: explain ? explainEntries(thin.removed, reduced.drops) : [],
  };
  return { notes, params, seed, report };
}

/** Italian names of the metric strengths, indexed by value. */
const STRENGTH_TEXT = [
  tr('convert.offTheGrid'),
  'terzina',
  tr('convert.14Beat'),
  '1/2 beat',
  'beat',
  'battere',
];

const REASON_TEXT: Record<RowDrop['reason'], string> = {
  hold: tr('convert.lanesTakenByHolds'),
  minGap: tr('convert.lanesUsedTooRecently'),
  cost: tr('convert.chosenByTheDp'),
};

function explainEntries(
  removed: readonly { time: number; notes: readonly unknown[]; strength: number }[],
  drops: readonly RowDrop[],
): ExplainEntry[] {
  const entries: ExplainEntry[] = [
    ...removed.map((r) => ({
      time: r.time,
      kind: 'thinned' as const,
      detail: tr('convert.thinningNoteSOn', {
        count: r.notes.length,
        beat: STRENGTH_TEXT[r.strength] ?? r.strength,
      }),
    })),
    ...drops.map((d) => ({
      time: d.time,
      kind: 'dropped' as const,
      detail:
        d.placed === 0
          ? tr('convert.rowDroppedNoteS', { wanted: d.wanted, reason: REASON_TEXT[d.reason] })
          : tr('convert.notesPlaced', {
              placed: d.placed,
              wanted: d.wanted,
              reason: REASON_TEXT[d.reason],
            }),
    })),
  ];
  return entries.sort((a, b) => a.time - b.time);
}

export interface ChartSource {
  osuPath: string;
  osuMd5: string;
  audioPath: string;
  audioMd5: string;
}

/** Full chart; `generated` (scratches M5, fader M6) replaces the plain converted notes. */
export function buildChart(
  map: OsuBeatmap,
  conversion: ConversionResult,
  source: ChartSource,
  generated?: Pick<SpinbackChart, 'notes' | 'scratches' | 'scratchSegments' | 'fader'> &
    Partial<Pick<SpinbackChart, 'effects' | 'euphoria'>>,
): SpinbackChart {
  const timing: TimingEntry[] = map.timingPoints
    .filter((t) => t.uninherited)
    .map((t) => ({ time: t.time, beatLength: t.beatLength, meter: t.meter, kiai: t.kiai }));
  return {
    formatVersion: CHART_FORMAT_VERSION,
    source: {
      osuPath: source.osuPath,
      osuMd5: source.osuMd5,
      keyCount: map.difficulty.keyCount,
      version: map.metadata.version,
    },
    audio: { path: source.audioPath, md5: source.audioMd5, offsetMs: 0 },
    meta: {
      title: map.metadata.titleUnicode || map.metadata.title,
      artist: map.metadata.artistUnicode || map.metadata.artist,
      mapper: map.metadata.creator,
      difficultyName: `${map.metadata.version} (${conversion.params.profile})`,
      profile: conversion.params.profile,
    },
    timing,
    notes: generated?.notes ?? conversion.notes,
    scratches: generated?.scratches ?? [],
    scratchSegments: generated?.scratchSegments ?? [],
    fader: generated?.fader ?? [],
    effects: generated?.effects ?? [],
    euphoria: generated?.euphoria ?? [],
    generator: { version: CONVERTER_VERSION, seed: conversion.seed, params: conversion.params },
  };
}
