import { describe, expect, it } from 'vitest';
import { DEFAULT_WINDOWS } from '../../src/core/game/judge';
import { ScratchJudge, type PlayScratch } from '../../src/core/game/scratchJudge';
import { Score } from '../../src/core/game/score';
import { normalizeGameSettings, scratchNeedsButton } from '../../src/core/game/settings';
import { SPIKE_MS, StrokeDetector } from '../../src/core/game/strokes';

const params = { deadzone: 0.03, threshold: 0.15, invert: false };

describe('StrokeDetector', () => {
  it('ignores one-report spikes', () => {
    const d = new StrokeDetector(params);
    expect(d.feed(0, 0.9)).toEqual([]);
    expect(d.feed(8, 0)).toEqual([]);
    expect(d.poll(100)).toEqual([]);
  });

  it('confirms a continuing movement with the time of its first sample', () => {
    const d = new StrokeDetector(params);
    expect(d.feed(0, 0.05)).toEqual([]); // beyond dead zone, below threshold
    expect(d.feed(8, 0.4)).toEqual([]); // candidate
    expect(d.feed(16, 0.5)).toEqual([{ t: 8, dir: 1 }]);
    expect(d.feed(24, 0.6)).toEqual([]); // same stroke
  });

  it('confirms a value that lasts (no further event) via poll', () => {
    const d = new StrokeDetector(params);
    d.feed(0, -0.5);
    expect(d.poll(SPIKE_MS - 1)).toEqual([]);
    expect(d.poll(SPIKE_MS)).toEqual([{ t: 0, dir: -1 }]);
  });

  it('a sign change starts a new stroke; invert flips directions', () => {
    const d = new StrokeDetector({ ...params, invert: true });
    d.feed(0, 0.5);
    expect(d.feed(40, -0.5)).toEqual([{ t: 0, dir: -1 }]);
    expect(d.feed(80, 0)).toEqual([{ t: 40, dir: 1 }]);
  });
});

describe('ScratchJudge', () => {
  const scratches: PlayScratch[] = [
    { time: 1000, lane: 0, dir: 'up' },
    { time: 1200, lane: 0, dir: 'down' },
    { time: 2000, lane: 2, dir: 'any' },
  ];
  const none = [false, false, false];

  it('needs the right direction and the window', () => {
    const j = new ScratchJudge(scratches, DEFAULT_WINDOWS, false);
    expect(j.stroke(500, 1, none)).toEqual([]); // too early
    expect(j.stroke(1010, -1, none)).toEqual([
      { kind: 'scratchReject', reason: 'direction', lane: 0, time: 1010, expected: 'up' },
    ]);
    expect(j.stroke(1020, 1, none)).toMatchObject([
      { kind: 'hit', note: 0, grade: 'perfect', scratch: true },
    ]);
    expect(j.stroke(1180, -1, none)).toMatchObject([{ kind: 'hit', note: 1 }]);
    expect(j.update(2200)).toMatchObject([{ kind: 'miss', note: 2, scratch: true }]);
    expect(j.finished()).toBe(true);
  });

  it('with button: the lane button must be held', () => {
    const j = new ScratchJudge(scratches, DEFAULT_WINDOWS, true);
    const hits = (es: ReturnType<typeof j.stroke>) => es.filter((e) => e.kind === 'hit');
    expect(j.stroke(1000, 1, none)).toMatchObject([{ kind: 'scratchReject', reason: 'button' }]);
    expect(j.rejects.button).toBe(1);
    expect(j.stroke(1005, 1, [true, false, false])).toMatchObject([{ kind: 'hit', note: 0 }]);
    // (the stroke at 2000 also expires the missed scratch at 1200)
    expect(hits(j.stroke(2000, -1, [true, false, false]))).toEqual([]);
    expect(j.stroke(2010, -1, [false, false, true])).toMatchObject([{ kind: 'hit', note: 2 }]);
  });

  it('never lets a wrong stroke steal a later scratch, and picks the closest', () => {
    const dense: PlayScratch[] = [
      { time: 1000, lane: 0, dir: 'up' },
      { time: 1060, lane: 0, dir: 'down' },
      { time: 1120, lane: 0, dir: 'up' },
    ];
    const j = new ScratchJudge(dense, DEFAULT_WINDOWS, false);
    // A down stroke near 1060 hits it (the only one that matches)...
    expect(j.stroke(1055, -1, none)).toMatchObject([{ kind: 'hit', note: 1 }]);
    // ...an up stroke between the two ups goes to the nearer one...
    expect(j.stroke(1070, 1, none)).toMatchObject([{ kind: 'hit', note: 2 }]);
    // ...and the earlier one is still there for the next up stroke.
    expect(j.stroke(1075, 1, none)).toMatchObject([{ kind: 'hit', note: 0 }]);
    // Nothing left in the window: a stroke is just ignored.
    expect(j.stroke(1500, 1, none)).toEqual([]);
  });

  it('counts scratches in the score', () => {
    const j = new ScratchJudge(scratches, DEFAULT_WINDOWS, false);
    const s = new Score();
    for (const e of j.stroke(1000, 1, none)) s.apply(e);
    for (const e of j.update(5000)) s.apply(e);
    expect(s.scratchesHit).toBe(1);
    expect(s.scratchesMissed).toBe(2);
  });
});

describe('scratch settings', () => {
  it('defaults and button rule', () => {
    const s = normalizeGameSettings({});
    expect(s.scratchSource).toBe('song');
    expect(s.scratchDuckDb).toBe(-6);
    expect(scratchNeedsButton(s, 'medium')).toBe(false);
    expect(scratchNeedsButton(s, 'expert')).toBe(true);
    expect(scratchNeedsButton({ ...s, scratchWithButton: 'on' }, 'easy')).toBe(true);
    expect(normalizeGameSettings({ scratchGain: 99, scratchSource: 'x' })).toMatchObject({
      scratchGain: 10,
      scratchSource: 'song',
    });
  });

  it('free scratches are hit by any movement as they reach the line', () => {
    const none = [false, false, false];
    const free: PlayScratch[] = [
      { time: 1000, lane: 0, dir: 'any' },
      { time: 1250, lane: 0, dir: 'any' },
      { time: 1500, lane: 0, dir: 'up' },
    ];
    const j = new ScratchJudge(free, DEFAULT_WINDOWS, false);
    // Too early: nothing yet.
    expect(j.spin(900, none)).toEqual([]);
    // Just before the line: perfect.
    expect(j.spin(980, none)).toMatchObject([{ kind: 'hit', note: 0, grade: 'perfect' }]);
    // Spinning on: the next free one when it arrives; directed scratches need a stroke.
    expect(j.spin(1100, none)).toEqual([]);
    expect(j.spin(1240, none)).toMatchObject([{ kind: 'hit', note: 1 }]);
    expect(j.spin(1500, none)).toEqual([]);
    // Not moving through a free scratch's window: missed.
    const k = new ScratchJudge(free, DEFAULT_WINDOWS, false);
    expect(k.update(1200)).toMatchObject([{ kind: 'miss', note: 0 }]);
  });
});
