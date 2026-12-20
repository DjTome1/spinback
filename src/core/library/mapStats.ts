/**
 * Per-difficulty facts the map selection needs for 20k+ maps without converting them
 * live: star rating of the original, category, and the size of the chart each profile
 * would produce. Computed once per difficulty (worker pool in the app), then cached.
 *
 * Playability rule (user's choice): a chart with more than MAX_PLAYABLE_NOTES elements
 * (3-lane notes + scratch strokes, as generated from the patterns only, the same for every
 * start) cannot be played; a difficulty is listed while at least one profile fits.
 */
import type { SpinbackChart } from '../chart/types';
import { convertBeatmap, CONVERTER_VERSION } from '../convert/convert';
import {
  categoryOf,
  PROFILES,
  profileForStars,
  type Category,
  type Profile,
} from '../convert/params';
import { EXTRAS_GEN_VERSION } from '../generate/extrasGen';
import { FADER_GEN_VERSION } from '../generate/faderGen';
import { generateChart } from '../generate/generate';
import { SCRATCH_GEN_VERSION } from '../generate/scratchGen';
import { maniaStarRating, STAR_RATING_VERSION } from '../osu/starRating';
import type { OsuBeatmap } from '../osu/types';

export const MAX_PLAYABLE_NOTES = 1000;

/** Changes whenever any input of the stats changes: old cache entries are recomputed. */
export const MAP_STATS_VERSION = [
  STAR_RATING_VERSION,
  CONVERTER_VERSION,
  SCRATCH_GEN_VERSION,
  FADER_GEN_VERSION,
  EXTRAS_GEN_VERSION,
].join('_');

export interface MapStatsEntry {
  /** Star rating of the original map, 2 decimals. */
  stars: number;
  /** Elements to hit (notes + scratch strokes) per profile. */
  notes: Record<Profile, number>;
  /** Maps made in Spinback: facts taken from their charts (the map itself has no notes). */
  created?: { category: Category; lengthMs: number; profiles: Profile[] };
}

export const chartElements = (c: { notes: readonly unknown[]; scratches: readonly unknown[] }) =>
  c.notes.length + c.scratches.length;

export function computeMapStats(map: OsuBeatmap, osuMd5: string): MapStatsEntry {
  const notes = {} as Record<Profile, number>;
  for (const profile of PROFILES) {
    const conversion = convertBeatmap(map, { osuMd5, profile });
    notes[profile] = chartElements(generateChart(map, conversion));
  }
  return { stars: Math.round(maniaStarRating(map) * 100) / 100, notes };
}

export const isPlayable = (notes: number) => notes > 0 && notes <= MAX_PLAYABLE_NOTES;

export function playableProfiles(stats: MapStatsEntry): Profile[] {
  return PROFILES.filter((p) => isPlayable(stats.notes[p]));
}

export const categoryOfStats = (stats: MapStatsEntry): Category =>
  stats.created?.category ?? categoryOf(stats.stars);

const CREATED_CATEGORY: Record<Profile, Category> = {
  easy: 'easy',
  medium: 'medium',
  hard: 'hard',
  expert: 'hard',
};

/**
 * Stats of a map made in Spinback, from its charts. The category is the one of the hardest
 * profile made by the author; the stars are those of that chart seen as a 3-key map.
 */
export function createdStats(
  charts: readonly Pick<SpinbackChart, 'notes' | 'scratches' | 'meta'>[],
): MapStatsEntry {
  const notes: Record<Profile, number> = { easy: 0, medium: 0, hard: 0, expert: 0 };
  const profiles = PROFILES.filter((p) => charts.some((c) => c.meta.profile === p));
  for (const c of charts) notes[c.meta.profile] = chartElements(c);
  const top = [...profiles].reverse().find((p) => notes[p] > 0) ?? profiles.at(-1);
  const chart = charts.find((c) => c.meta.profile === top);
  const hits = chart
    ? [
        ...chart.notes.map((n) => ({
          time: n.time,
          column: n.lane as number,
          ...(n.endTime !== undefined ? { endTime: n.endTime } : {}),
        })),
        ...chart.scratches.map((s) => ({ time: s.time, column: s.lane as number })),
      ].sort((a, b) => a.time - b.time || a.column - b.column)
    : [];
  const stars = hits.length > 1 ? maniaStarRating({ difficulty: { keyCount: 3 }, notes: hits }) : 0;
  return {
    stars: Math.round(stars * 100) / 100,
    notes,
    created: {
      category: top ? CREATED_CATEGORY[top] : 'easy',
      lengthMs: Math.max(
        0,
        ...charts.flatMap((c) => [
          ...c.notes.map((n) => n.endTime ?? n.time),
          ...c.scratches.map((s) => s.time),
        ]),
      ),
      profiles,
    },
  };
}

/**
 * The profile a play uses: the chosen one if it fits the limit; 'auto' = the one suggested
 * by the stars, or the nearest easier one that fits (else the nearest harder one).
 * Null if nothing fits.
 */
export function resolvePlayableProfile(
  choice: Profile | 'auto',
  stats: MapStatsEntry,
): Profile | null {
  if (choice !== 'auto') return isPlayable(stats.notes[choice]) ? choice : null;
  const wanted = PROFILES.indexOf(profileForStars(stats.stars));
  for (let i = wanted; i >= 0; i--) if (isPlayable(stats.notes[PROFILES[i]!])) return PROFILES[i]!;
  for (let i = wanted + 1; i < PROFILES.length; i++)
    if (isPlayable(stats.notes[PROFILES[i]!])) return PROFILES[i]!;
  return null;
}
