/** The club: LED wall on the music's spectrum, truss with moving heads, a giant record. */
import * as THREE from 'three';
import { buildRecord, DECKS } from '../deck';
import { clearOf } from '../../core/vr/venue';
import { lightOf, type LocationDef, type Person, type SetBuilder } from '../set';
import { additive, Batch, box, haloTexture, matte, puck, unlit } from '../toy';
import { frontScreen } from '../videoScreen';

const COLS = 26;
const ROWS = 8;
const CELL = 0.62;
const WALL_Y = 4.6;
const FAR_TRUSS = 1.8;

/** A panel of LED tiles that follows the music, turned by `ry`. */
function ledPanel(
  set: SetBuilder,
  [x, y, z]: readonly [number, number, number],
  ry: number,
  cols: number,
  rows: number,
) {
  const size = 1.1;
  const panel = set.add(new THREE.InstancedMesh(box(0.96, 0.96, 0.2, 0.14), unlit(), cols * rows));
  panel.position.set(x, y, z);
  panel.rotation.y = ry;
  const m = new THREE.Matrix4();
  const c = new THREE.Color();
  for (let i = 0; i < cols * rows; i++) {
    const [col, row] = [i % cols, Math.floor(i / cols)];
    m.makeTranslation((col - (cols - 1) / 2) * size, (row - (rows - 1) / 2) * size, 0);
    panel.setMatrixAt(i, m);
    panel.setColorAt(i, c.set(0));
  }
  set.onFrame((f) => {
    for (let col = 0; col < cols; col++) {
      const off = Math.abs(col - (cols - 1) / 2) / (cols / 2);
      const level = f.spectrum
        ? (f.spectrum[2 + Math.floor(Math.pow(off, 1.4) * 90)]! / 255) ** 1.5
        : 0.25 + 0.15 * Math.sin(f.t + col * 0.35);
      const base = lightOf(f, Math.floor(col / 3));
      for (let r = 0; r < rows; r++) {
        // From the middle row outwards. Softer than the wall: the notes are in front of it.
        const lit = Math.abs(r - (rows - 1) / 2) < (level * rows) / 2 + 0.3;
        panel.setColorAt(r * cols + col, c.set(base).multiplyScalar(lit ? 0.55 : 0.1));
      }
    }
    if (panel.instanceColor) panel.instanceColor.needsUpdate = true;
  });
}

/**
 * The rest of the room, for who looks at it from the booth: far wall and ceiling, balconies full
 * of people on three sides, LED panels, truss over the crowd, a mirror ball.
 */
function room(set: SetBuilder): Person[] {
  const g = set.ground;
  const [wall, cream] = [0x3b2852, 0xf3e6d2];
  const front = 21;
  const b = new Batch();
  b.add(box(46, 15, 0.8, 0.3), wall, 0, g + 7.4, front);
  // Balconies: floor, rail with a light under it, columns.
  const level = g + 4.6;
  b.add(box(43, 0.5, 4, 0.2, 3), 0x5a3f7c, 0, level - 0.25, front - 2.2);
  b.add(box(43, 0.16, 0.2, 0.06), cream, 0, level + 1, front - 4.1);
  for (let i = 0; i < 9; i++)
    b.add(puck(0.07, 0.07, 1, 8, 0.02), cream, -20 + i * 5, level + 0.5, front - 4.1);
  for (const s of [-1, 1]) {
    b.add(box(3.6, 0.5, 14, 0.2, 3), 0x5a3f7c, s * 19.9, level - 0.25, 10);
    b.add(box(0.2, 0.16, 14, 0.06), cream, s * 18.2, level + 1, 10);
    for (const z of [3.2, 8, 12.8, 16.8])
      b.add(puck(0.3, 0.36, 4.6, 14, 0.08), 0x7a5a9d, s * 18.4, g + 2.3, z);
  }
  for (const x of [-10, 0, 10]) b.add(puck(0.3, 0.36, 4.6, 14, 0.08), 0x7a5a9d, x, g + 2.3, 17.2);
  // Truss across the room, with its lamps.
  // The far one is above the video of the map.
  for (const [z, up] of [
    [5.5, 0],
    [12.5, FAR_TRUSS],
  ] as const) {
    for (const y of [10.2 + up, 10.9 + up])
      b.add(puck(0.13, 0.13, 43, 10, 0.03), cream, 0, g + y, z, { rz: Math.PI / 2 });
    for (let i = 0; i < 9; i++)
      b.add(puck(0.28, 0.36, 0.55, 14, 0.08), 0x4a3a63, -16 + i * 4, g + 9.8 + up, z);
  }
  set.add(b.mesh());
  // Ceiling: no light reaches it from below, so its panels have a colour of their own.
  const roof = new Batch();
  roof.add(box(46, 0.6, 32, 0.2), 0x130c22, 0, g + 15.2, front / 2 - 5, { shade: 1 });
  for (let i = 0; i < 9; i++)
    for (let j = 0; j < 6; j++)
      roof.add(box(4.3, 0.3, 4.3, 0.14), 0x281a40, -19.6 + i * 4.9, g + 14.8, -7.2 + j * 4.9, {
        shade: 1,
      });
  set.add(new THREE.Mesh(roof.geometry(), unlit({ vertexColors: true })));
  const strip = unlit();
  set.add(new THREE.Mesh(box(43, 0.14, 0.1, 0.05), strip)).position.set(0, level - 0.4, 16.75);
  for (const s of [-1, 1])
    set
      .add(new THREE.Mesh(box(0.1, 0.14, 14, 0.05), strip))
      .position.set(s * 18.05, level - 0.4, 10);
  set.onFrame((f) => strip.color.set(lightOf(f, 1)).multiplyScalar(0.6 + f.punch * 0.5));

  ledPanel(set, [0, g + 10.6, front - 0.6], Math.PI, 26, 5);
  for (const s of [-1, 1]) ledPanel(set, [s * 21.4, g + 10.6, 7], (-s * Math.PI) / 2, 17, 5);

  const ball = set.add(
    new THREE.Mesh(
      new THREE.IcosahedronGeometry(1.35, 4),
      matte({ color: 0xe8e2f4, roughness: 0.2, metalness: 0.35, flatShading: true }),
    ),
  );
  ball.position.set(0, g + 11.4, 9);
  set.onFrame((f) => (ball.rotation.y += f.dt * 0.35));
  set
    .add(new THREE.Mesh(puck(0.04, 0.04, 2.6, 6, 0.01), matte({ color: cream })))
    .position.set(0, g + 13.8, 9);

  const people: Person[] = [];
  const step = set.full ? 1.25 : 2.4;
  for (let x = -17; x <= 17; x += step)
    people.push({ x: x + set.rand() * 0.3, z: front - 3.3 + set.rand() * 0.6, y: 4.6 });
  for (const s of [-1, 1])
    for (let z = 4; z < 16.5; z += step)
      people.push({
        x: s * (19 + set.rand() * 0.5),
        z: z + set.rand() * 0.3,
        y: 4.6,
        yaw: (s * Math.PI) / 2,
      });
  return people;
}

export const club: LocationDef = {
  light: {
    sky: 0xffd2e6,
    ground: 0x4a2f5c,
    hemi: 1.25,
    sun: 0xffe0bd,
    sunIntensity: 1.9,
    sunPos: [5, 11, 9],
    exposure: 1,
    fog: { color: 0x1d1230, near: 26, far: 70 },
  },
  screen: { y: WALL_Y, z: -8.45, fill: [COLS * CELL, ROWS * CELL] },
  frontScreen: frontScreen(20.2, true),
  build(set) {
    set.land(0x46305f, () => 0, 0x54386e);
    set.stage(0x6d4f8f, 0xf3e6d2);

    const g = set.ground;
    const cream = 0xf3e6d2;
    const b = new Batch();
    // Back wall, side walls with rounded panels, truss posts with their feet.
    b.add(box(46, 15, 0.8, 0.3), 0x3b2852, 0, g + 7.4, -9.6);
    for (const s of [-1, 1]) {
      b.add(box(0.8, 15, 30, 0.3), 0x3b2852, s * 22, g + 7.4, 5);
      for (let i = 0; i < 5; i++) {
        const tint = i % 2 ? 0x5a3f7c : 0x6a4a8e;
        const x = s * (15.2 + i * 1.4);
        b.add(box(2.4, 5.4, 0.5, 0.24, 3), tint, x, g + 3.4, -8.8 + i * 1.9, { ry: -s * 0.85 });
      }
      b.add(puck(0.22, 0.22, 9, 12, 0.05), cream, s * 8.6, g + 4.5, -3.4);
      b.add(puck(0.7, 0.8, 0.3, 18, 0.1), 0x7a5a9d, s * 8.6, g + 0.15, -3.4);
    }
    b.add(puck(0.22, 0.22, 17.6, 12, 0.05), cream, 0, g + 8.9, -3.4, { rz: Math.PI / 2 });
    b.add(box(COLS * CELL + 0.9, ROWS * CELL + 0.9, 0.5, 0.25, 3), 0x2a1d3d, 0, WALL_Y, -9);
    for (let i = 0; i < 8; i++)
      b.add(puck(0.26, 0.34, 0.5, 14, 0.08), 0x4a3a63, -7.35 + i * 2.1, g + 8.55, -3.4);
    set.add(b.mesh());

    // LED wall.
    const cell = box(0.54, 0.54, 0.2, 0.1);
    const wall = set.add(new THREE.InstancedMesh(cell, unlit(), COLS * ROWS));
    const m = new THREE.Matrix4();
    const c = new THREE.Color();
    for (let i = 0; i < COLS * ROWS; i++) {
      const x = ((i % COLS) - (COLS - 1) / 2) * CELL;
      const y = WALL_Y + (Math.floor(i / COLS) - (ROWS - 1) / 2) * CELL;
      wall.setMatrixAt(i, m.makeTranslation(x, y, -8.65));
      wall.setColorAt(i, c.set(0));
    }
    set.onFrame((f) => {
      for (let col = 0; col < COLS; col++) {
        const off = Math.abs(col - (COLS - 1) / 2) / (COLS / 2);
        const level = f.spectrum
          ? (f.spectrum[2 + Math.floor(Math.pow(off, 1.4) * 90)]! / 255) ** 1.5
          : 0.22 + 0.12 * Math.sin(f.t + col * 0.35);
        const base = lightOf(f, Math.floor(col / 4));
        for (let r = 0; r < ROWS; r++) {
          const dim = 0.14 + 0.06 * Math.sin(f.t * 1.5 + col * 0.25 - r * 0.4);
          const lit = r < level * ROWS ? 0.7 + 0.3 * (r / ROWS) + f.punch * 0.2 : dim;
          wall.setColorAt(r * COLS + col, c.set(base).multiplyScalar(lit));
        }
      }
      if (wall.instanceColor) wall.instanceColor.needsUpdate = true;
    });

    // A giant record as a sign over the booth (menu only: in game it would be cut off).
    if (!set.game) {
      const sign = set.add(new THREE.Group());
      sign.position.set(0, 7.4, -7.6);
      sign.rotation.x = Math.PI / 2 + 0.16;
      const rec = buildRecord(DECKS.candy, 3, 0.24);
      const ringMat = unlit();
      const ring = new THREE.TorusGeometry(3.3, 0.1, 10, 56).rotateX(Math.PI / 2);
      sign.add(rec, new THREE.Mesh(ring, ringMat));
      set.onFrame((f) => {
        rec.rotation.y += f.dt * 0.4;
        ringMat.color.set(lightOf(f, 1));
      });
    }

    const glowMat = additive(0xffffff, 0.3, { map: haloTexture() });
    set.add(new THREE.Mesh(new THREE.PlaneGeometry(34, 18), glowMat)).position.set(0, 4, -7.9);
    set.onFrame((f) => {
      glowMat.color.set(lightOf(f, 2));
      glowMat.opacity = 0.14 + f.bass * 0.25;
    });
    if (set.round) {
      // Over the crowd: those behind the booth would sweep through the player's eyes.
      set.beams(set.full ? 7 : 4, 28, g + 9.7, 5.5);
      set.beams(set.full ? 7 : 3, 32, g + 9.7 + FAR_TRUSS, 12.5);
    } else set.beams(set.full ? 8 : 4, 14.7, g + 8.4, -3.3);
    set.washes(34);
    set.dots(set.full ? 70 : 25, 0xffe0c0, 0.16, [26, 8, 18]);
    if (!set.round) return set.crowd();
    set.dots(set.full ? 70 : 25, 0xffe0c0, 0.16, [34, 9, 20], 16);
    set.crowd({
      area: { x: 17.5, back: -7.4, front: 19 },
      free: clearOf([
        [-8.6, -3.4, 0.9],
        [8.6, -3.4, 0.9],
        [-17.5, -5, 5],
        [17.5, -5, 5],
        ...[-10, 0, 10].map((x) => [x, 17.2, 0.5] as const),
      ]),
      extra: room(set),
    });
  },
};
