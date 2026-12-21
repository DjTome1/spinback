import * as THREE from 'three';
import { describe, expect, it } from 'vitest';
import { capOf, headOf } from '../../src/scene/modelParts';

describe('parts of a mod model', () => {
  it('finds the sinking part of a pad by its node name', () => {
    const pad = new THREE.Group();
    const base = new THREE.Mesh(new THREE.BoxGeometry(1, 0.1, 1));
    base.name = 'frame';
    const cap = new THREE.Mesh(new THREE.BoxGeometry(0.5, 0.1, 0.5));
    cap.name = 'cap';
    pad.add(base, cap);
    expect(capOf(pad)).toBe(cap);
    expect(capOf(new THREE.Group())).toBeNull();
  });

  it('makes the head of a note as wide as asked, centred, with the root transform applied', () => {
    const root = new THREE.Group();
    root.scale.setScalar(3);
    root.position.set(5, 2, -4);
    root.add(new THREE.Mesh(new THREE.BoxGeometry(2, 0.4, 6)));
    const geo = headOf(root, 0.7);
    expect(geo).not.toBeNull();
    geo!.computeBoundingBox();
    const b = geo!.boundingBox!;
    expect(b.max.z - b.min.z).toBeCloseTo(0.7);
    expect(b.max.x - b.min.x).toBeCloseTo(0.7 * (2 / 6));
    expect((b.max.x + b.min.x) / 2).toBeCloseTo(0);
    expect((b.max.z + b.min.z) / 2).toBeCloseTo(0);
  });

  it('has no head without a mesh', () => {
    expect(headOf(new THREE.Group(), 0.7)).toBeNull();
  });
});
