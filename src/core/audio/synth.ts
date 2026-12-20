/**
 * Built-in scratch samples, synthesised procedurally (spec §8.4): no audio taken from
 * records or games. Each is a short mono sound, normalised to a 0.8 peak.
 */
import { tr } from '../i18n';
import { createRng } from '../util/rng';

export const BUILTIN_SAMPLES = ['ahh', 'stab', 'noise', 'whoop'] as const;
export type BuiltinSample = (typeof BUILTIN_SAMPLES)[number];

export const BUILTIN_LABEL: Record<BuiltinSample, string> = {
  ahh: tr('audio.ahhVocal'),
  stab: tr('audio.chord'),
  noise: tr('audio.filteredNoise'),
  whoop: tr('audio.risingWhistle'),
};

/** Two-pole resonator (band-pass) state for formant filtering. */
class Resonator {
  private y1 = 0;
  private y2 = 0;
  private readonly a1: number;
  private readonly a2: number;
  private readonly g: number;
  constructor(freq: number, bandwidth: number, rate: number) {
    const r = Math.exp((-Math.PI * bandwidth) / rate);
    this.a1 = 2 * r * Math.cos((2 * Math.PI * freq) / rate);
    this.a2 = -r * r;
    this.g = 1 - r;
  }
  step(x: number): number {
    const y = this.g * x + this.a1 * this.y1 + this.a2 * this.y2;
    this.y2 = this.y1;
    this.y1 = y;
    return y;
  }
}

const envelope = (t: number, attack: number, length: number) =>
  Math.min(1, t / attack) * Math.min(1, Math.max(0, (length - t) / (length * 0.35)));

function normalize(x: Float32Array, peak = 0.8): Float32Array {
  let max = 0;
  for (const v of x) max = Math.max(max, Math.abs(v));
  if (max > 0) for (let i = 0; i < x.length; i++) x[i] = (x[i]! / max) * peak;
  return x;
}

export function synthSample(name: BuiltinSample, rate: number): Float32Array {
  switch (name) {
    case 'ahh': {
      // Sawtooth voice at ~150 Hz with a little vibrato, through "a" formants.
      const len = 0.7;
      const out = new Float32Array(Math.round(rate * len));
      const formants = [
        new Resonator(730, 90, rate),
        new Resonator(1090, 110, rate),
        new Resonator(2440, 160, rate),
      ];
      const gains = [1, 0.5, 0.25];
      let phase = 0;
      for (let i = 0; i < out.length; i++) {
        const t = i / rate;
        phase += (150 * (1 + 0.012 * Math.sin(2 * Math.PI * 5.5 * t))) / rate;
        const saw = 2 * (phase - Math.floor(phase)) - 1;
        let y = 0;
        formants.forEach((f, k) => (y += f.step(saw) * gains[k]!));
        out[i] = y * envelope(t, 0.01, len);
      }
      return normalize(out);
    }
    case 'stab': {
      // Minor chord of detuned saws with a fast decay and a closing low-pass.
      const len = 0.5;
      const out = new Float32Array(Math.round(rate * len));
      const freqs = [220, 261.63, 329.63, 440].flatMap((f) => [f * 0.997, f * 1.003]);
      const phases = freqs.map(() => 0);
      let lp = 0;
      for (let i = 0; i < out.length; i++) {
        const t = i / rate;
        let y = 0;
        freqs.forEach((f, k) => {
          phases[k] = (phases[k]! + f / rate) % 1;
          y += 2 * phases[k]! - 1;
        });
        const cutoff = 400 + 5000 * Math.exp(-t * 9);
        lp += (1 - Math.exp((-2 * Math.PI * cutoff) / rate)) * (y - lp);
        out[i] = lp * Math.exp(-t * 5) * Math.min(1, t / 0.004);
      }
      return normalize(out);
    }
    case 'noise': {
      // Noise burst through a sweeping band-pass ("kshh").
      const len = 0.45;
      const out = new Float32Array(Math.round(rate * len));
      const rng = createRng(0x5c4a7c11);
      let y1 = 0;
      let y2 = 0;
      for (let i = 0; i < out.length; i++) {
        const t = i / rate;
        const f = 3000 - 2200 * (t / len);
        const r = Math.exp((-Math.PI * 600) / rate);
        const a1 = 2 * r * Math.cos((2 * Math.PI * f) / rate);
        const y = (1 - r) * (rng() * 2 - 1) + a1 * y1 - r * r * y2;
        y2 = y1;
        y1 = y;
        out[i] = y * envelope(t, 0.005, len);
      }
      return normalize(out);
    }
    case 'whoop': {
      // Sine sweeping up an octave with a soft second harmonic.
      const len = 0.55;
      const out = new Float32Array(Math.round(rate * len));
      let phase = 0;
      for (let i = 0; i < out.length; i++) {
        const t = i / rate;
        phase += (300 * Math.pow(2, t / len)) / rate;
        const p = 2 * Math.PI * phase;
        out[i] = (Math.sin(p) + 0.3 * Math.sin(2 * p)) * envelope(t, 0.01, len);
      }
      return normalize(out);
    }
  }
}

/**
 * Feedback cue for a broken combo (M10): a short "needle drag" — a falling, slightly noisy
 * buzz, quiet enough to sit under the song. Original, procedural.
 */
export function comboBreakSample(rate: number): Float32Array {
  const length = 0.24;
  const n = Math.round(rate * length);
  const out = new Float32Array(n);
  const rng = createRng(7);
  let phase = 0;
  let lp = 0;
  for (let i = 0; i < n; i++) {
    const t = i / rate;
    const f = 420 * Math.pow(0.18, t / length);
    phase += f / rate;
    const saw = 2 * (phase - Math.floor(phase)) - 1;
    lp += 0.25 * (rng() * 2 - 1 - lp);
    out[i] = (0.75 * saw + 0.5 * lp) * envelope(t, 0.004, length);
  }
  return normalize(out, 0.5);
}

/**
 * Fanfare of a new level: a rising arpeggio of plucked bells that ends on a ringing chord.
 * Original, procedural.
 */
export function levelUpSample(rate: number): Float32Array {
  const length = 1.7;
  const n = Math.round(rate * length);
  const out = new Float32Array(n);
  // Semitones above A4 and when each starts (s): five steps up, then the chord.
  const notes: [number, number][] = [
    [-5, 0],
    [-1, 0.09],
    [2, 0.18],
    [7, 0.27],
    [11, 0.4],
    [14, 0.4],
    [19, 0.4],
  ];
  for (const [semi, at] of notes) {
    const f = 440 * Math.pow(2, semi / 12);
    const decay = at >= 0.4 ? 0.42 : 0.16;
    for (let i = Math.round(at * rate); i < n; i++) {
      const t = i / rate - at;
      const w = 2 * Math.PI * f * t;
      const tone = Math.sin(w) + 0.4 * Math.sin(2 * w) + 0.18 * Math.sin(3 * w);
      // Fades to silence at the end of the sample.
      const tail = Math.min(1, (n - i) / (0.1 * rate));
      out[i]! += tone * Math.min(1, t / 0.004) * Math.exp(-t / decay) * tail;
    }
  }
  return normalize(out, 0.5);
}
