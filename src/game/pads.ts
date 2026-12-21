/** The three buttons on the hit line (cosmetics `pads`): each one sinks when it is held. */
import * as THREE from 'three';
import { isModKey, type PadShape } from '../core/progress/cosmetics';
import { cloneModelOf } from '../scene/modelFiles';
import { capOf } from '../scene/modelParts';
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
/** Width of a mod pad on the track, like the built-in ones. */
const MOD_WIDTH = 0.86;

const PARTS: Record<Exclude<PadShape, `mod:${string}`>, () => PadParts> = {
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
  /** What sinks when held: the built-in cap, or the `cap` node of a mod model (null if none). */
  private readonly cap: THREE.Object3D | null;
  private readonly restY: number;
  /** How far it sinks, in the units of the node's parent (a mod model is scaled to fit). */
  private readonly travel: number;
  /** Materials that take the lane colour and light up. */
  private readonly capMats: THREE.MeshStandardMaterial[] = [];
  /** Light around the pad (built-in pads only). */
  private readonly lightMat: THREE.MeshBasicMaterial | null = null;
  private down = 0;

  constructor(
    shape: PadShape,
    private readonly color: number,
    scale = 1,
  ) {
    const model = isModKey(shape) ? cloneModelOf(shape) : null;
    if (model) {
      this.cap = this.buildMod(model);
      this.travel = TRAVEL / model.scale.y;
    } else {
      const builtin = isModKey(shape) ? 'ring' : shape;
      const parts = this.buildBuiltin(builtin);
      this.cap = parts.cap;
      this.lightMat = parts.light;
      this.travel = TRAVEL;
    }
    this.restY = this.cap ? this.cap.position.y : 0;
    this.group.scale.set(scale, 1, scale);
  }

  private buildBuiltin(shape: Exclude<PadShape, `mod:${string}`>): {
    cap: THREE.Mesh;
    light: THREE.MeshBasicMaterial;
  } {
    const parts = PARTS[shape]();
    const painted = parts.base.hasAttribute('color');
    const base = new THREE.Mesh(
      parts.base,
      matte(painted ? { vertexColors: true } : { color: DARK }),
    );
    base.position.y = 0.035;
    const light = new THREE.MeshBasicMaterial({ color: this.color });
    const lightMesh = new THREE.Mesh(parts.light, light);
    lightMesh.position.y = 0.075;
    const capMat = matte({
      color: this.color,
      emissive: this.color,
      emissiveIntensity: 0,
      roughness: 0.4,
    });
    this.capMats.push(capMat);
    const cap = new THREE.Mesh(parts.cap, capMat);
    cap.position.y = REST_Y + 0.02;
    this.group.add(base, lightMesh, cap);
    return { cap, light };
  }

  /** A mod model, fitted to the track; its `cap` node sinks. Without one the pad is still. */
  private buildMod(model: THREE.Group): THREE.Object3D | null {
    const size = new THREE.Box3().setFromObject(model).getSize(new THREE.Vector3());
    const span = Math.max(size.x, size.z);
    if (span > 0) model.scale.multiplyScalar(MOD_WIDTH / span);
    model.position.y -= new THREE.Box3().setFromObject(model).min.y;
    this.group.add(model);
    const cap = capOf(model);
    if (!cap) return null;
    cap.traverse((o) => {
      if (o instanceof THREE.Mesh && o.material instanceof THREE.MeshStandardMaterial)
        this.capMats.push(o.material);
    });
    return cap;
  }

  /** `flash` 0..1 = a note just hit here; `grey` 0..1 = the lane went dead (a miss). */
  update(dt: number, pressed: boolean, flash: number, grey = 0) {
    this.down += ((pressed ? 1 : 0) - this.down) * Math.min(1, dt * 40);
    if (this.cap) this.cap.position.y = this.restY - this.down * this.travel;
    for (const mat of this.capMats) {
      mat.color.set(this.color).lerp(GREY, grey * 0.8);
      mat.emissiveIntensity = Math.min(1, (pressed ? 0.55 : 0.05) + flash * 0.6) * (1 - grey * 0.7);
    }
    if (this.lightMat)
      this.lightMat.color
        .set(this.color)
        .lerp(GREY, grey)
        .multiplyScalar(pressed ? 1.35 : 0.8 + flash * 0.5);
  }
}
