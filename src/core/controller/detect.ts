/**
 * Mapping-wizard heuristics: given raw HID reports recorded while the user
 * holds/moves exactly one control, propose a ButtonMapping or AxisMapping.
 * Pure functions, no DOM/Tauri: tested in tests/controller (synthetic data and
 * a real DJ Hero PS3 capture in tests/fixtures/hid).
 *
 * Lessons from the real device:
 *  - every button also drives an analog "pressure" byte (0x00/0xFF), and some
 *    pressure bytes are shared by two controls → prefer single bits / hat values;
 *  - users tap quickly → do not require the button to be held most of the time;
 *  - fader and knob jitter by a few LSB at rest, flipping many bits of their bytes
 *    → axes are located by signal-to-noise on decoded values, not by "changed bits";
 *  - the platter reports occasional isolated spikes → use percentiles, not extremes;
 *  - the effects knob is endless (wraps around) → detected from a sweep.
 */
import {
  readAxisRaw,
  wrapDelta,
  type AxisMapping,
  type ButtonId,
  type ButtonMapping,
  type ControllerProfile,
} from './profile';

export { wrapDelta };

export type Report = readonly number[];

export interface Baseline {
  /** Most frequent value of each byte while the controller is untouched. */
  mode: number[];
  /** Bits that flipped at least once while untouched (ignored when detecting buttons). */
  noise: number[];
  /** The raw rest reports (used to measure axis noise). */
  samples: Report[];
}

function modeOf(values: readonly number[]): number {
  const counts = new Map<number, number>();
  let best = values[0] ?? 0;
  let bestCount = 0;
  for (const v of values) {
    const c = (counts.get(v) ?? 0) + 1;
    counts.set(v, c);
    if (c > bestCount || (c === bestCount && v < best)) {
      best = v;
      bestCount = c;
    }
  }
  return best;
}

/** p-th percentile (0..1) by nearest rank; 0 for an empty list. */
export function percentile(values: readonly number[], p: number): number {
  if (values.length === 0) return 0;
  const s = [...values].sort((a, b) => a - b);
  const idx = Math.min(s.length - 1, Math.max(0, Math.round(p * (s.length - 1))));
  return s[idx] ?? 0;
}

const median = (values: readonly number[]) => percentile(values, 0.5);

function popcount(n: number): number {
  let c = 0;
  while (n) {
    c += n & 1;
    n >>>= 1;
  }
  return c;
}

function reportLength(samples: readonly Report[]): number {
  return samples.reduce((m, r) => Math.max(m, r.length), 0);
}

export function computeBaseline(samples: readonly Report[]): Baseline {
  const len = reportLength(samples);
  const mode: number[] = [];
  const noise: number[] = [];
  for (let i = 0; i < len; i++) {
    const col = samples.map((r) => r[i] ?? 0);
    const m = modeOf(col);
    mode.push(m);
    noise.push(col.reduce((acc, v) => acc | (v ^ m), 0));
  }
  return { mode, noise, samples: [...samples] };
}

/** Bits of `v` that differ from the baseline, ignoring noisy bits. */
function significantDiff(base: Baseline, i: number, v: number): number {
  return (v ^ (base.mode[i] ?? 0)) & ~(base.noise[i] ?? 0) & 0xff;
}

// ---------------------------------------------------------------- buttons

export type ButtonKind = 'bit' | 'hat' | 'multi';

export interface ButtonCandidate {
  mapping: ButtonMapping;
  kind: ButtonKind;
  /** Number of samples in which the control looked "pressed". */
  count: number;
  /** Fraction of samples in which the control looked "pressed". */
  matchRatio: number;
}

const KIND_RANK: Record<ButtonKind, number> = { bit: 2, hat: 2, multi: 1 };

/** A press must be visible in at least this many samples (quick taps are fine). */
export const MIN_BUTTON_SAMPLES = 3;
/** Counts within this relative tolerance are considered equal (then the lower byte wins). */
const COUNT_TOLERANCE = 0.1;

/**
 * Candidates for a button pressed (held or tapped) during `samples`, best first.
 * Plain bits and hat-switch nibbles beat multi-bit changes (analog pressure bytes);
 * then the candidate seen pressed most often (incidental jitter is rare); then the lower byte.
 */
export function detectButton(base: Baseline, samples: readonly Report[]): ButtonCandidate[] {
  const len = reportLength(samples);
  const out: ButtonCandidate[] = [];
  if (samples.length === 0) return out;
  for (let i = 0; i < len; i++) {
    const changed = samples.map((r) => r[i] ?? 0).filter((v) => significantDiff(base, i, v) !== 0);
    if (changed.length < MIN_BUTTON_SAMPLES) continue;
    const active = modeOf(changed);
    const diff = significantDiff(base, i, active);
    const count = changed.filter((v) => v === active).length;
    if (count < MIN_BUTTON_SAMPLES) continue;
    const matchRatio = count / samples.length;
    const baseNibble = (base.mode[i] ?? 0) & 0x0f;
    const activeNibble = active & 0x0f;
    let kind: ButtonKind;
    let mapping: ButtonMapping;
    if ((diff & 0xf0) === 0 && (baseNibble === 0x08 || baseNibble === 0x0f) && activeNibble <= 7) {
      kind = 'hat';
      mapping = { byte: i, mask: 0x0f, value: activeNibble };
    } else {
      kind = popcount(diff) === 1 ? 'bit' : 'multi';
      mapping = { byte: i, mask: diff, value: active & diff };
    }
    out.push({ mapping, kind, count, matchRatio });
  }
  out.sort((a, b) => {
    const k = KIND_RANK[b.kind] - KIND_RANK[a.kind];
    if (k) return k;
    const big = Math.max(a.count, b.count);
    if (Math.abs(a.count - b.count) > COUNT_TOLERANCE * big) return b.count - a.count;
    return a.mapping.byte - b.mapping.byte;
  });
  return out;
}

// ---------------------------------------------------------------- axes

export type AxisLocation = Pick<AxisMapping, 'byte' | 'width' | 'littleEndian' | 'bitMask'>;

/** Below this signal-to-noise score nothing is considered an axis. */
export const MIN_AXIS_SCORE = 3;

export function axisBytes(loc: Pick<AxisMapping, 'byte' | 'width'>): number[] {
  return loc.width === 16 ? [loc.byte, loc.byte + 1] : [loc.byte];
}

const asMapping = (loc: AxisLocation): AxisMapping => ({
  ...loc,
  encoding: 'unsigned',
  min: 0,
  center: 0,
  max: 0,
});

function decodeAll(samples: readonly Report[], m: AxisMapping): number[] {
  const out: number[] = [];
  for (const r of samples) {
    const v = readAxisRaw(r, m);
    if (v !== undefined) out.push(v);
  }
  return out;
}

/** Mask for a value whose high byte never exceeds `hiMax` (10-bit and 12-bit ADCs). */
const wideMask = (hiMax: number) => (hiMax <= 3 ? 0x3ff : 0xfff);

/**
 * Every plausible place for an axis: each byte as 8-bit, plus each adjacent pair read as a
 * 16-bit LE/BE value when its "high" byte stays within 0..0x0F and BOTH bytes vary
 * (a constant low byte would make a coarse, falsely noise-free value).
 */
function axisCandidates(all: readonly Report[], exclude: ReadonlySet<number>): AxisLocation[] {
  const len = reportLength(all);
  const colMax = (i: number) => all.reduce((m, r) => Math.max(m, r[i] ?? 0), 0);
  const varies = (i: number) => all.some((r) => (r[i] ?? 0) !== (all[0]?.[i] ?? 0));
  const out: AxisLocation[] = [];
  for (let i = 0; i < len; i++)
    if (!exclude.has(i)) out.push({ byte: i, width: 8, littleEndian: true, bitMask: 0xff });
  for (let i = 0; i + 1 < len; i++) {
    if (exclude.has(i) || exclude.has(i + 1) || !varies(i) || !varies(i + 1)) continue;
    const hiLe = colMax(i + 1);
    if (hiLe > 0 && hiLe <= 0x0f)
      out.push({ byte: i, width: 16, littleEndian: true, bitMask: wideMask(hiLe) });
    const hiBe = colMax(i);
    if (hiBe > 0 && hiBe <= 0x0f)
      out.push({ byte: i, width: 16, littleEndian: false, bitMask: wideMask(hiBe) });
  }
  return out;
}

/** Spread of the rest values (robust): how much the axis jitters when untouched. */
function restNoise(base: Baseline, m: AxisMapping): number {
  const v = decodeAll(base.samples, m);
  return percentile(v, 0.95) - percentile(v, 0.05);
}

interface Scored {
  loc: AxisLocation;
  score: number;
}

/** Best-scoring location; ties keep the earlier (8-bit, lower byte) candidate. */
function bestAxis(
  base: Baseline,
  recordings: readonly (readonly Report[])[],
  exclude: ReadonlySet<number>,
  signal: (m: AxisMapping, recs: number[][]) => number,
): Scored | null {
  const all = [...base.samples, ...recordings.flat()];
  let best: Scored | null = null;
  for (const loc of axisCandidates(all, exclude)) {
    const m = asMapping(loc);
    const recs = recordings.map((r) => decodeAll(r, m));
    const score = signal(m, recs) / (restNoise(base, m) + 1);
    if (!best || score > best.score) best = { loc, score };
  }
  return best && best.score >= MIN_AXIS_SCORE ? best : null;
}

/** Generic locator: where the recorded values spread the most relative to rest noise. */
export function locateAxis(
  base: Baseline,
  recordings: readonly (readonly Report[])[],
  excludeBytes: ReadonlySet<number> = new Set(),
): AxisLocation | null {
  return (
    bestAxis(base, recordings, excludeBytes, (_, recs) => {
      const v = recs.flat();
      return percentile(v, 0.95) - percentile(v, 0.05);
    })?.loc ?? null
  );
}

/** Extra raw units added to the measured rest jitter to get the deadband. */
const DEADBAND_MARGIN = 2;
/** The deadband never exceeds this fraction of the axis travel. */
const MAX_DEADBAND_FRACTION = 0.05;

/** Deadband from the jitter seen at rest (wrap-aware), with a small margin, capped. */
function deadbandFor(base: Baseline, m: AxisMapping, travel: number): number {
  const rest = decodeAll(base.samples, m);
  if (rest.length === 0) return 0;
  const ref = median(rest);
  const d = rest.map((v) => (m.wraps ? wrapDelta(ref, v, m.bitMask + 1) : v - ref));
  const jitter = Math.max(...d) - Math.min(...d);
  return Math.min(jitter + DEADBAND_MARGIN, Math.floor(Math.abs(travel) * MAX_DEADBAND_FRACTION));
}

export interface AxisDetection {
  mapping: AxisMapping;
  warnings: string[];
}

/** Platter excursion used as full scale: a percentile, so isolated spikes don't count
 * (the real scale is tuned later by the calibration screen). */
const PLATTER_SCALE_PERCENTILE = 0.75;

/**
 * Platter: a signed velocity axis. `forward` / `backward` are recordings of the platter
 * being spun in each direction; the rest value comes from the baseline. The scale is
 * symmetric (fine-tuned later by the calibration screen).
 */
export function detectPlatter(
  base: Baseline,
  forward: readonly Report[],
  backward: readonly Report[],
  excludeBytes: ReadonlySet<number> = new Set(),
): AxisDetection | null {
  const excursion = (rest: number, values: readonly number[]) =>
    percentile(
      values.map((v) => Math.abs(v - rest)),
      PLATTER_SCALE_PERCENTILE,
    );
  const found = bestAxis(base, [forward, backward], excludeBytes, (m, [f = [], b = []]) => {
    const rest = median(decodeAll(base.samples, m));
    return excursion(rest, f) + excursion(rest, b);
  });
  if (!found) return null;
  const loc = found.loc;
  const warnings: string[] = [];

  // Two's complement if rest sits at 0 and motion produces values near the top of the range.
  const unsigned = asMapping(loc);
  const restRaw = median(decodeAll(base.samples, unsigned));
  const moving = decodeAll([...forward, ...backward], unsigned);
  const top = loc.bitMask;
  const twos =
    restRaw <= 2 && moving.some((v) => v > top * 0.75) && moving.some((v) => v > 0 && v < top / 4);
  const m: AxisMapping = { ...unsigned, encoding: twos ? 'twosComplement' : 'unsigned' };
  const center = median(decodeAll(base.samples, m));

  const deltas = (samples: readonly Report[]) =>
    decodeAll(samples, m)
      .map((v) => v - center)
      .filter((d) => d !== 0);
  const fwd = deltas(forward);
  const bwd = deltas(backward);
  const dirF = Math.sign(median(fwd));
  const dirB = Math.sign(median(bwd));
  if (dirF === 0 || dirB === 0)
    warnings.push('piatto: nessun movimento rilevato in una delle due direzioni');
  else if (dirF === dirB)
    warnings.push('piatto: avanti e indietro cambiano il valore nello stesso verso');
  const scale = Math.max(
    percentile(fwd.map(Math.abs), PLATTER_SCALE_PERCENTILE),
    percentile(bwd.map(Math.abs), PLATTER_SCALE_PERCENTILE),
  );
  if (scale < 3)
    warnings.push(
      'piatto: escursione molto piccola, giralo più velocemente durante la registrazione',
    );
  const sign = dirF === 0 ? -dirB || 1 : dirF;
  return {
    mapping: { ...m, center, max: center + sign * scale, min: center - sign * scale },
    warnings,
  };
}

/**
 * Fader-like absolute axis. `low`/`high` are recordings at each end, `mid` (optional)
 * at the centre. Without `mid`, centre is the midpoint.
 */
export function detectRangeAxis(
  base: Baseline,
  low: readonly Report[],
  high: readonly Report[],
  mid?: readonly Report[],
  excludeBytes: ReadonlySet<number> = new Set(),
): AxisDetection | null {
  const found = bestAxis(base, [low, high], excludeBytes, (_, [l = [], h = []]) =>
    Math.abs(median(h) - median(l)),
  );
  if (!found) return null;
  const warnings: string[] = [];
  const m = asMapping(found.loc);
  const min = median(decodeAll(low, m));
  const max = median(decodeAll(high, m));
  const center = mid ? median(decodeAll(mid, m)) : Math.round((min + max) / 2);
  if (min === max) warnings.push('asse: le due estremità danno lo stesso valore');
  else if (mid && !((min < center && center < max) || (max < center && center < min)))
    warnings.push('asse: il centro non sta tra le due estremità');
  const mapping: AxisMapping = { ...m, min, center, max };
  mapping.deadband = deadbandFor(base, mapping, max - min);
  return { mapping, warnings };
}

/**
 * Knob from a sweep (clockwise first, then back). Detects endless knobs (the value
 * wraps around) and orients the axis so that clockwise = increasing normalised value.
 */
export function detectKnob(
  base: Baseline,
  sweep: readonly Report[],
  excludeBytes: ReadonlySet<number> = new Set(),
): AxisDetection | null {
  const found = bestAxis(base, [sweep], excludeBytes, (_, [s = []]) => {
    return percentile(s, 0.98) - percentile(s, 0.02);
  });
  if (!found) return null;
  const m = asMapping(found.loc);
  const values = decodeAll(sweep, m);
  const modulo = m.bitMask + 1;
  let jumps = 0;
  for (let i = 1; i < values.length; i++)
    if (Math.abs((values[i] ?? 0) - (values[i - 1] ?? 0)) > modulo / 2) jumps++;
  const lo = percentile(values, 0.02);
  const hi = percentile(values, 0.98);
  const wraps = jumps > 0 && hi - lo > modulo * 0.7;

  // Direction of the first part of the sweep (clockwise).
  const firstPart = values.slice(0, Math.max(2, Math.floor(values.length / 3)));
  let travel = 0;
  for (let i = 1; i < firstPart.length; i++)
    travel += wraps
      ? wrapDelta(firstPart[i - 1] ?? 0, firstPart[i] ?? 0, modulo)
      : (firstPart[i] ?? 0) - (firstPart[i - 1] ?? 0);
  const clockwiseUp = travel >= 0;

  const warnings: string[] = [];
  if (travel === 0) warnings.push('manopola: non ho capito il verso di rotazione');
  const [min, max] = wraps
    ? clockwiseUp
      ? [0, m.bitMask]
      : [m.bitMask, 0]
    : clockwiseUp
      ? [lo, hi]
      : [hi, lo];
  const mapping: AxisMapping = { ...m, min, max, center: Math.round((min + max) / 2), wraps };
  mapping.deadband = deadbandFor(base, mapping, wraps ? modulo : max - min);
  return { mapping, warnings };
}

// ---------------------------------------------------------------- profile checks

/** Buttons that share the exact same mapping (likely a wizard mistake). */
export function findButtonConflicts(profile: Pick<ControllerProfile, 'buttons'>): ButtonId[][] {
  const groups = new Map<string, ButtonId[]>();
  for (const [id, m] of Object.entries(profile.buttons) as [ButtonId, ButtonMapping][]) {
    const key = `${m.byte}:${m.mask}:${m.value}`;
    groups.set(key, [...(groups.get(key) ?? []), id]);
  }
  return [...groups.values()].filter((g) => g.length > 1);
}
