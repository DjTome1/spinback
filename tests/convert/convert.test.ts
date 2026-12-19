import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { convertBeatmap, buildChart, npsOf } from '../../src/core/convert/convert';
import { thinRows } from '../../src/core/convert/density';
import { reduceLanes, selectNotes } from '../../src/core/convert/laneReducer';
import { categoryOf, paramsFor, profileForStars, PROFILES } from '../../src/core/convert/params';
import { buildRows, columnPos, shortenHolds } from '../../src/core/convert/rows';
import { validateChart } from '../../src/core/convert/validate';
import { parseOsu } from '../../src/core/osu/parser';
import { BeatGrid, MetricStrength } from '../../src/core/util/beatGrid';
import { createRng } from '../../src/core/util/rng';
import { fakeMd5, makeMap, randomMap } from './helpers';

const grid120 = new BeatGrid([{ time: 0, beatLength: 500, meter: 4, uninherited: true }]);

describe('rows', () => {
  it('normalises column positions', () => {
    expect(columnPos(0, 1)).toBe(0.5);
    expect([0, 1, 2, 3].map((c) => columnPos(c, 4))).toEqual([0, 1 / 3, 2 / 3, 1]);
  });

  it('groups notes within the tolerance and merges duplicate columns', () => {
    const rows = buildRows(
      [
        { time: 0, column: 0 },
        { time: 1, column: 3 },
        { time: 2, column: 3, endTime: 900 },
        { time: 250, column: 1 },
      ],
      4,
      grid120,
      2,
    );
    expect(rows).toHaveLength(2);
    expect(rows[0]!.notes.map((n) => n.column)).toEqual([0, 3]);
    expect(rows[0]!.notes[1]!.endTime).toBe(900);
    expect(rows[0]!.hasHoldStart).toBe(true);
    expect(rows[0]!.strength).toBe(MetricStrength.Downbeat);
    expect(rows[1]!.strength).toBe(MetricStrength.Half);
  });

  it('turns holds shorter than max(minHoldMs, half a beat) into taps', () => {
    const p = paramsFor('hard'); // minHoldMs 180, half beat at 120 BPM = 250 ms
    const { notes, shortened } = shortenHolds(
      [
        { time: 0, column: 0, endTime: 200 },
        { time: 0, column: 1, endTime: 250 },
      ],
      grid120,
      p,
    );
    expect(shortened).toBe(1);
    expect(notes[0]!.endTime).toBeUndefined();
    expect(notes[1]!.endTime).toBe(250);
  });
});

describe('selectNotes', () => {
  it('keeps holds first, then the outermost columns', () => {
    const [row] = buildRows(
      [
        { time: 0, column: 0 },
        { time: 0, column: 1, endTime: 1000 },
        { time: 0, column: 2 },
        { time: 0, column: 6 },
      ],
      7,
      grid120,
      2,
    );
    // Columns 0 and 6 are equally outer: the per-row tie-break decides.
    expect(selectNotes(row!, 2, 0).map((n) => n.column)).toEqual([0, 1]);
    expect(selectNotes(row!, 2, 0.9).map((n) => n.column)).toEqual([1, 6]);
    expect(selectNotes(row!, 3, 0).map((n) => n.column)).toEqual([0, 1, 6]);
  });
});

describe('thinRows', () => {
  it('respects maxNps but never removes downbeats or hold starts', () => {
    // 16th notes at 120 BPM = 8 notes/s, with a hold on beat 2.
    const notes = Array.from({ length: 64 }, (_, i) =>
      i === 4
        ? { time: i * 125, column: 1, endTime: i * 125 + 400 }
        : { time: i * 125, column: i % 4 },
    );
    const rows = buildRows(notes, 4, grid120, 2);
    const p = paramsFor('easy'); // 4 NPS
    const { kept, removed } = thinRows(rows, p, createRng(1));
    expect(kept.length + removed.length).toBe(64);
    expect(removed.some((r) => r.strength === MetricStrength.Downbeat || r.hasHoldStart)).toBe(
      false,
    );
    expect(
      npsOf(
        kept.map((r) => r.time),
        2000,
      ).peak,
    ).toBeLessThanOrEqual(4);
    // The weakest positions go first: no 16th off-beats remain.
    expect(kept.every((r) => r.strength >= MetricStrength.Half)).toBe(true);
  });

  it('keeps everything with no NPS limit', () => {
    const rows = buildRows([{ time: 0, column: 0 }], 4, grid120, 2);
    expect(thinRows(rows, paramsFor('expert'), createRng(1)).kept).toHaveLength(1);
  });
});

describe('reduceLanes', () => {
  const rowsOf = (notes: { time: number; column: number; endTime?: number }[], k: number) =>
    buildRows(notes, k, grid120, 2);

  it('keeps a left-to-right sweep moving left to right', () => {
    const rows = rowsOf(
      [0, 1, 2, 3, 4, 5, 6].map((c, i) => ({ time: i * 250, column: c })),
      7,
    );
    const lanes = reduceLanes(rows, paramsFor('expert'), createRng(1)).notes.map((n) => n.lane);
    for (let i = 1; i < lanes.length; i++) expect(lanes[i]).toBeGreaterThanOrEqual(lanes[i - 1]!);
    expect(lanes[0]).toBe(0);
    expect(lanes[lanes.length - 1]).toBe(2);
  });

  it('keeps a fast trill between two middle columns as a two-lane trill', () => {
    const rows = rowsOf(
      Array.from({ length: 16 }, (_, i) => ({ time: i * 100, column: 1 + (i % 2) })),
      4,
    );
    const lanes = reduceLanes(rows, paramsFor('expert'), createRng(1)).notes.map((n) => n.lane);
    expect(lanes).toHaveLength(16);
    for (let i = 2; i < lanes.length; i++) {
      expect(lanes[i]).toBe(lanes[i - 2]);
      expect(lanes[i]).not.toBe(lanes[i - 1]);
    }
  });

  it('keeps an original jack as a jack', () => {
    const rows = rowsOf(
      Array.from({ length: 8 }, (_, i) => ({ time: i * 120, column: 3 })),
      4,
    );
    const lanes = reduceLanes(rows, paramsFor('expert'), createRng(1)).notes.map((n) => n.lane);
    expect(new Set(lanes)).toEqual(new Set([2]));
  });

  it('blocks lanes under a hold and limits simultaneous holds', () => {
    const rows = rowsOf(
      [
        { time: 0, column: 0, endTime: 2000 },
        { time: 0, column: 1, endTime: 2000 },
        { time: 500, column: 2, endTime: 1500 },
        { time: 1000, column: 3 },
      ],
      4,
    );
    const p = paramsFor('hard'); // maxHolds 2
    const res = reduceLanes(rows, p, createRng(1));
    expect(validateChart({ notes: res.notes, params: p })).toEqual([]);
    expect(res.holdsToTaps + res.drops.length).toBeGreaterThan(0);
  });
});

describe('convertBeatmap', () => {
  it('converts the fixtures into valid charts', () => {
    for (const f of ['4k-basic.osu', '7k-holds.osu', 'bpm-changes.osu', 'v4-old.osu']) {
      const map = parseOsu(readFileSync(`tests/fixtures/osu/${f}`, 'utf8'));
      for (const profile of PROFILES) {
        const res = convertBeatmap(map, { osuMd5: fakeMd5(1), profile });
        expect(validateChart({ notes: res.notes, params: res.params })).toEqual([]);
        expect(res.notes.length).toBeGreaterThan(0);
      }
    }
  });

  it('builds a chart that records the generator parameters', () => {
    const map = parseOsu(readFileSync('tests/fixtures/osu/4k-basic.osu', 'utf8'));
    const res = convertBeatmap(map, { osuMd5: fakeMd5(7), profile: 'medium' });
    const chart = buildChart(map, res, {
      osuPath: 'x.osu',
      osuMd5: fakeMd5(7),
      audioPath: 'a.mp3',
      audioMd5: fakeMd5(8),
    });
    expect(chart.generator.params.profile).toBe('medium');
    expect(chart.generator.seed).toBe(7);
    expect(chart.meta.difficultyName).toMatch(/\(medium\)$/);
    expect(chart.notes).toBe(res.notes);
  });

  it('picks the profile automatically from the star rating', () => {
    expect(profileForStars(1.5)).toBe('easy');
    expect(profileForStars(3)).toBe('medium');
    expect(profileForStars(4.5)).toBe('hard');
    expect(profileForStars(6)).toBe('expert');
    expect(categoryOf(6)).toBe('hard');
    expect(categoryOf(2.69)).toBe('easy');
    const map = makeMap(
      Array.from({ length: 40 }, (_, i) => ({ time: i * 500, column: i % 4 })),
      4,
    );
    expect(convertBeatmap(map, { osuMd5: fakeMd5(1) }).report.profile).toBe('easy');
  });

  it('reports with explain', () => {
    const map = makeMap(
      Array.from({ length: 64 }, (_, i) => ({ time: i * 62, column: i % 4 })),
      4,
    );
    const res = convertBeatmap(map, { osuMd5: fakeMd5(1), profile: 'easy' }, true);
    expect(res.report.thinned).toBeGreaterThan(0);
    expect(res.report.explain.length).toBeGreaterThan(0);
    expect(res.report.notesAfter).toBe(res.notes.length);
  });
});

describe('properties on random maps', () => {
  const SEEDS = Array.from({ length: 60 }, (_, i) => i * 7919 + 13);

  it('always produces valid, deterministic charts whose rhythm is a subset', () => {
    for (const seed of SEEDS) {
      const map = randomMap(seed);
      const originalTimes = new Set(map.notes.map((n) => n.time));
      for (const profile of PROFILES) {
        const a = convertBeatmap(map, { osuMd5: fakeMd5(seed), profile });
        const errors = validateChart({ notes: a.notes, params: a.params, originalTimes });
        expect(errors, `seed ${seed} ${profile} K=${map.difficulty.keyCount}`).toEqual([]);
        const b = convertBeatmap(map, { osuMd5: fakeMd5(seed), profile });
        expect(b.notes).toEqual(a.notes);
        // Every hold end is an original hold end.
        const ends = new Set(map.notes.map((n) => n.endTime));
        for (const n of a.notes)
          if (n.endTime !== undefined) expect(ends.has(n.endTime)).toBe(true);
      }
    }
  });

  it('places almost every note the profile allows on expert', () => {
    let wanted = 0;
    let dropped = 0;
    for (const seed of SEEDS) {
      const r = convertBeatmap(randomMap(seed), {
        osuMd5: fakeMd5(seed),
        profile: 'expert',
      }).report;
      wanted += r.notesBefore - r.chordReduced - r.thinned;
      dropped += r.droppedByReducer;
    }
    expect(dropped / wanted).toBeLessThan(0.2);
  });
});
