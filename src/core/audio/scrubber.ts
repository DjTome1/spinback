/**
 * Scratch scrubber DSP (spec §8.4): plays a fragment at a rate that follows the platter,
 * forwards or backwards, like a record under the hand. Pure (no Web Audio): the
 * AudioWorklet (`audio/scratchWorklet.ts`) wraps it, tests drive it directly.
 *
 * - The rate is smoothed (~6 ms) so steps in the platter velocity do not click.
 * - Cubic (Catmull-Rom) interpolation; short fades at the fragment ends.
 * - Loudness follows the speed: a still record is silent (no DC from a held sample).
 * - After 250 ms without movement the play head silently goes back to the cue point,
 *   so the next push starts the sound again (like re-cueing by hand).
 * - A DC blocker removes the offset of slow, low-pitched movements.
 */

export type ScrubberMessage =
  | {
      type: 'fragment';
      id: string;
      left: Float32Array;
      right: Float32Array;
      /** Sample where the sound starts (the cue); earlier samples allow pulling back. */
      cue: number;
    }
  | { type: 'select'; id: string | null }
  /** Target playback rate: 1 = normal speed forwards, negative = backwards. */
  | { type: 'rate'; rate: number }
  | { type: 'clear' };

/**
 * Everything lives inside this function, with no outside reference, because the worklet
 * gets its source text (`defineScrubber.toString()`): see `audio/scratch.ts`.
 */
export function defineScrubber() {
  interface Fragment {
    left: Float32Array;
    right: Float32Array;
    cue: number;
  }

  const RATE_SMOOTH_S = 0.006;
  const AMP_SMOOTH_S = 0.003;
  const EDGE_FADE_S = 0.003;
  const RECUE_IDLE_S = 0.25;
  /** Below this speed (fraction of normal) the sound fades out. */
  const AUDIBLE_SPEED = 0.15;
  const MAX_RATE = 8;

  function catmullRom(d: Float32Array, pos: number): number {
    const i = Math.floor(pos);
    const t = pos - i;
    const p0 = d[i - 1] ?? 0;
    const p1 = d[i] ?? 0;
    const p2 = d[i + 1] ?? 0;
    const p3 = d[i + 2] ?? 0;
    return (
      p1 + 0.5 * t * (p2 - p0 + t * (2 * p0 - 5 * p1 + 4 * p2 - p3 + t * (3 * (p1 - p2) + p3 - p0)))
    );
  }

  class ScrubberCore {
    private readonly fragments = new Map<string, Fragment>();
    private cur: Fragment | null = null;
    private pos = 0;
    private rate = 0;
    private target = 0;
    private amp = 0;
    private idle = 0;
    private dcxL = 0;
    private dcyL = 0;
    private dcxR = 0;
    private dcyR = 0;
    private readonly kRate: number;
    private readonly kAmp: number;
    private readonly edge: number;
    private readonly recue: number;

    constructor(readonly sampleRate: number) {
      this.kRate = 1 - Math.exp(-1 / (sampleRate * RATE_SMOOTH_S));
      this.kAmp = 1 - Math.exp(-1 / (sampleRate * AMP_SMOOTH_S));
      this.edge = Math.max(1, sampleRate * EDGE_FADE_S);
      this.recue = sampleRate * RECUE_IDLE_S;
    }

    message(m: ScrubberMessage): void {
      switch (m.type) {
        case 'fragment':
          this.fragments.set(m.id, { left: m.left, right: m.right, cue: m.cue });
          break;
        case 'select': {
          const f = m.id === null ? null : (this.fragments.get(m.id) ?? null);
          if (f !== this.cur) {
            this.cur = f;
            this.pos = f?.cue ?? 0;
            this.amp = 0;
          }
          break;
        }
        case 'rate':
          this.target = Math.max(-MAX_RATE, Math.min(MAX_RATE, m.rate || 0));
          break;
        case 'clear':
          this.fragments.clear();
          this.cur = null;
          break;
      }
    }

    /** Current play head (samples into the fragment); for tests. */
    get position(): number {
      return this.pos;
    }

    render(outL: Float32Array, outR: Float32Array): void {
      const f = this.cur;
      for (let i = 0; i < outL.length; i++) {
        this.rate += (this.target - this.rate) * this.kRate;
        let l = 0;
        let r = 0;
        if (f) {
          const len = f.left.length;
          const next = Math.max(1, Math.min(len - 3, this.pos + this.rate));
          const speed = Math.abs(next - this.pos);
          this.pos = next;
          if (speed < 1e-3) {
            if (++this.idle >= this.recue && this.amp < 1e-4) {
              this.pos = f.cue;
              this.idle = 0;
            }
          } else this.idle = 0;
          this.amp += (Math.min(1, speed / AUDIBLE_SPEED) - this.amp) * this.kAmp;
          const fade = Math.min(1, (this.pos - 1) / this.edge, (len - 3 - this.pos) / this.edge);
          const g = this.amp * Math.max(0, fade);
          l = catmullRom(f.left, this.pos) * g;
          r = catmullRom(f.right, this.pos) * g;
        }
        // DC blocker (~10 Hz high-pass).
        this.dcyL = l - this.dcxL + 0.9985 * this.dcyL;
        this.dcxL = l;
        this.dcyR = r - this.dcxR + 0.9985 * this.dcyR;
        this.dcxR = r;
        outL[i] = this.dcyL;
        outR[i] = this.dcyR;
      }
    }
  }

  return ScrubberCore;
}

export const ScrubberCore = defineScrubber();
export type ScrubberCore = InstanceType<typeof ScrubberCore>;
