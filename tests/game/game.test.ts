import { describe, expect, it } from 'vitest';
import { SongClockModel } from '../../src/core/game/clock';
import {
  DEFAULT_WINDOWS,
  gradeFor,
  Judge,
  NoteState,
  TIMING_WINDOWS,
  TIMINGS,
  type JudgeEvent,
} from '../../src/core/game/judge';
import { offsetStats, Score } from '../../src/core/game/score';
import { normalizeGameSettings } from '../../src/core/game/settings';

const kinds = (es: JudgeEvent[]) => es.map((e) => e.kind);

describe('gradeFor', () => {
  it('uses the spec windows', () => {
    expect(gradeFor(0, DEFAULT_WINDOWS)).toBe('perfect');
    expect(gradeFor(-35, DEFAULT_WINDOWS)).toBe('perfect');
    expect(gradeFor(36, DEFAULT_WINDOWS)).toBe('great');
    expect(gradeFor(-70, DEFAULT_WINDOWS)).toBe('great');
    expect(gradeFor(110, DEFAULT_WINDOWS)).toBe('good');
    expect(gradeFor(111, DEFAULT_WINDOWS)).toBe('miss');
  });
});

describe('Judge', () => {
  it('judges taps, ignores early ghost taps and expires misses in order', () => {
    const j = new Judge([
      { time: 1000, lane: 0 },
      { time: 1100, lane: 1 },
      { time: 2000, lane: 0 },
    ]);
    expect(j.press(0, 500)).toEqual([]); // ghost
    const hit = j.press(0, 1020);
    expect(hit).toEqual([
      { kind: 'hit', note: 0, lane: 0, grade: 'perfect', offset: 20, time: 1020 },
    ]);
    const missed = j.update(1300);
    expect(missed).toMatchObject([{ kind: 'miss', note: 1, lane: 1, hold: false }]);
    expect(j.press(0, 1950)).toMatchObject([{ kind: 'hit', note: 2, grade: 'great', offset: -50 }]);
    expect(j.finished()).toBe(true);
  });

  it('gives the press to the earliest pending note in the lane', () => {
    const j = new Judge([
      { time: 1000, lane: 2 },
      { time: 1090, lane: 2 },
    ]);
    expect(j.press(2, 1080)).toMatchObject([{ note: 0, grade: 'good' }]);
    expect(j.press(2, 1095)).toMatchObject([{ note: 1, grade: 'perfect' }]);
  });

  it('handles holds: completed, released early, held to the end', () => {
    const notes = [
      { time: 0, lane: 0, endTime: 1000 },
      { time: 0, lane: 1, endTime: 1000 },
      { time: 0, lane: 2, endTime: 1000 },
    ];
    const j = new Judge(notes);
    for (const l of [0, 1, 2]) j.press(l, 10);
    expect(j.holdingOn(1)).toBe(1);
    expect(j.state[0]).toBe(NoteState.Holding);
    expect(kinds(j.release(0, 890))).toEqual(['holdDone']); // within 120 ms of the end
    expect(kinds(j.release(1, 500))).toEqual([]); // let go: grace starts
    expect(j.isReleased(1)).toBe(true);
    expect(kinds(j.update(699))).toEqual([]);
    expect(kinds(j.update(700))).toEqual(['holdBreak']); // not grabbed again within 200 ms
    expect(kinds(j.update(1000))).toEqual(['holdDone']); // lane 2 still held at the end
    expect(j.state[1]).toBe(NoteState.Broken);
    expect(j.finished()).toBe(true);
  });

  it('a hold let go briefly can be grabbed again', () => {
    const j = new Judge([{ time: 0, lane: 0, endTime: 2000 }]);
    j.press(0, 0);
    expect(j.release(0, 500)).toEqual([]);
    expect(j.press(0, 650)).toEqual([]); // regrab within 200 ms: no new hit
    expect(j.isReleased(0)).toBe(false);
    expect(j.state[0]).toBe(NoteState.Holding);
    expect(kinds(j.update(2000))).toEqual(['holdDone']);
  });

  it('a release whose grace reaches the tolerated end completes the hold', () => {
    const j = new Judge([{ time: 0, lane: 0, endTime: 1000 }]);
    j.press(0, 0);
    expect(j.release(0, 750)).toEqual([]); // 250 ms early, but 750+200 ≥ 1000-120
    expect(j.update(880)).toMatchObject([{ kind: 'holdDone', time: 880, length: 1000 }]);
  });

  it('a missed hold head loses the whole hold', () => {
    const j = new Judge([{ time: 0, lane: 0, endTime: 1000 }]);
    expect(j.update(200)).toMatchObject([{ kind: 'miss', hold: true }]);
    expect(j.press(0, 300)).toEqual([]);
  });
});

describe('Score', () => {
  it('counts combo, multiplier steps every 10 and accuracy', () => {
    const s = new Score();
    for (let i = 0; i < 12; i++)
      s.apply({ kind: 'hit', note: i, lane: 0, grade: 'perfect', offset: 0, time: i * 100 });
    expect(s.combo).toBe(12);
    expect(s.multiplier).toBe(2);
    // 10 hits at x1 then 2 at x2.
    expect(s.score).toBe(10 * 100 + 2 * 200);
    s.apply({ kind: 'miss', note: 12, lane: 0, time: 1300, hold: false });
    expect(s.combo).toBe(0);
    expect(s.maxCombo).toBe(12);
    expect(s.accuracy).toBeCloseTo(12 / 13);
    s.apply({ kind: 'hit', note: 13, lane: 0, grade: 'good', offset: 90, time: 1400 });
    expect(s.accuracy).toBeCloseTo((12 + 1 / 3) / 14);
    expect(s.hits).toHaveLength(14);
  });

  it('caps the multiplier at x4 and scores holds', () => {
    const s = new Score();
    for (let i = 0; i < 40; i++)
      s.apply({ kind: 'hit', note: i, lane: 0, grade: 'great', offset: 40, time: i });
    expect(s.multiplier).toBe(4);
    const before = s.score;
    s.apply({ kind: 'holdDone', note: 0, lane: 0, time: 0, length: 1500 });
    expect(s.holdsDone).toBe(1);
    // 50 + 100 per second of hold, times the x4 multiplier (combo 41 → still x4).
    expect(s.score - before).toBe((50 + 150) * 4);
    s.apply({ kind: 'holdBreak', note: 1, lane: 0, time: 0 });
    expect(s.combo).toBe(0);
  });

  it('computes offset statistics', () => {
    const st = offsetStats([
      { time: 0, offset: 10 },
      { time: 1, offset: -10 },
      { time: 2, offset: null },
    ]);
    expect(st).toEqual({ mean: 0, sd: 10, n: 2 });
  });
});

describe('SongClockModel', () => {
  it('extrapolates fresh samples and falls back on stale ones', () => {
    const sample = { contextTime: 10, performanceTime: 5000 };
    expect(SongClockModel.contextTimeAt(5050, sample, 99)).toBeCloseTo(10.05);
    expect(SongClockModel.contextTimeAt(5200, sample, 99)).toBe(99);
    expect(SongClockModel.contextTimeAt(5000, { contextTime: 0, performanceTime: 5000 }, 7)).toBe(
      7,
    );
  });

  it('maps context time to song time with offset and holds small jitter back', () => {
    const c = new SongClockModel(2, 15);
    expect(c.songTime(3)).toBe(1015);
    expect(c.songTime(2.99)).toBe(1015); // 10 ms back: held
    expect(c.songTime(2.5)).toBe(515); // big jump back (seek): shown
    expect(SongClockModel.atEvent(1000, 5000, 4990)).toBe(990);
  });
});

describe('timing presets', () => {
  it('normal is the spec, the others are strictly tighter', () => {
    expect(TIMING_WINDOWS.normal).toEqual(DEFAULT_WINDOWS);
    expect(DEFAULT_WINDOWS).toMatchObject({ perfect: 35, great: 70, good: 110 });
    for (let i = 1; i < TIMINGS.length; i++) {
      const a = TIMING_WINDOWS[TIMINGS[i - 1]!];
      const b = TIMING_WINDOWS[TIMINGS[i]!];
      expect(b.perfect).toBeLessThan(a.perfect);
      expect(b.great).toBeLessThan(a.great);
      expect(b.good).toBeLessThan(a.good);
      expect(b.perfect).toBeLessThan(b.great);
      expect(b.great).toBeLessThan(b.good);
    }
  });

  it('a 32 ms hit is perfect on normal, great on strict', () => {
    const notes = [{ time: 1000, lane: 0 }];
    const normal = new Judge(notes, TIMING_WINDOWS.normal).press(0, 1032);
    const strict = new Judge(notes, TIMING_WINDOWS.strict).press(0, 1032);
    expect(normal[0]).toMatchObject({ kind: 'hit', grade: 'perfect' });
    expect(strict[0]).toMatchObject({ kind: 'hit', grade: 'great' });
  });

  it('settings default to strict and reject unknown presets', () => {
    expect(normalizeGameSettings({}).timing).toBe('strict');
    expect(normalizeGameSettings({ timing: 'pro' }).timing).toBe('pro');
    expect(normalizeGameSettings({ timing: 'easy' }).timing).toBe('strict');
    expect(normalizeGameSettings({ visualOffsetMs: 999 }).visualOffsetMs).toBe(300);
    expect(normalizeGameSettings({}).visualOffsetMs).toBe(0);
    expect(normalizeGameSettings({}).selectView).toBe('crate');
    expect(normalizeGameSettings({ selectView: 'grid' }).selectView).toBe('grid');
    expect(normalizeGameSettings({ selectView: 'list' }).selectView).toBe('crate');
  });
});
