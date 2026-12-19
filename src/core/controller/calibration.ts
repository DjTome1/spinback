/**
 * Controller calibration (spec §11.2): pure analysis of what the user does during the
 * guided measurements, and the values stored in `controller-profile.json` → `calibration`.
 * Platter values are the decoder's normalised velocity in [-1, 1].
 */

export interface ControllerCalibration {
  /** |platter velocity| at or below this counts as still. */
  platterDeadzone: number;
  /** |platter velocity| a movement must reach to count as a scratch. */
  scratchThreshold: number;
  /** True when a scratch "up" reads as negative velocity: the game flips the sign. */
  platterInvert: boolean;
  /** Left-handed layout (crossfader and effects on the left): the fader is mirrored. */
  lefty: boolean;
  calibratedAt?: string;
}

export const DEFAULT_CALIBRATION: ControllerCalibration = {
  platterDeadzone: 0.03,
  scratchThreshold: 0.15,
  platterInvert: false,
  lefty: false,
};

const DEADZONE_RANGE = { min: 0.01, max: 0.4 };

const unitNum = (v: unknown, def: number, min = 0, max = 1) =>
  typeof v === 'number' && Number.isFinite(v) ? Math.min(max, Math.max(min, v)) : def;

export function normalizeCalibration(raw: unknown): ControllerCalibration {
  const o = (raw && typeof raw === 'object' ? raw : {}) as Record<string, unknown>;
  const d = DEFAULT_CALIBRATION;
  const out: ControllerCalibration = {
    platterDeadzone: unitNum(o.platterDeadzone, d.platterDeadzone, DEADZONE_RANGE.min, 0.4),
    scratchThreshold: unitNum(o.scratchThreshold, d.scratchThreshold, 0.02, 1),
    platterInvert: typeof o.platterInvert === 'boolean' ? o.platterInvert : d.platterInvert,
    lefty: typeof o.lefty === 'boolean' ? o.lefty : d.lefty,
  };
  if (typeof o.calibratedAt === 'string') out.calibratedAt = o.calibratedAt;
  return out;
}

export function median(xs: readonly number[]): number {
  if (xs.length === 0) return NaN;
  const s = [...xs].sort((a, b) => a - b);
  const m = s.length >> 1;
  return s.length % 2 ? s[m]! : (s[m - 1]! + s[m]!) / 2;
}

/** Value below which a fraction `p` (0..1) of the samples fall. */
export function percentile(xs: readonly number[], p: number): number {
  if (xs.length === 0) return NaN;
  const s = [...xs].sort((a, b) => a - b);
  return s[Math.min(s.length - 1, Math.max(0, Math.ceil(p * s.length) - 1))]!;
}

export interface TimedValue {
  /** ms */
  t: number;
  v: number;
}

/**
 * Platter dead zone from the velocity read while the platter is left still (events arrive
 * only on change: each value lasts until the next one, the last until `endT`). The level
 * not exceeded 95% of the time is the noise, so isolated spikes (seen on the real dongle,
 * one report long) do not count; then a margin is added.
 */
export function stillDeadzone(samples: readonly TimedValue[], endT: number): number {
  const items = samples.map((s, i) => ({
    a: Math.abs(s.v),
    d: Math.max(0, (samples[i + 1]?.t ?? endT) - s.t),
  }));
  const total = items.reduce((n, x) => n + x.d, 0);
  let noise = 0;
  if (total > 0) {
    items.sort((x, y) => x.a - y.a);
    let acc = 0;
    for (const x of items) {
      acc += x.d;
      noise = x.a;
      if (acc >= total * 0.95) break;
    }
  }
  return Math.min(DEADZONE_RANGE.max, Math.max(DEADZONE_RANGE.min, noise * 1.5 + 0.005));
}

export interface Stroke {
  start: number;
  end: number;
  /** Largest |velocity| reached. */
  peak: number;
  sign: 1 | -1;
}

/**
 * Splits platter velocity samples (time-ordered) into strokes: runs of samples beyond the
 * dead zone with the same sign. A run of a single sample is a spike, not a stroke.
 */
export function detectStrokes(samples: readonly TimedValue[], deadzone: number): Stroke[] {
  const out: Stroke[] = [];
  let cur: (Stroke & { n: number }) | null = null;
  const close = () => {
    if (cur && cur.n >= 2)
      out.push({ start: cur.start, end: cur.end, peak: cur.peak, sign: cur.sign });
    cur = null;
  };
  for (const { t, v } of samples) {
    if (Math.abs(v) <= deadzone) {
      close();
      continue;
    }
    const sign = v > 0 ? 1 : -1;
    if (cur && cur.sign !== sign) close();
    if (!cur) cur = { start: t, end: t, peak: Math.abs(v), sign, n: 1 };
    else {
      cur.end = t;
      cur.peak = Math.max(cur.peak, Math.abs(v));
      cur.n++;
    }
  }
  close();
  return out;
}

/**
 * Scratch threshold from the user's normal scratches: a third of their typical peak, so
 * a slightly weaker scratch still counts, but never below twice the dead zone.
 */
export function scratchThreshold(strokes: readonly Stroke[], deadzone: number): number {
  if (strokes.length === 0) return Math.max(deadzone * 2, DEFAULT_CALIBRATION.scratchThreshold);
  const typical = median(strokes.map((s) => s.peak));
  return Math.min(0.8, Math.max(deadzone * 2, typical / 3));
}

/** Overall direction of the movement in the samples: +1, -1, or 0 if unclear. */
export function movementDirection(samples: readonly TimedValue[], deadzone: number): 1 | -1 | 0 {
  let pos = 0;
  let neg = 0;
  for (const { v } of samples) {
    if (v > deadzone) pos += v;
    else if (v < -deadzone) neg -= v;
  }
  const total = pos + neg;
  if (total === 0) return 0;
  // A clear majority is needed: scratching back and forth gives no direction.
  if (pos / total >= 0.7) return 1;
  if (neg / total >= 0.7) return -1;
  return 0;
}

export interface AxisEnds {
  min: number;
  center: number;
  max: number;
}

/** Checks fader readings (raw units) taken at left, centre and right. Italian message or null. */
export function checkFaderEnds(e: AxisEnds): string | null {
  const span = Math.abs(e.max - e.min);
  if (span < 50) return 'sinistra e destra danno quasi lo stesso valore: hai spostato il fader?';
  const lo = Math.min(e.min, e.max);
  const hi = Math.max(e.min, e.max);
  const margin = span * 0.15;
  if (e.center <= lo + margin || e.center >= hi - margin)
    return 'il centro non sta tra sinistra e destra: ripeti la misura del centro';
  return null;
}

/** Statistics of signed tap errors (ms, positive = late). */
export interface TapStats {
  /** Signed error of each tap used (tap − nearest beat), ms: positive = late. */
  errors: number[];
  median: number;
  /** Median absolute deviation from the median, ms. */
  spread: number;
  mean: number;
  /** Standard deviation, ms. */
  std: number;
  /** Taps more than `ON_TIME_MS` early / late, and within it. */
  early: number;
  late: number;
  onTime: number;
}
export type TapAnalysis = TapStats;

/** A tap this close to the beat counts as on time in the statistics. */
export const ON_TIME_MS = 15;

export function tapStats(errors: readonly number[]): TapStats | null {
  if (errors.length === 0) return null;
  const m = median(errors);
  const mean = errors.reduce((s, e) => s + e, 0) / errors.length;
  const variance = errors.reduce((s, e) => s + (e - mean) ** 2, 0) / errors.length;
  return {
    errors: [...errors],
    median: m,
    spread: median(errors.map((e) => Math.abs(e - m))),
    mean,
    std: Math.sqrt(variance),
    early: errors.filter((e) => e < -ON_TIME_MS).length,
    late: errors.filter((e) => e > ON_TIME_MS).length,
    onTime: errors.filter((e) => Math.abs(e) <= ON_TIME_MS).length,
  };
}

/** Nearest beat to `t` in a regular grid (`period` ms, starting at `origin`). */
export function nearestGridError(t: number, origin: number, period: number): number {
  const k = Math.round((t - origin) / period);
  return t - (origin + k * period);
}

/**
 * Matches taps to the nearest beat (both in ms on the same clock) and returns the median
 * error. Taps farther than `maxErrorMs` from every beat, and second taps on a beat, are ignored.
 */
export function analyzeTaps(
  taps: readonly number[],
  beats: readonly number[],
  maxErrorMs = 250,
): TapAnalysis | null {
  const used = new Set<number>();
  const errors: number[] = [];
  for (const tap of taps) {
    let best = -1;
    for (let i = 0; i < beats.length; i++)
      if (best < 0 || Math.abs(tap - beats[i]!) < Math.abs(tap - beats[best]!)) best = i;
    if (best < 0 || used.has(best)) continue;
    const err = tap - beats[best]!;
    if (Math.abs(err) > maxErrorMs) continue;
    used.add(best);
    errors.push(err);
  }
  return tapStats(errors);
}
