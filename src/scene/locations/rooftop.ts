/** A rooftop in the evening: skyscrapers with lit windows, a water tower, a neon sign. */
import * as THREE from 'three';
import { clearOf } from '../../core/vr/venue';
import { lightOf, type LocationDef, type SetBuilder } from '../set';
import {
  additive,
  ball,
  Batch,
  box,
  canvasTexture,
  capsule,
  haloTexture,
  puck,
  skyDome,
  softCone,
  unlit,
} from '../toy';
import { frontScreen } from '../videoScreen';

/** The window grid twice: as painted on the wall, and only the lit windows (emissive). */
function windowTextures(rand: () => number) {
  const lit = Array.from({ length: 72 }, () => {
    const on = rand() < 0.5;
    return on ? ['#ffe08a', '#ffc56a', '#fff3c8'][Math.floor(rand() * 3)]! : null;
  });
  const draw = (wall: string, off: string) =>
    canvasTexture(128, 256, (g) => {
      g.fillStyle = wall;
      g.fillRect(0, 0, 128, 256);
      lit.forEach((color, i) => {
        g.fillStyle = color ?? off;
        g.beginPath();
        g.roundRect(8 + (i % 6) * 20, 10 + Math.floor(i / 6) * 20, 12, 13, 3);
        g.fill();
      });
    });
  return { map: draw('#ffffff', '#3a3a66'), glow: draw('#000000', '#000000') };
}

/** Buildings on an arc from angle `from` over `sweep` (π..2π = behind the booth), from `near` on. */
function skyline(set: SetBuilder, from = Math.PI + 0.12, sweep = Math.PI - 0.24, near = 27) {
  const { map, glow } = windowTextures(set.rand);
  const n = set.full ? 70 : 40;
  const mat = new THREE.MeshStandardMaterial({
    map,
    emissiveMap: glow,
    emissive: 0xffffff,
    roughness: 0.9,
  });
  const blocks = set.add(new THREE.InstancedMesh(new THREE.BoxGeometry(1, 1, 1), mat, n));
  blocks.frustumCulled = false;
  const caps = new Batch();
  const m = new THREE.Matrix4();
  const c = new THREE.Color();
  const tints = [0x7a6ab0, 0x5f7ab8, 0xa86a9a, 0x8a5a98, 0x4f8aa0];
  for (let i = 0; i < n; i++) {
    const a = from + ((i + set.rand() * 0.8) / n) * sweep;
    const r = near + set.rand() * 36;
    const w = 3.6 + set.rand() * 3.4;
    const top = 1 + set.rand() * (4 + r * 0.16);
    const x = Math.cos(a) * r * 1.15;
    const z = Math.sin(a) * r;
    const tint = tints[i % tints.length]!;
    m.makeScale(w, 24, w).setPosition(x, top - 12, z);
    blocks.setMatrixAt(i, m);
    blocks.setColorAt(i, c.set(tint));
    caps.add(box(w + 0.3, 0.5, w + 0.3, 0.2), tint, x, top, z, { shade: 1 });
    if (i % 4 === 0) caps.add(capsule(0.08, 2, 6), 0xd8dbe6, x, top + 1.1, z);
    if (i % 5 === 0) caps.add(box(w * 0.5, 1.2, w * 0.5, 0.2), tint, x, top + 0.7, z);
  }
  set.add(caps.mesh());
  set.onFrame((f) => (mat.emissiveIntensity = 0.75 + f.punch * 0.5));
}

/** What the DJ sees over the crowd: the rest of the city, its searchlights, the edge of the roof. */
function cityFront(set: SetBuilder) {
  const g = set.ground;
  skyline(set, -0.12, Math.PI + 0.24, 35);
  const b = new Batch();
  b.add(box(36.6, 1.3, 0.7, 0.25, 3), 0xc98a6a, 0, g + 0.6, 21.9);
  // Benches and plants along the parapet.
  for (const s of [-1, 1])
    for (const z of [6, 11, 16]) {
      b.add(box(0.8, 0.5, 2.6, 0.12, 3), 0xd8a070, s * 17, g + 0.28, z);
      b.add(puck(0.5, 0.36, 0.7, 18, 0.08), 0xe2805a, s * 17, g + 0.35, z + 2.4);
      for (let i = 0; i < 4; i++) {
        const [px, pz] = [Math.cos(i * 1.6) * 0.3, Math.sin(i * 1.6) * 0.3];
        b.add(ball(0.42, 12), i % 2 ? 0x5fae62 : 0x4f9a5a, s * 17 + px, g + 1.05, z + 2.4 + pz);
      }
    }
  set.add(b.mesh());
  // Searchlights from the streets: they stand far away and point up.
  const cone = new THREE.ConeGeometry(4.5, 60, 20, 4, true).rotateX(Math.PI).translate(0, 30, 0);
  const pos = cone.attributes.position!;
  const colors = new Float32Array(pos.count * 3);
  for (let i = 0; i < pos.count; i++)
    colors.fill(Math.max(0, 1 - pos.getY(i) / 60) ** 1.5, i * 3, i * 3 + 3);
  cone.setAttribute('color', new THREE.BufferAttribute(colors, 3));
  [-34, -12, 15, 38].forEach((x, i) => {
    const mat = additive(0xffffff, 0.12, { vertexColors: true });
    const beam = set.add(new THREE.Mesh(cone, mat));
    beam.position.set(x, -6, 56 - Math.abs(x) * 0.5);
    set.onFrame((f) => {
      beam.rotation.z = Math.sin(f.t * 0.23 + i * 1.7) * 0.35;
      beam.rotation.x = 0.12 + Math.cos(f.t * 0.19 + i) * 0.15;
      mat.color.set(lightOf(f, i));
      mat.opacity = 0.1 + f.punch * 0.06;
    });
  });
  set.stars(set.full ? 220 : 100);
}

/** A neon record with a bolt, on two posts behind the booth. */
function neonSign(set: SetBuilder, y: number, z: number) {
  const ring = unlit();
  const bolt = unlit();
  for (const r of [1.9, 1.25])
    set.add(new THREE.Mesh(new THREE.TorusGeometry(r, 0.09, 8, 48), ring)).position.set(0, y, z);
  const pts = [
    [0.35, 0.85],
    [-0.35, 0.05],
    [0.25, 0.05],
    [-0.35, -0.85],
  ].map(([x, yy]) => new THREE.Vector3(x, yy, 0));
  const path = new THREE.CurvePath<THREE.Vector3>();
  for (let i = 0; i < 3; i++) path.add(new THREE.LineCurve3(pts[i], pts[i + 1]));
  set.add(new THREE.Mesh(new THREE.TubeGeometry(path, 40, 0.09, 8), bolt)).position.set(0, y, z);
  set.onFrame((f) => {
    ring.color.set(lightOf(f, 0)).multiplyScalar(0.8 + f.punch * 0.4);
    bolt.color.set(lightOf(f, 1)).multiplyScalar(0.8 + f.punch * 0.4);
  });
}

export const rooftop: LocationDef = {
  light: {
    sky: 0xa8b4ff,
    ground: 0x5a3f5c,
    hemi: 1.45,
    sun: 0xffd9b0,
    sunIntensity: 1.9,
    sunPos: [-6, 10, 9],
    exposure: 1,
    fog: { color: 0x4a3f78, near: 32, far: 92 },
  },
  screen: { y: 4.3, z: -7 },
  frontScreen: frontScreen(21.1),
  build(set) {
    set.add(skyDome(['#141a44', '#2c2f70', '#5a4692', '#a8629a', '#f09a80']));
    const g = set.ground;
    set.stage(0x4f6a8a, 0xf0dcc0);

    const b = new Batch();
    // The roof: slab, tiles, parapet, air conditioners.
    b.add(box(36, 1, 34, 0.3), 0x8a6a78, 0, g - 0.5, 5, { shade: 1 });
    for (let i = 0; i < 72; i++) {
      const [col, row] = [i % 12, Math.floor(i / 12)];
      if ((col + row) % 2 === 0) continue;
      b.add(box(2.8, 0.06, 2.8, 0.03), 0x9a7886, -16.5 + col * 3, g + 0.01, -9 + row * 3);
    }
    b.add(box(36.6, 1.3, 0.7, 0.25, 3), 0xc98a6a, 0, g + 0.6, -11.6);
    for (const s of [-1, 1]) b.add(box(0.7, 1.3, 34, 0.25, 3), 0xc98a6a, s * 18, g + 0.6, 5);
    for (const [x, z] of [
      [-9.4, -7],
      [9.8, -8],
      [12.8, -2.4],
    ] as const) {
      b.add(box(2.4, 1.5, 1.8, 0.2, 3), 0xd8dbe6, x, g + 0.85, z);
      b.add(puck(0.6, 0.6, 0.16, 20, 0.05), 0x6f7a94, x, g + 1.62, z);
    }
    // Water tower.
    const [tx, tz] = [-12.6, -5.4];
    for (const x of [-1, 1])
      for (const z of [-1, 1])
        b.add(puck(0.12, 0.14, 3.4, 8, 0.03), 0x6a4a3a, tx + x, g + 1.7, tz + z);
    b.add(puck(1.75, 1.75, 2.7, 24, 0.12), 0xb5754a, tx, g + 4.7, tz);
    for (const y of [3.9, 4.7, 5.5])
      b.add(new THREE.TorusGeometry(1.76, 0.06, 6, 28), 0x6a4a3a, tx, g + y, tz, {
        rx: Math.PI / 2,
      });
    b.add(softCone(2, 1.5, 24), 0xd8603c, tx, g + 6, tz);
    // Plants in pots, a parasol with its chair.
    for (const [x, z] of [
      [-6.8, -6.4],
      [6.8, -6.4],
      [8.4, 2.4],
      [-9, 1.6],
    ] as const) {
      b.add(puck(0.55, 0.4, 0.75, 18, 0.08), 0xe2805a, x, g + 0.38, z);
      for (let i = 0; i < 5; i++) {
        const a = i * 1.26;
        const leaf = i % 2 ? 0x5fae62 : 0x4f9a5a;
        const y = g + 1.15 + (i % 3) * 0.22;
        b.add(ball(0.46, 12), leaf, x + Math.cos(a) * 0.34, y, z + Math.sin(a) * 0.34);
      }
    }
    b.add(puck(0.07, 0.07, 3, 10, 0.02), 0xf3e6d2, 11.2, g + 1.5, 1.4);
    b.add(softCone(1.9, 0.9, 16), 0xffc94a, 11.2, g + 2.5, 1.4);
    b.add(box(0.9, 0.14, 2, 0.06), 0x4fb0a0, 10.4, g + 0.55, 2.6, { rx: 0.2, ry: 0.5 });
    // Poles of the lights and of the sign.
    const poles = [
      [-7.4, 1],
      [-7.4, -5.2],
      [7.4, -5.2],
      [7.4, 1],
    ] as const;
    for (const [x, z] of poles) b.add(puck(0.1, 0.13, 6.2, 10, 0.04), 0x4a3f58, x, g + 3.1, z);
    for (const s of [-1, 1]) b.add(puck(0.1, 0.1, 5, 8, 0.03), 0x4a3f58, s * 1.2, g + 2.5, -11);
    set.add(b.mesh());

    skyline(set);
    neonSign(set, g + 6.6, -10.9);

    const moon = unlit({ color: 0xfff3d6, toneMapped: false });
    set.add(new THREE.Mesh(new THREE.CircleGeometry(3.6, 40), moon)).position.set(-22, 25, -78);
    const halo = additive(0xffe0c0, 0.35, { map: haloTexture() });
    set.add(new THREE.Mesh(new THREE.PlaneGeometry(30, 30), halo)).position.set(-22, 25, -77);

    const top = poles.map(([x, z]) => new THREE.Vector3(x, g + 6.1, z));
    set.stringLights([
      [top[0]!, top[1]!, 0.5],
      [top[1]!, top[2]!, 1.1],
      [top[2]!, top[3]!, 0.5],
    ]);
    set.washes(22);
    set.dots(set.full ? 40 : 15, 0xffe0c0, 0.14, [30, 8, 20]);
    if (!set.round) return set.crowd();
    cityFront(set);
    const far = [
      [-15.5, 9],
      [-9, 20.4],
      [9, 20.4],
      [15.5, 9],
    ] as const;
    const posts = new Batch();
    for (const [x, z] of far) posts.add(puck(0.1, 0.13, 6.2, 10, 0.04), 0x4a3f58, x, g + 3.1, z);
    set.add(posts.mesh());
    const tips = far.map(([x, z]) => new THREE.Vector3(x, g + 6.1, z));
    set.stringLights([
      [top[0]!, tips[0]!, 0.8],
      [tips[0]!, tips[1]!, 0.9],
      [tips[1]!, tips[2]!, 1.2],
      [tips[2]!, tips[3]!, 0.9],
      [tips[3]!, top[3]!, 0.8],
    ]);
    set.dots(set.full ? 40 : 15, 0xffe0c0, 0.14, [34, 8, 20], 16);
    set.crowd({
      area: { x: 15.8, back: -10, front: 20.6 },
      free: clearOf([
        [-9.4, -7, 1.6],
        [9.8, -8, 1.6],
        [12.8, -2.4, 1.6],
        [tx, tz, 2],
        [-6.8, -6.4, 0.7],
        [6.8, -6.4, 0.7],
        [8.4, 2.4, 0.7],
        [-9, 1.6, 0.7],
        [11, 2, 1.9],
        ...poles.map(([x, z]) => [x, z, 0.3] as const),
        ...far.map(([x, z]) => [x, z, 0.3] as const),
      ]),
    });
  },
};
