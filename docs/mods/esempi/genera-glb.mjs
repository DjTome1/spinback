// Genera i modelli .glb degli esempi di mod (docs/mods/esempi).
// Nessuna dipendenza: scrive glTF 2.0 binario a mano. Uso: node docs/mods/esempi/genera-glb.mjs
//
// Unità: metri. Y è in alto. Ogni forma è fatta di triangoli piatti (normali per faccia).
// Le forme si raggruppano in "nodi" con un nome: il nodo `cap` dei pulsanti è quello che affonda,
// la prima mesh di una nota è la sua testa. Vedi docs/mods/manuale.md.

import { mkdirSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const HERE = dirname(fileURLToPath(import.meta.url));

// ---------- vettori ----------
const sub = (a, b) => [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
const cross = (a, b) => [
  a[1] * b[2] - a[2] * b[1],
  a[2] * b[0] - a[0] * b[2],
  a[0] * b[1] - a[1] * b[0],
];
const dot = (a, b) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
const norm = (a) => {
  const l = Math.hypot(a[0], a[1], a[2]) || 1;
  return [a[0] / l, a[1] / l, a[2] / l];
};

// ---------- forme: liste di triangoli [p0, p1, p2] con un centro di riferimento ----------
class Shape {
  constructor(hex) {
    this.color = [((hex >> 16) & 255) / 255, ((hex >> 8) & 255) / 255, (hex & 255) / 255];
    this.tris = [];
  }
  quad(a, b, c, d, centre) {
    this.tris.push([a, b, c, centre], [a, c, d, centre]);
  }
  /** Scatola centrata su (cx, cy, cz). */
  box(cx, cy, cz, w, h, d) {
    const x0 = cx - w / 2,
      x1 = cx + w / 2;
    const y0 = cy - h / 2,
      y1 = cy + h / 2;
    const z0 = cz - d / 2,
      z1 = cz + d / 2;
    const c = [cx, cy, cz];
    this.quad([x0, y1, z0], [x1, y1, z0], [x1, y1, z1], [x0, y1, z1], c); // sopra
    this.quad([x0, y0, z1], [x1, y0, z1], [x1, y0, z0], [x0, y0, z0], c); // sotto
    this.quad([x0, y0, z1], [x1, y0, z1], [x1, y1, z1], [x0, y1, z1], c); // davanti (+z)
    this.quad([x1, y0, z0], [x0, y0, z0], [x0, y1, z0], [x1, y1, z0], c); // dietro (-z)
    this.quad([x1, y0, z1], [x1, y0, z0], [x1, y1, z0], [x1, y1, z1], c); // destra (+x)
    this.quad([x0, y0, z0], [x0, y0, z1], [x0, y1, z1], [x0, y1, z0], c); // sinistra (-x)
    return this;
  }
  /** Cilindro (o prisma con `seg` lati) centrato su (cx, cy, cz), asse Y. */
  cylinder(cx, cy, cz, r, h, seg) {
    const c = [cx, cy, cz];
    const ring = (y) =>
      Array.from({ length: seg }, (_, i) => {
        const a = (i / seg) * Math.PI * 2;
        return [cx + Math.cos(a) * r, y, cz + Math.sin(a) * r];
      });
    const top = ring(cy + h / 2),
      bot = ring(cy - h / 2);
    for (let i = 0; i < seg; i++) {
      const j = (i + 1) % seg;
      this.quad(bot[i], bot[j], top[j], top[i], c);
    }
    for (let i = 1; i < seg - 1; i++) {
      this.tris.push([top[0], top[i], top[i + 1], c]);
      this.tris.push([bot[0], bot[i + 1], bot[i], c]);
    }
    return this;
  }
  /** Prisma da un poligono `pts` ([x, z] in senso orario, stellato dal centro), alto h. */
  prism(pts, h) {
    const c = [0, 0, 0];
    const top = pts.map(([x, z]) => [x, h / 2, z]);
    const bot = pts.map(([x, z]) => [x, -h / 2, z]);
    const n = pts.length;
    for (let i = 0; i < n; i++) {
      const j = (i + 1) % n;
      this.quad(bot[i], bot[j], top[j], top[i], c);
      this.tris.push([c, top[i], top[j], c]);
      this.tris.push([c, bot[j], bot[i], c]);
    }
    return this;
  }
}

/** Una stella a `points` punte, raggi esterno e interno, nel piano XZ. */
function star(points, outer, inner) {
  return Array.from({ length: points * 2 }, (_, i) => {
    const a = (i / (points * 2)) * Math.PI * 2;
    const r = i % 2 === 0 ? outer : inner;
    return [Math.cos(a) * r, Math.sin(a) * r];
  });
}

// ---------- scrittura glTF 2.0 binario ----------
/**
 * nodes: [{ name, translation?, shapes: Shape[] }]. Ogni nodo è una mesh con una primitiva per forma.
 */
function writeGlb(file, nodes) {
  const chunks = [];
  let offset = 0;
  const bufferViews = [];
  const accessors = [];
  const materials = [];
  const meshes = [];
  const gltfNodes = [];

  const addBytes = (typed) => {
    const bytes = Buffer.from(typed.buffer, typed.byteOffset, typed.byteLength);
    chunks.push(bytes);
    const view = bufferViews.length;
    bufferViews.push({ buffer: 0, byteOffset: offset, byteLength: bytes.length });
    offset += bytes.length;
    return view;
  };

  for (const node of nodes) {
    const primitives = node.shapes.map((shape) => {
      const n = shape.tris.length * 3;
      const pos = new Float32Array(n * 3);
      const nor = new Float32Array(n * 3);
      const min = [Infinity, Infinity, Infinity];
      const max = [-Infinity, -Infinity, -Infinity];
      shape.tris.forEach(([a, b, c, centre], t) => {
        let normal = norm(cross(sub(b, a), sub(c, a)));
        const fc = [0, 1, 2].map((k) => (a[k] + b[k] + c[k]) / 3);
        if (dot(normal, sub(fc, centre)) < 0) normal = normal.map((v) => -v);
        [a, b, c].forEach((p, k) => {
          const i = (t * 3 + k) * 3;
          pos.set(p, i);
          nor.set(normal, i);
          for (let q = 0; q < 3; q++) {
            min[q] = Math.min(min[q], p[q]);
            max[q] = Math.max(max[q], p[q]);
          }
        });
      });
      const posView = addBytes(pos);
      const norView = addBytes(nor);
      const posAcc = accessors.length;
      accessors.push({
        bufferView: posView,
        componentType: 5126,
        count: n,
        type: 'VEC3',
        min,
        max,
      });
      const norAcc = accessors.length;
      accessors.push({ bufferView: norView, componentType: 5126, count: n, type: 'VEC3' });
      const mat = materials.length;
      materials.push({
        name: `color-${shape.color.map((v) => Math.round(v * 255)).join('-')}`,
        pbrMetallicRoughness: {
          baseColorFactor: [...shape.color, 1],
          metallicFactor: 0,
          roughnessFactor: 0.6,
        },
        doubleSided: true,
      });
      return { attributes: { POSITION: posAcc, NORMAL: norAcc }, material: mat };
    });
    const mesh = meshes.length;
    meshes.push({ name: node.name, primitives });
    const gnode = { name: node.name, mesh };
    if (node.translation) gnode.translation = node.translation;
    gltfNodes.push(gnode);
  }

  const bin = Buffer.concat(chunks);
  const padTo4 = (buf, fill) => {
    const extra = (4 - (buf.length % 4)) % 4;
    return Buffer.concat([buf, Buffer.alloc(extra, fill)]);
  };
  const json = padTo4(
    Buffer.from(
      JSON.stringify({
        asset: { version: '2.0', generator: 'Spinback esempi' },
        scene: 0,
        scenes: [{ nodes: gltfNodes.map((_, i) => i) }],
        nodes: gltfNodes,
        meshes,
        materials,
        accessors,
        bufferViews,
        buffers: [{ byteLength: bin.length }],
      }),
    ),
    0x20,
  );
  const binChunk = padTo4(bin, 0);
  const header = Buffer.alloc(12);
  header.write('glTF', 0, 'ascii');
  header.writeUInt32LE(2, 4);
  header.writeUInt32LE(12 + 8 + json.length + 8 + binChunk.length, 8);
  const jsonHead = Buffer.alloc(8);
  jsonHead.writeUInt32LE(json.length, 0);
  jsonHead.write('JSON', 4, 'ascii');
  const binHead = Buffer.alloc(8);
  binHead.writeUInt32LE(binChunk.length, 0);
  binHead.write('BIN\0', 4, 'ascii');

  const out = join(HERE, file);
  mkdirSync(dirname(out), { recursive: true });
  writeFileSync(out, Buffer.concat([header, jsonHead, json, binHead, binChunk]));
  console.log('scritto', out);
}

// ---------- 1. giradischi-cubo: un giradischi viola con filo rosa ----------
writeGlb('giradischi-cubo/deck.glb', [
  {
    name: 'corpo',
    shapes: [
      new Shape(0x2b2030).box(0, 0.15, 0, 2.6, 0.3, 2.2),
      new Shape(0xff3da6).box(0, 0.31, 0, 2.5, 0.02, 2.1),
    ],
  },
  {
    name: 'braccio',
    shapes: [new Shape(0xc0c0d0).box(1.1, 0.4, 0.35, 0.12, 0.08, 0.9)],
  },
  {
    name: 'pulsanti',
    shapes: [
      new Shape(0xffd877)
        .cylinder(0.9, 0.34, -0.8, 0.08, 0.04, 12)
        .cylinder(1.1, 0.34, -0.8, 0.08, 0.04, 12),
    ],
  },
]);

// ---------- 2. palco-semplice: pavimento a y = 0, palco e fondale con lo schermo ----------
writeGlb('palco-semplice/palco.glb', [
  {
    name: 'pavimento',
    shapes: [new Shape(0x1a1426).box(0, -0.1, -1.75, 16, 0.2, 11.5)],
  },
  {
    name: 'palco',
    shapes: [new Shape(0x3a2d52).box(0, 0.25, -3.5, 6, 0.5, 3)],
  },
  {
    name: 'fondale',
    shapes: [
      new Shape(0x0c0816).box(0, 3.2, -6.9, 12, 6.4, 0.3),
      new Shape(0x6b5aa0).box(-6, 3.2, -6.6, 0.4, 6.4, 0.4).box(6, 3.2, -6.6, 0.4, 6.4, 0.4),
      new Shape(0xff3da6).box(0, 6.5, -6.7, 12, 0.1, 0.1),
    ],
  },
]);

// ---------- 3. pulsanti-diamante: base ottagonale, parte che affonda = nodo `cap` ----------
writeGlb('pulsanti-diamante/pulsante.glb', [
  {
    name: 'base',
    translation: [0, 0.035, 0],
    shapes: [new Shape(0x2a2338).cylinder(0, 0, 0, 0.42, 0.07, 8)],
  },
  {
    name: 'cap',
    translation: [0, 0.07, 0],
    // Il gioco colora questa parte con il colore della corsia: il colore qui non conta.
    shapes: [new Shape(0xffffff).cylinder(0, 0.025, 0, 0.26, 0.05, 4)],
  },
]);

// ---------- 4. note-stella: la testa della nota è la prima mesh del file ----------
writeGlb('note-stella/nota.glb', [
  {
    name: 'stella',
    shapes: [new Shape(0xffd877).prism(star(5, 0.34, 0.15), 0.12)],
  },
]);
