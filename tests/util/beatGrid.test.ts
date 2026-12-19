import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { parseOsu } from '../../src/core/osu/parser';
import { BeatGrid, MetricStrength } from '../../src/core/util/beatGrid';

const grid = new BeatGrid(
  parseOsu(readFileSync('tests/fixtures/osu/bpm-changes.osu', 'utf8')).timingPoints,
);

describe('BeatGrid', () => {
  // bpm-changes.osu: 0 ms 120 BPM 4/4 · 2000 ms 150 BPM 4/4 · 3600 ms 100 BPM 3/4
  it('builds sections from red lines only', () => {
    expect(grid.sections.map((s) => [s.time, s.beatLength, s.meter, s.firstMeasure])).toEqual([
      [0, 500, 4, 0],
      [2000, 400, 4, 1],
      [3600, 600, 3, 2],
    ]);
    expect(grid.bpmAt(1000)).toBe(120);
    expect(grid.bpmAt(2500)).toBe(150);
    expect(grid.bpmAt(5000)).toBe(100);
  });

  it('gives measure and beat positions', () => {
    expect(grid.position(1500)).toMatchObject({ measure: 0, beatInMeasure: 3 });
    expect(grid.position(2400)).toMatchObject({ measure: 1, beatInMeasure: 1 });
    expect(grid.position(3600)).toMatchObject({ measure: 2, beatInMeasure: 0 });
    expect(grid.position(5400)).toMatchObject({ measure: 3, beatInMeasure: 0 });
    expect(grid.position(2000).beat).toBe(4);
  });

  it('ranks metric strength', () => {
    expect(grid.metricStrength(0)).toBe(MetricStrength.Downbeat);
    expect(grid.metricStrength(500)).toBe(MetricStrength.Beat);
    expect(grid.metricStrength(250)).toBe(MetricStrength.Half);
    expect(grid.metricStrength(125)).toBe(MetricStrength.Quarter);
    expect(grid.metricStrength(500 / 3)).toBe(MetricStrength.Triplet);
    expect(grid.metricStrength(500 / 6)).toBe(MetricStrength.Triplet);
    expect(grid.metricStrength(60)).toBe(MetricStrength.Other);
    expect(grid.metricStrength(2000)).toBe(MetricStrength.Downbeat);
    expect(grid.metricStrength(3600 + 1800)).toBe(MetricStrength.Downbeat); // 3/4 measure
    expect(grid.metricStrength(3600 + 1200)).toBe(MetricStrength.Beat);
  });

  it('tolerates ±8 ms around grid lines', () => {
    expect(grid.metricStrength(507)).toBe(MetricStrength.Beat);
    expect(grid.metricStrength(493)).toBe(MetricStrength.Beat);
    expect(grid.metricStrength(1995)).toBe(MetricStrength.Downbeat); // section starts at 2000
    expect(grid.metricStrength(510)).not.toBe(MetricStrength.Beat);
  });

  it('snaps to a divisor and finds measure times', () => {
    expect(grid.snap(130, 4)).toBe(125);
    expect(grid.snap(2190, 2)).toBe(2200);
    expect(grid.measureTime(0)).toBe(0);
    expect(grid.measureTime(1)).toBe(2000);
    expect(grid.measureTime(3)).toBe(5400);
  });

  it('extrapolates before the first red line and has a default grid', () => {
    const g = new BeatGrid([{ time: 1000, beatLength: 500, meter: 4, uninherited: true }]);
    expect(g.metricStrength(-1000)).toBe(MetricStrength.Downbeat);
    expect(g.position(500)).toMatchObject({ measure: -1, beatInMeasure: 3 });
    const empty = new BeatGrid([]);
    expect(empty.bpmAt(0)).toBe(120);
  });
});
