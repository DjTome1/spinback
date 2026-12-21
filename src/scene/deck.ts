/**
 * Turntables (M13): one shape, several finishes. The same finish dresses the deck on the
 * booth and the record under the pads of the track.
 */
import * as THREE from 'three';
import { isModKey, type BuiltinDeckId, type DeckId } from '../core/progress/cosmetics';
import { cloneModel, modModelByKey } from './modelFiles';
import { ball, Batch, box, canvasTexture, capsule, matte, puck } from './toy';

export interface DeckStyle {
  body: number;
  top: number;
  platter: number;
  metal: number;
  /** Knobs and small parts. */
  detail: number;
  vinyl: string;
  /** Sheen of the grooves, as an RGB triplet. */
  groove: string;
  label: [string, string];
  metalness: number;
  /** Light ring around the platter. */
  ring?: number;
}

export const DECKS: Record<BuiltinDeckId, DeckStyle> = {
  night: {
    body: 0x3a3350,
    top: 0x4a4266,
    platter: 0xb9bccb,
    metal: 0xd5d8e4,
    detail: 0xff7a5c,
    vinyl: '#14121c',
    groove: '170,150,255',
    label: ['#ff3da6', '#8a5cff'],
    metalness: 0.1,
  },
  wood: {
    body: 0x9a5f36,
    top: 0xf1e3c6,
    platter: 0xd9b36a,
    metal: 0xe2bd73,
    detail: 0x7a4526,
    vinyl: '#241a16',
    groove: '255,205,150',
    label: ['#e8793a', '#c2412f'],
    metalness: 0,
  },
  candy: {
    body: 0xff8fa8,
    top: 0xfff1e6,
    platter: 0x8fe3d2,
    metal: 0xffffff,
    detail: 0xffc94a,
    vinyl: '#5b3f78',
    groove: '255,190,230',
    label: ['#ffd34a', '#ff8fa8'],
    metalness: 0,
  },
  neon: {
    body: 0x14141f,
    top: 0x1c1c2b,
    platter: 0x2a2a3e,
    metal: 0x6f7dff,
    detail: 0x3de1ff,
    vinyl: '#05050a',
    groove: '61,225,255',
    label: ['#3de1ff', '#2a52ff'],
    metalness: 0.2,
    ring: 0x3de1ff,
  },
  gold: {
    body: 0x2b2030,
    top: 0xe0aa3e,
    platter: 0xffd877,
    metal: 0xffe6a6,
    detail: 0xffffff,
    vinyl: '#2c2008',
    groove: '255,214,110',
    label: ['#fff1b8', '#d99a1c'],
    metalness: 0.35,
    ring: 0xffd877,
  },
};

/** The finish a deck takes: a mod's turntable is dressed like the first built-in one. */
export function deckStyleOf(id: DeckId): DeckStyle {
  return isModKey(id) ? DECKS.night : DECKS[id];
}

/** Grooves, two light wedges (so the spin can be seen) and a label with a mark. */
export function vinylTexture(style: DeckStyle): THREE.CanvasTexture {
  return canvasTexture(512, 512, (g) => {
    const c = 256;
    g.fillStyle = style.vinyl;
    g.fillRect(0, 0, 512, 512);
    for (let r = 88; r < 252; r += 4) {
      g.strokeStyle = `rgba(${style.groove},${0.05 + 0.07 * Math.abs(Math.sin(r * 0.37))})`;
      g.beginPath();
      g.arc(c, c, r, 0, Math.PI * 2);
      g.stroke();
    }
    for (const a of [0, Math.PI]) {
      const grad = g.createRadialGradient(c, c, 88, c, c, c);
      grad.addColorStop(0, `rgba(${style.groove},0.04)`);
      grad.addColorStop(1, `rgba(${style.groove},0.28)`);
      g.fillStyle = grad;
      g.beginPath();
      g.moveTo(c, c);
      g.arc(c, c, c, a - 0.2, a + 0.2);
      g.fill();
    }
    const label = g.createLinearGradient(0, 170, 0, 342);
    label.addColorStop(0, style.label[0]);
    label.addColorStop(1, style.label[1]);
    g.fillStyle = label;
    g.beginPath();
    g.arc(c, c, 82, 0, Math.PI * 2);
    g.fill();
    g.fillStyle = 'rgba(255,255,255,0.9)';
    g.beginPath();
    g.roundRect(c - 6, 186, 12, 38, 6);
    g.fill();
    g.fillStyle = style.vinyl;
    g.beginPath();
    g.arc(c, c, 8, 0, Math.PI * 2);
    g.fill();
  });
}

/** A record with its finish; spins around y. */
export function buildRecord(style: DeckStyle, radius: number, height: number): THREE.Mesh {
  const side = matte({ color: new THREE.Color(style.vinyl) });
  const rec = new THREE.Mesh(new THREE.CylinderGeometry(radius, radius, height, 64), [
    side,
    matte({ map: vinylTexture(style), roughness: 0.45 }),
    side,
  ]);
  rec.castShadow = rec.receiveShadow = true;
  return rec;
}

export interface DeckModel {
  group: THREE.Group;
  platter: THREE.Group;
  /** The green, red and blue buttons on the record. */
  buttons: THREE.Mesh<THREE.BufferGeometry, THREE.MeshStandardMaterial>[];
}

const LANE_COLORS = [0x2fd17a, 0xff4b5c, 0x3d8bff];
export const BUTTON_Y = 0.12;
/** The buttons on the record: distance from the centre, and angle from one to the next. */
export const BUTTON_R = 0.66;
export const BUTTON_STEP = 0.5;

/** Where the record sits on the built-in turntable. */
const PLATTER: [number, number, number] = [-0.18, 0.36, 0];

/** The built-in body: base 2.6 × 2.2 standing on y = 0, tonearm, slider and buttons. */
function builtinBody(st: DeckStyle): THREE.Mesh {
  const b = new Batch();
  b.add(box(2.62, 0.26, 2.24, 0.12, 3), st.body, 0, 0.14, 0);
  b.add(box(2.48, 0.08, 2.1, 0.04), st.top, 0, 0.28, 0);
  for (const x of [-1.1, 1.1])
    for (const z of [-0.9, 0.9]) b.add(puck(0.13, 0.16, 0.1, 14, 0.03), st.detail, x, 0.02, z);
  // Tonearm: base, counterweight, arm, head.
  b.add(puck(0.17, 0.2, 0.2, 18, 0.04), st.metal, 1.02, 0.4, -0.72);
  b.add(ball(0.12, 14), st.detail, 1.1, 0.54, -0.92);
  b.add(capsule(0.032, 1.15, 8), st.metal, 0.84, 0.54, -0.2, {
    rx: Math.PI / 2,
    rz: 0.3,
    shade: 1,
  });
  b.add(box(0.13, 0.09, 0.24, 0.03), st.detail, 0.65, 0.5, 0.4, { ry: 0.3 });
  // Pitch slider and buttons.
  b.add(box(0.1, 0.02, 0.8, 0.01), st.body, 1.06, 0.325, 0.42);
  b.add(box(0.2, 0.08, 0.12, 0.03), st.detail, 1.06, 0.35, 0.5);
  b.add(puck(0.12, 0.12, 0.07, 16, 0.02), st.detail, -1.05, 0.34, 0.86);
  return b.mesh({ metalness: st.metalness, roughness: 0.55 });
}

/**
 * The turntable. A mod's turntable brings its own body (a `.glb` standing on y = 0, centred on
 * its foot, 2.6 × 2.2 as the built-in one); the record and the buttons are always the game's,
 * on the platter place of the model (or the built-in one). Until the model has loaded, the
 * built-in body is shown.
 */
export function buildDeck(id: DeckId): DeckModel {
  const st = deckStyleOf(id);
  const model = isModKey(id) ? modModelByKey(id) : undefined;
  const at = model?.platter ?? PLATTER;
  const group = new THREE.Group();
  const body = model ? cloneModel(model.path) : null;
  group.add(body ?? builtinBody(st));

  const platter = new THREE.Group();
  platter.position.set(at[0], at[1], at[2]);
  const rim = new Batch().add(puck(1, 1.02, 0.12, 40, 0.04), st.platter);
  platter.add(rim.mesh({ metalness: st.metalness, roughness: 0.45 }));
  const vinyl = buildRecord(st, 0.93, 0.04);
  vinyl.position.y = 0.075;
  platter.add(vinyl);
  const buttonGeo = puck(0.105, 0.115, 0.07, 16, 0.03);
  const buttons = LANE_COLORS.map((color, i) => {
    const a = (i - 1) * BUTTON_STEP;
    const mat = matte({ color, roughness: 0.4, emissive: color, emissiveIntensity: 0 });
    const button = new THREE.Mesh(buttonGeo, mat);
    button.position.set(Math.cos(a) * BUTTON_R, BUTTON_Y, Math.sin(a) * BUTTON_R);
    button.castShadow = true;
    platter.add(button);
    return button;
  });
  group.add(platter);
  if (st.ring !== undefined) {
    const ring = new THREE.Mesh(
      new THREE.TorusGeometry(1.07, 0.03, 8, 48).rotateX(Math.PI / 2),
      new THREE.MeshBasicMaterial({ color: st.ring }),
    );
    ring.position.set(at[0], at[1] - 0.03, at[2]);
    group.add(ring);
  }
  return { group, platter, buttons };
}
