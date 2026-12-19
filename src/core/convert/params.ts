/**
 * Converter and generator parameters. Every tunable number lives here (spec §13):
 * defaults per profile, overridable by the user.
 */

export const PROFILES = ['easy', 'medium', 'hard', 'expert'] as const;
export type Profile = (typeof PROFILES)[number];

export type FaderDensity = 'low' | 'medium' | 'high' | 'highSpikes';

export interface CostWeights {
  /** Distance between original column positions and chosen lane positions. */
  map: number;
  /** Movement direction reversed (full) or lost (half). */
  dir: number;
  /** Jack created where the original had none, or original jack broken. */
  jack: number;
  /** Original fast trill (A-B-A) not kept as a two-lane trill. */
  trill: number;
  /** One lane taking more than `balanceMaxShare` of recent notes. */
  balance: number;
  /** Each note dropped by the lane reducer (chord too big or lane unavailable). */
  drop: number;
  /** Each hold turned into a tap because of `maxHolds`. */
  holdToTap: number;
}

export interface ConverterParams {
  profile: Profile;
  // --- lane reduction (spec §7)
  maxChord: number;
  maxHolds: number;
  /** Max notes per second in any `npsWindowMs` window; null = unlimited. */
  maxNps: number | null;
  npsWindowMs: number;
  /** Hard minimum time between two notes on the same lane. */
  minGapSameLaneMs: number;
  /** Holds shorter than max(minHoldMs, minHoldBeats beats) become taps. */
  minHoldMs: number;
  minHoldBeats: number;
  /** A lane stays busy this long after a hold ends. */
  holdGapMs: number;
  /** Same lane within this time = jack. */
  jackMs: number;
  /** Alternation A-B-A faster than this (per step) = trill. */
  trillMs: number;
  /** Notes within this many ms form one row (chord). */
  rowToleranceMs: number;
  balanceWindowMs: number;
  balanceMaxShare: number;
  weights: CostWeights;
  // --- generators (used from M5/M6; kept here so a chart records every parameter)
  /** Fraction (0..1) of the song length covered by scratch segments. */
  scratchCoverage: number;
  /** Minimum time between two scratch strokes. */
  scratchMinIntervalMs: number;
  faderDensity: FaderDensity;
  /** Measures per euphoria phrase (phrases are cut from the kiai sections). */
  euphoriaPhraseBars: number;
  /** One knob effect zone at most every this many measures; null = none (spec §11.1). */
  effectEveryBars: number | null;
}

const WEIGHTS: CostWeights = {
  map: 1,
  dir: 1.5,
  jack: 2,
  trill: 1.5,
  balance: 1,
  drop: 25,
  holdToTap: 3,
};

const COMMON = {
  npsWindowMs: 2000,
  minHoldMs: 180,
  minHoldBeats: 0.5,
  holdGapMs: 60,
  jackMs: 130,
  trillMs: 200,
  rowToleranceMs: 2,
  balanceWindowMs: 4000,
  balanceMaxShare: 0.5,
  weights: WEIGHTS,
};

export const PROFILE_DEFAULTS: Readonly<Record<Profile, ConverterParams>> = {
  easy: {
    ...COMMON,
    profile: 'easy',
    euphoriaPhraseBars: 4,
    effectEveryBars: null,
    maxChord: 1,
    maxHolds: 1,
    maxNps: 4,
    minGapSameLaneMs: 250,
    scratchCoverage: 0.03,
    scratchMinIntervalMs: 400,
    faderDensity: 'low',
  },
  medium: {
    ...COMMON,
    profile: 'medium',
    euphoriaPhraseBars: 4,
    effectEveryBars: null,
    maxChord: 2,
    maxHolds: 1,
    maxNps: 7,
    minGapSameLaneMs: 160,
    scratchCoverage: 0.06,
    scratchMinIntervalMs: 250,
    faderDensity: 'medium',
  },
  hard: {
    ...COMMON,
    profile: 'hard',
    euphoriaPhraseBars: 4,
    effectEveryBars: 16,
    maxChord: 2,
    maxHolds: 2,
    maxNps: 10,
    minGapSameLaneMs: 110,
    scratchCoverage: 0.1,
    scratchMinIntervalMs: 160,
    faderDensity: 'high',
  },
  expert: {
    ...COMMON,
    profile: 'expert',
    euphoriaPhraseBars: 4,
    effectEveryBars: 12,
    maxChord: 3,
    maxHolds: 2,
    maxNps: null,
    minGapSameLaneMs: 80,
    scratchCoverage: 0.15,
    scratchMinIntervalMs: 110,
    faderDensity: 'highSpikes',
  },
};

export function paramsFor(
  profile: Profile,
  overrides: Partial<ConverterParams> = {},
): ConverterParams {
  const base = PROFILE_DEFAULTS[profile];
  return {
    ...base,
    ...overrides,
    weights: { ...base.weights, ...overrides.weights },
    profile,
  };
}

/**
 * Map categories and the automatic profile from the original map's osu!mania star rating
 * (`core/osu/starRating.ts`), with osu!'s own difficulty bands: Easy + Normal < 2.7★,
 * Hard 2.7–4★, Insane 4–5.3★, Expert and up ≥ 5.3★.
 */
export const STAR_BANDS = {
  /** Category Medium from here, Hard from `hard`. */
  medium: 2.7,
  hard: 4,
  /** The automatic profile is expert from here (Hard category otherwise → hard). */
  expert: 5.3,
};

export type Category = 'easy' | 'medium' | 'hard';
export const CATEGORIES: readonly Category[] = ['easy', 'medium', 'hard'];

export function categoryOf(stars: number): Category {
  if (stars < STAR_BANDS.medium) return 'easy';
  if (stars < STAR_BANDS.hard) return 'medium';
  return 'hard';
}

export function profileForStars(stars: number): Profile {
  if (stars >= STAR_BANDS.expert) return 'expert';
  return categoryOf(stars);
}
