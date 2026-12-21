import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import type { Pmx, PmxVertex } from 'mmd-parser';
import { boneIndex, fitHeight, resolveInside, skinOf } from '../../src/core/mmd/pose';

describe('PMX pose helpers', () => {
  it('stands the model on the floor with the wanted height', () => {
    const pmx = { vertices: [{ position: [0, 2, 0] }, { position: [0, 12, 0] }] } as unknown as Pmx;
    const fit = fitHeight(pmx, 2.9);
    expect(fit.scale).toBeCloseTo(0.29);
    expect(2 * fit.scale + fit.lift).toBeCloseTo(0);
    expect(12 * fit.scale + fit.lift).toBeCloseTo(2.9);
  });

  it('finds the first bone of a list of names', () => {
    const pmx = { bones: [{ name: 'a' }, { name: 'b' }] } as unknown as Pmx;
    expect(boneIndex(pmx, ['x', 'b', 'a'])).toBe(1);
    expect(boneIndex(pmx, ['x'])).toBe(-1);
  });

  it('pads and normalises the weights of a vertex', () => {
    const v = { skinIndices: [3, 7], skinWeights: [0.25, 0.75] } as unknown as PmxVertex;
    expect(skinOf(v)).toEqual({ index: [3, 7, 0, 0], weight: [0.25, 0.75, 0, 0] });
    const one = { skinIndices: [5], skinWeights: [1] } as unknown as PmxVertex;
    expect(skinOf(one).weight).toEqual([1, 0, 0, 0]);
  });

  it('keeps textures inside the mod folder only', () => {
    const root = 'C:/Users/x/AppData/Roaming/Spinback/mods/pack';
    const base = `${root}/PMX`;
    expect(resolveInside(root, base, '..\\texture\\a.png')).toBe(`${root}/texture/a.png`);
    expect(resolveInside(root, base, '../texture/a.png')).toBe(`${root}/texture/a.png`);
    expect(resolveInside(root, base, '..\\..\\secret.png')).toBeNull();
    expect(resolveInside(root, base, '..\\..\\pack-other\\x.png')).toBeNull();
  });
});

/** The real model, when its path is given: `SPINBACK_TEST_PMX=<path to .pmx>`. */
const pmxPath = process.env.SPINBACK_TEST_PMX;
describe.skipIf(!pmxPath)('the real PMX model', () => {
  it('reads its bones, materials and textures', async () => {
    const { Parser } = await import('mmd-parser');
    const buf = readFileSync(pmxPath!);
    const pmx = new Parser().parsePmx(
      buf.buffer.slice(buf.byteOffset, buf.byteOffset + buf.byteLength),
      true,
    );
    expect(pmx.metadata.boneCount).toBe(pmx.bones.length);
    expect(pmx.materials.reduce((a, m) => a + m.faceCount, 0)).toBe(pmx.faces.length);
    const fit = fitHeight(pmx, 2.9);
    const ys = pmx.vertices.map((v) => v.position[1] * fit.scale + fit.lift);
    expect(Math.min(...ys)).toBeCloseTo(0);
    expect(Math.max(...ys)).toBeCloseTo(2.9);
    for (const names of [
      ['センター'],
      ['上半身'],
      ['頭'],
      ['右腕'],
      ['右ひじ'],
      ['左腕'],
      ['左ひじ'],
    ])
      expect(boneIndex(pmx, names), names[0]).toBeGreaterThanOrEqual(0);
    expect(pmx.textures.length).toBeGreaterThan(0);
  });
});
