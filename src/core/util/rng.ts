/** Small seeded PRNG (mulberry32): same seed → same sequence, on every platform. */

export type Rng = () => number;

export function createRng(seed: number): Rng {
  let s = seed >>> 0;
  return () => {
    s = (s + 0x6d2b79f5) >>> 0;
    let t = s;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/** 32-bit seed from an MD5 hex string (its first 8 hex digits). */
export function seedFromMd5(md5hex: string): number {
  return parseInt(md5hex.slice(0, 8), 16) >>> 0;
}
