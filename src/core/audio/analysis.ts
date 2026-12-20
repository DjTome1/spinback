/**
 * Audio analysis (spec §10.2): mono 22050 Hz, FFT 1024 / hop 256, spectral flux in three
 * bands (low < 200 Hz, mid, high > 4 kHz) with onset picking, RMS per frame, and band
 * energies in short blocks (for the "novelty" between 2-measure windows, spec §10.2).
 * Pure: runs in a Web Worker in the app and in tests.
 */

export const ANALYSIS_VERSION = 2;
/** Band energies are stored per block of this many frames (~46 ms). */
export const ENERGY_BLOCK = 4;
export const ANALYSIS_RATE = 22050;
export const FFT_SIZE = 1024;
export const HOP = 256;
const LOW_HZ = 200;
const HIGH_HZ = 4000;
/** Onset threshold: local median over ±this many frames (~±90 ms)… */
const MEDIAN_RADIUS = 8;
/** …plus this fraction of the band's mean flux. */
const THRESHOLD_DELTA = 0.6;
/** Two onsets of one band are at least this far apart (frames, ~35 ms). */
const MIN_ONSET_GAP = 3;

export type Band = 'low' | 'mid' | 'high';
export const BANDS: readonly Band[] = ['low', 'mid', 'high'];

export interface Onset {
  /** ms from the start of the audio */
  t: number;
  /** 0..1, relative to the strongest onset of the band */
  s: number;
}

export interface AudioAnalysis {
  version: typeof ANALYSIS_VERSION;
  durationMs: number;
  /** ms between two frames */
  frameMs: number;
  /** RMS per frame (0..1) */
  rms: number[];
  onsets: Record<Band, Onset[]>;
  /** Band energy in dB per block of ENERGY_BLOCK frames (block i starts at i × blockMs). */
  energy: Record<Band, number[]>;
  blockMs: number;
}

/** Mixes the channels down and resamples (linear, with a box pre-filter when decimating). */
export function downmixResample(
  channels: readonly Float32Array[],
  srcRate: number,
  dstRate = ANALYSIS_RATE,
): Float32Array {
  const n = channels[0]?.length ?? 0;
  const mono = new Float32Array(n);
  for (const ch of channels) for (let i = 0; i < n; i++) mono[i]! += ch[i]! / channels.length;
  if (srcRate === dstRate) return mono;
  const ratio = srcRate / dstRate;
  const outLen = Math.floor(n / ratio);
  const out = new Float32Array(outLen);
  const box = Math.max(1, Math.floor(ratio));
  for (let i = 0; i < outLen; i++) {
    const pos = i * ratio;
    const i0 = Math.floor(pos);
    if (box > 1) {
      let sum = 0;
      for (let k = 0; k < box && i0 + k < n; k++) sum += mono[i0 + k]!;
      out[i] = sum / box;
    } else {
      const frac = pos - i0;
      out[i] = mono[i0]! * (1 - frac) + (mono[Math.min(n - 1, i0 + 1)] ?? 0) * frac;
    }
  }
  return out;
}

/** In-place radix-2 complex FFT. */
export function fft(re: Float64Array, im: Float64Array, cos: Float64Array, sin: Float64Array) {
  const n = re.length;
  for (let i = 1, j = 0; i < n; i++) {
    let bit = n >> 1;
    for (; j & bit; bit >>= 1) j ^= bit;
    j ^= bit;
    if (i < j) {
      [re[i], re[j]] = [re[j]!, re[i]!];
      [im[i], im[j]] = [im[j]!, im[i]!];
    }
  }
  for (let len = 2; len <= n; len <<= 1) {
    const step = n / len;
    for (let i = 0; i < n; i += len) {
      for (let k = 0; k < len / 2; k++) {
        const wr = cos[k * step]!;
        const wi = -sin[k * step]!;
        const a = i + k;
        const b = a + len / 2;
        const xr = re[b]! * wr - im[b]! * wi;
        const xi = re[b]! * wi + im[b]! * wr;
        re[b] = re[a]! - xr;
        im[b] = im[a]! - xi;
        re[a]! += xr;
        im[a]! += xi;
      }
    }
  }
}

function median(values: Float64Array, from: number, to: number, scratch: number[]): number {
  scratch.length = 0;
  for (let i = from; i < to; i++) scratch.push(values[i]!);
  scratch.sort((a, b) => a - b);
  return scratch[scratch.length >> 1] ?? 0;
}

/** Peak picking on a flux curve with an adaptive (local median + delta) threshold. */
export function pickOnsets(flux: Float64Array, frameMs: number, offsetMs: number): Onset[] {
  const n = flux.length;
  let mean = 0;
  for (let i = 0; i < n; i++) mean += flux[i]!;
  mean /= Math.max(1, n);
  const scratch: number[] = [];
  const found: { i: number; v: number }[] = [];
  let last = -Infinity;
  for (let i = 1; i < n - 1; i++) {
    const v = flux[i]!;
    if (v <= flux[i - 1]! || v < flux[i + 1]!) continue;
    const thr =
      median(flux, Math.max(0, i - MEDIAN_RADIUS), Math.min(n, i + MEDIAN_RADIUS + 1), scratch) +
      THRESHOLD_DELTA * mean;
    if (v <= thr || mean === 0) continue;
    if (i - last < MIN_ONSET_GAP) {
      // Keep the stronger of two close peaks.
      const prev = found[found.length - 1]!;
      if (v > prev.v) {
        prev.i = i;
        prev.v = v;
        last = i;
      }
      continue;
    }
    found.push({ i, v: v - thr });
    last = i;
  }
  const max = found.reduce((m, o) => Math.max(m, o.v), 0) || 1;
  return found.map((o) => ({
    t: Math.round((o.i * frameMs + offsetMs) * 10) / 10,
    s: Math.round((o.v / max) * 1000) / 1000,
  }));
}

/** Full analysis of a mono signal at `rate` Hz (use ANALYSIS_RATE). */
export function analyzeAudio(
  mono: Float32Array,
  rate = ANALYSIS_RATE,
  onProgress?: (fraction: number) => void,
): AudioAnalysis {
  const frames = Math.max(0, Math.floor((mono.length - FFT_SIZE) / HOP) + 1);
  const frameMs = (HOP / rate) * 1000;
  const half = FFT_SIZE / 2;
  const cos = new Float64Array(half);
  const sin = new Float64Array(half);
  for (let k = 0; k < half; k++) {
    cos[k] = Math.cos((2 * Math.PI * k) / FFT_SIZE);
    sin[k] = Math.sin((2 * Math.PI * k) / FFT_SIZE);
  }
  const win = new Float64Array(FFT_SIZE);
  for (let i = 0; i < FFT_SIZE; i++) win[i] = 0.5 - 0.5 * Math.cos((2 * Math.PI * i) / FFT_SIZE);
  const binHz = rate / FFT_SIZE;
  const lowEnd = Math.ceil(LOW_HZ / binHz);
  const highStart = Math.floor(HIGH_HZ / binHz);

  const re = new Float64Array(FFT_SIZE);
  const im = new Float64Array(FFT_SIZE);
  let prev = new Float64Array(half);
  let cur = new Float64Array(half);
  const flux: Record<Band, Float64Array> = {
    low: new Float64Array(frames),
    mid: new Float64Array(frames),
    high: new Float64Array(frames),
  };
  const rms: number[] = new Array<number>(frames);
  const blocks = Math.ceil(frames / ENERGY_BLOCK);
  const power: Record<Band, Float64Array> = {
    low: new Float64Array(blocks),
    mid: new Float64Array(blocks),
    high: new Float64Array(blocks),
  };
  const progressEvery = Math.max(1, Math.floor(frames / 20));

  for (let f = 0; f < frames; f++) {
    const start = f * HOP;
    let energy = 0;
    for (let i = 0; i < FFT_SIZE; i++) {
      const x = mono[start + i]!;
      re[i] = x * win[i]!;
      im[i] = 0;
      if (i < HOP) energy += x * x;
    }
    rms[f] = Math.round(Math.sqrt(energy / HOP) * 10000) / 10000;
    fft(re, im, cos, sin);
    let lo = 0;
    let mid = 0;
    let hi = 0;
    for (let k = 1; k < half; k++) {
      // Log-compressed magnitude: flux follows loudness changes, not absolute level.
      const p2 = re[k]! * re[k]! + im[k]! * im[k]!;
      const b = (f / ENERGY_BLOCK) | 0;
      if (k < lowEnd) power.low[b]! += p2;
      else if (k >= highStart) power.high[b]! += p2;
      else power.mid[b]! += p2;
      const m = Math.log1p(1000 * Math.sqrt(p2));
      cur[k] = m;
      const d = f > 0 ? m - prev[k]! : 0;
      if (d <= 0) continue;
      if (k < lowEnd) lo += d;
      else if (k >= highStart) hi += d;
      else mid += d;
    }
    flux.low[f] = lo;
    flux.mid[f] = mid;
    flux.high[f] = hi;
    [prev, cur] = [cur, prev];
    if (onProgress && f % progressEvery === 0) onProgress(f / frames);
  }

  // A frame's flux describes the change around the middle of its window.
  const offsetMs = (half / rate) * 1000;
  const onsets = {
    low: pickOnsets(flux.low, frameMs, offsetMs),
    mid: pickOnsets(flux.mid, frameMs, offsetMs),
    high: pickOnsets(flux.high, frameMs, offsetMs),
  };
  const toDb = (p: Float64Array): number[] =>
    Array.from(p, (v, b) => {
      const n = Math.min(ENERGY_BLOCK, frames - b * ENERGY_BLOCK);
      return Math.round(10 * Math.log10(v / Math.max(1, n) + 1e-10) * 10) / 10;
    });
  onProgress?.(1);
  return {
    version: ANALYSIS_VERSION,
    durationMs: (mono.length / rate) * 1000,
    frameMs,
    rms,
    onsets,
    energy: { low: toDb(power.low), mid: toDb(power.mid), high: toDb(power.high) },
    blockMs: frameMs * ENERGY_BLOCK,
  };
}

/** Onsets of `band` with t in [from, to). Onsets are time-sorted. */
export function onsetsIn(a: AudioAnalysis, band: Band, from: number, to: number): Onset[] {
  const list = a.onsets[band];
  let lo = 0;
  let hi = list.length;
  while (lo < hi) {
    const m = (lo + hi) >> 1;
    if (list[m]!.t < from) lo = m + 1;
    else hi = m;
  }
  const out: Onset[] = [];
  for (let i = lo; i < list.length && list[i]!.t < to; i++) out.push(list[i]!);
  return out;
}

/** Cheap structural check of a cached analysis. */
export function isAnalysis(x: unknown): x is AudioAnalysis {
  const a = x as Partial<AudioAnalysis> | null;
  return (
    !!a &&
    a.version === ANALYSIS_VERSION &&
    Array.isArray(a.rms) &&
    !!a.onsets &&
    BANDS.every((b) => Array.isArray(a.onsets![b])) &&
    typeof a.blockMs === 'number' &&
    !!a.energy &&
    BANDS.every((b) => Array.isArray(a.energy![b]))
  );
}

/**
 * Spectral novelty at `t` (spec §9.2): distance (dB) between the mean band energies of
 * [t − window, t) and [t, t + window). 0 when either side falls outside the audio.
 */
export function noveltyAt(a: AudioAnalysis, t: number, windowMs: number): number {
  const n = a.energy.low.length;
  const at = (ms: number) => Math.round(ms / a.blockMs);
  const lo = at(t - windowMs);
  const mid = at(t);
  const hi = at(t + windowMs);
  if (lo < 0 || hi > n || mid - lo < 1 || hi - mid < 1) return 0;
  let d2 = 0;
  for (const b of BANDS) {
    const e = a.energy[b];
    let left = 0;
    let right = 0;
    for (let i = lo; i < mid; i++) left += e[i]!;
    for (let i = mid; i < hi; i++) right += e[i]!;
    const diff = left / (mid - lo) - right / (hi - mid);
    d2 += diff * diff;
  }
  return Math.sqrt(d2);
}
