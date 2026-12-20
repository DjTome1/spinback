/** An oasis at sunset: dunes, palms, a pond, clay houses and a canopy over the booth. */
import * as THREE from 'three';
import type { LocationDef } from '../set';
import {
  additive,
  ball,
  Batch,
  box,
  capsule,
  haloTexture,
  matte,
  puck,
  skyDome,
  unlit,
} from '../toy';

const POND = { x: 7.9, z: 0.3, rx: 3, rz: 1.9 };

function dune(d: number, x: number, z: number): number {
  if (d < 15 || z > 8) return 0;
  const wave = 2 + 1.9 * Math.sin(x * 0.12 + z * 0.05) + 1.3 * Math.sin(z * 0.16 - x * 0.07);
  return Math.min(1, (d - 15) / 12) * wave;
}

function palmGeometry(): THREE.BufferGeometry {
  const p = new Batch();
  for (let i = 0; i < 8; i++) {
    const ring = puck(0.2 - i * 0.008, 0.25 - i * 0.008, 0.58, 10, 0.06);
    const lean = Math.pow(i / 7, 2) * 0.8;
    p.add(ring, i % 2 ? 0x9a6a42 : 0xa97848, lean, 0.28 + i * 0.5, 0, { rz: -i * 0.035 });
  }
  for (let i = 0; i < 9; i++) {
    const a = (i / 9) * Math.PI * 2;
    for (let k = 0; k < 4; k++) {
      const r = 0.35 + k * 0.5;
      const y = 4.25 + 0.2 * k - 0.16 * k * k;
      p.add(
        ball(0.34, 10),
        k % 2 ? 0x4f9a5a : 0x5fae62,
        0.8 + Math.cos(a) * r,
        y,
        Math.sin(a) * r,
        {
          ry: -a,
          rz: 0.25 - k * 0.3,
          s: [1.15, 0.2, 0.62 - k * 0.1],
        },
      );
    }
  }
  for (let i = 0; i < 3; i++)
    p.add(ball(0.17, 10), 0x7a4b2e, 0.8 + Math.cos(i * 2.1) * 0.25, 4, Math.sin(i * 2.1) * 0.25);
  return p.geometry();
}

export const desert: LocationDef = {
  light: {
    sky: 0xffd9b8,
    ground: 0xb5764a,
    hemi: 1.35,
    sun: 0xffc27a,
    sunIntensity: 2.6,
    sunPos: [9, 8, 7],
    exposure: 0.95,
    fog: { color: 0xe59a6c, near: 28, far: 82 },
  },
  screen: { y: 4.1, z: -6.4, frame: true },
  build(set) {
    set.add(skyDome(['#4a5aa8', '#9a7ab8', '#ee9a88', '#ffbf7a', '#ffe0a0']));
    set.land(0xe2a868, dune, 0xeebb7c);
    set.stage(0xb5653f, 0xf0d2a0);
    const g = set.ground;

    const palms = [
      [-8.4, -4.6, 1.5],
      [-10.4, -2.4, 1.2],
      [8.6, -5.2, 1.55],
      [11, -3.2, 1.25],
      [12.8, -6.4, 1.6],
      [-13.4, -7, 1.7],
      [-6.6, -8.4, 1.45],
      [5.6, -9, 1.5],
      [15.6, -2, 1.3],
      [-16, -3, 1.35],
    ] as const;
    set.scatter(
      palmGeometry(),
      palms.map(([x, z, s]) => ({ x, z, s })),
    );

    const b = new Batch();
    // Clay houses, some with a dome.
    for (const [x, z, w, h, dome] of [
      [-18, -15, 5, 4, true],
      [-12.6, -17, 4, 5.6, false],
      [13.5, -16, 5, 4.6, true],
      [19, -14, 4.4, 3.4, false],
      [7.6, -19, 4, 6.4, true],
    ] as const) {
      const y = dune(Math.hypot(x, z), x, z) + g - 0.4;
      b.add(box(w, h, w, 0.45, 4), 0xd98a58, x, y + h / 2, z, { shade: 0.65 });
      b.add(box(w + 0.35, 0.4, w + 0.35, 0.18, 3), 0xeab07a, x, y + h, z);
      if (dome) b.add(ball(w * 0.36, 20), 0x4fb0a0, x, y + h + 0.1, z);
      b.add(box(0.9, 1.5, 0.2, 0.1), 0x6a3a34, x, y + 1.1, z + w / 2 + 0.02, { shade: 1 });
    }
    // Cacti.
    for (const [x, z, s] of [
      [-5.8, -6.4, 1],
      [12.2, 1, 0.8],
      [-12.8, 3.6, 1.15],
      [17, -6, 1.3],
    ] as const) {
      b.add(capsule(0.34, 1.5, 14), 0x5f9a58, x, g + s, z, { s });
      for (const k of [-1, 1]) {
        const y = g + (1 + k * 0.2) * s;
        b.add(capsule(0.17, 0.4, 10), 0x5f9a58, x + k * 0.48 * s, y, z, { rz: Math.PI / 2, s });
        b.add(capsule(0.17, 0.5, 10), 0x6cab62, x + k * 0.72 * s, y + 0.35 * s, z, { s });
      }
      b.add(ball(0.14, 8), 0xff7a9a, x, g + 2.15 * s, z, { shade: 1 });
    }
    // Stones around the pond.
    for (let i = 0; i < 22; i++) {
      const a = (i / 22) * Math.PI * 2;
      const [x, z] = [POND.x + Math.cos(a) * POND.rx, POND.z + Math.sin(a) * POND.rz];
      b.add(ball(0.36, 10), i % 2 ? 0xc98f62 : 0xb87f58, x, g + 0.08, z, { s: [1, 0.6, 1] });
    }
    // Poles of the canopy.
    for (const x of [-6.3, 6.3])
      for (const z of [-3, 2.2]) b.add(puck(0.13, 0.16, 5.3, 10, 0.04), 0x8f5a38, x, 2.65, z);
    set.add(b.mesh());

    const cloth = new Batch();
    for (let i = 0; i < 9; i++) {
      const x = -5.6 + i * 1.4;
      const arc = (x / 6.3) * (Math.PI / 2);
      const y = 5.15 + 0.85 * Math.cos(arc);
      const tint = i % 2 ? 0xfff1dc : 0xe2603c;
      cloth.add(box(1.46, 0.12, 5.7, 0.05), tint, x, y, -0.4, {
        rz: -0.21 * Math.sin(arc),
        shade: 1,
      });
      cloth.add(ball(0.2, 10), i % 2 ? 0xe2603c : 0xffc94a, x, y - 0.22, 2.45);
    }
    set.add(cloth.mesh());

    const water = set.add(
      new THREE.Mesh(
        new THREE.CircleGeometry(1, 40).rotateX(-Math.PI / 2),
        matte({ color: 0x3fb8c4, roughness: 0.12, emissive: 0x0f5a66, emissiveIntensity: 0.5 }),
      ),
    );
    water.scale.set(POND.rx, 1, POND.rz);
    water.position.set(POND.x, g + 0.06, POND.z);
    set.jeep(-10.6, 2.6, 0.7, 0x4f9a8a);

    // The sun on the horizon.
    const disc = unlit({ color: 0xfff0c0, toneMapped: false });
    set.add(new THREE.Mesh(new THREE.CircleGeometry(6, 48), disc)).position.set(16, 9, -78);
    const haloMat = additive(0xffb060, 0.55, { map: haloTexture() });
    const halo = set.add(new THREE.Mesh(new THREE.PlaneGeometry(60, 60), haloMat));
    halo.position.set(16, 9, -76);
    set.onFrame((f) => halo.scale.setScalar(1 + f.punch * 0.07));

    const v = (x: number, y: number, z: number) => new THREE.Vector3(x, y, z);
    set.stringLights([
      [v(-6.3, 5.2, 2.3), v(6.3, 5.2, 2.3), 0.35],
      [v(-6.3, 5.2, 2.3), v(-10, g + 5.4, -2.4), 0.5],
      [v(6.3, 5.2, 2.3), v(11, g + 5.6, -3.2), 0.5],
    ]);
    set.washes(10);
    set.dots(set.full ? 60 : 20, 0xffe0a8, 0.16, [34, 6, 22]);
    set.crowd();
  },
};
