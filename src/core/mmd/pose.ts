/**
 * PMX characters (M22): the parts of a model that need no three.js: how tall it stands, which
 * bones move each vertex, where a texture lives. Pure, tested on the real model.
 */
import type { Pmx, PmxVertex } from 'mmd-parser';

export interface Fit {
  /** Multiplies every coordinate. */
  scale: number;
  /** Added to the height after scaling, so the feet stand on y = 0. */
  lift: number;
}

/** Scale and lift that stand the model on y = 0 with the given height (scene units). */
export function fitHeight(pmx: Pmx, height: number): Fit {
  let min = Infinity;
  let max = -Infinity;
  for (const v of pmx.vertices) {
    const y = v.position[1];
    if (y < min) min = y;
    if (y > max) max = y;
  }
  const span = max - min;
  if (!(span > 0)) return { scale: 1, lift: 0 };
  const scale = height / span;
  return { scale, lift: -min * scale };
}

/** The index of the first of these bone names that the model has, or -1. PMX names are Japanese. */
export function boneIndex(pmx: Pmx, names: readonly string[]): number {
  for (const n of names) {
    const i = pmx.bones.findIndex((b) => b.name === n);
    if (i >= 0) return i;
  }
  return -1;
}

export interface Skin {
  index: [number, number, number, number];
  weight: [number, number, number, number];
}

/** The bones of a vertex in four slots, weights summing to 1 (unused slots: bone 0, weight 0). */
export function skinOf(v: PmxVertex): Skin {
  const ids: readonly number[] = v.skinIndices;
  const ws: readonly number[] = v.skinWeights;
  const index = [0, 0, 0, 0];
  const weight = [0, 0, 0, 0];
  for (let i = 0; i < Math.min(4, ids.length); i++) {
    index[i] = ids[i] ?? 0;
    weight[i] = ws[i] ?? 0;
  }
  const sum = weight.reduce((a, b) => a + b, 0);
  const norm = sum > 0 ? weight.map((w) => w / sum) : weight;
  return {
    index: index as Skin['index'],
    weight: norm as Skin['weight'],
  };
}

/**
 * The file a model names (relative to the folder of the model file, with `\` or `/`), if it
 * stays inside the mod folder `root`; null otherwise. The result uses `/`.
 */
export function resolveInside(root: string, base: string, rel: string): string | null {
  const parts: string[] = [];
  for (const p of [...base.split(/[\\/]/), ...rel.split(/[\\/]/)]) {
    if (p === '' || p === '.') continue;
    if (p === '..') {
      if (parts.length === 0) return null;
      parts.pop();
    } else parts.push(p);
  }
  const rootParts = root.split(/[\\/]/).filter((p) => p !== '');
  if (parts.length < rootParts.length) return null;
  const inside = rootParts.every((p, i) => p.toLowerCase() === (parts[i] ?? '').toLowerCase());
  return inside ? parts.join('/') : null;
}
