/** The DJ booth (M13): desk, turntable, mixer and two speakers; everything moves with the music. */
import * as THREE from 'three';
import type { DeckId } from '../core/progress/cosmetics';
import { heldRecord, knobAt, type Side } from '../core/vr/body';
import { BUTTON_R, BUTTON_STEP, BUTTON_Y, buildDeck, type DeckModel } from './deck';
import type { Tips } from './djBody';
import type { ShowFrame } from './set';
import { ball, Batch, box, disposeTree, matte, puck } from './toy';

const VU = 10;
/**
 * The mixer and the turntable face the DJ, who stands at -z (the crowd is at +z): both are turned
 * by 180°, so their controls (fader, knobs, tonearm, pitch slider) are on the DJ's side.
 */
const MIXER_X = 1.7;
/** Mirror of x around the mixer's centre: where a part of the mixer goes once turned. */
const turnX = (x: number) => 2 * MIXER_X - x;
/** The crossfader's slot on the mixer: centre and half travel. */
const FADER_X = turnX(1.55);
const FADER_TRAVEL = 0.54;
const CONE_Z = 0.79;
/** Turn of the record that brings its buttons under the right hand of who stands behind the booth. */
const HELD_ANGLE = Math.atan2(-0.9, -0.43);
const threePoints = (): [THREE.Vector3, THREE.Vector3, THREE.Vector3] => [
  new THREE.Vector3(),
  new THREE.Vector3(),
  new THREE.Vector3(),
];

export class Booth {
  readonly group = new THREE.Group();
  private deck: DeckModel;
  private deckId: DeckId;
  private readonly fader: THREE.Mesh;
  private readonly knobs: THREE.Mesh[] = [];
  private readonly vu: THREE.InstancedMesh;
  private readonly cones: THREE.Object3D[] = [];
  private readonly cabinets: THREE.Object3D[] = [];
  private readonly color = new THREE.Color();
  private held = false;
  private turn = 0;
  private readonly down = [0, 0, 0];
  private readonly left = threePoints();
  private readonly right = threePoints();
  /** Light strips: main accent, second, third. */
  private readonly accents = [0, 1, 2].map(() => new THREE.MeshBasicMaterial({ fog: false }));
  private accentColors = [0xff3da6, 0x3de1ff, 0x8a5cff];

  constructor(deckId: DeckId) {
    const g = this.group;
    const desk = new Batch();
    desk.add(box(6.4, 1.14, 2.6, 0.2, 4), 0x6d4f8f, 0, 0.57, 0);
    desk.add(box(6.8, 0.16, 2.9, 0.08, 3), 0xf3e6d2, 0, 1.16, 0);
    for (let i = 0; i < 6; i++) {
      const tint = i % 2 ? 0x8463a8 : 0x7a5a9d;
      desk.add(box(0.9, 0.5, 0.12, 0.06), tint, -2.55 + i * 1.02, 0.47, 1.29);
    }
    // Mixer.
    desk.add(box(2.3, 0.3, 2.2, 0.12, 3), 0x43395c, MIXER_X, 1.39, 0);
    desk.add(box(1.36, 0.03, 0.12, 0.015), 0x1d1828, FADER_X, 1.55, -0.75);
    g.add(desk.mesh());
    const knobGeo = new Batch()
      .add(puck(0.13, 0.15, 0.16, 18, 0.04), 0xf3e6d2)
      .add(box(0.035, 0.03, 0.11, 0.01), 0xff5b5b, 0, 0.085, -0.06)
      .geometry();
    const knobMat = matte({ vertexColors: true });
    for (let i = 0; i < 6; i++) {
      const knob = new THREE.Mesh(knobGeo, knobMat);
      const row = Math.floor(i / 3);
      knob.position.set(turnX(1.05 + (i % 3) * 0.46), 1.62, 0.7 - row * 0.5);
      knob.castShadow = true;
      this.knobs.push(knob);
      g.add(knob);
    }
    this.fader = new Batch().add(box(0.2, 0.16, 0.3, 0.05, 3), 0xffc94a).mesh();
    this.fader.position.set(FADER_X, 1.63, -0.75);
    g.add(this.fader);
    this.vu = new THREE.InstancedMesh(
      box(0.13, 0.05, 0.08, 0.02),
      new THREE.MeshBasicMaterial({ fog: false }),
      VU,
    );
    const m = new THREE.Matrix4();
    for (let i = 0; i < VU; i++) {
      this.vu.setMatrixAt(i, m.makeTranslation(turnX(2.55), 1.56, -(0.6 - i * 0.13)));
      this.vu.setColorAt(i, this.color.set(0x222222));
    }
    g.add(this.vu);
    const strip = new THREE.Mesh(box(6.3, 0.09, 0.08, 0.04), this.accents[0]);
    strip.position.set(0, 0.93, 1.3);
    g.add(strip);

    this.speakers();
    this.deckId = deckId;
    this.deck = this.placeDeck(deckId);
    this.setAccents(this.accentColors);
  }

  private speakers() {
    for (const x of [-4.7, 4.7]) {
      const s = new THREE.Group();
      s.position.set(x, 0, -0.5);
      s.rotation.y = x < 0 ? 0.28 : -0.28;
      const cab = new Batch();
      cab.add(box(1.8, 3.4, 1.5, 0.24, 4), 0x4d3f66, 0, 1.75, 0);
      cab.add(box(1.56, 3.14, 0.1, 0.05), 0x382d4d, 0, 1.75, 0.73);
      for (const fx of [-0.6, 0.6]) cab.add(puck(0.14, 0.14, 0.12, 12), 0x2a2238, fx, 0.04, 0.4);
      s.add(cab.mesh());
      for (const [y, r] of [
        [2.55, 0.43],
        [1.12, 0.58],
      ] as const) {
        const ring = new THREE.TorusGeometry(r + 0.06, 0.055, 10, 32);
        const rim = new THREE.Mesh(ring, this.accents[2]);
        rim.position.set(0, y, CONE_Z);
        s.add(rim);
        const cone = new Batch()
          .add(puck(r, r, 0.1, 28, 0.04), 0xf3e6d2, 0, 0, 0, { rx: Math.PI / 2, shade: 0.9 })
          .add(ball(r * 0.4, 18), 0x6d4f8f, 0, 0, 0.04, { s: [1, 1, 0.6] })
          .mesh();
        cone.position.set(0, y, CONE_Z);
        this.cones.push(cone);
        s.add(cone);
      }
      this.cabinets.push(s);
      this.group.add(s);
    }
  }

  private placeDeck(id: DeckId): DeckModel {
    const deck = buildDeck(id);
    deck.group.position.set(-1.85, 1.24, 0);
    // Turned to the DJ: the tonearm and the pitch slider point at him, not at the crowd.
    deck.group.rotation.y = Math.PI;
    this.group.add(deck.group);
    return deck;
  }

  /** `force`: built again even with the same id (a model has arrived). */
  setDeck(id: DeckId, force = false) {
    if (id === this.deckId && !force) return;
    this.deckId = id;
    this.group.remove(this.deck.group);
    disposeTree(this.deck.group);
    this.deck = this.placeDeck(id);
    this.orderButtons();
  }

  setAccents(colors: readonly number[]) {
    this.accentColors = this.accentColors.map((c, i) => colors[i] ?? c);
    this.accents.forEach((m, i) => m.color.set(this.accentColors[i]!));
  }

  /** In the headset the player's hand is on the record: it does not spin by itself. */
  hold(on: boolean) {
    this.held = on;
    this.turn = 0;
    this.orderButtons();
  }

  private orderButtons() {
    // Under the fingers, green comes first from the left, as the lanes.
    this.deck.buttons.forEach((b, i) => {
      const a = (i - 1) * (this.held ? -BUTTON_STEP : BUTTON_STEP);
      b.position.x = Math.cos(a) * BUTTON_R;
      b.position.z = Math.sin(a) * BUTTON_R;
    });
  }

  /** Where the player's fingers go: the buttons of the record and the knob of the crossfader. */
  tips(): Record<Side, Tips> {
    this.group.updateMatrixWorld(true);
    this.deck.buttons.forEach((b, i) => {
      // Over the outer edge of the button, on it when it is held: its colour stays in sight.
      const out = 0.09 / BUTTON_R;
      this.right[i]!.set(b.position.x * out, 0.08 - this.down[i]! * 0.04, b.position.z * out);
      b.localToWorld(this.right[i]!);
    });
    this.left.forEach((v, i) => {
      v.set(
        this.fader.position.x + (1 - i) * 0.1,
        this.fader.position.y + 0.1,
        this.fader.position.z,
      );
      this.group.localToWorld(v);
    });
    return { left: this.left, right: this.right };
  }

  update(f: ShowFrame) {
    const { platter } = this.deck;
    if (this.held) {
      this.turn = heldRecord(this.turn, f.platter, f.dt);
      // At rest the hand still moves a little with the music.
      const idle = Math.sin(f.t * 2.2) * 0.05 + f.punch * 0.05;
      platter.rotation.y = HELD_ANGLE - this.turn - idle;
    } else platter.rotation.y -= f.dt * (3.49 + f.mid * 2);
    // The player's buttons sink, swell and light up.
    this.deck.buttons.forEach((b, i) => {
      const down = f.buttons[i] ? 1 : 0;
      const m = b.material;
      m.emissiveIntensity += (down * 1.3 - m.emissiveIntensity) * Math.min(1, f.dt * 25);
      const k = m.emissiveIntensity / 1.3;
      this.down[i] = k;
      b.position.y = BUTTON_Y - k * 0.03;
      b.scale.set(1 + k * 0.35, 1, 1 + k * 0.35);
    });
    // The player's crossfader; without a controller it plays by itself.
    const to =
      f.fader === null ? Math.sin(f.t * 0.9) * 0.8 * (0.4 + f.mid) : knobAt(f.fader, this.held);
    const at = this.fader.position;
    at.x += (FADER_X + to * FADER_TRAVEL - at.x) * Math.min(1, f.dt * 30);
    this.knobs.forEach((k, i) => (k.rotation.y = Math.sin(f.t * (0.4 + i * 0.13)) * 1.5));
    const lit = Math.round((0.2 + f.mid * 1.3) * VU);
    for (let i = 0; i < VU; i++) {
      this.color.set(i < 6 ? 0x3ddc84 : i < 8 ? 0xffd34a : 0xff4b5c);
      this.vu.setColorAt(i, this.color.multiplyScalar(i < lit ? 1 : 0.18));
    }
    if (this.vu.instanceColor) this.vu.instanceColor.needsUpdate = true;
    this.accents.forEach((m, i) =>
      m.color.set(this.accentColors[i]!).multiplyScalar(0.8 + f.punch * 0.5),
    );
    // Cones jump out with the bass, the cabinets bounce on the beat.
    const push = 0.88 + f.thump * 0.24;
    for (const c of this.cones) {
      c.scale.set(push, push, 1 + f.thump);
      c.position.z = CONE_Z + f.thump * 0.16;
    }
    for (const s of this.cabinets)
      s.scale.set(1 - f.punch * 0.025, 1 + f.punch * 0.05, 1 - f.punch * 0.025);
  }
}
