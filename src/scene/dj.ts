/**
 * The DJ (M13): original toy characters, same rig for all (body, head, two arms), so they
 * dance the same way in the menu and on the stage behind the track. A new character is one
 * more `dress` function.
 */
import * as THREE from 'three';
import { isModKey, type BuiltinDjId, type DjId } from '../core/progress/cosmetics';
import { buildCharacter } from './pmxCharacter';
import { characterOf } from './modelFiles';
import { ball, Batch, box, capsule, puck, softCone } from './toy';

/** The parts a character is built on; coordinates are local to each joint. */
interface Rig {
  body: Batch;
  head: Batch;
  /** Both arms are built by the same function: shoulder at the origin, hanging down. */
  arm: (b: Batch, side: number) => void;
  /** Unlit details of the head (visor, screen eyes). */
  glow: Batch;
}

export interface DjModel {
  group: THREE.Group;
  /** `punch` = 1 on a beat, then decays; `energy` 0..1 = loudness; `hype` = euphoria. */
  update(t: number, punch: number, energy: number, hype: boolean): void;
}

const SHOULDER_Y = 1.68;
const HEAD_Y = 2.35;
const INK = 0x1b1722;

/** Eyes and smile on a round face of radius `r`. */
function face(h: Batch, r: number, color = INK) {
  for (const x of [-0.17, 0.17]) h.add(ball(0.062, 10), color, x, 0.02, r * 0.95, { shade: 1 });
  h.add(new THREE.TorusGeometry(0.11, 0.022, 6, 14, Math.PI), color, 0, -0.12, r * 0.95, {
    rz: Math.PI,
    shade: 1,
  });
}

function headphones(h: Batch, r: number, band: number, cup: number) {
  h.add(new THREE.TorusGeometry(r + 0.05, 0.05, 8, 24, Math.PI), band, 0, 0.03, 0);
  for (const s of [-1, 1])
    h.add(puck(0.2, 0.2, 0.16, 16), cup, s * (r + 0.04), 0, 0, { rz: Math.PI / 2 });
}

const legs = (b: Batch, trousers: number, shoes: number) => {
  for (const x of [-0.22, 0.22]) {
    b.add(capsule(0.17, 0.5), trousers, x, 0.5, 0);
    b.add(box(0.32, 0.2, 0.5, 0.09), shoes, x, 0.1, 0.07);
  }
};

const simpleArm = (sleeve: number, hand: number) => (b: Batch) => {
  b.add(capsule(0.135, 0.55), sleeve, 0, -0.32, 0);
  b.add(ball(0.15, 12), hand, 0, -0.72, 0);
};

const DRESS: Record<BuiltinDjId, (r: Omit<Rig, 'arm'>) => Rig['arm']> = {
  classic({ body, head }) {
    const skin = 0xf0b48c;
    legs(body, 0x35406b, 0xf4f1ea);
    body.add(box(0.95, 1.05, 0.62, 0.26, 4), 0xff7a3d, 0, 1.32, 0);
    body.add(box(0.5, 0.26, 0.12, 0.06), 0xe0602a, 0, 1.08, 0.29);
    body.add(new THREE.TorusGeometry(0.27, 0.1, 8, 18), 0xe0602a, 0, 1.82, -0.02, { rx: 1.45 });
    head.add(ball(0.5, 24), skin);
    head.add(ball(0.525, 20), 0x2f5fd0, 0, 0.09, -0.04, { s: [1, 0.86, 1], rx: -0.12 });
    head.add(ball(0.5, 24), skin, 0, -0.04, 0.06, { s: [0.97, 0.9, 1] });
    head.add(puck(0.36, 0.36, 0.06, 20, 0.03), 0x2449a8, 0, 0.26, 0.42, {
      s: [1, 1, 0.8],
      rx: 0.14,
    });
    face(head, 0.56);
    headphones(head, 0.52, 0x2a2533, 0xffd34a);
    return simpleArm(0xff7a3d, skin);
  },
  robot({ body, head, glow }) {
    const shell = 0x7fd4c8;
    const dark = 0x35525c;
    legs(body, dark, 0xf2b84b);
    body.add(box(1, 1, 0.68, 0.16, 3), shell, 0, 1.32, 0);
    body.add(box(0.56, 0.4, 0.08, 0.05), 0xf6efdf, 0, 1.38, 0.34);
    [0xff5b5b, 0xffc93d, 0x3ddc84].forEach((c, i) =>
      body.add(puck(0.06, 0.06, 0.06, 12, 0.02), c, -0.16 + i * 0.16, 1.45, 0.4, {
        rx: Math.PI / 2,
      }),
    );
    body.add(puck(0.2, 0.2, 0.16, 16), dark, 0, 1.88, 0);
    head.add(box(1.02, 0.82, 0.82, 0.2, 4), shell);
    head.add(box(0.78, 0.5, 0.1, 0.08), 0x16232b, 0, 0, 0.39);
    for (const x of [-0.18, 0.18]) glow.add(box(0.12, 0.2, 0.04, 0.03), 0x7dfff0, x, 0.04, 0.44);
    glow.add(box(0.26, 0.05, 0.04, 0.02), 0x7dfff0, 0, -0.14, 0.44);
    head.add(capsule(0.03, 0.2, 8), dark, 0, 0.52, 0);
    glow.add(ball(0.09, 12), 0xff5b5b, 0, 0.7, 0);
    for (const s of [-1, 1])
      head.add(puck(0.17, 0.17, 0.14, 16), 0xf2b84b, s * 0.56, 0, 0, { rz: Math.PI / 2 });
    return (b) => {
      b.add(ball(0.18, 12), dark);
      b.add(puck(0.13, 0.13, 0.5, 14), shell, 0, -0.34, 0);
      b.add(puck(0.17, 0.17, 0.18, 14), 0xf2b84b, 0, -0.68, 0);
    };
  },
  cat({ body, head }) {
    const fur = 0xf2a24d;
    const cream = 0xfff0d8;
    legs(body, 0x4b3a66, 0xfff0d8);
    body.add(capsule(0.44, 0.42, 18), 0x6b4fa0, 0, 1.3, 0);
    body.add(new THREE.TorusGeometry(0.3, 0.07, 8, 18), 0x3de1c5, 0, 1.78, 0.02, { rx: 1.45 });
    body.add(capsule(0.09, 0.8, 10), fur, 0.46, 0.95, -0.42, { rz: -0.7, rx: -0.4 });
    head.add(ball(0.52, 24), fur, 0, 0, 0, { s: [1.1, 0.94, 1] });
    for (const s of [-1, 1]) {
      head.add(softCone(0.19, 0.4, 10), fur, s * 0.34, 0.32, 0, { rz: -s * 0.32 });
      head.add(softCone(0.1, 0.24, 10), 0xff9aa8, s * 0.345, 0.36, 0.09, { rz: -s * 0.32 });
      for (const k of [-1, 1])
        head.add(capsule(0.012, 0.26, 6), cream, s * 0.4, -0.12 + k * 0.05, 0.42, {
          rz: Math.PI / 2 + k * 0.15,
        });
    }
    head.add(ball(0.24, 16), cream, 0, -0.14, 0.34, { s: [1.15, 0.75, 0.9] });
    for (const x of [-0.2, 0.2])
      head.add(ball(0.08, 12), INK, x, 0.07, 0.47, { s: [0.8, 1.15, 0.6], shade: 1 });
    head.add(ball(0.05, 10), 0xff7a8a, 0, -0.06, 0.56);
    headphones(head, 0.56, 0x3de1c5, 0x2a9d8a);
    return simpleArm(0x6b4fa0, cream);
  },
  explorer({ body, head }) {
    const skin = 0xb97a52;
    legs(body, 0x8a6a42, 0x5b3d28);
    body.add(box(0.95, 1.05, 0.62, 0.26, 4), 0xe6d3a3, 0, 1.32, 0);
    for (const s of [-1, 1]) {
      body.add(box(0.3, 1, 0.66, 0.1, 3), 0x5f8a4e, s * 0.34, 1.32, 0.01);
      body.add(box(0.2, 0.2, 0.08, 0.04), 0x4a6e3c, s * 0.34, 1.22, 0.35);
    }
    body.add(new THREE.TorusGeometry(0.26, 0.09, 8, 18), 0xe2503c, 0, 1.83, 0, { rx: 1.45 });
    body.add(box(0.74, 0.86, 0.4, 0.16, 3), 0xc7763a, 0, 1.36, -0.46);
    head.add(ball(0.5, 24), skin);
    face(head, 0.5);
    for (const s of [-1, 1])
      head.add(ball(0.13, 12), 0x3a241a, s * 0.1, -0.06, 0.47, { s: [1, 0.4, 0.5] });
    head.add(puck(0.82, 0.86, 0.09, 28, 0.04), 0xd9a860, 0, 0.24, 0, { rx: -0.08 });
    head.add(puck(0.4, 0.48, 0.36, 24, 0.12), 0xd9a860, 0, 0.42, -0.02, { rx: -0.08 });
    head.add(puck(0.495, 0.5, 0.09, 24, 0.02), 0xe2503c, 0, 0.31, -0.01, { rx: -0.08 });
    return simpleArm(0xe6d3a3, skin);
  },
  astronaut({ body, head, glow }) {
    const suit = 0xf3f1ec;
    legs(body, suit, 0x8e97ab);
    body.add(box(1.08, 1.08, 0.72, 0.3, 4), suit, 0, 1.32, 0);
    body.add(box(0.5, 0.34, 0.12, 0.06), 0x8e97ab, 0, 1.36, 0.35);
    body.add(box(0.14, 0.1, 0.08, 0.03), 0xff5b5b, -0.12, 1.4, 0.4);
    body.add(box(0.14, 0.1, 0.08, 0.03), 0x3d9bff, 0.1, 1.4, 0.4);
    body.add(box(0.8, 0.95, 0.4, 0.14, 3), 0xc9cfdd, 0, 1.4, -0.5);
    body.add(new THREE.TorusGeometry(0.36, 0.09, 8, 20), 0xff8a3d, 0, 1.87, 0, { rx: Math.PI / 2 });
    head.add(ball(0.62, 26), suit);
    head.add(ball(0.5, 24), 0x24345f, 0, 0, 0.2, { s: [1.02, 0.82, 0.95], shade: 1 });
    glow.add(ball(0.07, 10), 0xd8ecff, -0.2, 0.2, 0.62, { s: [1.8, 0.8, 0.4], rz: 0.5 });
    for (const s of [-1, 1])
      head.add(puck(0.17, 0.17, 0.14, 16), 0xff8a3d, s * 0.62, 0, 0, { rz: Math.PI / 2 });
    return (b, side) => {
      b.add(capsule(0.17, 0.5), suit, 0, -0.32, 0);
      b.add(puck(0.185, 0.185, 0.09, 16, 0.03), side < 0 ? 0xff5b5b : 0x3d9bff, 0, -0.24, 0);
      b.add(ball(0.17, 12), 0x8e97ab, 0, -0.74, 0);
    };
  },
};

/** The DJ behind the booth: size and place. */
export const DJ_SCALE = 1.22;
export const DJ_Z = -2.05;
export const SHOULDER = { x: 0.56, y: SHOULDER_Y, z: 0.02 };

/** Without what is around the neck, which would be in front of the eyes. */
class BelowNeck extends Batch {
  override add(...[geo, color, x, y = 0, z, o]: Parameters<Batch['add']>): this {
    return y > 1.75 ? this : super.add(geo, color, x, y, z, o);
  }
}

/** Torso and legs alone (the player's own body in the headset). */
export function dressBody(id: BuiltinDjId): THREE.Mesh {
  const body = new BelowNeck();
  DRESS[id]({ body, head: new Batch(), glow: new Batch() });
  return body.mesh();
}

export function buildDj(id: DjId): DjModel {
  // A character of a mod; until its model has loaded, the first built-in DJ.
  if (isModKey(id)) {
    const character = characterOf(id);
    if (character) return buildCharacter(character.data, character.height);
    return buildDj('classic');
  }
  const group = new THREE.Group();
  const body = new Batch();
  const head = new Batch();
  const glow = new Batch();
  const arm = DRESS[id]({ body, head, glow });
  const torso = new THREE.Group();
  torso.add(body.mesh());
  const headJoint = new THREE.Group();
  headJoint.position.y = HEAD_Y;
  headJoint.add(head.mesh());
  if (!glow.empty) headJoint.add(glow.glowing());
  torso.add(headJoint);
  const arms = [-1, 1].map((side) => {
    const b = new Batch();
    arm(b, side);
    const joint = new THREE.Group();
    joint.position.set(side * SHOULDER.x, SHOULDER.y, SHOULDER.z);
    joint.add(b.mesh());
    torso.add(joint);
    return joint;
  });
  group.add(torso);

  return {
    group,
    update(t, punch, energy, hype) {
      torso.position.y = punch * 0.07 * (0.4 + energy);
      torso.rotation.z = Math.sin(t * 1.9) * 0.035;
      torso.scale.set(1 + punch * 0.02, 1 - punch * 0.03, 1 + punch * 0.02);
      headJoint.rotation.x = 0.1 + punch * 0.2 * (0.35 + energy);
      headJoint.rotation.z = Math.sin(t * 1.9 + 0.6) * 0.08;
      headJoint.rotation.y = Math.sin(t * 0.43) * 0.28;
      // Hands on the decks; now and then (always with euphoria) one goes up in the air.
      arms.forEach((a, i) => {
        const side = i ? 1 : -1;
        const want = hype || Math.sin(t * 0.47 + i * 2.4) > 0.82 ? 1 : 0;
        const up = ((a.userData.up as number | undefined) ?? 0) * 0.9 + want * 0.1;
        a.userData.up = up;
        const work = Math.sin(t * (2.2 + i * 0.7)) * 0.12;
        a.rotation.x = -0.95 + work * (1 - up) - up * 1.95;
        a.rotation.z = side * (0.12 + up * (0.22 + punch * 0.12));
      });
    },
  };
}
