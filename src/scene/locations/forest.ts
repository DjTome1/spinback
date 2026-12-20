/** A camp in the woods at dusk: round pines, a tent, a fire, string lights, a 4×4. */
import * as THREE from 'three';
import type { LocationDef } from '../set';
import {
  additive,
  ball,
  Batch,
  capsule,
  haloTexture,
  puck,
  skyDome,
  softCone,
  unlit,
} from '../toy';

const FIRE = { x: 7.4, z: -0.6 };

function hill(d: number, x: number, z: number): number {
  if (d < 14 || z > 8) return 0;
  const k = Math.min(1, (d - 14) / 28);
  return k * k * (3 - 2 * k) * (6.5 + 3.5 * Math.sin(x * 0.11) + 2 * Math.cos(z * 0.13 + x * 0.05));
}

export const forest: LocationDef = {
  light: {
    sky: 0xb8b4f0,
    ground: 0x3f5a3c,
    hemi: 1.5,
    sun: 0xffc98a,
    sunIntensity: 2.5,
    sunPos: [-8, 8, 8],
    exposure: 1,
    fog: { color: 0x6b5a86, near: 24, far: 74 },
  },
  screen: { y: 4.1, z: -6.4, frame: true },
  build(set) {
    set.add(skyDome(['#232a5c', '#4c4a8c', '#9a6a9a', '#e8956f', '#ffc98a']));
    set.land(0x5f8f4e, hill, 0x78a457);
    set.stage(0x9a6a42, 0xd9a866);

    const pine = new Batch()
      .add(puck(0.2, 0.28, 1.1, 10, 0.05), 0x7a5236, 0, 0.5, 0)
      .add(softCone(1.45, 1.9, 14), 0x3f7a4e, 0, 0.8, 0, { shade: 0.6 })
      .add(softCone(1.15, 1.7, 14), 0x4b8b57, 0, 1.75, 0, { shade: 0.62 })
      .add(softCone(0.82, 1.5, 14), 0x5c9d62, 0, 2.7, 0, { shade: 0.65 })
      .geometry();
    const trees: { x: number; y: number; z: number; s: number }[] = [];
    for (let i = 0; i < 400 && trees.length < (set.full ? 95 : 50); i++) {
      const a = Math.PI + set.rand() * Math.PI;
      const r = 10.5 + set.rand() * 26;
      const x = Math.cos(a) * r * 1.15;
      const z = Math.sin(a) * r + 5;
      if (Math.abs(x) < 9 && z > -7.5) continue;
      if (trees.some((p) => Math.hypot(p.x - x, p.z - z) < 2.1)) continue;
      trees.push({ x, y: hill(Math.hypot(x, z), x, z) - 0.1, z, s: 1 + set.rand() * 0.85 });
    }
    set.scatter(pine, trees);

    const g = set.ground;
    const b = new Batch();
    // Tent with its opening.
    b.add(softCone(2.1, 2.8, 5), 0xf2a24d, -8.6, g, -4.2, { ry: 0.5 });
    b.add(softCone(0.95, 1.7, 3), 0x5b3a4a, -7.75, g, -2.95, { ry: 0.6, shade: 1 });
    // Campfire: stones, logs, two seats.
    for (let i = 0; i < 9; i++) {
      const a = (i / 9) * Math.PI * 2;
      const [x, z] = [FIRE.x + Math.cos(a) * 0.95, FIRE.z + Math.sin(a) * 0.95];
      b.add(ball(0.24, 10), 0xa9a3ad, x, g + 0.1, z, { s: [1, 0.75, 1] });
    }
    for (let i = 0; i < 4; i++)
      b.add(capsule(0.13, 1, 10), 0x7a4b2e, FIRE.x, g + 0.24, FIRE.z, { rz: 1.25, ry: i * 0.8 });
    b.add(capsule(0.32, 1.7, 14), 0x8f6240, 9.7, g + 0.3, -0.2, { rx: Math.PI / 2 });
    b.add(capsule(0.32, 1.7, 14), 0x8f6240, 7, g + 0.3, -3, { rz: Math.PI / 2 });
    // Poles for the lights.
    const poles = [
      [-7.2, 1],
      [-6, -5.4],
      [6, -5.4],
      [7.2, 1.6],
    ] as const;
    for (const [x, z] of poles) b.add(puck(0.12, 0.16, 6.6, 10, 0.04), 0x8f6240, x, g + 3.3, z);
    // Mushrooms, rocks, flowers.
    const petals = [0xffc94a, 0xff8fa8, 0xffffff];
    for (let i = 0; i < 26; i++) {
      const x = (i % 2 ? 1 : -1) * (5.8 + set.rand() * 8);
      const z = 2.5 - set.rand() * 8;
      const k = 0.6 + set.rand() * 0.7;
      if (i % 3 === 0) {
        b.add(capsule(0.08, 0.2, 8), 0xfff0d8, x, g + 0.16, z, { s: k });
        b.add(ball(0.24, 12), 0xe2503c, x, g + 0.36 * k, z, { s: [k, k * 0.65, k] });
      } else if (i % 3 === 1) {
        b.add(ball(0.42, 10), 0x9a95a5, x, g + 0.1, z, { s: [k * 1.2, k * 0.7, k] });
      } else {
        const petal = petals[Math.floor(set.rand() * 3)]!;
        b.add(ball(0.13, 8), petal, x, g + 0.12, z, { shade: 1 });
      }
    }
    set.add(b.mesh());
    set.jeep(-12.2, 0.4, 0.95, 0xd8603c);

    // Fire: three flames and a warm light.
    const flames = [0xff7a2e, 0xffb03d, 0xffe58a].map((color, i) => {
      const geo = softCone(0.55 - i * 0.14, 1.5 - i * 0.35, 12);
      const flame = set.add(new THREE.Mesh(geo, unlit({ color })));
      flame.position.set(FIRE.x, g + 0.2, FIRE.z + i * 0.12);
      return flame;
    });
    const fire = set.add(new THREE.PointLight(0xff9440, 40, 15, 1.6));
    fire.position.set(FIRE.x, g + 1.6, 0);
    const halo = additive(0xff8a3d, 0.4, { map: haloTexture() });
    const fireHalo = set.add(new THREE.Mesh(new THREE.PlaneGeometry(6, 6), halo));
    fireHalo.position.set(FIRE.x, g + 1, 0.3);
    set.onFrame((f) => {
      flames.forEach((flame, i) => {
        flame.scale.y = 1 + 0.16 * Math.sin(f.t * 9 + i * 2) + f.punch * 0.35;
        flame.rotation.z = Math.sin(f.t * 5 + i) * 0.1;
      });
      fire.intensity = 34 + Math.sin(f.t * 13) * 5 + f.punch * 26;
    });

    // Low sun behind the trees.
    const glow = additive(0xffb070, 0.5, { map: haloTexture() });
    set.add(new THREE.Mesh(new THREE.PlaneGeometry(50, 50), glow)).position.set(-14, 8, -62);

    const top = poles.map(([x, z]) => new THREE.Vector3(x, g + 6.5, z));
    set.stringLights([
      [top[0]!, top[1]!, 0.6],
      [top[1]!, top[2]!, 1.1],
      [top[2]!, top[3]!, 0.6],
    ]);
    set.washes(12);
    set.dots(set.full ? 90 : 35, 0xffe88a, 0.24, [34, 5, 22]);
    set.crowd();
  },
};
