import { describe, expect, it } from 'vitest';
import { ScratchSegmentBonus } from '../../src/core/game/bonus';
import {
  beatLines,
  comboMilestone,
  lookaheadMs,
  multiplierProgress,
} from '../../src/core/game/highwayMath';
import { DEFAULT_HUD, normalizeHud } from '../../src/core/game/hudSettings';
import type { TimingEntry } from '../../src/core/chart/types';

const red = (time: number, beatLength: number, meter = 4): TimingEntry => ({
  time,
  beatLength,
  meter,
  kiai: false,
});

describe('highway math', () => {
  it('keeps the old feel of the scroll speed', () => {
    expect(lookaheadMs(1000)).toBeCloseTo(950);
    expect(lookaheadMs(2000)).toBeCloseTo(475);
    expect(lookaheadMs(0)).toBeGreaterThan(0);
  });

  it('draws beat and bar lines per red line', () => {
    const lines = beatLines([red(1000, 500), red(3100, 250, 3)], 0, 3900);
    // First section extended backwards (bars counted from its red line at 1000 ms).
    expect(lines.slice(0, 3)).toEqual([
      { time: 0, bar: false },
      { time: 500, bar: false },
      { time: 1000, bar: true },
    ]);
    expect(lines.filter((l) => l.time < 3100).map((l) => l.time)).toEqual([
      0, 500, 1000, 1500, 2000, 2500, 3000,
    ]);
    const second = lines.filter((l) => l.time >= 3100);
    expect(second.map((l) => l.time)).toEqual([3100, 3350, 3600, 3850]);
    expect(second.map((l) => l.bar)).toEqual([true, false, false, true]);
  });

  it('skips gimmick sections and empty ranges', () => {
    expect(beatLines([red(0, 1e-100)], 0, 10_000)).toEqual([]);
    expect(beatLines([], 0, 1000)).toEqual([]);
    expect(beatLines([red(0, 500)], 1000, 900)).toEqual([]);
    expect(beatLines([red(0, 100)], 0, 1e9).length).toBeLessThanOrEqual(400);
  });

  it('reports multiplier progress and combo milestones', () => {
    expect(multiplierProgress(0)).toEqual({ step: 1, fill: 0 });
    expect(multiplierProgress(15)).toEqual({ step: 2, fill: 0.5 });
    expect(multiplierProgress(99)).toEqual({ step: 4, fill: 1 });
    expect(comboMilestone(49, 50)).toBe(50);
    expect(comboMilestone(50, 51)).toBeNull();
    expect(comboMilestone(1499, 1500)).toBe(1500);
    expect(comboMilestone(0, 0)).toBeNull();
  });
});

describe('scratch segment bonus', () => {
  const hit = (note: number) =>
    ({ kind: 'hit', note, lane: 0, grade: 'great', offset: 0, time: note, scratch: true }) as const;
  it('rewards a segment with every stroke hit, only once', () => {
    const b = new ScratchSegmentBonus(['a', 'a', 'b']);
    expect(b.onEvent(hit(0))).toBeNull();
    expect(b.onEvent(hit(1))).toMatchObject({ kind: 'bonus', points: 200, source: 'scratch' });
    expect(b.onEvent({ kind: 'miss', note: 2, lane: 0, time: 5, hold: false, scratch: true })).toBe(
      null,
    );
    expect(b.perfectSegments).toBe(1);
  });
  it('ignores notes that are not scratches', () => {
    const b = new ScratchSegmentBonus(['a']);
    expect(b.onEvent({ ...hit(0), scratch: undefined })).toBeNull();
    expect(b.perfectSegments).toBe(0);
  });
});

describe('hud settings', () => {
  it('falls back to the defaults field by field', () => {
    expect(normalizeHud(undefined)).toEqual(DEFAULT_HUD);
    const h = normalizeHud({
      scale: 9,
      side: 'left',
      show: { fps: true, score: 'x' },
      camera: 'x',
    });
    expect(h.scale).toBe(1.5);
    expect(h.side).toBe('left');
    expect(h.show.fps).toBe(true);
    expect(h.show.score).toBe(true);
    expect(h.camera).toBe('standard');
  });
});
