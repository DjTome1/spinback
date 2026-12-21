/**
 * The player's own body in the headset (M24f): torso, arms and hands of the chosen DJ, seen from
 * its eyes. The right hand is on the buttons of the record, the left one on the crossfader, and
 * both follow what the player does. There is no head: it would be around the eyes.
 */
import * as THREE from 'three';
import { bendArm, leanOf, outwards, type Side } from '../core/vr/body';
import type { Vec3 } from '../core/vr/hudLayout';
import { VR_VENUE } from '../core/vr/venue';
import { isModKey, type BuiltinDjId, type DjId } from '../core/progress/cosmetics';
import { DJ_SCALE, DJ_Z, SHOULDER, dressBody } from './dj';
import { characterOf } from './modelFiles';
import { buildCharacterBody } from './pmxCharacter';
import { ball, Batch, box, capsule, puck } from './toy';

/** Where the tips of index, middle and ring finger go, from the player's left to the right. */
export type Tips = readonly [THREE.Vector3, THREE.Vector3, THREE.Vector3];

export interface DjBody {
  group: THREE.Group;
  /** `lean` = how far the body has moved with the head; the tips are places of the scene. */
  update(lean: Vec3, punch: number, tips: Record<Side, Tips>): void;
}

/** Colours of the arms; `cuff` = a ring at the wrist. */
interface ArmStyle {
  sleeve: number;
  fore: number;
  hand: number;
  cuff: Record<Side, number>;
  /** Thickness of the arm. */
  r: number;
}
const both = (c: number) => ({ left: c, right: c });
const ARMS: Record<BuiltinDjId, ArmStyle> = {
  classic: { sleeve: 0xff7a3d, fore: 0xff7a3d, hand: 0xf0b48c, cuff: both(0xe0602a), r: 0.15 },
  robot: { sleeve: 0x7fd4c8, fore: 0x7fd4c8, hand: 0x35525c, cuff: both(0xf2b84b), r: 0.14 },
  cat: { sleeve: 0x6b4fa0, fore: 0x6b4fa0, hand: 0xfff0d8, cuff: both(0x3de1c5), r: 0.15 },
  explorer: { sleeve: 0xe6d3a3, fore: 0xb97a52, hand: 0xb97a52, cuff: both(0xe2503c), r: 0.14 },
  astronaut: {
    sleeve: 0xf3f1ec,
    fore: 0xf3f1ec,
    hand: 0x8e97ab,
    cuff: { left: 0x3d9bff, right: 0xff5b5b },
    r: 0.18,
  },
};

/** On the shoulders, where the neck would be. */
const COLLAR_Y = 1.84;
const UPPER = 0.74;
const FORE = 0.76;
/** The arms of a toy can be this much longer than they are. */
const STRETCH = 1.35;
/** From the wrist to the middle of the palm, and from there to the tip of the middle finger. */
const PALM = 0.17;
const REACH = 0.36;
const FINGER = 0.3;
const UP = new THREE.Vector3(0, 1, 0);

/** Puts a part modelled along +y, `length` long and centred, between two points. */
const dir = new THREE.Vector3();
function between(part: THREE.Object3D, a: THREE.Vector3, b: THREE.Vector3, length: number) {
  dir.subVectors(b, a);
  const d = dir.length();
  part.position.addVectors(a, b).multiplyScalar(0.5);
  part.quaternion.setFromUnitVectors(UP, dir.divideScalar(d || 1));
  part.scale.set(1, d / length, 1);
}

class ToyArm {
  private readonly upper: THREE.Mesh;
  private readonly fore: THREE.Mesh;
  private readonly palm: THREE.Mesh;
  private readonly fingers: THREE.Mesh[];
  private readonly forward = new THREE.Vector3();
  private readonly across = new THREE.Vector3();
  private readonly basis = new THREE.Matrix4();
  private readonly wrist = new THREE.Vector3();
  private readonly elbow = new THREE.Vector3();
  private readonly knuckle = new THREE.Vector3();

  constructor(
    group: THREE.Group,
    private readonly side: Side,
    st: ArmStyle,
  ) {
    const upper = new Batch().add(capsule(st.r, UPPER, 16), st.sleeve, 0, 0, 0, { shade: 0.9 });
    upper.add(ball(st.r * 1.2, 16), st.sleeve, 0, -UPPER / 2, 0, { shade: 0.9 });
    const fore = new Batch().add(capsule(st.r * 0.92, FORE, 16), st.fore, 0, 0, 0, { shade: 0.9 });
    fore.add(puck(st.r * 1.12, st.r * 1.12, 0.1, 18, 0.03), st.cuff[side], 0, FORE / 2 - 0.05, 0);
    // The palm looks along +z, its back up; the thumb is on the side of the other hand.
    const thumb = -outwards(side);
    const palm = new Batch().add(box(0.36, 0.17, 0.34, 0.085, 4), st.hand, 0, 0, 0, {
      shade: 0.85,
    });
    palm.add(capsule(0.058, 0.16, 10), st.hand, thumb * 0.2, -0.03, 0.06, {
      rx: 1.25,
      rz: -thumb * 0.5,
      shade: 0.85,
    });
    // The little finger, at rest.
    palm.add(capsule(0.045, 0.13, 10), st.hand, -thumb * 0.17, -0.035, 0.22, {
      rx: 1.8,
      shade: 0.85,
    });
    this.upper = upper.mesh();
    this.fore = fore.mesh();
    this.palm = palm.mesh();
    this.fingers = [0, 1, 2].map(() =>
      new Batch().add(capsule(0.058, FINGER - 0.1, 12), st.hand, 0, 0, 0, { shade: 0.9 }).mesh(),
    );
    for (const m of [this.upper, this.fore, this.palm, ...this.fingers]) {
      // The shadows of the set are drawn once.
      m.castShadow = false;
      // Always around the player: nothing to look for.
      m.frustumCulled = false;
      group.add(m);
    }
  }

  /** From the shoulder to the tips, everything in the space of the group. */
  update(shoulder: THREE.Vector3, tips: Tips) {
    const { forward, across, wrist } = this;
    const middle = tips[1];
    // The hand comes from its shoulder, a little straighter.
    forward.subVectors(middle, shoulder).setY(0).normalize();
    forward.x *= 0.7;
    forward.normalize();
    across.crossVectors(UP, forward);
    wrist.copy(middle).addScaledVector(forward, -REACH - PALM);
    wrist.y += 0.17;
    const arm = bendArm(shoulder, wrist, UPPER, FORE, this.side, STRETCH);
    this.elbow.copy(arm.elbow as THREE.Vector3);
    wrist.copy(arm.hand as THREE.Vector3);
    between(this.upper, this.elbow, shoulder, UPPER);
    between(this.fore, this.elbow, wrist, FORE);
    this.palm.position.copy(wrist).addScaledVector(forward, PALM);
    this.palm.position.y -= 0.03;
    this.basis.makeBasis(across, UP, forward);
    this.palm.quaternion.setFromRotationMatrix(this.basis);
    this.palm.rotateX(0.16);
    this.fingers.forEach((f, i) => {
      // `across` is on the player's left.
      this.knuckle
        .copy(this.palm.position)
        .addScaledVector(forward, 0.13)
        .addScaledVector(across, (1 - i) * 0.115);
      between(f, this.knuckle, tips[i]!, FINGER);
    });
  }
}

function toyBody(id: BuiltinDjId): DjBody {
  const group = new THREE.Group();
  const torso = new THREE.Group();
  torso.scale.setScalar(DJ_SCALE);
  const body = dressBody(id);
  const collar = new Batch()
    .add(new THREE.TorusGeometry(0.2, 0.05, 14, 48), ARMS[id].cuff.left, 0, COLLAR_Y, 0, {
      rx: Math.PI / 2,
    })
    .mesh();
  for (const m of [body, collar]) {
    m.castShadow = false;
    torso.add(m);
  }
  group.add(torso);
  const arms = (['left', 'right'] as const).map((side) => ({
    side,
    arm: new ToyArm(group, side, ARMS[id]),
    shoulder: new THREE.Vector3(),
  }));
  return {
    group,
    update(lean, punch, tips) {
      // A little behind the eyes, which are over the chest and not inside the neck.
      torso.position.set(lean.x, lean.y - 0.14, DJ_Z - 0.2 + lean.z);
      torso.scale.y = DJ_SCALE * (1 - punch * 0.012);
      for (const { side, arm, shoulder } of arms) {
        shoulder.set(outwards(side) * SHOULDER.x, SHOULDER.y, SHOULDER.z).multiplyScalar(DJ_SCALE);
        shoulder.add(torso.position);
        arm.update(shoulder, tips[side]);
      }
    },
  };
}

/** The body of a DJ. For a character of a mod that has not loaded yet, the first built-in one. */
function bodyOf(id: DjId): DjBody {
  if (!isModKey(id)) return toyBody(id);
  const character = characterOf(id);
  return character ? buildCharacterBody(character.data, character.height) : toyBody('classic');
}

/** The body with the head of the player, who moves it. */
export class PlayerBody {
  readonly group: THREE.Group;
  /** The eyes, in the set. */
  readonly head = new THREE.Vector3(VR_VENUE.eye.x, VR_VENUE.eye.y, VR_VENUE.eye.z);
  private readonly body: DjBody;
  private lean: Vec3 | null = null;

  constructor(id: DjId) {
    this.body = bodyOf(id);
    this.group = this.body.group;
  }

  update(dt: number, punch: number, tips: Record<Side, Tips>) {
    const to = leanOf(this.head, VR_VENUE.eye);
    const k = this.lean ? Math.min(1, dt * 8) : 1;
    const from = this.lean ?? to;
    const step = (axis: 'x' | 'y' | 'z') => from[axis] + (to[axis] - from[axis]) * k;
    this.lean = { x: step('x'), y: step('y'), z: step('z') };
    this.body.update(this.lean, punch, tips);
  }
}
