import { describe, expect, it } from 'vitest';
import { beatLoopLength, synthBeatLoop } from '../../src/core/audio/beatLoop';
import { nearestGridError, tapStats } from '../../src/core/controller/calibration';
import { EuphoriaMeter } from '../../src/core/game/euphoria';
import { FaderJudge } from '../../src/core/game/fader';
import { Judge, TIMING_WINDOWS, type JudgeEvent } from '../../src/core/game/judge';
import { ScratchJudge } from '../../src/core/game/scratchJudge';
import { Score } from '../../src/core/game/score';
import { normalizeGameSettings } from '../../src/core/game/settings';
import {
  demoChart,
  GoalTracker,
  LESSONS,
  type TutorialChart,
} from '../../src/core/tutorial/lessons';

const W = TIMING_WINDOWS.strict;

/** Plays a chart perfectly with the real judges, in time order; returns what happened. */
function playPerfectly(chart: TutorialChart) {
  const judge = new Judge(chart.notes, W);
  const scratch = new ScratchJudge(chart.scratches, W, false);
  const fader = new FaderJudge(chart.fader, W);
  const euphoria = new EuphoriaMeter(chart.euphoria);
  const score = new Score();
  const events: { e: JudgeEvent; combo: number }[] = [];
  let euphoriaUsed = false;
  const feed = (list: JudgeEvent[]) => {
    for (const e of list) {
      score.apply(e);
      euphoria.onEvent(e);
      events.push({ e, combo: score.combo });
    }
  };
  type Action = { t: number; run: () => void };
  const actions: Action[] = [];
  for (const n of chart.notes) {
    actions.push({ t: n.time, run: () => feed(judge.press(n.lane, n.time)) });
    const up = n.endTime ?? n.time + 60;
    actions.push({ t: up, run: () => feed(judge.release(n.lane, up)) });
  }
  for (const s of chart.scratches)
    actions.push({
      t: s.time,
      run: () => feed(scratch.stroke(s.time, s.dir === 'down' ? -1 : 1, [true, false, true])),
    });
  for (const f of chart.fader) {
    actions.push({ t: f.time, run: () => feed(fader.setZone(f.time, f.to)) });
    if (f.kind === 'spike')
      actions.push({
        t: f.returnTime!,
        run: () => feed(fader.setZone(f.returnTime!, f.returnTo!)),
      });
  }
  actions.sort((a, b) => a.t - b.t);
  const beat = chart.timing[0]!.beatLength;
  for (const a of actions) {
    euphoria.update(a.t);
    if (euphoria.ready && !euphoriaUsed && euphoria.activate(a.t, beat)) euphoriaUsed = true;
    a.run();
  }
  const end = chart.bars * 4 * beat + 10_000;
  feed(judge.update(end));
  feed(scratch.update(end));
  feed(fader.update(end));
  return { events, score, euphoriaUsed };
}

describe('tutorial lessons', () => {
  it('have unique ids and texts for any keys', () => {
    const ids = LESSONS.map((l) => l.id);
    expect(new Set(ids).size).toBe(ids.length);
    const ctx = {
      laneKeys: ['S', 'D', 'F'] as [string, string, string],
      windows: W,
      timingLabel: 'Severa',
    };
    for (const l of LESSONS) expect(l.body(ctx).length).toBeGreaterThan(0);
  });

  const charts = LESSONS.flatMap((l) => {
    const out: [string, TutorialChart][] = [];
    if (l.practice) out.push([`${l.id} (esercizio)`, l.practice.chart()]);
    const demo = l.demo && l.demo !== true ? demoChart(l) : null;
    if (demo) out.push([`${l.id} (dimostrazione)`, demo]);
    return out;
  });

  it.each(charts)('%s: a well-formed chart', (_, chart) => {
    const beat = chart.timing[0]!.beatLength;
    const length = chart.bars * 4 * beat;
    // Sorted, inside the backing beat, no note on a lane before the previous one is over.
    const lastEnd = [-Infinity, -Infinity, -Infinity];
    chart.notes.forEach((n, i) => {
      if (i > 0) expect(n.time).toBeGreaterThanOrEqual(chart.notes[i - 1]!.time);
      expect(n.time).toBeGreaterThan(lastEnd[n.lane]! + 80);
      lastEnd[n.lane] = n.endTime ?? n.time;
      expect(n.endTime ?? n.time).toBeLessThan(length);
    });
    // Strokes inside their segment; no note on a scratch lane during a segment.
    for (const s of chart.scratches) {
      const seg = chart.scratchSegments.find((g) => g.id === s.segmentId)!;
      expect(s.time).toBeGreaterThanOrEqual(seg.start);
      expect(s.time).toBeLessThanOrEqual(seg.end);
      expect(s.time).toBeLessThan(length);
      for (const n of chart.notes)
        if (n.lane === s.lane)
          expect((n.endTime ?? n.time) < seg.start || n.time > seg.end).toBe(true);
    }
    // The crossfader always goes somewhere else.
    let at = 'C';
    for (const f of chart.fader) {
      expect(f.to).not.toBe(at);
      at = f.kind === 'spike' ? f.returnTo! : f.to;
    }
  });

  it.each(LESSONS.filter((l) => l.practice).map((l) => [l.id, l] as const))(
    '%s: perfect play reaches the goal',
    (_, lesson) => {
      const chart = lesson.practice!.chart();
      const tracker = new GoalTracker(lesson.practice!.goal, chart.notes);
      const run = playPerfectly(chart);
      for (const { e, combo } of run.events) tracker.onEvent(e, combo);
      if (run.euphoriaUsed) tracker.onEuphoria();
      tracker.finish(run.score.accuracy);
      expect(run.score.counts.miss).toBe(0);
      expect(tracker.progress().done).toBe(true);
    },
  );

  it('the euphoria exercise charges half a bar before its last stretch', () => {
    const lesson = LESSONS.find((l) => l.id === 'euphoria')!;
    const run = playPerfectly(lesson.practice!.chart());
    expect(run.euphoriaUsed).toBe(true);
  });
});

describe('goal tracker', () => {
  const notes = [
    { id: 'a', time: 1000, lane: 0 as const },
    { id: 'b', time: 1000, lane: 2 as const },
    { id: 'c', time: 2000, lane: 0 as const },
    { id: 'd', time: 2000, lane: 1 as const },
    { id: 'e', time: 3000, lane: 1 as const },
  ];
  const hit = (note: number, grade: 'perfect' | 'good' = 'perfect'): JudgeEvent => ({
    kind: 'hit',
    note,
    lane: notes[note]!.lane,
    grade,
    offset: 0,
    time: notes[note]!.time,
  });

  it('counts whole chords only, and a miss spoils one', () => {
    const t = new GoalTracker({ kind: 'chords', count: 2 }, notes);
    t.onEvent(hit(0), 1);
    expect(t.progress().value).toBe(0);
    t.onEvent(hit(1), 2);
    expect(t.progress().value).toBe(1);
    t.onEvent(hit(2), 3);
    t.onEvent({ kind: 'miss', note: 3, lane: 1, time: 2100, hold: false }, 0);
    expect(t.progress()).toMatchObject({ value: 1, done: false });
  });

  it('Good does not count when only Perfect and Great are asked', () => {
    const t = new GoalTracker({ kind: 'hits', count: 2, good: false }, notes);
    t.onEvent(hit(4, 'good'), 1);
    t.onEvent(hit(0), 2);
    expect(t.progress().value).toBe(1);
  });

  it('lanes need hits on every lane; combo keeps the best', () => {
    const lanes = new GoalTracker({ kind: 'lanes', count: 1 }, notes);
    lanes.onEvent(hit(0), 1);
    lanes.onEvent(hit(2), 2);
    expect(lanes.progress()).toMatchObject({ value: 1, target: 3, done: false });
    lanes.onEvent(hit(1), 3);
    lanes.onEvent(hit(4), 4);
    expect(lanes.progress().done).toBe(true);
    const combo = new GoalTracker({ kind: 'combo', count: 3 }, notes);
    combo.onEvent(hit(0), 3);
    combo.onEvent({ kind: 'miss', note: 1, lane: 2, time: 1100, hold: false }, 0);
    expect(combo.progress().done).toBe(true);
  });

  it('accuracy is judged at the end', () => {
    const t = new GoalTracker({ kind: 'accuracy', min: 0.7 }, notes);
    expect(t.progress().done).toBe(false);
    t.finish(0.69);
    expect(t.progress().done).toBe(false);
    t.finish(0.7);
    expect(t.progress()).toMatchObject({ value: 70, target: 70, done: true });
  });
});

describe('beat loop', () => {
  it('is deterministic, normalised, and hits on the beats', () => {
    const rate = 8000;
    const o = { bpm: 120, bars: 2 };
    const a = synthBeatLoop(rate, o);
    expect(a.length).toBe(beatLoopLength(rate, o));
    expect(synthBeatLoop(rate, o)).toEqual(a);
    let max = 0;
    for (const v of a) max = Math.max(max, Math.abs(v));
    expect(max).toBeCloseTo(0.7, 5);
    // Energy just after a kick is far above the energy just before the next one.
    const energy = (from: number, ms: number) => {
      let e = 0;
      const s = Math.round((from / 1000) * rate);
      for (let i = s; i < s + (ms / 1000) * rate; i++) e += a[i]! ** 2;
      return e;
    };
    expect(energy(500, 40)).toBeGreaterThan(energy(500 - 60, 40) * 5);
  });
});

describe('tap statistics', () => {
  it('mean, deviation, early and late', () => {
    const s = tapStats([-30, -10, 0, 10, 50])!;
    expect(s.mean).toBe(4);
    expect(s.median).toBe(0);
    expect(s.std).toBeCloseTo(Math.sqrt((34 ** 2 + 14 ** 2 + 4 ** 2 + 6 ** 2 + 46 ** 2) / 5), 6);
    expect([s.early, s.onTime, s.late]).toEqual([1, 3, 1]);
    expect(tapStats([])).toBeNull();
  });

  it('nearest beat on a grid', () => {
    expect(nearestGridError(1010, 0, 500)).toBe(10);
    expect(nearestGridError(1260, 0, 500)).toBe(-240);
    expect(nearestGridError(-20, 0, 500)).toBe(-20);
  });
});

describe('tutorial settings', () => {
  it('defaults and malformed values', () => {
    const d = normalizeGameSettings({});
    expect([d.tutorialPrompted, d.tutorialDone, d.tutorialLessons]).toEqual([false, false, []]);
    const s = normalizeGameSettings({
      tutorialPrompted: true,
      tutorialDone: 'yes',
      tutorialLessons: ['lanes', 3, 'notes'],
    });
    expect([s.tutorialPrompted, s.tutorialDone, s.tutorialLessons]).toEqual([
      true,
      false,
      ['lanes', 'notes'],
    ]);
  });
});
