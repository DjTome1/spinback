import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { parseOsu } from '../../src/core/osu/parser';
import { computeStats } from '../../src/core/osu/stats';

const load = (n: string) => parseOsu(readFileSync(`tests/fixtures/osu/${n}`, 'utf8'));

describe('computeStats', () => {
  it('counts notes, holds, chords, duration and kiai', () => {
    const s = computeStats(load('4k-basic.osu'));
    expect(s).toMatchObject({ notes: 5, holds: 1, chords: 1, durationMs: 2000 });
    expect(s.perColumn).toEqual([2, 1, 1, 1]);
    expect(s.kiaiMs).toBe(2000); // kiai 3000 → 5000
    expect(s.npsAvg).toBe(2.5);
    expect(s.npsPeak).toBe(2.5); // 5 notes in the 2 s window starting at 1000
    expect(s.bpmMin).toBe(120);
  });

  it('reads BPM range from red lines', () => {
    const s = computeStats(load('bpm-changes.osu'));
    expect([s.bpmMin, s.bpmMax]).toEqual([100, 150]);
  });
});
