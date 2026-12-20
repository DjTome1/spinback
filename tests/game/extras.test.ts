import { describe, expect, it } from 'vitest';
import type { ChartNote } from '../../src/core/chart/types';
import { paramsFor, PROFILES } from '../../src/core/convert/params';
import { EffectJudge, EFFECT_RULES, knobDelta } from '../../src/core/game/effects';
import { EuphoriaMeter, EUPHORIA_RULES } from '../../src/core/game/euphoria';
import { Score } from '../../src/core/game/score';
import {
  generateEffects,
  generateEuphoria,
  validateExtras,
} from '../../src/core/generate/extrasGen';
import { createChart } from '../../src/core/generate/regenerate';
import type { OsuNote } from '../../src/core/osu/types';
import { fakeMd5, makeMap, randomMap } from '../convert/helpers';

/** 120 BPM (bar 2 s), quarter notes from 1 s for `bars` measures, kiai from 33 s to 65 s. */
function kiaiMap(bars: number, kiai = true) {
  const notes: OsuNote[] = [];
  for (let i = 0; i < bars * 4; i++) notes.push({ time: 1000 + i * 500, column: i % 4 });
  const map = makeMap(notes, 4, 120, 1000);
  if (kiai)
    map.timingPoints.push(
      { time: 33000, beatLength: -100, meter: 4, uninherited: false, kiai: true },
      { time: 65000, beatLength: -100, meter: 4, uninherited: false, kiai: false },
    );
  return map;
}

const chartNotes = (map: ReturnType<typeof kiaiMap>): ChartNote[] =>
  map.notes.map((n, i) => ({ id: `n${i}`, time: n.time, lane: (n.column % 3) as 0 | 1 | 2 }));

describe('euphoria and effect generation', () => {
  it('cuts the kiai into 4-bar phrases, every other one', () => {
    const map = kiaiMap(48);
    const phrases = generateEuphoria({
      map,
      notes: chartNotes(map),
      scratches: [],
      scratchSegments: [],
      params: paramsFor('hard'),
    });
    // Kiai 33–65 s = 16 bars → phrases at 33, 49 s (8 s each, 8 s apart).
    expect(phrases).toEqual([
      { start: 33000, end: 41000 },
      { start: 49000, end: 57000 },
    ]);
  });

  it('without kiai, one phrase every 32 bars', () => {
    const map = kiaiMap(80, false);
    const phrases = generateEuphoria({
      map,
      notes: chartNotes(map),
      scratches: [],
      scratchSegments: [],
      params: paramsFor('easy'),
    });
    expect(phrases.map((p) => p.start)).toEqual([33000, 97000]);
  });

  it('effect zones only in hard/expert, on long holds, spaced and outside scratches', () => {
    const notes: ChartNote[] = [];
    for (let i = 0; i < 40; i++)
      notes.push({ id: `n${i}`, time: 1000 + i * 2000, lane: 1, endTime: 1000 + i * 2000 + 1500 });
    const map = kiaiMap(48, false);
    const base = { map, notes, scratches: [], scratchSegments: [] };
    expect(generateEffects({ ...base, params: paramsFor('medium') })).toEqual([]);
    const zones = generateEffects({ ...base, params: paramsFor('hard') });
    // 16 bars × 2 s = 32 s apart at least.
    expect(zones.length).toBeGreaterThanOrEqual(2);
    for (let i = 1; i < zones.length; i++)
      expect(zones[i]!.start - zones[i - 1]!.start).toBeGreaterThanOrEqual(32000);
    const seg = {
      id: 's0',
      start: 0,
      end: 100000,
      sample: { source: 'builtin' as const, name: 'ahh' },
    };
    expect(generateEffects({ ...base, scratchSegments: [seg], params: paramsFor('hard') })).toEqual(
      [],
    );
    // Short holds (< 2 beats) never.
    const short = notes.map((n) => ({ ...n, endTime: n.time + 600 }));
    expect(generateEffects({ ...base, notes: short, params: paramsFor('expert') })).toEqual([]);
  });

  it('charts carry them, deterministically', () => {
    for (const profile of PROFILES) {
      const map = randomMap(12);
      const a = createChart(
        map,
        { osuPath: '', osuMd5: '', audioPath: '', audioMd5: '' },
        { osuMd5: fakeMd5(12), profile },
      );
      const b = createChart(
        map,
        { osuPath: '', osuMd5: '', audioPath: '', audioMd5: '' },
        { osuMd5: fakeMd5(12), profile },
      );
      expect(a.chart.euphoria).toEqual(b.chart.euphoria);
      expect(a.chart.effects).toEqual(b.chart.effects);
      if (profile === 'easy' || profile === 'medium') expect(a.chart.effects).toEqual([]);
      const c = a.chart;
      expect(
        validateExtras(
          c.euphoria,
          c.effects,
          c.notes,
          c.scratches,
          c.scratchSegments,
          paramsFor(profile),
        ),
      ).toEqual([]);
    }
  });

  it('the validator catches broken phrases and zones', () => {
    const notes: ChartNote[] = [
      { id: 'n0', time: 1000, lane: 0, endTime: 3000 },
      { id: 'n1', time: 1500, lane: 1 },
      { id: 'n2', time: 2000, lane: 2 },
    ];
    const errors = validateExtras(
      [
        { start: 900, end: 2100 },
        { start: 2000, end: 1900 },
      ],
      [
        { id: 'e0', start: 1000, end: 3000 },
        { id: 'e0', start: 5000, end: 5500 },
      ],
      notes,
      [],
      [],
      paramsFor('hard'),
    );
    expect(errors.join('\n')).toMatch(/fine 1900/);
    expect(errors.join('\n')).toMatch(/sovrapposta/);
    expect(errors.join('\n')).toMatch(/id duplicato/);
    expect(errors.join('\n')).toMatch(/più corto/);
    expect(errors.join('\n')).toMatch(/senza la sua hold/);
    expect(
      validateExtras([], [{ id: 'e0', start: 1000, end: 3000 }], notes, [], [], paramsFor('easy')),
    ).toEqual(['zone effetti nel profilo easy']);
  });
});

describe('euphoria meter', () => {
  const hit = (t: number) => ({
    kind: 'hit' as const,
    note: 0,
    lane: 0,
    grade: 'perfect' as const,
    offset: 0,
    time: t,
  });

  it('charges on clean phrases and starts from half a meter, for as long as the meter', () => {
    const phrases = [0, 1, 2, 3, 4].map((i) => ({ start: i * 10000, end: i * 10000 + 4000 }));
    const m = new EuphoriaMeter(phrases);
    expect(m.isLive(1000)).toBe(true);
    m.onEvent(hit(1000));
    m.onEvent(hit(11000));
    m.onEvent({ kind: 'miss', note: 1, lane: 0, time: 12000, hold: false });
    // A miss spoils the phrase: its notes are no longer drawn white.
    expect(m.isLive(13000)).toBe(false);
    expect(m.isLive(5000)).toBe(false); // between phrases
    expect(m.update(4000 + EUPHORIA_RULES.settleMs - 1)).toEqual([]);
    expect(m.update(15000)).toEqual([
      { start: 0, end: 4000, charged: true },
      { start: 10000, end: 14000, charged: false },
    ]);
    expect(m.meter).toBeCloseTo(0.25);
    expect(m.activate(16000, 500)).toBe(false); // a quarter is not enough
    expect(m.phrasesMissing).toBe(1);
    expect(m.level(16000)).toBeCloseTo(0.25);
    m.onEvent(hit(21000));
    m.update(25000);
    expect(m.ready).toBe(true);
    // Half a meter: 16 beats of 500 ms.
    expect(m.activate(26000, 500)).toBe(true);
    expect(m.factor(26000 + 7999)).toBe(2);
    expect(m.factor(26000 + 8000)).toBe(1);
    expect(m.remaining(30000)).toBeCloseTo(0.5);
    expect(m.phrasesMissing).toBe(2);
    expect(m.meter).toBe(0);
    // The level shown empties from the half it started at, it does not jump to full.
    expect(m.until).toBe(34000);
    expect(m.level(26000)).toBeCloseTo(0.5);
    expect(m.level(30000)).toBeCloseTo(0.25);
    expect(m.level(34000)).toBe(0);
    expect(m.activations).toBe(1);
    // Full meter: 32 beats.
    for (const t of [31000, 41000]) m.onEvent(hit(t));
    m.update(50000);
    expect(m.meter).toBeCloseTo(0.5);
    const s = new Score();
    s.euphoriaFactor = 2;
    expect(s.multiplier).toBe(2);
  });
});

describe('knob effects', () => {
  it('reads movement across the wrap', () => {
    expect(knobDelta(0.98, 0.02)).toBeCloseTo(0.04);
    expect(knobDelta(0.02, 0.98)).toBeCloseTo(-0.04);
    expect(knobDelta(0.4, 0.5)).toBeCloseTo(0.1);
  });

  it('gives points for turning inside a zone and sweeps the filter', () => {
    const j = new EffectJudge([{ id: 'e0', start: 1000, end: 3000 }]);
    // Outside: nothing.
    j.turn(500, 0.2);
    expect(j.update(900)).toEqual([]);
    expect(j.filterAmount(900)).toBe(0);
    // Inside, turning every 50 ms.
    const events = [];
    for (let t = 1000; t < 3000; t += 50) {
      j.turn(t, 0.02);
      events.push(...j.update(t));
    }
    events.push(...j.update(3100));
    expect(events.length).toBe(8);
    expect(events.every((e) => e.kind === 'bonus' && e.source === 'effect')).toBe(true);
    expect(j.bonus).toBe(8 * EFFECT_RULES.points);
    // Still: no points.
    const k = new EffectJudge([{ id: 'e0', start: 0, end: 2000 }]);
    k.update(0);
    expect(k.update(1999)).toEqual([]);
    // Triangle: 0.5 turn = half closed, 1 = closed, 2 = open again.
    k.turn(10, 0.5);
    expect(k.filterAmount(20)).toBeCloseTo(0.5);
    k.turn(20, 0.5);
    expect(k.filterAmount(30)).toBeCloseTo(1);
    k.turn(30, 1);
    expect(k.filterAmount(40)).toBeCloseTo(0);
    const s = new Score();
    s.apply({ kind: 'bonus', points: 5, time: 0, source: 'effect' });
    expect(s.effectBonus).toBe(5);
    expect(s.faderBonus).toBe(0);
  });
});
