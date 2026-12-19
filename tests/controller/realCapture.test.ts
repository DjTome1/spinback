/**
 * Regression tests on a real capture of the DJ Hero PS3 turntable (dongle VID 0x12BA,
 * PID 0x0140), recorded with the "Log diagnostico" tab. The expected layout below is
 * what the capture shows; the heuristics must find it without being told.
 */
import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { fromHex, type HidCapture } from '../../src/core/controller/capture';
import {
  filterAxis,
  isButtonPressed,
  normalizeSigned,
  normalizeUnit,
  readAxisRaw,
  type AxisMapping,
} from '../../src/core/controller/profile';
import {
  analyzeRecordings,
  assembleProfile,
  profileWarnings,
} from '../../src/core/controller/wizard';

const cap = JSON.parse(
  readFileSync('tests/fixtures/hid/djhero-ps3-turntable.json', 'utf8'),
) as HidCapture;
const step = (id: string) => {
  const s = cap.steps.find((x) => x.id === id);
  if (!s) throw new Error(`missing step ${id}`);
  return s.reports.map(([, h]) => fromHex(h));
};

function profileFrom(platterSpeed: 'slow' | 'fast') {
  const analysis = analyzeRecordings({
    baseline: step('rest'),
    green: step('green'),
    red: step('red'),
    blue: step('blue'),
    euphoria: step('euphoria'),
    start: step('start'),
    select: step('select'),
    ps: step('ps'),
    up: step('up'),
    down: step('down'),
    left: step('left'),
    right: step('right'),
    platterFwd: step(`platter-fwd-${platterSpeed}`),
    platterBwd: step(`platter-bwd-${platterSpeed}`),
    faderL: step('fader-left'),
    faderC: step('fader-center'),
    faderR: step('fader-right'),
    knobSweep: step('knob-sweep'),
  });
  return { analysis, profile: assembleProfile(cap.device, analysis, {}, 'test') };
}

describe('real DJ Hero PS3 capture', () => {
  const { analysis, profile } = profileFrom('fast');

  it('maps every button to its digital bit (not the analog pressure bytes)', () => {
    expect(profile.buttons).toEqual({
      blue: { byte: 0, mask: 0x01, value: 0x01 },
      green: { byte: 0, mask: 0x02, value: 0x02 },
      red: { byte: 0, mask: 0x04, value: 0x04 },
      euphoria: { byte: 0, mask: 0x08, value: 0x08 },
      select: { byte: 1, mask: 0x01, value: 0x01 },
      start: { byte: 1, mask: 0x02, value: 0x02 },
      ps: { byte: 1, mask: 0x10, value: 0x10 },
      up: { byte: 2, mask: 0x0f, value: 0 },
      right: { byte: 2, mask: 0x0f, value: 2 },
      down: { byte: 2, mask: 0x0f, value: 4 },
      left: { byte: 2, mask: 0x0f, value: 6 },
    });
  });

  it('finds platter, fader and the endless knob despite rest jitter', () => {
    expect(profile.axes.platter).toMatchObject({ byte: 6, width: 8, center: 128 });
    expect(profile.axes.platter!.max).toBeGreaterThan(128); // forward = positive
    expect(profile.axes.fader).toMatchObject({
      byte: 21,
      width: 16,
      littleEndian: true,
      bitMask: 0x3ff,
      min: 0,
      max: 1023,
    });
    expect(profile.axes.fader!.center).toBeGreaterThan(500);
    expect(profile.axes.fader!.center).toBeLessThan(530);
    expect(profile.axes.knob).toMatchObject({
      byte: 19,
      width: 16,
      littleEndian: true,
      bitMask: 0x3ff,
      wraps: true,
    });
    expect(profileWarnings(profile, analysis)).toEqual([]);
  });

  it('gives the same layout with slow platter recordings', () => {
    const slow = profileFrom('slow').profile;
    expect(slow.buttons).toEqual(profile.buttons);
    expect(slow.axes.platter).toMatchObject({ byte: 6, center: 128 });
    expect(slow.axes.platter!.max).toBeGreaterThan(128);
  });

  it('decodes chords without phantom buttons', () => {
    const pressedIn = (id: string) => {
      const seen = new Set<string>();
      for (const r of step(id))
        for (const [b, m] of Object.entries(profile.buttons))
          if (isButtonPressed(r, m)) seen.add(b);
      return [...seen].sort();
    };
    expect(pressedIn('green+red+blue')).toEqual(['blue', 'green', 'red']);
    expect(pressedIn('green+blue')).toEqual(['blue', 'green']);
    expect(pressedIn('up')).toEqual(['up']);
    expect(pressedIn('right')).toEqual(['right']);
    expect(pressedIn('rest')).toEqual([]);
  });

  it('platter: spinning forward reads positive, backward negative', () => {
    const p = profile.axes.platter!;
    // Median of the moving samples (the platter also reports 0s and rare spikes).
    const medianMoving = (id: string) => {
      const v = step(id)
        .map((r) => normalizeSigned(readAxisRaw(r, p)!, p))
        .filter((x) => x !== 0)
        .sort((a, b) => a - b);
      return v[Math.floor(v.length / 2)]!;
    };
    expect(medianMoving('platter-fwd-fast')).toBeGreaterThan(0.5);
    expect(medianMoving('platter-bwd-fast')).toBeLessThan(-0.5);
    expect(medianMoving('platter-fwd-slow')).toBeGreaterThan(0.3);
  });

  it('jitter filter: fader and knob stay still at rest, ends and centre are exact', () => {
    const run = (id: string, a: AxisMapping) => {
      let prev: number | undefined;
      const emitted: number[] = [];
      for (const r of step(id)) {
        const next = filterAxis(prev, readAxisRaw(r, a)!, a);
        if (next !== undefined) {
          prev = next;
          emitted.push(next);
        }
      }
      return emitted;
    };
    const fader = profile.axes.fader!;
    const knob = profile.axes.knob!;
    expect(fader.deadband).toBeGreaterThanOrEqual(8);
    expect(fader.deadband).toBeLessThanOrEqual(20);
    expect(knob.deadband).toBeGreaterThanOrEqual(8);
    expect(run('rest', fader)).toHaveLength(1); // only the initial value
    expect(run('rest', knob)).toHaveLength(1);
    expect(run('fader-center', fader).map((v) => normalizeUnit(v, fader))).toEqual([0.5]);
    expect(run('fader-left', fader).map((v) => normalizeUnit(v, fader))).toEqual([0]);
    expect(run('fader-right', fader).map((v) => normalizeUnit(v, fader))).toEqual([1]);
    // A real sweep still produces a smooth stream of values (in this capture only the knob
    // was actually swept: during 'fader-sweep' the fader stayed at the centre).
    expect(run('knob-sweep', knob).length).toBeGreaterThan(50);
  });
});
