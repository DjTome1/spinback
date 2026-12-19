import { describe, expect, it } from 'vitest';
import {
  analyzeRecordings,
  assembleProfile,
  profileWarnings,
  STEP_ORDER,
  type Recordings,
} from '../../src/core/controller/wizard';
import { validateProfile } from '../../src/core/controller/profile';

// Synthetic layout: buttons in byte 0 bits, hat in byte 2, platter byte 6, fader 19-20 LE, knob 22.
function rest(): number[] {
  const r = new Array(24).fill(0);
  r[2] = 0x0f;
  r[6] = 0x80;
  r[20] = 0x02;
  r[22] = 0x40;
  return r;
}
const rec = (fn: (r: number[]) => void, n = 30): number[][] =>
  Array.from({ length: n }, () => {
    const r = rest();
    fn(r);
    return r;
  });

function fullRecordings(): Recordings {
  return {
    baseline: rec(() => {}),
    green: rec((r) => (r[0] = 0x01)),
    red: rec((r) => (r[0] = 0x02)),
    blue: rec((r) => (r[0] = 0x04)),
    euphoria: rec((r) => (r[0] = 0x08)),
    start: rec((r) => (r[1] = 0x02)),
    select: rec((r) => (r[1] = 0x01)),
    up: rec((r) => (r[2] = 0x00)),
    down: rec((r) => (r[2] = 0x04)),
    left: rec((r) => (r[2] = 0x06)),
    right: rec((r) => (r[2] = 0x02)),
    platterFwd: rec((r) => (r[6] = 0xa0)),
    platterBwd: rec((r) => (r[6] = 0x60)),
    faderL: rec((r) => {
      r[19] = 0;
      r[20] = 0;
    }),
    faderC: rec(() => {}),
    faderR: rec((r) => {
      r[19] = 0xff;
      r[20] = 0x03;
    }),
    knobSweep: [
      ...Array.from({ length: 40 }, (_, i) => rec((r) => (r[22] = 0x40 + i * 4), 1)[0]!),
      ...Array.from({ length: 40 }, (_, i) => rec((r) => (r[22] = 0xff - i * 6), 1)[0]!),
    ],
  };
}

describe('wizard', () => {
  it('has unique steps starting with the baseline', () => {
    expect(STEP_ORDER[0]).toBe('baseline');
    expect(new Set(STEP_ORDER).size).toBe(STEP_ORDER.length);
  });

  it('builds a complete, valid profile from recordings', () => {
    const analysis = analyzeRecordings(fullRecordings());
    const p = assembleProfile({ vendorId: 0x1234, productId: 0x5678 }, analysis, {}, 'now');
    expect(validateProfile(p)).toEqual([]);
    expect(p.buttons.green).toEqual({ byte: 0, mask: 1, value: 1 });
    expect(p.buttons.left).toEqual({ byte: 2, mask: 0x0f, value: 6 });
    expect(p.buttons.ps).toBeUndefined();
    expect(p.axes.platter).toMatchObject({ byte: 6, center: 0x80, max: 0xa0, min: 0x60 });
    expect(p.axes.fader).toMatchObject({ byte: 19, width: 16, min: 0, center: 512, max: 1023 });
    expect(p.axes.knob).toMatchObject({ byte: 22, width: 8, wraps: false });
    expect(p.axes.knob!.max).toBeGreaterThan(p.axes.knob!.min);
    expect(profileWarnings(p, analysis)).toEqual([]);
  });

  it('warns about missing mandatory controls and duplicates', () => {
    const r = fullRecordings();
    delete r.platterFwd;
    r.red = r.green;
    const analysis = analyzeRecordings(r);
    const p = assembleProfile({ vendorId: 1, productId: 2 }, analysis);
    const w = profileWarnings(p, analysis);
    expect(w).toContain('manca il piatto: è obbligatorio');
    expect(w.some((s) => s.includes('green, red'))).toBe(true);
  });

  it('yields nothing without a baseline', () => {
    const r = fullRecordings();
    delete r.baseline;
    expect(analyzeRecordings(r).buttons).toEqual({});
  });
});
