import { describe, expect, it } from 'vitest';
import {
  computeBaseline,
  detectButton,
  detectKnob,
  detectPlatter,
  detectRangeAxis,
  findButtonConflicts,
  locateAxis,
  type Report,
  wrapDelta,
} from '../../src/core/controller/detect';
import { isButtonPressed, normalizeSigned, readAxisRaw } from '../../src/core/controller/profile';

/**
 * A synthetic 27-byte controller (NOT the real dongle layout — that is discovered at runtime):
 *  byte 0: buttons bitfield (bit1 = "A", bit2 = "B"), byte 1 bit0 = active-low button
 *  byte 2: hat switch low nibble (0x08 = neutral), high nibble = unrelated bits
 *  byte 6: 8-bit signed-offset axis centred at 0x80
 *  byte 10: noisy byte (random jitter)
 *  byte 13: analog pressure for "A"
 *  bytes 19-20: 10-bit little-endian axis
 *  bytes 22-23: 10-bit big-endian axis
 */
function rest(): number[] {
  const r = new Array(27).fill(0);
  r[1] = 0x01;
  r[2] = 0x08;
  r[6] = 0x80;
  r[19] = 0x00;
  r[20] = 0x02; // 512
  r[22] = 0x02;
  r[23] = 0x00; // 512 BE
  return r;
}

let seed = 1;
function rnd(): number {
  seed = (seed * 1103515245 + 12345) & 0x7fffffff;
  return seed / 0x7fffffff;
}

function samples(n: number, mutate: (r: number[], i: number) => void): Report[] {
  const out: Report[] = [];
  for (let i = 0; i < n; i++) {
    const r = rest();
    r[10] = Math.floor(rnd() * 4); // noise on bits 0-1
    mutate(r, i);
    out.push(r);
  }
  return out;
}

const set10le = (r: number[], v: number) => {
  r[19] = v & 0xff;
  r[20] = (v >> 8) & 0x03;
};
const set10be = (r: number[], v: number) => {
  r[22] = (v >> 8) & 0x03;
  r[23] = v & 0xff;
};

const base = computeBaseline(samples(100, () => {}));

describe('computeBaseline', () => {
  it('finds rest values and noisy bits', () => {
    expect(base.mode[6]).toBe(0x80);
    expect(base.noise[10]).toBe(0x03);
    expect(base.noise[6]).toBe(0);
  });
});

describe('detectButton', () => {
  it('detects a plain bit button and prefers it over the pressure byte', () => {
    const rec = samples(80, (r, i) => {
      if (i > 5) {
        r[0] = 0x02;
        r[13] = 0xff;
      }
    });
    const [best] = detectButton(base, rec);
    expect(best?.kind).toBe('bit');
    expect(best?.mapping).toEqual({ byte: 0, mask: 0x02, value: 0x02 });
  });

  it('detects an active-low button', () => {
    const rec = samples(50, (r) => (r[1] = 0x00));
    expect(detectButton(base, rec)[0]?.mapping).toEqual({ byte: 1, mask: 0x01, value: 0x00 });
  });

  it('detects hat-switch directions as nibble values', () => {
    for (const dir of [0, 2, 4, 6]) {
      const rec = samples(50, (r) => (r[2] = dir));
      const [best] = detectButton(base, rec);
      expect(best?.kind).toBe('hat');
      expect(best?.mapping).toEqual({ byte: 2, mask: 0x0f, value: dir });
      // Hat "up" must not match neutral or "right".
      expect(isButtonPressed(rest(), best!.mapping)).toBe(false);
    }
  });

  it('ignores noise and returns nothing when nothing is pressed', () => {
    expect(
      detectButton(
        base,
        samples(50, () => {}),
      ),
    ).toEqual([]);
  });

  it('ignores a button tapped for too short a time', () => {
    const rec = samples(100, (r, i) => {
      if (i < 2) r[0] = 0x04;
    });
    expect(detectButton(base, rec)).toEqual([]);
  });
});

describe('axes', () => {
  it('locates an 8-bit platter and its direction', () => {
    const fwd = samples(60, (r, i) => (r[6] = 0x80 + Math.min(40, i)));
    const bwd = samples(60, (r, i) => (r[6] = 0x80 - Math.min(35, i)));
    const det = detectPlatter(base, fwd, bwd)!;
    expect(det.warnings).toEqual([]);
    expect(det.mapping).toMatchObject({ byte: 6, width: 8, center: 0x80, max: 0xa8, min: 0x58 });
    expect(normalizeSigned(0xa8, det.mapping)).toBe(1);
    expect(normalizeSigned(0x58, det.mapping)).toBe(-1);
    expect(normalizeSigned(0x80, det.mapping)).toBe(0);
  });

  it('handles a reversed platter (forward = lower values)', () => {
    const fwd = samples(60, (r) => (r[6] = 0x60));
    const bwd = samples(60, (r) => (r[6] = 0xa0));
    const m = detectPlatter(base, fwd, bwd)!.mapping;
    expect(normalizeSigned(0x60, m)).toBe(1);
    expect(normalizeSigned(0xa0, m)).toBe(-1);
  });

  it('detects a two-complement platter centred at 0', () => {
    const zeroBase = computeBaseline(samples(50, (r) => (r[6] = 0)));
    const fwd = samples(40, (r) => (r[6] = 20));
    const bwd = samples(40, (r) => (r[6] = 256 - 20));
    const m = detectPlatter(zeroBase, fwd, bwd)!.mapping;
    expect(m.encoding).toBe('twosComplement');
    expect(readAxisRaw([0, 0, 0, 0, 0, 0, 0xec], m)).toBe(-20);
    expect(normalizeSigned(-20, m)).toBe(-1);
  });

  it('locates a 10-bit little-endian fader with left/centre/right', () => {
    const left = samples(40, (r) => set10le(r, 3));
    const mid = samples(40, (r) => set10le(r, 512));
    const right = samples(40, (r) => set10le(r, 1020));
    const det = detectRangeAxis(base, left, right, mid)!;
    expect(det.warnings).toEqual([]);
    expect(det.mapping).toMatchObject({
      byte: 19,
      width: 16,
      littleEndian: true,
      bitMask: 0x3ff,
      min: 3,
      center: 512,
      max: 1020,
    });
  });

  it('locates a 10-bit big-endian knob with min/max only', () => {
    const lo = samples(40, (r) => set10be(r, 10));
    const hi = samples(40, (r) => set10be(r, 1000));
    const m = detectRangeAxis(base, lo, hi)!.mapping;
    expect(m).toMatchObject({ byte: 22, width: 16, littleEndian: false, min: 10, max: 1000 });
    expect(m.center).toBe(505);
  });

  it('skips excluded bytes', () => {
    const recs = [samples(30, (r) => (r[6] = 0x90)), samples(30, (r) => (r[6] = 0x70))];
    expect(locateAxis(base, recs)?.byte).toBe(6);
    expect(locateAxis(base, recs, new Set([6]))).toBeNull();
  });

  it('warns when the axis did not move', () => {
    const same = samples(30, (r) => set10le(r, 700));
    const other = samples(30, (r) => set10le(r, 700));
    // Both ends read the same value: no axis.
    expect(detectRangeAxis(base, same, other)).toBeNull();
  });
});

describe('detectKnob', () => {
  const sweep = (values: number[]) =>
    values.map((v) => {
      const r = rest();
      set10le(r, v);
      return r;
    });
  it('detects an endless knob that wraps, clockwise increasing', () => {
    const vals: number[] = [];
    for (let v = 700; v < 1400; v += 7) vals.push(v % 1024);
    for (let v = 1400; v > 700; v -= 7) vals.push(v % 1024);
    const det = detectKnob(base, sweep(vals))!;
    expect(det.mapping).toMatchObject({ byte: 19, width: 16, wraps: true, min: 0, max: 0x3ff });
  });
  it('detects a bounded knob turned clockwise = decreasing', () => {
    const vals: number[] = [];
    for (let v = 900; v > 100; v -= 8) vals.push(v);
    for (let v = 100; v < 900; v += 8) vals.push(v);
    const det = detectKnob(base, sweep(vals))!;
    expect(det.mapping.wraps).toBe(false);
    expect(det.mapping.min).toBeGreaterThan(det.mapping.max);
  });
  it('wrapDelta takes the short way round', () => {
    expect(wrapDelta(1020, 3, 1024)).toBe(7);
    expect(wrapDelta(3, 1020, 1024)).toBe(-7);
    expect(wrapDelta(10, 20, 1024)).toBe(10);
  });
});

describe('findButtonConflicts', () => {
  it('reports buttons with identical mappings', () => {
    const m = { byte: 0, mask: 1, value: 1 };
    expect(
      findButtonConflicts({ buttons: { green: m, red: { ...m }, blue: { ...m, mask: 2 } } }),
    ).toEqual([['green', 'red']]);
  });
});
