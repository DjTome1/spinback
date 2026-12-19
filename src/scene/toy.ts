/**
 * The "toy diorama" kit (M13): rounded shapes, matte saturated colours with a painted shade
 * towards the bottom, and `Batch`, which merges many small parts into one mesh (one draw
 * call) with vertex colours. Every 3D set of the app (menu and game) is built with it.
 */
import * as THREE from 'three';
import { RoundedBoxGeometry } from 'three/examples/jsm/geometries/RoundedBoxGeometry.js';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';

/** Box with soft edges. */
export function box(w: number, h: number, d: number, r = 0.08, seg = 2): THREE.BufferGeometry {
  return new RoundedBoxGeometry(w, h, d, seg, Math.min(r, w / 2.01, h / 2.01, d / 2.01));
}

/** Round piece with bevelled edges, centred; `rt`/`rb` = top and bottom radius. */
export function puck(rt: number, rb: number, h: number, seg = 24, bevel = 0.05) {
  const b = Math.min(bevel, h / 2.01, rt / 2 || bevel, rb / 2);
  const pts: THREE.Vector2[] = [new THREE.Vector2(0, -h / 2)];
  for (let i = 0; i <= 3; i++) {
    const a = (i / 3) * (Math.PI / 2);
    pts.push(new THREE.Vector2(rb - b + Math.sin(a) * b, -h / 2 + b - Math.cos(a) * b));
  }
  for (let i = 0; i <= 3; i++) {
    const a = (i / 3) * (Math.PI / 2);
    pts.push(new THREE.Vector2(rt - b + Math.cos(a) * b, h / 2 - b + Math.sin(a) * b));
  }
  pts.push(new THREE.Vector2(0, h / 2));
  return new THREE.LatheGeometry(pts, seg);
}

/** Soft cone with a rounded tip and base, standing on y = 0 (trees, tents, flames). */
export function softCone(r: number, h: number, seg = 12): THREE.BufferGeometry {
  const p = (x: number, y: number) => new THREE.Vector2(x * r, y * h);
  const pts = [p(0, 0), p(0.8, 0), p(0.97, 0.03), p(1, 0.09), p(0.9, 0.2)];
  pts.push(p(0.5, 0.6), p(0.2, 0.9), p(0.1, 0.98), p(0, 1));
  return new THREE.LatheGeometry(pts, seg);
}

export const ball = (r: number, seg = 16) =>
  new THREE.SphereGeometry(r, seg, Math.max(6, Math.round(seg * 0.7)));
export const capsule = (r: number, len: number, seg = 12) =>
  new THREE.CapsuleGeometry(r, len, 4, seg);

export interface Place {
  rx?: number;
  ry?: number;
  rz?: number;
  s?: number | [number, number, number];
  /** Brightness at the bottom of the part (1 = flat colour). */
  shade?: number;
}

/** Collects coloured parts and merges them into one mesh. */
export class Batch {
  private readonly parts: THREE.BufferGeometry[] = [];

  add(geo: THREE.BufferGeometry, color: number, x = 0, y = 0, z = 0, o: Place = {}): this {
    const g = geo.index ? geo.toNonIndexed() : geo.clone();
    for (const name of Object.keys(g.attributes))
      if (name !== 'position' && name !== 'normal') g.deleteAttribute(name);
    const pos = g.attributes.position!;
    g.computeBoundingBox();
    const { min, max } = g.boundingBox!;
    const c = new THREE.Color(color);
    const colors = new Float32Array(pos.count * 3);
    const low = o.shade ?? 0.72;
    for (let i = 0; i < pos.count; i++) {
      const k = low + (1 - low) * ((pos.getY(i) - min.y) / Math.max(1e-6, max.y - min.y));
      colors.set([c.r * k, c.g * k, c.b * k], i * 3);
    }
    g.setAttribute('color', new THREE.BufferAttribute(colors, 3));
    const s = o.s ?? 1;
    g.applyMatrix4(
      new THREE.Matrix4().compose(
        new THREE.Vector3(x, y, z),
        new THREE.Quaternion().setFromEuler(new THREE.Euler(o.rx ?? 0, o.ry ?? 0, o.rz ?? 0)),
        typeof s === 'number' ? new THREE.Vector3(s, s, s) : new THREE.Vector3(...s),
      ),
    );
    this.parts.push(g);
    return this;
  }

  get empty() {
    return this.parts.length === 0;
  }

  geometry(): THREE.BufferGeometry {
    const merged = mergeGeometries(this.parts);
    for (const p of this.parts) p.dispose();
    this.parts.length = 0;
    return merged;
  }

  /** Lit mesh (matte by default). */
  mesh(extra: THREE.MeshStandardMaterialParameters = {}): THREE.Mesh {
    const m = new THREE.Mesh(this.geometry(), matte({ vertexColors: true, ...extra }));
    m.castShadow = true;
    m.receiveShadow = true;
    return m;
  }

  /** Unlit mesh (lamps, screens, flames). */
  glowing(): THREE.Mesh {
    return new THREE.Mesh(
      this.geometry(),
      new THREE.MeshBasicMaterial({ vertexColors: true, fog: false }),
    );
  }
}

/** Smooth plastic/clay material. */
export const matte = (p: THREE.MeshStandardMaterialParameters = {}) =>
  new THREE.MeshStandardMaterial({ roughness: 0.72, metalness: 0, ...p });

export const unlit = (p: THREE.MeshBasicMaterialParameters = {}) =>
  new THREE.MeshBasicMaterial({ fog: false, ...p });

/** Additive light shape (beams, halos). */
export const additive = (
  color: number,
  opacity: number,
  p: THREE.MeshBasicMaterialParameters = {},
) =>
  unlit({
    color,
    opacity,
    transparent: true,
    blending: THREE.AdditiveBlending,
    depthWrite: false,
    side: THREE.DoubleSide,
    ...p,
  });

/** Deterministic random numbers: the same set at every start. */
export function seeded(seed: number): () => number {
  let s = seed >>> 0;
  return () => {
    s = (Math.imul(s, 1664525) + 1013904223) >>> 0;
    return s / 4294967296;
  };
}

/** Canvas → texture. */
export function canvasTexture(w: number, h: number, draw: (g: CanvasRenderingContext2D) => void) {
  const c = document.createElement('canvas');
  c.width = w;
  c.height = h;
  draw(c.getContext('2d')!);
  const t = new THREE.CanvasTexture(c);
  t.colorSpace = THREE.SRGBColorSpace;
  return t;
}

/** White radial halo, for glows and dots. */
export const haloTexture = () =>
  canvasTexture(128, 128, (g) => {
    const grad = g.createRadialGradient(64, 64, 0, 64, 64, 64);
    grad.addColorStop(0, 'rgba(255,255,255,1)');
    grad.addColorStop(0.35, 'rgba(255,255,255,0.4)');
    grad.addColorStop(1, 'rgba(255,255,255,0)');
    g.fillStyle = grad;
    g.fillRect(0, 0, 128, 128);
  });

/** Sky dome with a vertical gradient: colours from the zenith down to the horizon. */
export function skyDome(stops: readonly string[]): THREE.Mesh {
  const tex = canvasTexture(4, 256, (g) => {
    const grad = g.createLinearGradient(0, 0, 0, 128);
    stops.forEach((c, i) => grad.addColorStop(i / Math.max(1, stops.length - 1), c));
    g.fillStyle = grad;
    g.fillRect(0, 0, 4, 256);
  });
  const dome = new THREE.Mesh(
    new THREE.SphereGeometry(90, 32, 24),
    unlit({ map: tex, side: THREE.BackSide, depthWrite: false, toneMapped: false }),
  );
  dome.renderOrder = -10;
  dome.frustumCulled = false;
  return dome;
}

/** Frees the geometries, materials and textures under `root`. */
export function disposeTree(root: THREE.Object3D) {
  root.traverse((o) => {
    const mesh = o as THREE.Mesh;
    mesh.geometry?.dispose();
    if (o instanceof THREE.InstancedMesh) o.dispose();
    const mats = Array.isArray(mesh.material)
      ? mesh.material
      : mesh.material
        ? [mesh.material]
        : [];
    for (const m of mats) {
      (m as THREE.MeshBasicMaterial).map?.dispose();
      (m as THREE.MeshStandardMaterial).emissiveMap?.dispose();
      m.dispose();
    }
  });
}
