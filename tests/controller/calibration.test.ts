import { describe, expect, it } from 'vitest';
import {
  analyzeTaps,
  checkFaderEnds,
  DEFAULT_CALIBRATION,
  detectStrokes,
  median,
  movementDirection,
  normalizeCalibration,
  scratchThreshold,
  stillDeadzone,
  type TimedValue,
} from '../../src/core/controller/calibration';

/** Samples every 8 ms (one report) from a velocity function. */
const sampled = (ms: number, f: (t: number) => number): TimedValue[] =>
  Array.from({ length: Math.floor(ms / 8) }, (_, i) => ({ t: i * 8, v: f(i * 8) }));

describe('calibration analysis', () => {
  it('median', () => {
    expect(median([3, 1, 2])).toBe(2);
    expect(median([4, 1, 2, 3])).toBe(2.5);
    expect(median([])).toBeNaN();
  });

  it('dead zone ignores one-report spikes but follows steady noise', () => {
    const quiet: TimedValue[] = [
      { t: 0, v: 0 },
      { t: 500, v: 0.94 }, // isolated spike (as seen on the real dongle)
      { t: 508, v: 0 },
      { t: 1200, v: -0.9 },
      { t: 1208, v: 0 },
    ];
    expect(stillDeadzone(quiet, 2000)).toBe(0.01);
    const noisy = sampled(2000, (t) => (Math.floor(t / 8) % 2 ? 0.02 : -0.02));
    const dz = stillDeadzone(noisy, 2000);
    expect(dz).toBeGreaterThan(0.02);
    expect(dz).toBeLessThan(0.05);
    expect(stillDeadzone([], 2000)).toBe(0.01);
  });

  it('detects strokes, drops spikes, splits on sign change', () => {
    const s: TimedValue[] = [
      ...sampled(200, (t) => (t < 100 ? 0.5 : -0.4)).map((x) => ({ ...x, t: x.t + 100 })),
      { t: 400, v: 0 },
      { t: 500, v: 0.9 }, // spike
      { t: 508, v: 0 },
    ];
    const strokes = detectStrokes(s, 0.05);
    expect(strokes.map((k) => k.sign)).toEqual([1, -1]);
    expect(strokes[0]!.peak).toBe(0.5);
    expect(strokes[1]!.peak).toBe(0.4);
  });

  it('scratch threshold is a third of the typical peak, at least twice the dead zone', () => {
    const strokes = [0.6, 0.45, 0.5, 0.55].map((peak, i) => ({
      start: i * 100,
      end: i * 100 + 50,
      peak,
      sign: 1 as const,
    }));
    expect(scratchThreshold(strokes, 0.03)).toBeCloseTo(0.525 / 3);
    expect(scratchThreshold(strokes, 0.2)).toBe(0.4);
    expect(scratchThreshold([], 0.03)).toBe(DEFAULT_CALIBRATION.scratchThreshold);
  });

  it('direction needs a clear majority', () => {
    const up = sampled(1000, (t) => (t % 250 < 120 ? 0.5 : 0));
    expect(movementDirection(up, 0.05)).toBe(1);
    expect(
      movementDirection(
        up.map((x) => ({ ...x, v: -x.v })),
        0.05,
      ),
    ).toBe(-1);
    const both = sampled(1000, (t) => (t % 250 < 120 ? 0.5 : -0.5));
    expect(movementDirection(both, 0.05)).toBe(0);
  });

  it('fader ends: span and centre checks, reversed axes allowed', () => {
    expect(checkFaderEnds({ min: 0, center: 515, max: 1023 })).toBeNull();
    expect(checkFaderEnds({ min: 1023, center: 515, max: 0 })).toBeNull();
    expect(checkFaderEnds({ min: 500, center: 510, max: 520 })).toMatch(/quasi lo stesso/);
    expect(checkFaderEnds({ min: 0, center: 1000, max: 1023 })).toMatch(/centro/);
  });

  it('taps: nearest beat, outliers and double taps ignored, median error', () => {
    const beats = [600, 1200, 1800, 2400, 3000];
    const taps = [640, 1230, 1235, 1850, 2100, 3040];
    const r = analyzeTaps(taps, beats)!;
    // 2100 is 300 ms from 1800/2400: ignored; 1235 is a second tap on 1200.
    expect(r.errors).toEqual([40, 30, 50, 40]);
    expect(r.median).toBe(40);
    expect(r.spread).toBe(5);
    expect(analyzeTaps([], beats)).toBeNull();
  });

  it('normalizes stored calibration', () => {
    expect(normalizeCalibration(undefined)).toEqual(DEFAULT_CALIBRATION);
    const c = normalizeCalibration({ platterDeadzone: 5, lefty: true, platterInvert: 'x' });
    expect(c.platterDeadzone).toBe(0.4);
    expect(c.lefty).toBe(true);
    expect(c.platterInvert).toBe(false);
  });
});
