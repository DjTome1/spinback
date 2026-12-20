/** The club: LED wall on the music's spectrum, truss with moving heads, a giant record. */
import * as THREE from 'three';
import { buildRecord, DECKS } from '../deck';
import { lightOf, type LocationDef } from '../set';
import { additive, Batch, box, haloTexture, puck, unlit } from '../toy';

const COLS = 26;
const ROWS = 8;
const CELL = 0.62;
const WALL_Y = 4.6;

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
    set.beams(set.full ? 8 : 4, 14.7, g + 8.4, -3.3);
    set.washes(34);
    set.dots(set.full ? 70 : 25, 0xffe0c0, 0.16, [26, 8, 18]);
    set.crowd();
  },
};
