/**
 * A procedural club beat for the tutorial exercises (M11): four-on-the-floor kick, clap on
 * 2 and 4, off-beat hats and a bass line. Synthesised here, no recorded audio. Time 0 is the
 * first kick; everything is deterministic.
 */
import { createRng } from '../util/rng';

export interface BeatLoopOptions {
  bpm: number;
  bars: number;
  /** Quieter, sparser accompaniment (lessons where the clicks matter more). */
  sparse?: boolean;
}

/** Bass roots per bar (Hz): A, F, C, G. */
const ROOTS = [55, 43.65, 65.41, 49];

export function beatLoopLength(rate: number, o: BeatLoopOptions): number {
  const beatS = 60 / o.bpm;
  // One beat of tail so the last hits ring out.
  return Math.round((o.bars * 4 + 1) * beatS * rate);
}

export function synthBeatLoop(rate: number, o: BeatLoopOptions): Float32Array<ArrayBuffer> {
  const out = new Float32Array(beatLoopLength(rate, o));
  const beatS = 60 / o.bpm;
  const rng = createRng(7);
  const noise = new Float32Array(Math.round(rate * 0.3));
  for (let i = 0; i < noise.length; i++) noise[i] = rng() * 2 - 1;

  const add = (start: number, gen: (t: number, i: number) => number, lengthS: number) => {
    const s0 = Math.round(start * rate);
    const n = Math.min(out.length - s0, Math.round(lengthS * rate));
    for (let i = 0; i < n; i++) out[s0 + i]! += gen(i / rate, i);
  };

  const kick = (at: number) => {
    let phase = 0;
    add(
      at,
      (t) => {
        const f = 45 + 95 * Math.exp(-t * 30);
        phase += (2 * Math.PI * f) / rate;
        return Math.sin(phase) * Math.exp(-t * 9) * 0.9;
      },
      0.35,
    );
  };
  const clap = (at: number) => {
    let lp = 0;
    add(
      at,
      (t, i) => {
        // Noise burst (three quick hits, like hands) through a soft band filter.
        const x = noise[i % noise.length]!;
        lp += (x - lp) * 0.35;
        const bursts = t < 0.03 ? Math.exp(-((t * 1000) % 10) * 0.35) : 1;
        return (x - lp) * Math.exp(-t * 22) * bursts * 0.5;
      },
      0.22,
    );
  };
  const hat = (at: number, open: boolean) => {
    let prev = 0;
    add(
      at,
      (t, i) => {
        const x = noise[(i * 7) % noise.length]!;
        const hp = x - prev;
        prev = x;
        return hp * Math.exp(-t * (open ? 18 : 60)) * 0.18;
      },
      open ? 0.25 : 0.06,
    );
  };
  const bass = (at: number, freq: number, lengthS: number) => {
    let phase = 0;
    let lp = 0;
    add(
      at,
      (t) => {
        phase = (phase + freq / rate) % 1;
        const saw = phase * 2 - 1;
        lp += (saw - lp) * 0.06;
        const env = Math.min(1, t / 0.005) * Math.exp(-t * 5);
        return lp * env * 0.55;
      },
      lengthS,
    );
  };

  for (let bar = 0; bar < o.bars; bar++) {
    const root = ROOTS[bar % ROOTS.length]!;
    for (let beat = 0; beat < 4; beat++) {
      const t = (bar * 4 + beat) * beatS;
      kick(t);
      if (beat === 1 || beat === 3) clap(t);
      if (!o.sparse) {
        hat(t + beatS / 2, beat === 3);
        bass(t + beatS / 2, root, beatS * 0.45);
      }
    }
  }

  let max = 0;
  for (const v of out) max = Math.max(max, Math.abs(v));
  if (max > 0) for (let i = 0; i < out.length; i++) out[i] = (out[i]! / max) * 0.7;
  return out;
}
