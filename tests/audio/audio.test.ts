import { describe, expect, it } from 'vitest';
import {
  analyzeAudio,
  ANALYSIS_RATE,
  downmixResample,
  isAnalysis,
  onsetsIn,
} from '../../src/core/audio/analysis';
import { ScrubberCore } from '../../src/core/audio/scrubber';
import {
  BUILTIN_SAMPLES,
  comboBreakSample,
  levelUpSample,
  synthSample,
} from '../../src/core/audio/synth';
import { createRng } from '../../src/core/util/rng';

const RATE = ANALYSIS_RATE;

/** Silence with short bursts: a sine at `freq` (or noise if freq = 0) at the given times. */
function bursts(seconds: number, times: number[], freq: number, seed = 1): Float32Array {
  const x = new Float32Array(Math.round(seconds * RATE));
  const rng = createRng(seed);
  for (const t of times) {
    const start = Math.round((t / 1000) * RATE);
    for (let i = 0; i < RATE * 0.06 && start + i < x.length; i++) {
      // 4 ms attack: no broadband click, so each burst stays in its band.
      const env = Math.min(1, i / (RATE * 0.004)) * Math.exp(-i / (RATE * 0.012));
      const s = freq > 0 ? Math.sin((2 * Math.PI * freq * i) / RATE) : rng() * 2 - 1;
      x[start + i]! += 0.8 * env * s;
    }
  }
  return x;
}

const nearest = (list: { t: number }[], t: number) =>
  Math.min(...list.map((o) => Math.abs(o.t - t)));

describe('audio analysis', () => {
  it('downmixes and resamples', () => {
    const l = new Float32Array(44100).fill(1);
    const r = new Float32Array(44100).fill(0);
    const out = downmixResample([l, r], 44100);
    expect(out.length).toBe(22050);
    expect(out[100]).toBeCloseTo(0.5);
  });

  it('finds onsets in the right band, at the right time', () => {
    const times = [500, 1000, 1500, 2000, 2500];
    const low = analyzeAudio(bursts(3, times, 80));
    const high = analyzeAudio(
      bursts(
        3,
        times.map((t) => t + 250),
        6000,
      ),
    );
    for (const t of times) expect(nearest(low.onsets.low, t)).toBeLessThan(30);
    for (const t of times) expect(nearest(high.onsets.high, t + 250)).toBeLessThan(30);
    // Strengths are normalised per band, so a band with only spectral leakage still shows
    // (weak, in absolute terms) onsets: no cross-band assertion here.
    expect(isAnalysis(JSON.parse(JSON.stringify(low)))).toBe(true);
    expect(onsetsIn(low, 'low', 900, 1600).length).toBeGreaterThanOrEqual(2);
  });

  it('stores band energies: loud where the bursts are, in their band', () => {
    const a = analyzeAudio(bursts(2, [1000], 80));
    const block = (ms: number) => Math.floor(ms / a.blockMs);
    expect(a.energy.low.length).toBe(a.energy.high.length);
    expect(a.energy.low.length).toBeGreaterThan(30);
    expect(a.energy.low[block(1010)]!).toBeGreaterThan(a.energy.low[block(400)]! + 40);
    expect(a.energy.low[block(1010)]!).toBeGreaterThan(a.energy.high[block(1010)]! + 20);
  });

  it('reports RMS and progress', () => {
    const seen: number[] = [];
    const a = analyzeAudio(bursts(1, [200], 440), RATE, (f) => seen.push(f));
    expect(a.rms.length).toBeGreaterThan(50);
    expect(Math.max(...a.rms)).toBeGreaterThan(0.05);
    expect(seen[seen.length - 1]).toBe(1);
    expect(a.durationMs).toBeCloseTo(1000, 0);
  });
});

describe('built-in samples', () => {
  it('are short, finite and normalised', () => {
    for (const name of BUILTIN_SAMPLES) {
      const x = synthSample(name, 48000);
      expect(x.length).toBeGreaterThan(48000 * 0.3);
      expect(x.length).toBeLessThan(48000);
      let peak = 0;
      for (const v of x) {
        expect(Number.isFinite(v)).toBe(true);
        peak = Math.max(peak, Math.abs(v));
      }
      expect(peak).toBeCloseTo(0.8, 2);
    }
  });
});

describe('scratch scrubber', () => {
  const SR = 48000;
  const ramp = () => {
    const left = new Float32Array(SR);
    for (let i = 0; i < SR; i++) left[i] = Math.sin((2 * Math.PI * 440 * i) / SR);
    return left;
  };
  const render = (core: InstanceType<typeof ScrubberCore>, n: number) => {
    const l = new Float32Array(n);
    const r = new Float32Array(n);
    core.render(l, r);
    return l;
  };
  const rms = (x: Float32Array) => Math.sqrt(x.reduce((s, v) => s + v * v, 0) / x.length);

  it('is silent with a still record and plays when moved, both ways', () => {
    const core = new ScrubberCore(SR);
    const left = ramp();
    core.message({ type: 'fragment', id: 'a', left, right: left, cue: 1000 });
    core.message({ type: 'select', id: 'a' });
    expect(rms(render(core, 4800))).toBeLessThan(1e-3);
    core.message({ type: 'rate', rate: 1 });
    render(core, 2000); // settle
    expect(rms(render(core, 4800))).toBeGreaterThan(0.5);
    const forward = core.position;
    core.message({ type: 'rate', rate: -1 });
    render(core, 4800);
    expect(core.position).toBeLessThan(forward);
    expect(core.position).toBeGreaterThanOrEqual(1);
  });

  it('stops at the fragment ends and re-cues after a pause, silently', () => {
    const core = new ScrubberCore(SR);
    const left = ramp();
    core.message({ type: 'fragment', id: 'a', left, right: left, cue: 1000 });
    core.message({ type: 'select', id: 'a' });
    core.message({ type: 'rate', rate: 8 });
    render(core, SR / 4);
    expect(core.position).toBeLessThanOrEqual(left.length - 3);
    core.message({ type: 'rate', rate: 0 });
    const out = render(core, SR / 2);
    expect(core.position).toBe(1000);
    for (const v of out.subarray(SR / 4)) expect(Math.abs(v)).toBeLessThan(0.02);
  });

  it('nothing selected = silence; unknown fragment = nothing selected', () => {
    const core = new ScrubberCore(SR);
    core.message({ type: 'rate', rate: 2 });
    core.message({ type: 'select', id: 'missing' });
    expect(rms(render(core, 1000))).toBe(0);
  });
});

describe('feedback cues', () => {
  it('makes a short, bounded combo-break sound', () => {
    const x = comboBreakSample(48000);
    expect(x.length).toBe(Math.round(48000 * 0.24));
    const peak = x.reduce((m, v) => Math.max(m, Math.abs(v)), 0);
    expect(peak).toBeCloseTo(0.5, 5);
    expect(x.every(Number.isFinite)).toBe(true);
  });

  it('makes a bounded fanfare that ends in silence', () => {
    const x = levelUpSample(48000);
    const peak = x.reduce((m, v) => Math.max(m, Math.abs(v)), 0);
    expect(peak).toBeCloseTo(0.5, 5);
    expect(x.every(Number.isFinite)).toBe(true);
    expect(Math.abs(x[x.length - 1]!)).toBeLessThan(0.001);
  });
});
