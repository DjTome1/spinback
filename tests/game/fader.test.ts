import { describe, expect, it } from 'vitest';
import {
  FADER_SUSTAIN_POINTS,
  FaderJudge,
  faderWindows,
  faderZone,
  type PlayFader,
} from '../../src/core/game/fader';
import { NoteState, TIMING_WINDOWS, type JudgeEvent } from '../../src/core/game/judge';
import { Score } from '../../src/core/game/score';

const W = TIMING_WINDOWS.strict;
const FW = faderWindows(W);
const hits = (ev: JudgeEvent[]) => ev.filter((e) => e.kind === 'hit');
const misses = (ev: JudgeEvent[]) => ev.filter((e) => e.kind === 'miss');

describe('fader zones', () => {
  it('reads L / C / R with hysteresis', () => {
    expect(faderZone(null, 0.1)).toBe('L');
    expect(faderZone(null, 0.5)).toBe('C');
    expect(faderZone(null, 0.9)).toBe('R');
    // Leaving L needs 0.30, entering it needs < 0.25.
    expect(faderZone('L', 0.28)).toBe('L');
    expect(faderZone('L', 0.31)).toBe('C');
    expect(faderZone('C', 0.22)).toBe('C');
    expect(faderZone('C', 0.19)).toBe('L');
    expect(faderZone('R', 0.72)).toBe('R');
    expect(faderZone('C', 0.78)).toBe('C');
    expect(faderZone('C', 0.81)).toBe('R');
  });

  it('widens the windows one step', () => {
    expect(FW.perfect).toBe(W.great);
    expect(FW.great).toBe(W.good);
    expect(FW.good).toBeGreaterThan(W.good);
  });
});

describe('fader judge', () => {
  const moves: PlayFader[] = [
    { time: 1000, kind: 'move', to: 'L' },
    { time: 3000, kind: 'move', to: 'R' },
  ];

  it('hits a move when the zone is reached in the window', () => {
    const j = new FaderJudge(moves, W);
    expect(j.update(900)).toEqual([]);
    const ev = j.setZone(1010, 'L');
    expect(hits(ev)).toHaveLength(1);
    expect(hits(ev)[0]).toMatchObject({ grade: 'perfect', offset: 10, fader: true, lane: -1 });
    expect(j.state[0]).toBe(NoteState.Done);
  });

  it('an early arrival counts as Good at the window start', () => {
    const j = new FaderJudge(moves, W);
    j.setZone(200, 'L');
    const ev = j.update(1000 - FW.good + 1);
    expect(hits(ev)[0]).toMatchObject({ grade: 'good', offset: -FW.good });
  });

  it('misses a move that is never reached, and the next one still works', () => {
    const j = new FaderJudge(moves, W);
    const ev = j.update(1000 + FW.good + 1);
    expect(misses(ev)).toHaveLength(1);
    expect(hits(j.setZone(2990, 'R'))[0]).toMatchObject({ grade: 'perfect' });
    expect(j.finished()).toBe(true);
  });

  it('gives points while the fader stays in the zone, and flags the wrong zone', () => {
    const j = new FaderJudge(moves, W);
    j.setZone(1000, 'L');
    const score = new Score();
    for (let t = 1000; t <= 2500; t += 16) for (const e of j.update(t)) score.apply(e);
    expect(score.faderBonus).toBeGreaterThanOrEqual(2 * FADER_SUSTAIN_POINTS);
    expect(j.isWrong(2000)).toBe(false);
    j.setZone(2100, 'C');
    expect(j.isWrong(2200)).toBe(true);
    // Free again while moving towards the next event.
    expect(j.isWrong(3000 - FW.good + 5)).toBe(false);
    // Before the first move nothing is required.
    expect(new FaderJudge(moves, W).isWrong(500)).toBe(false);
  });

  it('judges a spike: reach the side, come back in time', () => {
    const spike: PlayFader[] = [
      { time: 1000, kind: 'move', to: 'C' },
      { time: 2000, kind: 'spike', to: 'L', returnTo: 'C', returnTime: 2120 },
    ];
    const j = new FaderJudge(spike, W);
    j.setZone(1000, 'C');
    expect(j.setZone(2005, 'L').filter((e) => e.kind !== 'bonus')).toEqual([]);
    const ev = j.setZone(2110, 'C');
    expect(hits(ev)[0]).toMatchObject({ grade: 'perfect', offset: 5 });

    // No return: miss after the return window.
    const k = new FaderJudge(spike, W);
    k.setZone(1000, 'C');
    k.setZone(2000, 'L');
    expect(misses(k.update(2120 + FW.good + 1))).toHaveLength(1);

    // Never reached: miss after the hit window.
    const n = new FaderJudge(spike, W);
    n.setZone(1000, 'C');
    expect(misses(n.update(2000 + FW.good + 1))).toHaveLength(1);
  });

  it('closes the song with update(Infinity) without endless sustain', () => {
    const j = new FaderJudge(moves, W);
    j.setZone(1000, 'L');
    j.setZone(3000, 'R');
    const ev = j.update(Infinity);
    expect(ev.filter((e) => e.kind === 'bonus')).toHaveLength(0);
    expect(j.finished()).toBe(true);
  });

  it('counts fader hits and misses in the score', () => {
    const j = new FaderJudge(moves, W);
    const score = new Score();
    for (const e of [...j.setZone(1000, 'L'), ...j.update(5000)]) score.apply(e);
    expect(score.fadersHit).toBe(1);
    expect(score.fadersMissed).toBe(1);
    expect(score.combo).toBe(0);
  });
});
