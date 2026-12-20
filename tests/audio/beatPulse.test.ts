import { describe, expect, it } from 'vitest';
import { BeatPulse } from '../../src/core/audio/beatPulse';

const DT = 1 / 60;
/** Kicks every `beatS` over a steady bass, `seconds` long, at a given volume. */
function play(p: BeatPulse, seconds: number, beatS: number, bass: number, volume: number) {
  let maxThump = 0;
  let minThump = 1;
  for (let t = 0; t < seconds; t += DT) {
    const kick = Math.exp(-(t % beatS) * 14);
    p.update(DT, volume * (bass + (1 - bass) * kick));
    if (t > 1) {
      maxThump = Math.max(maxThump, p.thump);
      minThump = Math.min(minThump, p.thump);
    }
  }
  return { maxThump, minThump };
}

describe('beat pulse', () => {
  it('counts the beats of loud, compressed and quiet music alike', () => {
    for (const [bass, volume] of [
      [0.1, 1],
      [0.6, 1],
      [0.6, 0.02],
    ] as const) {
      const p = new BeatPulse();
      const { maxThump, minThump } = play(p, 10, 0.5, bass, volume);
      expect(p.beat).toBeGreaterThanOrEqual(18);
      expect(p.beat).toBeLessThanOrEqual(21);
      // The speakers really move.
      expect(maxThump - minThump).toBeGreaterThan(0.4);
    }
  });

  it('stays still in silence and on a steady sound', () => {
    const silent = new BeatPulse();
    for (let i = 0; i < 300; i++) silent.update(DT, 0);
    expect(silent.beat).toBe(0);
    expect(silent.thump).toBe(0);
    const drone = new BeatPulse();
    for (let i = 0; i < 1200; i++) drone.update(DT, 0.3);
    expect(drone.beat).toBeLessThanOrEqual(1);
    expect(drone.thump).toBeLessThan(0.01);
  });
});
