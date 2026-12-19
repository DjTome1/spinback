import { describe, expect, it } from 'vitest';
import { md5Hex } from '../../src/core/util/md5';
import { createRng, seedFromMd5 } from '../../src/core/util/rng';

describe('md5', () => {
  it('matches RFC 1321 test vectors', () => {
    expect(md5Hex('')).toBe('d41d8cd98f00b204e9800998ecf8427e');
    expect(md5Hex('abc')).toBe('900150983cd24fb0d6963f7d28e17f72');
    expect(md5Hex('message digest')).toBe('f96b697d7cb7938d525a2f31aaf161d0');
    expect(
      md5Hex('12345678901234567890123456789012345678901234567890123456789012345678901234567890'),
    ).toBe('57edf4a22be3c955ac49da2e2107b67a');
    expect(md5Hex(new Uint8Array(1000).fill(0x61))).toBe('cabe45dcc9ae5b66ba86600cca6b8ba8');
  });
});

describe('rng', () => {
  it('is deterministic and in [0, 1)', () => {
    const a = createRng(seedFromMd5('900150983cd24fb0d6963f7d28e17f72'));
    const b = createRng(seedFromMd5('900150983cd24fb0d6963f7d28e17f72'));
    const xs = Array.from({ length: 1000 }, () => a());
    expect(xs).toEqual(Array.from({ length: 1000 }, () => b()));
    expect(xs.every((x) => x >= 0 && x < 1)).toBe(true);
    expect(createRng(1)()).not.toBe(createRng(2)());
  });
});
