import { describe, expect, it } from 'vitest';
import { changedBytes, fromHex, toHex } from '../../src/core/controller/capture';

describe('capture helpers', () => {
  it('round-trips hex', () => {
    const r = [0, 1, 0x7f, 0x80, 0xff];
    expect(toHex(r)).toBe('00017f80ff');
    expect(fromHex(toHex(r))).toEqual(r);
  });

  it('lists changed bytes with their bits and values', () => {
    const reports = [
      [0x00, 0x08, 0x80],
      [0x02, 0x08, 0x80],
      [0x00, 0x08, 0x90],
    ];
    expect(changedBytes(reports)).toEqual([
      { byte: 0, mask: 0x02, values: [0x00, 0x02] },
      { byte: 2, mask: 0x10, values: [0x80, 0x90] },
    ]);
    expect(changedBytes([])).toEqual([]);
  });
});
