import { describe, expect, it } from 'vitest';
import { computeWaveform, peakBetween } from '../../src/core/audio/waveform';
import type { SpinbackChart } from '../../src/core/chart/types';
import { History } from '../../src/core/editor/history';
import {
  addFader,
  addNote,
  addStroke,
  copyItems,
  cycleStrokeDir,
  deleteItems,
  faderPositionAt,
  itemsInRange,
  mirrorItems,
  moveItems,
  notesToScratch,
  pasteItems,
  scratchToNotes,
  setHoldEnd,
} from '../../src/core/editor/ops';
import { validateFader } from '../../src/core/generate/faderGen';
import { createChart, regenerateChart } from '../../src/core/generate/regenerate';
import { validateScratches } from '../../src/core/generate/scratchGen';
import { BeatGrid } from '../../src/core/util/beatGrid';
import { fakeMd5, randomMap } from '../convert/helpers';

const SOURCE = { osuPath: 'x.osu', osuMd5: 'm', audioPath: 'a.mp3', audioMd5: 'am' };

function setup(profile: 'medium' | 'expert' = 'expert', seed = 4) {
  const map = randomMap(seed);
  const md5 = fakeMd5(seed);
  const { chart } = createChart(map, SOURCE, { osuMd5: md5, profile });
  return { map, md5, chart, grid: new BeatGrid(map.timingPoints) };
}

/** An empty chart (same metadata) to test the operations in isolation. */
function blank(profile: 'medium' | 'expert' = 'expert'): SpinbackChart {
  const { chart } = setup(profile);
  return { ...chart, notes: [], scratches: [], scratchSegments: [], fader: [] };
}

const grid120 = new BeatGrid([{ time: 0, beatLength: 500, meter: 4, uninherited: true }]);

describe('editor operations', () => {
  it('adds, resizes, moves and deletes notes, locking them', () => {
    let c = blank();
    const r1 = addNote(c, { time: 1000, lane: 0 });
    expect(r1.error).toBeUndefined();
    c = r1.chart;
    expect(addNote(c, { time: 1000, lane: 0 }).error).toMatch(/già/);
    const id = r1.select![0]!;
    c = setHoldEnd(c, id, 1500).chart;
    expect(c.notes[0]).toMatchObject({ time: 1000, endTime: 1500, locked: true });
    c = setHoldEnd(c, id, 1010).chart;
    expect(c.notes[0]!.endTime).toBeUndefined();
    c = moveItems(c, new Set([id]), 250, 5).chart;
    expect(c.notes[0]).toMatchObject({ time: 1250, lane: 2 });
    expect(moveItems(c, new Set([id]), -5000).error).toBeDefined();
    c = deleteItems(c, new Set([id])).chart;
    expect(c.notes).toEqual([]);
    // A locked note leaves no "removed" mark.
    expect(c.removed).toBeUndefined();
  });

  it('marks generated elements deleted or moved, so regeneration respects them', () => {
    const { map, md5, chart } = setup();
    const victim = chart.notes[20]!;
    // An isolated note (no neighbour that could move into its old place).
    const movedNote = chart.notes.find(
      (n, i) => i > 30 && chart.notes.every((m) => m === n || Math.abs(m.time - n.time) > 400),
    )!;
    let c = deleteItems(chart, new Set([victim.id])).chart;
    c = moveItems(c, new Set([movedNote.id]), 0, movedNote.lane === 2 ? -1 : 1).chart;
    expect(c.removed).toHaveLength(2);
    const { chart: out } = regenerateChart({ map, chart: c, osuMd5: md5, profile: 'expert' });
    expect(out.notes.some((n) => n.time === victim.time && n.lane === victim.lane)).toBe(false);
    expect(out.notes.some((n) => n.time === movedNote.time && n.lane === movedNote.lane)).toBe(
      false,
    );
    expect(
      out.notes.some((n) => n.locked && n.time === movedNote.time && n.lane !== movedNote.lane),
    ).toBe(true);
  });

  it('turns notes into a scratch segment and back', () => {
    let c = blank('expert');
    for (const t of [1000, 1125, 1250, 1375]) c = addNote(c, { time: t, lane: 2 }).chart;
    c = addNote(c, { time: 1250, lane: 1 }).chart;
    c = addNote(c, { time: 1250, lane: 0 }).chart;
    const sel = new Set(c.notes.filter((n) => n.lane === 2).map((n) => n.id));
    const r = notesToScratch(c, sel, grid120);
    expect(r.error).toBeUndefined();
    c = r.chart;
    expect(c.scratchSegments).toEqual([
      expect.objectContaining({ start: 1000, end: 1500, locked: true }),
    ]);
    expect(c.scratches.map((s) => [s.time, s.lane, s.dir])).toEqual([
      [1000, 2, 'up'],
      [1125, 2, 'down'],
      [1250, 2, 'up'],
      [1375, 2, 'down'],
    ]);
    // Other lanes stay.
    expect(c.notes.map((n) => n.lane)).toEqual([0, 1]);
    expect(validateScratches(c.notes, c.scratches, c.scratchSegments, 110)).toEqual([]);
    // Overlap refused.
    expect(notesToScratch(c, new Set(c.notes.map((n) => n.id)), grid120).error).toMatch(
      /2 note|sovrappone/,
    );
    // A stroke added by hand, direction cycled.
    c = addStroke(c, 1440, 2).chart;
    expect(c.scratches).toHaveLength(5);
    const last = c.scratches[4]!;
    expect(last.dir).toBe('up');
    c = cycleStrokeDir(c, new Set([last.id])).chart;
    expect(c.scratches[4]!.dir).toBe('down');
    // And back to notes.
    c = scratchToNotes(c, new Set([c.scratchSegments[0]!.id])).chart;
    expect(c.scratchSegments).toEqual([]);
    expect(c.notes.filter((n) => n.lane === 2).map((n) => n.time)).toEqual([
      1000, 1125, 1250, 1375, 1440,
    ]);
  });

  it('free direction below hard', () => {
    let c = blank('medium');
    for (const t of [1000, 1250, 1500]) c = addNote(c, { time: t, lane: 0 }).chart;
    c = notesToScratch(c, new Set(c.notes.map((n) => n.id)), grid120).chart;
    expect(c.scratches.every((s) => s.dir === 'any')).toBe(true);
  });

  it('adds crossfader moves and spikes with the right positions', () => {
    let c = blank('expert');
    expect(addFader(c, 1000, 'spike', 'L', grid120).error).toMatch(/move/);
    c = addFader(c, 1000, 'move', 'L', grid120).chart;
    expect(addFader(c, 2000, 'move', 'L', grid120).error).toMatch(/già in L/);
    c = addFader(c, 2000, 'spike', 'R', grid120).chart;
    expect(c.fader[1]).toMatchObject({ kind: 'spike', to: 'R', returnTo: 'L', returnTime: 2125 });
    c = addFader(c, 3000, 'move', 'C', grid120).chart;
    expect(faderPositionAt(c.fader, 3500)).toBe('C');
    expect(validateFader(c.fader, c.generator.params, [])).toEqual([]);
    // Mirror: L ↔ R everywhere selected.
    c = mirrorItems(c, new Set(c.fader.map((e) => e.id))).chart;
    expect(c.fader.map((e) => e.to)).toEqual(['R', 'L', 'C']);
    expect(c.fader[1]!.returnTo).toBe('R');
  });

  it('mirrors notes, copies and pastes', () => {
    let c = blank();
    c = addNote(c, { time: 1000, lane: 0 }).chart;
    c = addNote(c, { time: 1500, lane: 1, endTime: 2000 }).chart;
    const ids = new Set(c.notes.map((n) => n.id));
    c = mirrorItems(c, ids).chart;
    expect(c.notes.map((n) => n.lane)).toEqual([2, 1]);
    const clip = copyItems(c, ids)!;
    c = pasteItems(c, clip, 4000).chart;
    expect(c.notes.map((n) => [n.time, n.lane, n.endTime])).toEqual([
      [1000, 2, undefined],
      [1500, 1, 2000],
      [4000, 2, undefined],
      [4500, 1, 5000],
    ]);
    expect(pasteItems(c, clip, 4000).error).toBeDefined();
    expect(itemsInRange(c, 900, 1600, { lanes: [1, 2] })).toHaveLength(2);
    expect(itemsInRange(c, 900, 1600, { lanes: [0] })).toHaveLength(0);
  });

  it('a whole edit session survives regeneration', () => {
    const { map, md5, chart, grid } = setup('expert', 6);
    let c = chart;
    const t0 = c.notes[c.notes.length - 1]!.time + 4000;
    c = addNote(c, { time: t0, lane: 1, endTime: t0 + 1000 }).chart;
    const fe = addFader(
      c,
      t0 + 2000,
      'move',
      faderPositionAt(c.fader, t0 + 2000) === 'L' ? 'R' : 'L',
      grid,
    );
    c = fe.chart;
    const { chart: out } = regenerateChart({
      map,
      chart: c,
      osuMd5: md5,
      profile: 'expert',
      overrides: { faderDensity: 'low' },
    });
    expect(out.notes.some((n) => n.locked && n.time === t0 && n.endTime === t0 + 1000)).toBe(true);
    expect(out.fader.some((e) => e.locked && e.time === t0 + 2000)).toBe(true);
    expect(validateFader(out.fader, out.generator.params, out.scratchSegments)).toEqual([]);
  });
});

describe('undo history', () => {
  it('undoes and redoes, and a new edit clears the redo list', () => {
    const h = new History(0);
    h.push('a', 1);
    h.push('b', 2);
    expect(h.undoLabel).toBe('b');
    expect(h.undo()?.label).toBe('b');
    expect(h.current).toBe(1);
    expect(h.redo()?.label).toBe('b');
    expect(h.current).toBe(2);
    h.undo();
    h.push('c', 3);
    expect(h.redoLabel).toBeNull();
    expect(h.current).toBe(3);
    h.undo();
    h.undo();
    expect(h.current).toBe(0);
    expect(h.undo()).toBeNull();
  });
});

describe('waveform', () => {
  it('keeps the peak of each bucket', () => {
    const sr = 1000;
    const ch = new Float32Array(100);
    ch[12] = -0.8;
    ch[57] = 0.5;
    const w = computeWaveform([ch], sr, 10);
    expect(w.peaks).toHaveLength(10);
    expect(w.peaks[1]).toBeCloseTo(0.8);
    expect(w.peaks[5]).toBeCloseTo(0.5);
    expect(peakBetween(w, 0, 99)).toBeCloseTo(0.8);
    expect(peakBetween(w, 30, 49)).toBe(0);
  });
});
