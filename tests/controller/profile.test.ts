import { describe, expect, it } from 'vitest';
import {
  filterAxis,
  normalizeSigned,
  normalizeUnit,
  readAxisRaw,
  validateProfile,
  type AxisMapping,
} from '../../src/core/controller/profile';

const axis = (over: Partial<AxisMapping> = {}): AxisMapping => ({
  byte: 0,
  width: 8,
  littleEndian: true,
  bitMask: 0xff,
  encoding: 'unsigned',
  min: 0,
  center: 128,
  max: 255,
  ...over,
});

describe('readAxisRaw', () => {
  it('reads 8-bit, 16-bit LE/BE and masks', () => {
    expect(readAxisRaw([0x7f], axis())).toBe(0x7f);
    expect(readAxisRaw([0x34, 0xf2], axis({ width: 16, bitMask: 0x3ff }))).toBe(0x234);
    expect(
      readAxisRaw([0x02, 0x34], axis({ width: 16, littleEndian: false, bitMask: 0x3ff })),
    ).toBe(0x234);
  });
  it('returns undefined for short reports', () => {
    expect(readAxisRaw([1], axis({ byte: 1 }))).toBeUndefined();
    expect(readAxisRaw([1], axis({ width: 16 }))).toBeUndefined();
  });
  it('decodes two complement', () => {
    expect(readAxisRaw([0xff], axis({ encoding: 'twosComplement' }))).toBe(-1);
    expect(readAxisRaw([0x7f], axis({ encoding: 'twosComplement' }))).toBe(127);
  });
});

describe('normalize', () => {
  it('is piecewise linear and clamped', () => {
    const a = { min: 0, center: 100, max: 1000 };
    expect(normalizeSigned(100, a)).toBe(0);
    expect(normalizeSigned(550, a)).toBe(0.5);
    expect(normalizeSigned(50, a)).toBe(-0.5);
    expect(normalizeSigned(5000, a)).toBe(1);
    expect(normalizeUnit(0, a)).toBe(0);
    expect(normalizeUnit(1000, a)).toBe(1);
  });
  it('handles degenerate axes', () => {
    expect(normalizeSigned(5, { min: 5, center: 5, max: 5 })).toBe(0);
    expect(normalizeSigned(9, { min: 5, center: 5, max: 5 })).toBe(0);
  });
});

describe('validateProfile', () => {
  it('accepts a valid profile', () => {
    expect(
      validateProfile({
        version: 1,
        device: { vendorId: 1, productId: 2 },
        buttons: { green: { byte: 0, mask: 1, value: 1 } },
        axes: { fader: axis() },
        createdAt: '',
      }),
    ).toEqual([]);
  });
  it('rejects garbage', () => {
    expect(validateProfile(null).length).toBe(1);
    expect(
      validateProfile({ version: 2, device: {}, buttons: { purple: {} }, axes: { x: {} } }).length,
    ).toBe(6);
  });
});

describe('filterAxis', () => {
  const fader = axis({ width: 16, bitMask: 0x3ff, min: 0, center: 512, max: 1023, deadband: 10 });
  it('ignores jitter, snaps to anchors, follows real moves', () => {
    expect(filterAxis(undefined, 505, fader)).toBe(512); // snapped to centre
    expect(filterAxis(512, 518, fader)).toBeUndefined();
    expect(filterAxis(512, 530, fader)).toBe(530);
    expect(filterAxis(530, 536, fader)).toBeUndefined();
    expect(filterAxis(700, 1016, fader)).toBe(1023);
    expect(filterAxis(1023, 1020, fader)).toBeUndefined();
  });
  it('is wrap-aware for endless knobs', () => {
    const knob = axis({ width: 16, bitMask: 0x3ff, min: 0, max: 1023, wraps: true, deadband: 10 });
    expect(filterAxis(1020, 3, knob)).toBeUndefined(); // 7 steps across the wrap
    expect(filterAxis(1020, 20, knob)).toBe(20);
  });
  it('without deadband passes every change through', () => {
    expect(filterAxis(10, 11, axis())).toBe(11);
    expect(filterAxis(10, 10, axis())).toBeUndefined();
  });
});
