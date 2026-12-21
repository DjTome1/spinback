/**
 * What a location is made of (M13): the builder its definition receives, with the pieces all
 * the locations share — ground, stage, string lights, light beams, crowd, floating dots.
 */
import * as THREE from 'three';
import {
  additive,
  ball,
  Batch,
  box,
  capsule,
  haloTexture,
  matte,
  puck,
  seeded,
  unlit,
} from './toy';
import { crowdPlaces, VR_VENUE, type CrowdArea } from '../core/vr/venue';
import type { ScreenPlace } from './videoScreen';

/** Music and time, the same for everything that moves. */
export interface ShowFrame {
  dt: number;
  t: number;
  /** 0..1 */
  bass: number;
  mid: number;
  high: number;
  /** Analyser bins 0..255, or null without music data. */
  spectrum: Uint8Array | null;
  /** 1 on a beat, then decays. */
  punch: number;
  /** 0..1, how far the bass pushes the speakers. */
  thump: number;
  /** The player's crossfader 0..1, or null without a controller. */
  fader: number | null;
  /** The player's green, red and blue buttons held now. */
  buttons: readonly boolean[];
  /** Speed of the player's platter (as `Highway.setPlatterRate` has it). */
  platter: number;
  /** Beats counted so far (colours rotate with it). */
  beat: number;
  euphoria: boolean;
  /** Show lights (the euphoria ones while it runs). */
  palette: readonly number[];
}

export interface LocationLight {
  sky: number;
  ground: number;
  hemi: number;
  sun: number;
  sunIntensity: number;
  sunPos: [number, number, number];
  exposure: number;
  fog: { color: number; near: number; far: number };
}

export interface LocationDef {
  light: LocationLight;
  /** Where the video of the map is shown in game. */
  screen: ScreenPlace;
  /** The same for who plays in a headset: in front of them, behind the crowd. */
  frontScreen: ScreenPlace;
  build(set: SetBuilder): void;
}

const CROWD_COLORS = [0xff7a5c, 0xffc94a, 0x4fc3b0, 0x6f8df0, 0xe878a8, 0xf3e6d2, 0x9a7bd0];
/** Hair and caps. */
const HAIR = [0x3a2a30, 0x6b4430, 0xc98f4a, 0x8a4a2e, 0x4a4a66, 0xe2603c, 0x4fb0a0, 0xf3e6d2];
const SKIN = [0xf0b48c, 0xd99a6c, 0xa86d48, 0x7a4b32, 0xf6cba8];

/** Colour `i` of the show lights, rotating with the beats. */
export const lightOf = (f: ShowFrame, i: number) => f.palette[(i + f.beat) % f.palette.length]!;

/** Somebody in the audience: place, height above the ground, turn (0 = looking towards −z). */
export interface Person {
  x: number;
  z: number;
  y?: number;
  yaw?: number;
}

export interface CrowdOptions {
  /** Only for the headset: where people can stand, and those with a place of their own. */
  area?: Partial<CrowdArea>;
  free?: (x: number, z: number) => boolean;
  extra?: readonly Person[];
}

/**
 * Builds a set around the booth. The origin is the booth's foot, +z is towards the
 * audience. In game the booth stands on a stage, so the ground is lower.
 */
export class SetBuilder {
  readonly root = new THREE.Group();
  readonly rand = seeded(11);
  /** Height of the ground around the booth. */
  readonly ground: number;
  private readonly frames: ((f: ShowFrame) => void)[] = [];

  constructor(
    readonly game: boolean,
    readonly full: boolean,
    /**
     * Seen from the DJ's place in a headset: the set goes all the way around. On screen the half
     * in front of the booth is behind the camera, so it is not built.
     */
    readonly round = false,
  ) {
    this.ground = game ? -1.5 : 0;
  }

  add<T extends THREE.Object3D>(o: T): T {
    this.root.add(o);
    return o;
  }
  onFrame(fn: (f: ShowFrame) => void) {
    this.frames.push(fn);
  }
  update(f: ShowFrame) {
    for (const fn of this.frames) fn(f);
  }

  /** Soft hilly ground; `height(d, x, z)` adds the relief (0 near the booth). */
  land(color: number, height: (d: number, x: number, z: number) => number, alt = color) {
    const geo = new THREE.PlaneGeometry(150, 150, 90, 90).rotateX(-Math.PI / 2);
    const pos = geo.attributes.position!;
    const a = new THREE.Color(color);
    const b = new THREE.Color(alt);
    const c = new THREE.Color();
    const colors = new Float32Array(pos.count * 3);
    for (let i = 0; i < pos.count; i++) {
      const x = pos.getX(i);
      const z = pos.getZ(i);
      pos.setY(i, height(Math.hypot(x, z), x, z));
      const k = 0.5 + 0.5 * Math.sin(x * 0.21 + Math.sin(z * 0.17) * 2) * Math.cos(z * 0.13);
      c.copy(a).lerp(b, k);
      colors.set([c.r, c.g, c.b], i * 3);
    }
    geo.setAttribute('color', new THREE.BufferAttribute(colors, 3));
    geo.computeVertexNormals();
    const land = new THREE.Mesh(geo, matte({ vertexColors: true, roughness: 0.95 }));
    land.position.y = this.ground;
    land.receiveShadow = true;
    return this.add(land);
  }

  /** In game: the platform the booth stands on, with a strip of light. */
  stage(body: number, top: number) {
    if (!this.game) return;
    const b = new Batch();
    b.add(box(15, 1.4, 7, 0.25, 4), body, 0, this.ground + 0.7, -0.4);
    b.add(box(15.4, 0.2, 7.4, 0.1, 3), top, 0, -0.1, -0.4);
    for (const s of [-1, 1])
      b.add(box(1.6, 0.7, 1.4, 0.15, 3), top, s * 5, this.ground + 0.35, 3.7);
    this.add(b.mesh());
    const mat = unlit();
    const strip = this.add(new THREE.Mesh(box(14.4, 0.14, 0.1, 0.05), mat));
    strip.position.set(0, -0.42, 3.12);
    this.onFrame((f) => mat.color.set(lightOf(f, 0)).multiplyScalar(0.7 + f.punch * 0.5));
  }

  /** Bulbs on sagging wires `[from, to, sag]`, taking the show colours in turn. */
  stringLights(wires: readonly [THREE.Vector3, THREE.Vector3, number][], gap = 0.9) {
    const spots: THREE.Vector3[] = [];
    const wireMat = matte({ color: 0x3a3040 });
    for (const [a, b, sag] of wires) {
      const at = (k: number) => {
        const p = a.clone().lerp(b, k);
        p.y -= sag * 4 * k * (1 - k);
        return p;
      };
      const curve = new THREE.CatmullRomCurve3(Array.from({ length: 17 }, (_, i) => at(i / 16)));
      this.add(new THREE.Mesh(new THREE.TubeGeometry(curve, 24, 0.025, 5), wireMat));
      const n = Math.max(2, Math.round(a.distanceTo(b) / gap));
      for (let i = 1; i < n; i++) spots.push(at(i / n).add(new THREE.Vector3(0, -0.16, 0)));
    }
    const bulbs = this.add(new THREE.InstancedMesh(ball(0.14, 10), unlit(), spots.length));
    const haloMat = new THREE.PointsMaterial({
      size: 1.5,
      map: haloTexture(),
      color: 0xffd9a0,
      transparent: true,
      opacity: 0.35,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
      fog: false,
    });
    this.add(new THREE.Points(new THREE.BufferGeometry().setFromPoints(spots), haloMat));
    const m = new THREE.Matrix4();
    const c = new THREE.Color();
    const warm = new THREE.Color(0xffe2b0);
    spots.forEach((p, i) => bulbs.setMatrixAt(i, m.makeTranslation(p.x, p.y, p.z)));
    let shown = NaN;
    this.onFrame((f) => {
      haloMat.opacity = 0.28 + f.punch * 0.3;
      const key = f.beat * 2 + (f.euphoria ? 1 : 0);
      if (key === shown) return;
      shown = key;
      spots.forEach((_, i) => bulbs.setColorAt(i, c.set(lightOf(f, i)).lerp(warm, 0.35)));
      if (bulbs.instanceColor) bulbs.instanceColor.needsUpdate = true;
    });
  }

  /** Sweeping light beams hanging from `y`. */
  beams(count: number, width: number, y: number, z: number) {
    const len = 17;
    const geo = new THREE.ConeGeometry(2.1, len, 20, 4, true).translate(0, -len / 2, 0);
    // They fade towards the wide end (vertex colours × additive blending).
    const pos = geo.attributes.position!;
    const col = new Float32Array(pos.count * 3);
    for (let i = 0; i < pos.count; i++)
      col.fill(Math.pow(Math.max(0, 1 + pos.getY(i) / len), 1.5), i * 3, i * 3 + 3);
    geo.setAttribute('color', new THREE.BufferAttribute(col, 3));
    for (let i = 0; i < count; i++) {
      const mat = additive(0xffffff, 0.1, { vertexColors: true });
      const beam = this.add(new THREE.Mesh(geo, mat));
      beam.position.set(-width / 2 + (width * i) / Math.max(1, count - 1), y, z);
      this.onFrame((f) => {
        beam.rotation.z = Math.sin(f.t * 0.6 + i * 1.3) * 0.6;
        beam.rotation.x = -0.3 + Math.cos(f.t * 0.5 + i) * 0.25;
        mat.color.set(lightOf(f, i));
        mat.opacity = 0.06 + f.high * 0.12 + f.punch * 0.07;
      });
    }
  }

  /** Coloured point lights moving over the set. */
  washes(intensity: number) {
    for (let i = 0; i < (this.full ? 3 : 2); i++) {
      const l = this.add(new THREE.PointLight(0xffffff, intensity, 26, 1.5));
      l.position.set(0, 4, 4);
      this.onFrame((f) => {
        l.color.set(lightOf(f, i));
        l.position.x = -7 + i * 7 + Math.sin(f.t * 0.4 + i * 2) * 4;
        l.intensity = intensity * (0.6 + f.punch * 0.9);
      });
    }
  }

  /** Floating dots (fireflies, dust) in a `[width, height, depth]` area, moved by `z`. */
  dots(count: number, color: number, size: number, area: [number, number, number], z = 0) {
    const at = new Float32Array(count * 3);
    for (let i = 0; i < count; i++) {
      at[i * 3] = (this.rand() - 0.5) * area[0];
      at[i * 3 + 1] = this.ground + 0.3 + this.rand() * area[1];
      at[i * 3 + 2] = (this.rand() - 0.7) * area[2] + z;
      // None in the player's face.
      if (this.round && Math.hypot(at[i * 3]!, at[i * 3 + 2]! - VR_VENUE.eye.z) < 3.5)
        at[i * 3]! += at[i * 3]! < 0 ? -5 : 5;
    }
    const base = at.slice();
    const geo = new THREE.BufferGeometry();
    const attr = new THREE.BufferAttribute(at, 3);
    geo.setAttribute('position', attr);
    const mat = new THREE.PointsMaterial({
      color,
      size,
      map: haloTexture(),
      transparent: true,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
      fog: false,
    });
    this.add(new THREE.Points(geo, mat)).frustumCulled = false;
    this.onFrame((f) => {
      for (let i = 0; i < count; i++) {
        at[i * 3] = base[i * 3]! + Math.sin(f.t * 0.4 + i) * 0.7;
        at[i * 3 + 1] = base[i * 3 + 1]! + Math.sin(f.t * 0.6 + i * 1.7) * 0.4;
      }
      attr.needsUpdate = true;
      mat.opacity = 0.5 + 0.25 * Math.sin(f.t * 1.7) + f.punch * 0.25;
    });
  }

  /** The same model many times, each with its place and size. */
  scatter(
    geo: THREE.BufferGeometry,
    places: readonly { x: number; y?: number; z: number; s: number }[],
  ) {
    const mat = matte({ vertexColors: true });
    const mesh = this.add(new THREE.InstancedMesh(geo, mat, places.length));
    const m = new THREE.Matrix4();
    const q = new THREE.Quaternion();
    const up = new THREE.Vector3(0, 1, 0);
    const c = new THREE.Color();
    places.forEach((p, i) => {
      q.setFromAxisAngle(up, this.rand() * Math.PI * 2);
      const at = new THREE.Vector3(p.x, this.ground + (p.y ?? 0), p.z);
      m.compose(at, q, new THREE.Vector3(p.s, p.s * (0.9 + this.rand() * 0.25), p.s));
      mesh.setMatrixAt(i, m);
      mesh.setColorAt(i, c.setScalar(0.8 + this.rand() * 0.3));
    });
    mesh.castShadow = mesh.receiveShadow = true;
    mesh.frustumCulled = false;
  }

  /** Stars on the upper half of the sky. */
  stars(count: number) {
    const at: THREE.Vector3[] = [];
    for (let i = 0; i < count; i++) {
      const up = 0.12 + 0.88 * this.rand();
      const a = this.rand() * Math.PI * 2;
      const r = Math.sqrt(1 - up * up);
      at.push(new THREE.Vector3(Math.cos(a) * r, up, Math.sin(a) * r).multiplyScalar(84));
    }
    const mat = new THREE.PointsMaterial({
      size: 0.9,
      map: haloTexture(),
      color: 0xfff4dc,
      transparent: true,
      opacity: 0.8,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
      fog: false,
    });
    this.add(new THREE.Points(new THREE.BufferGeometry().setFromPoints(at), mat));
  }

  /**
   * In game: toy people dancing in front of the stage, leaving room for the track. In a headset
   * they are all around it, and look at the player.
   */
  crowd(opts: CrowdOptions = {}) {
    if (!this.game) return;
    const around: Person[] = [];
    if (this.round) {
      const area = { x: 16, back: -8, front: 17, ...opts.area };
      around.push(...crowdPlaces(this.full ? 300 : 130, area, this.rand, opts.free));
      around.push(...(opts.extra ?? []));
    }
    const n = this.round ? around.length : this.full ? 90 : 45;
    const body = new Batch()
      .add(capsule(0.3, 0.55, 12), 0xffffff, 0, 0.95, 0)
      .add(capsule(0.12, 0.3, 8), 0x8a8a9c, -0.14, 0.3, 0)
      .add(capsule(0.12, 0.3, 8), 0x8a8a9c, 0.14, 0.3, 0)
      .geometry();
    const face = new Batch().add(ball(0.3, 14), 0xffffff, 0, 1.78, 0, { shade: 0.85 });
    if (this.round) {
      // On screen they are seen from behind.
      for (const x of [-0.1, 0.1]) face.add(ball(0.04, 6), 0x1b1722, x, 1.75, -0.285);
      const smile = new THREE.TorusGeometry(0.07, 0.014, 4, 8, Math.PI);
      face.add(smile, 0x1b1722, 0, 1.67, -0.275, { rz: Math.PI });
    }
    const head = face.geometry();
    const hair = ball(0.33, 14).scale(1, 0.88, 1).translate(0, 1.86, 0.04);
    const armGeo = capsule(0.085, 0.5, 8).translate(0, 0.3, 0);
    const lit = matte({ vertexColors: true });
    const bodies = this.add(new THREE.InstancedMesh(body, lit, n));
    const heads = this.add(new THREE.InstancedMesh(head, lit, n));
    const hairs = this.add(new THREE.InstancedMesh(hair, matte(), n));
    const arms = this.add(new THREE.InstancedMesh(armGeo, matte(), n * 2));
    const c = new THREE.Color();
    const people = Array.from({ length: n }, (_, i) => {
      const own = around[i];
      let x = own?.x ?? 0;
      let z = own?.z ?? 0;
      for (let tries = 0; !own && tries < 40; tries++) {
        z = 4.8 + this.rand() * 6.4;
        x = (this.rand() - 0.5) * 27;
        if (Math.abs(x) > 1.6) break;
      }
      bodies.setColorAt(i, c.set(CROWD_COLORS[Math.floor(this.rand() * CROWD_COLORS.length)]!));
      hairs.setColorAt(i, c.set(HAIR[Math.floor(this.rand() * HAIR.length)]!));
      c.set(SKIN[Math.floor(this.rand() * SKIN.length)]!);
      heads.setColorAt(i, c);
      arms.setColorAt(i * 2, c);
      arms.setColorAt(i * 2 + 1, c);
      const fan = this.rand() < 0.45;
      const phase = this.rand() * Math.PI * 2;
      const s = 0.85 + this.rand() * 0.25;
      return { x, z, y: this.ground + (own?.y ?? 0), yaw: own?.yaw ?? 0, phase, s, fan };
    });
    for (const mesh of [bodies, heads, hairs, arms]) {
      mesh.frustumCulled = false;
      mesh.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
    }
    const m = new THREE.Matrix4();
    const q = new THREE.Quaternion();
    const e = new THREE.Euler(0, 0, 0, 'YXZ');
    const v = new THREE.Vector3();
    const s = new THREE.Vector3();
    this.onFrame((f) => {
      const energy = Math.min(1, f.bass * 1.4 + (f.euphoria ? 0.4 : 0));
      people.forEach((p, i) => {
        const hop = Math.max(0, Math.sin(f.t * 9 + p.phase)) * 0.2 * energy + f.punch * 0.12;
        const y = p.y + hop * p.s;
        q.setFromEuler(e.set(0, p.yaw, Math.sin(f.t * 3 + p.phase) * 0.07));
        m.compose(v.set(p.x, y, p.z), q, s.setScalar(p.s));
        bodies.setMatrixAt(i, m);
        heads.setMatrixAt(i, m);
        hairs.setMatrixAt(i, m);
        const up = f.euphoria || (p.fan && energy > 0.3);
        for (const side of [-1, 1]) {
          const swing = up ? -side * (0.3 + 0.2 * Math.sin(f.t * 6 + p.phase)) : -side * 2.75;
          const out = side * 0.33 * p.s;
          q.setFromEuler(e.set(0, p.yaw, swing));
          v.set(p.x + out * Math.cos(p.yaw), y + 1.22 * p.s, p.z - out * Math.sin(p.yaw));
          m.compose(v, q, s.setScalar(p.s));
          arms.setMatrixAt(i * 2 + (side > 0 ? 1 : 0), m);
        }
      });
      for (const mesh of [bodies, heads, hairs, arms]) mesh.instanceMatrix.needsUpdate = true;
    });
  }

  /** A little off-road car with luggage on the roof. */
  jeep(x: number, z: number, ry: number, paint: number) {
    const glass = 0x2c3b4a;
    const dark = 0x4a4350;
    const tyre = 0x2e2933;
    const cream = 0xf3e6d2;
    const side = { rz: Math.PI / 2 };
    const b = new Batch();
    b.add(box(2, 0.75, 4, 0.22, 4), paint, 0, 0.95, 0);
    b.add(box(1.8, 0.8, 2.2, 0.25, 4), paint, 0, 1.6, -0.5);
    b.add(box(1.84, 0.42, 1.7, 0.1), glass, 0, 1.66, -0.5, { shade: 1 });
    b.add(box(1.5, 0.44, 2.24, 0.1), glass, 0, 1.66, -0.5, { shade: 1 });
    b.add(box(1.86, 0.12, 2.3, 0.06), cream, 0, 2.06, -0.5);
    b.add(box(1.3, 0.34, 1.3, 0.1), 0xb5793f, 0, 2.3, -0.6);
    b.add(box(0.7, 0.26, 0.6, 0.08), 0x4f8a6a, -0.1, 2.56, -0.6);
    b.add(box(2.1, 0.24, 0.3, 0.1), dark, 0, 0.72, 2.04);
    b.add(box(2.1, 0.24, 0.3, 0.1), dark, 0, 0.72, -2.04);
    for (const wx of [-0.98, 0.98])
      for (const wz of [-1.25, 1.25]) {
        b.add(puck(0.55, 0.55, 0.42, 20, 0.12), tyre, wx, 0.55, wz, side);
        b.add(puck(0.25, 0.25, 0.46, 14, 0.05), cream, wx, 0.55, wz, side);
      }
    b.add(puck(0.46, 0.46, 0.22, 20, 0.08), tyre, 0, 1.25, -2.12, { rx: Math.PI / 2 });
    const lamps = new Batch();
    for (const lx of [-0.65, 0.65])
      lamps.add(puck(0.17, 0.17, 0.1, 14), 0xffeeb8, lx, 1.05, 2.02, { rx: Math.PI / 2 });
    const car = this.add(new THREE.Group());
    car.add(b.mesh(), lamps.glowing());
    car.position.set(x, this.ground, z);
    car.rotation.y = ry;
  }
}
