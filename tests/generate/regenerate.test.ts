import { describe, expect, it } from 'vitest';
import { chartWarnings, parseChart, serializeChart } from '../../src/core/chart/io';
import type { ChartNote, FaderEvent, SpinbackChart } from '../../src/core/chart/types';
import { paramsFor, PROFILES } from '../../src/core/convert/params';
import { validateFader } from '../../src/core/generate/faderGen';
import {
  createChart,
  fixFaderSequence,
  mergeLockedFader,
  mergeLockedNotes,
  notesClash,
  regenerateChart,
} from '../../src/core/generate/regenerate';
import { validateScratches } from '../../src/core/generate/scratchGen';
import { validateChart } from '../../src/core/convert/validate';
import { fakeMd5, randomMap } from '../convert/helpers';

const SOURCE = { osuPath: 'x.osu', osuMd5: 'm', audioPath: 'a.mp3', audioMd5: 'am' };

function fresh(seed: number, profile: (typeof PROFILES)[number] = 'hard') {
  const map = randomMap(seed);
  const md5 = fakeMd5(seed);
  return { map, md5, chart: createChart(map, SOURCE, { osuMd5: md5, profile }).chart };
}

const note = (time: number, lane: 0 | 1 | 2, extra: Partial<ChartNote> = {}): ChartNote => ({
  id: '',
  time,
  lane,
  ...extra,
});

describe('regeneration around locked elements', () => {
  it('without locks gives the same chart as a fresh generation', () => {
    for (const profile of PROFILES) {
      const { map, md5, chart } = fresh(3, profile);
      const { chart: again } = regenerateChart({ map, chart, osuMd5: md5, profile });
      expect(again, profile).toEqual(chart);
    }
  });

  it('keeps locked notes, segments and fader events exactly, and stays valid', () => {
    for (let seed = 1; seed <= 25; seed++) {
      for (const profile of ['medium', 'expert'] as const) {
        const { map, md5, chart } = fresh(seed, profile);
        // Lock a few notes moved by hand, one segment and one fader event.
        const edited: SpinbackChart = structuredClone(chart);
        const picks = edited.notes.filter((_, i) => i % 37 === 5);
        for (const n of picks) {
          n.lane = ((n.lane + 1) % 3) as 0 | 1 | 2;
          n.locked = true;
        }
        edited.notes.sort((a, b) => a.time - b.time || a.lane - b.lane);
        const seg = edited.scratchSegments[0];
        if (seg) seg.locked = true;
        const fe = edited.fader[1];
        if (fe) fe.locked = true;

        const { chart: out, report } = regenerateChart({
          map,
          chart: edited,
          osuMd5: md5,
          profile,
          overrides: { scratchCoverage: 0.2 },
        });
        const where = `seed ${seed} ${profile}`;
        const strip = <T extends { id: string }>(x: T) => ({ ...x, id: '' });
        const lockedIn = edited.notes.filter((n) => n.locked).map(strip);
        const lockedOut = out.notes.filter((n) => n.locked).map(strip);
        expect(lockedOut, where).toEqual(lockedIn);
        expect(report.lockedNotes).toBe(lockedIn.length);
        if (seg) {
          const kept = out.scratchSegments.find((s) => s.locked);
          expect(kept && { ...kept, id: '' }, where).toEqual({ ...seg, id: '' });
          const strokes = (c: SpinbackChart, id: string) =>
            c.scratches.filter((s) => s.segmentId === id).map((s) => s.time);
          expect(strokes(out, kept!.id), where).toEqual(strokes(edited, seg.id));
        }
        if (fe) expect(out.fader.find((f) => f.locked)?.time, where).toBe(fe.time);

        // Generated notes never clash with locked ones; scratch rules hold.
        const params = out.generator.params;
        const generatedOnly = validateChart({
          notes: out.notes.filter((n) => !n.locked || lockedIn.length === 0),
          params,
        });
        expect(
          generatedOnly.filter((e) => !e.includes('hold contemporanee')),
          where,
        ).toEqual([]);
        expect(
          validateScratches(
            out.notes,
            out.scratches,
            out.scratchSegments,
            params.scratchMinIntervalMs,
          ),
          where,
        ).toEqual([]);
        const locked = out.notes.filter((n) => n.locked);
        const clashes = out.notes.filter(
          (g) => !g.locked && locked.some((l) => l.lane === g.lane && notesClash(g, l, params)),
        );
        expect(clashes, where).toEqual([]);
        expect(out.generator.params.scratchCoverage).toBe(0.2);
        expect(
          out.scratches.every((s) => out.scratchSegments.some((g) => g.id === s.segmentId)),
        ).toBe(true);
      }
    }
  });

  it('does not bring back elements removed by hand', () => {
    let seed = 1;
    while (fresh(seed, 'expert').chart.scratchSegments.length === 0) seed++;
    const { map, md5, chart } = fresh(seed, 'expert');
    const edited: SpinbackChart = structuredClone(chart);
    const gone = edited.notes.splice(10, 1)[0]!;
    const seg = edited.scratchSegments[0]!;
    const fe = edited.fader[2]!;
    edited.removed = [
      { kind: 'note', time: gone.time, lane: gone.lane },
      { kind: 'segment', start: seg.start, end: seg.end },
      { kind: 'fader', time: fe.time },
    ];
    const { chart: out } = regenerateChart({ map, chart: edited, osuMd5: md5, profile: 'expert' });
    expect(out.notes.some((n) => n.time === gone.time && n.lane === gone.lane)).toBe(false);
    expect(out.scratchSegments.some((s) => s.start < seg.end && seg.start < s.end)).toBe(false);
    expect(out.fader.some((f) => f.time === fe.time)).toBe(false);
    expect(out.removed).toEqual(edited.removed);
    expect(validateFader(out.fader, out.generator.params, out.scratchSegments)).toEqual([]);
  });

  it('moves a clashing generated note to a free lane, or drops it', () => {
    const p = { ...paramsFor('hard'), maxChord: 2 };
    const generated = [note(1000, 0), note(1500, 1), note(2000, 0)];
    // A locked note 50 ms after the first one on its lane: it moves to lane 1.
    const res = mergeLockedNotes(generated, [note(1050, 0, { locked: true })], p);
    expect(res.moved).toBe(1);
    expect(res.notes.map((n) => [n.time, n.lane])).toEqual([
      [1000, 1],
      [1050, 0],
      [1500, 1],
      [2000, 0],
    ]);
    // A locked hold over every lane's time: no room anywhere.
    const holds = [0, 1, 2].map((l) => note(900, l as 0 | 1 | 2, { endTime: 1200, locked: true }));
    const res2 = mergeLockedNotes(generated, holds, { ...p, maxChord: 3 });
    expect(res2.dropped).toBe(1);
    expect(res2.notes.some((n) => n.time === 1000)).toBe(false);
    // Chord limit: a locked note in a full row pushes the generated one out.
    const res3 = mergeLockedNotes(
      [note(1000, 0), note(1000, 2)],
      [note(1000, 1, { locked: true })],
      p,
    );
    expect(res3.notes.filter((n) => n.time === 1000)).toHaveLength(2);
  });

  it('retargets generated fader events around locked ones', () => {
    const ev = (time: number, to: 'L' | 'C' | 'R', locked = false): FaderEvent => ({
      id: '',
      time,
      kind: 'move',
      to,
      ...(locked ? { locked } : {}),
    });
    // Generated L at 1000, locked L at 3000: the generated one must go elsewhere.
    const fixed = fixFaderSequence([ev(1000, 'L'), ev(3000, 'L', true), ev(5000, 'L')]);
    expect(fixed.events.map((e) => e.to)).toEqual(['C', 'L', 'C']);
    // Locked spike returning to R: the move before it goes to R.
    const spike: FaderEvent = {
      id: '',
      time: 4000,
      kind: 'spike',
      to: 'L',
      returnTo: 'R',
      returnTime: 4125,
      locked: true,
    };
    const res = mergeLockedFader([ev(1000, 'C'), ev(2000, 'L'), ev(4100, 'C')], [spike]);
    expect(res.events.map((e) => [e.time, e.to])).toEqual([
      [1000, 'C'],
      [2000, 'R'],
      [4000, 'L'],
    ]);
    expect(res.dropped).toBe(1);
  });

  it('saved charts round-trip and hand-made problems are reported', () => {
    const { chart } = fresh(2);
    expect(parseChart(serializeChart(chart))).toEqual(chart);
    expect(chartWarnings(chart)).toEqual([]);
    const bad = structuredClone(chart);
    bad.notes.push({ ...bad.notes[bad.notes.length - 1]!, id: 'dup' });
    expect(chartWarnings(bad).length).toBeGreaterThan(0);
    expect(() => parseChart('{"formatVersion":2}')).toThrow(/versione/);
    expect(() => parseChart('nope')).toThrow(/leggibile/);
  });
});
