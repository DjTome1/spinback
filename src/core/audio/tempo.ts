/**
 * Tempo of a song from its audio analysis: BPM, and where the beats fall. Used to propose the
 * timing of a map created from scratch; the player can always correct it.
 *
 * - Every onset is an impulse. The spectrum of that impulse train over the whole song shows the
 *   tempo very sharply (resolution = 1 / length). The beat is the frequency that is strong
 *   together with its 2nd and 4th multiples (eighths, sixteenths), with a mild preference for
 *   the usual tempos, which settles half / double time.
 * - The phase is the one that puts most onsets on the beats (chords and snares tell the beat
 *   better than kicks, which often play off it).
 * - The downbeat is the beat of the bar where the kicks and the changes of sound are (right on
 *   two songs out of three: the interface has a button to move it by a beat).
 * One tempo for the whole song. Pure.
 */
import { BANDS, fft, noveltyAt, type AudioAnalysis, type Band } from './analysis';

export interface TempoEstimate {
  bpm: number;
  /** Time of the first downbeat (ms), within the first bar. */
  offsetMs: number;
  /** 0..1: how much of the sound follows the grid. */
  confidence: number;
}

export const BPM_RANGE = { min: 40, max: 320 };
/** Tempos proposed by the estimate. */
const SEARCH = { min: 70, max: 210 };
/** Most songs are around here (log-normal preference, width in octaves). */
const USUAL_BPM = 145;
const USUAL_WIDTH = 0.75;
const BIN_MS = 5;
const BAND_WEIGHT: Record<Band, number> = { low: 1, mid: 0.6, high: 0.5 };
/** For the phase; found on 150 real maps with a known timing (139 of them within 25 ms). */
const PHASE_WEIGHT: Record<Band, number> = { low: 1, mid: 2.5, high: 0.5 };
const HARMONICS: readonly [multiple: number, weight: number][] = [
  [1, 1],
  [2, 0.8],
  [4, 0.6],
];
/** Onsets this close to a line are on it (standard deviation). */
const PHASE_SIGMA_MS = 10;
const PHASE_STEP_MS = 1;
/**
 * osu! maps put their beats this much before the sound of the attack (median on the waves of 150
 * songs, half of them between 18 and 25 ms). The maps made here do the same, so they play like
 * all the others with the same audio offset.
 */
export const OSU_LEAD_MS = 22;
/** The analysis finds the attacks of real music where they sound: from an onset to its beat. */
export const ONSET_DELAY_MS = OSU_LEAD_MS;

interface Hit {
  t: number;
  w: number;
  band: Band;
}

function hitsOf(a: AudioAnalysis, weights: Record<Band, number>): Hit[] {
  const out: Hit[] = [];
  for (const band of BANDS)
    for (const o of a.onsets[band])
      // Square root: a few very loud hits must not decide alone.
      out.push({ t: o.t - ONSET_DELAY_MS, w: Math.sqrt(o.s) * weights[band], band });
  return out.sort((x, y) => x.t - y.t);
}

/** |Σ w·e^(2πi·t/period)| / Σ w: 1 = every onset exactly `period` apart. */
function coherence(hits: readonly Hit[], periodMs: number): number {
  let re = 0;
  let im = 0;
  let sum = 0;
  for (const h of hits) {
    const p = (2 * Math.PI * h.t) / periodMs;
    re += h.w * Math.cos(p);
    im += h.w * Math.sin(p);
    sum += h.w;
  }
  return sum > 0 ? Math.hypot(re, im) / sum : 0;
}

const gridScore = (hits: readonly Hit[], bpm: number) =>
  HARMONICS.reduce((s, [m, w]) => s + w * coherence(hits, 60000 / bpm / m), 0);

const usual = (bpm: number) =>
  Math.exp(-0.5 * ((Math.log2(bpm) - Math.log2(USUAL_BPM)) / USUAL_WIDTH) ** 2);

function findBpm(hits: readonly Hit[], durationMs: number): number {
  let size = 1;
  while (size < (durationMs / BIN_MS) * 4) size *= 2;
  const re = new Float64Array(size);
  const im = new Float64Array(size);
  let total = 0;
  for (const h of hits) {
    const i = Math.round(h.t / BIN_MS);
    if (i < 0 || i >= size) continue;
    re[i]! += h.w;
    total += h.w;
  }
  const cos = new Float64Array(size / 2);
  const sin = new Float64Array(size / 2);
  for (let k = 0; k < size / 2; k++) {
    cos[k] = Math.cos((2 * Math.PI * k) / size);
    sin[k] = Math.sin((2 * Math.PI * k) / size);
  }
  fft(re, im, cos, sin);
  const hzPerBin = 1000 / BIN_MS / size;
  const at = (hz: number) => {
    const i = Math.round(hz / hzPerBin);
    let max = 0;
    for (let k = i - 1; k <= i + 1; k++)
      if (k > 0 && k < size / 2) max = Math.max(max, Math.hypot(re[k]!, im[k]!));
    return max / total;
  };
  let best = { bpm: 120, score: -1 };
  const step = (hzPerBin * 60) / 2;
  for (let bpm = SEARCH.min; bpm <= SEARCH.max; bpm += step) {
    const score = usual(bpm) * HARMONICS.reduce((s, [m, w]) => s + w * at((bpm / 60) * m), 0);
    if (score > best.score) best = { bpm, score };
  }
  // Refine around the peak, then prefer a round value if the song fits it just as well.
  let bpm = best.bpm;
  for (let span = step * 2; span > 0.002; span /= 4) {
    let top = { bpm, score: gridScore(hits, bpm) };
    for (let k = -8; k <= 8; k++) {
      const b = bpm + (k * span) / 8;
      const score = gridScore(hits, b);
      if (score > top.score) top = { bpm: b, score };
    }
    bpm = top.bpm;
  }
  const peak = gridScore(hits, bpm);
  for (const unit of [1, 0.5, 0.1]) {
    const round = Math.round(bpm / unit) * unit;
    if (Math.abs(round - bpm) < 0.12 && gridScore(hits, round) >= peak * 0.97)
      return Math.round(round * 10) / 10;
  }
  return Math.round(bpm * 1000) / 1000;
}

/** Where the beats fall for a given tempo: first downbeat and how well the song follows it. */
export function findBeats(a: AudioAnalysis, bpm: number): { offsetMs: number; confidence: number } {
  const hits = hitsOf(a, PHASE_WEIGHT);
  const beat = 60000 / bpm;
  if (hits.length === 0) return { offsetMs: 0, confidence: 0 };
  // Histogram of the positions inside the beat, then the best phase.
  const bins = Math.max(1, Math.round(beat / PHASE_STEP_MS));
  const hist = new Float64Array(bins);
  let total = 0;
  for (const h of hits) {
    const p = (((h.t % beat) + beat) % beat) / beat;
    hist[Math.min(bins - 1, Math.floor(p * bins))]! += h.w;
    total += h.w;
  }
  const binMs = beat / bins;
  const reach = Math.ceil((3 * PHASE_SIGMA_MS) / binMs);
  const near = (center: number) => {
    let s = 0;
    for (let k = -reach; k <= reach; k++)
      s +=
        hist[(((center + k) % bins) + bins) % bins]! *
        Math.exp(-0.5 * ((k * binMs) / PHASE_SIGMA_MS) ** 2);
    return s;
  };
  const line = Array.from({ length: bins }, (_, i) => near(i));
  let phase = 0;
  let top = -1;
  for (let i = 0; i < bins; i++) {
    const at = (f: number) => line[Math.round(i + f * bins) % bins]!;
    const s = at(0) + 0.5 * at(0.5) + 0.25 * (at(0.25) + at(0.75));
    if (s > top) {
      top = s;
      phase = i;
    }
  }
  const first = (phase + 0.5) * binMs;
  const onGrid = [0, 0.25, 0.5, 0.75].reduce(
    (s, f) => s + line[Math.round(phase + f * bins) % bins]!,
    0,
  );

  // Which beat of the bar is the first one.
  const kicks = [0, 0, 0, 0];
  for (const h of hits) {
    if (h.band !== 'low') continue;
    const k = Math.round((h.t - first) / beat);
    if (Math.abs(h.t - first - k * beat) > 3 * PHASE_SIGMA_MS) continue;
    kicks[((k % 4) + 4) % 4]! += h.w;
  }
  const changes = [0, 0, 0, 0];
  for (let k = 0; first + k * beat < a.durationMs; k++)
    changes[k % 4]! += noveltyAt(a, first + k * beat, 4 * beat) ** 2;
  const share = (v: number[]) => {
    const sum = v.reduce((x, y) => x + y, 0) || 1;
    return v.map((x) => x / sum);
  };
  const novelty = share(changes);
  const score = share(kicks).map((x, i) => x + novelty[i]!);
  const down = score.indexOf(Math.max(...score));
  return {
    offsetMs: Math.round(first + down * beat),
    confidence: Math.min(1, onGrid / total),
  };
}

export function estimateTempo(a: AudioAnalysis): TempoEstimate {
  const hits = hitsOf(a, BAND_WEIGHT);
  if (hits.length < 8) return { bpm: 120, offsetMs: 0, confidence: 0 };
  const bpm = findBpm(hits, a.durationMs);
  return { bpm, ...findBeats(a, bpm) };
}
