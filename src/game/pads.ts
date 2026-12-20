/** The three buttons on the hit line (cosmetics `pads`): each one sinks when it is held. */
import * as THREE from 'three';
import type { PadShape } from '../core/progress/cosmetics';
import { Batch, box, matte, puck } from '../scene/toy';

interface PadParts {
  /** Fixed frame on the track. */
  base: THREE.BufferGeometry;
  /** The part that moves, in the colour of the lane. */
  cap: THREE.BufferGeometry;
  /** Light around it. */
  light: THREE.BufferGeometry;
}

const DARK = 0x2a2338;
const CREAM = 0xf3e6d2;
const GREY = new THREE.Color(0x5c5a66);
/** How far a pad sinks; with its rest height it always stays above the track. */
const TRAVEL = 0.045;
const REST_Y = 0.07;

const PARTS: Record<PadShape, () => PadParts> = {
  ring: () => ({
    base: new Batch().add(puck(0.4, 0.44, 0.07, 36, 0.03), DARK).geometry(),
    cap: puck(0.24, 0.26, 0.06, 30, 0.025),
    light: new THREE.TorusGeometry(0.345, 0.04, 10, 44).rotateX(Math.PI / 2),
  }),
  arcade: () => ({
    base: new Batch()
      .add(puck(0.41, 0.45, 0.08, 36, 0.04), CREAM)
      .add(puck(0.35, 0.35, 0.02, 32, 0.005), DARK, 0, 0.035, 0)
      .geometry(),
    cap: new THREE.SphereGeometry(0.31, 30, 12, 0, Math.PI * 2, 0, Math.PI / 2).scale(1, 0.36, 1),
    light: new THREE.TorusGeometry(0.335, 0.016, 8, 40).rotateX(Math.PI / 2),
  }),
  square: () => ({
    base: box(0.86, 0.07, 0.72, 0.03, 3).toNonIndexed(),
    cap: box(0.66, 0.07, 0.52, 0.03, 3),
    light: box(0.76, 0.02, 0.62, 0.01, 2).translate(0, -0.006, 0),
  }),
  hex: () => ({
    base: new Batch()
      .add(puck(0.43, 0.47, 0.07, 6, 0.03), DARK, 0, 0, 0, { ry: Math.PI / 6 })
      .geometry(),
    cap: puck(0.27, 0.3, 0.07, 6, 0.03).rotateY(Math.PI / 6),
    light: new THREE.TorusGeometry(0.365, 0.032, 8, 6).rotateX(Math.PI / 2).rotateY(Math.PI / 6),
  }),
};

export class Pad {
  readonly group = new THREE.Group();
  private readonly cap: THREE.Mesh;
  private readonly capMat: THREE.MeshStandardMaterial;
  private readonly lightMat: THREE.MeshBasicMaterial;
  private down = 0;

  constructor(
    shape: PadShape,
    private readonly color: number,
    scale = 1,
  ) {
    const parts = PARTS[shape]();
    const painted = parts.base.hasAttribute('color');
    const base = new THREE.Mesh(
      parts.base,
      matte(painted ? { vertexColors: true } : { color: DARK }),
    );
    base.position.y = 0.035;
    this.lightMat = new THREE.MeshBasicMaterial({ color });
    const light = new THREE.Mesh(parts.light, this.lightMat);
    light.position.y = 0.075;
    this.capMat = matte({ color, emissive: color, emissiveIntensity: 0, roughness: 0.4 });
    this.cap = new THREE.Mesh(parts.cap, this.capMat);
    this.cap.position.y = REST_Y + 0.02;
    this.group.add(base, light, this.cap);
    this.group.scale.set(scale, 1, scale);
  }

  /** `flash` 0..1 = a note just hit here; `grey` 0..1 = the lane went dead (a miss). */
  update(dt: number, pressed: boolean, flash: number, grey = 0) {
    this.down += ((pressed ? 1 : 0) - this.down) * Math.min(1, dt * 40);
    this.cap.position.y = REST_Y + 0.02 - this.down * TRAVEL;
    this.capMat.color.set(this.color).lerp(GREY, grey * 0.8);
    this.capMat.emissiveIntensity =
      Math.min(1, (pressed ? 0.55 : 0.05) + flash * 0.6) * (1 - grey * 0.7);
    this.lightMat.color
      .set(this.color)
      .lerp(GREY, grey)
      .multiplyScalar(pressed ? 1.35 : 0.8 + flash * 0.5);
  }
}
