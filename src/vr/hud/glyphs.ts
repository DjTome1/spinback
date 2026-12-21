/**
 * Texts of the 3D interface (M24c). `GlyphRow` = numbers that change all the time: the
 * characters are drawn once on a texture and a row only moves its quads; several layers one
 * behind the other give the digits a real thickness. `Word` = sentences, drawn on a canvas when
 * they change. `bentPlane` = a plane curved around the player.
 */
import * as THREE from 'three';
import { layoutRow } from '../../core/vr/hudLayout';
import { canvasTexture } from '../../scene/toy';
import type { VrPalette } from './palette';

const CHARS = '0123456789×%.,fps';
const COLS = 7;
const CELL_W = 144;
const CELL_H = 160;
const TEX = 1024;
/** Height of a digit in its cell. */
const DIGIT_PX = 104;
/** The second set of characters starts at this row: thicker, for the sides and the outline. */
const FAT_ROW = 3;

export class GlyphAtlas {
  readonly texture: THREE.CanvasTexture;
  /** Points inside each character (in digit heights), for the numbers that burst. */
  readonly points: ReadonlyMap<string, readonly (readonly [number, number])[]>;

  constructor(p: VrPalette) {
    const points = new Map<string, [number, number][]>();
    this.texture = canvasTexture(TEX, TEX, (g) => {
      const font = (px: number) => `${p.italic ? 'italic ' : ''}800 ${px}px ${p.font}`;
      g.textAlign = 'center';
      g.textBaseline = 'alphabetic';
      g.lineJoin = 'round';
      g.fillStyle = g.strokeStyle = '#fff';
      // The size that makes a digit as tall as wanted.
      g.font = font(100);
      g.font = font((100 * DIGIT_PX) / g.measureText('0').actualBoundingBoxAscent);
      for (const fat of [false, true])
        [...CHARS].forEach((ch, i) => {
          const room = layoutRow(ch, DIGIT_PX).width - 6;
          const left = (i % COLS) * CELL_W;
          const top = (Math.floor(i / COLS) + (fat ? FAT_ROW : 0)) * CELL_H;
          g.save();
          // Nothing may spill into the next cell (the tail of the "p").
          g.beginPath();
          g.rect(left + 2, top + 2, CELL_W - 4, CELL_H - 4);
          g.clip();
          g.translate(left + CELL_W / 2, top + (CELL_H + DIGIT_PX) / 2);
          g.scale(Math.min(1, room / g.measureText(ch).width), 1);
          g.fillText(ch, 0, 0);
          if (fat) {
            g.lineWidth = 14;
            g.strokeText(ch, 0, 0);
          }
          g.restore();
          if (fat) return;
          const { data } = g.getImageData(left, top, CELL_W, CELL_H);
          const inside: [number, number][] = [];
          for (let y = 4; y < CELL_H; y += 9)
            for (let x = 4; x < CELL_W; x += 9)
              if (data[(y * CELL_W + x) * 4 + 3]! > 128)
                inside.push([(x - CELL_W / 2) / DIGIT_PX, (CELL_H / 2 - y) / DIGIT_PX]);
          points.set(ch, inside);
        });
    });
    this.texture.anisotropy = 4;
    this.points = points;
  }

  /** Edges of the character on the texture: left, bottom, right, top. */
  uv(ch: string, fat: boolean): readonly [number, number, number, number] | null {
    const i = CHARS.indexOf(ch);
    if (i < 0) return null;
    const u = ((i % COLS) * CELL_W) / TEX;
    const v = 1 - ((Math.floor(i / COLS) + (fat ? FAT_ROW : 0)) * CELL_H) / TEX;
    return [u, v - CELL_H / TEX, u + CELL_W / TEX, v];
  }

  dispose() {
    this.texture.dispose();
  }
}

export interface RowOptions {
  /** Height of a digit and most width of the row (metres). */
  height: number;
  maxWidth: number;
  align?: -1 | 0 | 1;
  /** How thick the digits are, and with how many layers. */
  depth?: number;
  layers?: number;
  maxChars?: number;
  /** Colour of the sides. */
  edge: number;
}

export class GlyphRow {
  readonly mesh: THREE.Mesh;
  private readonly geo = new THREE.BufferGeometry();
  private readonly pos: Float32Array;
  private readonly uv: Float32Array;
  private readonly col: Float32Array;
  private readonly maxChars: number;
  private readonly layers: number;
  private readonly front = new THREE.Color();
  private readonly edge: THREE.Color;
  private readonly tmp = new THREE.Color();
  private text = '';
  private color = -1;

  constructor(
    private readonly atlas: GlyphAtlas,
    private readonly opts: RowOptions,
  ) {
    this.maxChars = opts.maxChars ?? 5;
    this.layers = opts.layers ?? 5;
    this.edge = new THREE.Color(opts.edge);
    const quads = this.maxChars * this.layers;
    this.pos = new Float32Array(quads * 12);
    this.uv = new Float32Array(quads * 8);
    this.col = new Float32Array(quads * 12);
    const index: number[] = [];
    for (let q = 0; q < quads; q++) {
      const v = q * 4;
      index.push(v, v + 1, v + 2, v, v + 2, v + 3);
    }
    const attr = (a: Float32Array, n: number) =>
      new THREE.BufferAttribute(a, n).setUsage(THREE.DynamicDrawUsage);
    this.geo.setAttribute('position', attr(this.pos, 3));
    this.geo.setAttribute('uv', attr(this.uv, 2));
    this.geo.setAttribute('color', attr(this.col, 3));
    this.geo.setIndex(index);
    this.geo.setDrawRange(0, 0);
    this.mesh = new THREE.Mesh(
      this.geo,
      // Solid, not see-through: the layers hide one another as a real object does.
      new THREE.MeshBasicMaterial({
        map: atlas.texture,
        vertexColors: true,
        alphaTest: 0.4,
        alphaToCoverage: true,
      }),
    );
    this.mesh.frustumCulled = false;
  }

  private layout() {
    const { height, maxWidth, align = 0 } = this.opts;
    const shown = this.text.slice(0, this.maxChars);
    return { shown, row: layoutRow(shown, height, maxWidth, align) };
  }

  set(text: string, color: number) {
    if (text === this.text && color === this.color) return;
    this.text = text;
    this.color = color;
    const { shown, row } = this.layout();
    const depth = this.opts.depth ?? 0.02;
    const hw = (row.height * CELL_W) / DIGIT_PX / 2;
    const hh = (row.height * CELL_H) / DIGIT_PX / 2;
    this.front.set(color);
    let q = 0;
    for (let l = 0; l < this.layers; l++) {
      const k = this.layers === 1 ? 1 : l / (this.layers - 1);
      const top = l === this.layers - 1;
      const z = depth * k;
      // Sides: darker the farther back.
      const c = top ? this.front : this.tmp.copy(this.edge).multiplyScalar(0.45 + 0.55 * k);
      [...shown].forEach((ch, i) => {
        // Small rows have one layer: the thick characters read better.
        const uv = this.atlas.uv(ch, !top || this.layers === 1);
        if (!uv) return;
        const x = row.x[i]!;
        const [u0, v0, u1, v1] = uv;
        this.pos.set([x - hw, -hh, z, x + hw, -hh, z, x + hw, hh, z, x - hw, hh, z], q * 12);
        this.uv.set([u0, v0, u1, v0, u1, v1, u0, v1], q * 8);
        for (let v = 0; v < 4; v++) this.col.set([c.r, c.g, c.b], q * 12 + v * 3);
        q++;
      });
    }
    this.geo.setDrawRange(0, q * 6);
    for (const name of ['position', 'uv', 'color']) this.geo.attributes[name]!.needsUpdate = true;
  }

  /** Points of the number shown (metres, in the plane of the row), for a burst. */
  shape(): { points: [number, number][]; radius: number } {
    const { shown, row } = this.layout();
    const points = [...shown].flatMap((ch, i) =>
      (this.atlas.points.get(ch) ?? []).map(([x, y]): [number, number] => [
        row.x[i]! + x * row.height,
        y * row.height,
      ]),
    );
    return { points, radius: Math.max(row.width, row.height) / 2 };
  }
}

/** A plane curved around a point `radius` in front of it (+z), so its ends come forward. */
export function bentPlane(w: number, h: number, radius: number, segs = 32): THREE.BufferGeometry {
  const g = new THREE.PlaneGeometry(w, h, segs, 1);
  const p = g.attributes.position!;
  for (let i = 0; i < p.count; i++) {
    const a = p.getX(i) / radius;
    p.setX(i, Math.sin(a) * radius);
    p.setZ(i, (1 - Math.cos(a)) * radius);
  }
  return g;
}

export interface WordOptions {
  /** Room of the text (metres). */
  w: number;
  h: number;
  font: string;
  italic?: boolean;
  /** Distance of the player, for the curve (none = flat). */
  radius?: number;
  /** A plate behind, with a border in the colour of the text. */
  plate?: string;
  /** Outline of a text without a plate. */
  edge?: number;
  /** Metres between the text and its darker copy behind it (none = no copy). */
  depth?: number;
}

/** Pixels per metre: at the distances of the interface, more than today's headsets show. */
const PX_PER_M = 1100;

export class Word {
  readonly mesh: THREE.Mesh;
  private readonly canvas = document.createElement('canvas');
  private readonly texture: THREE.CanvasTexture;
  private readonly material: THREE.MeshBasicMaterial;
  private readonly shadow: THREE.MeshBasicMaterial | null = null;
  private drawn = '';

  constructor(private readonly opts: WordOptions) {
    this.canvas.width = Math.min(2048, Math.round(opts.w * PX_PER_M));
    this.canvas.height = Math.round((this.canvas.width * opts.h) / opts.w);
    this.texture = new THREE.CanvasTexture(this.canvas);
    this.texture.colorSpace = THREE.SRGBColorSpace;
    this.texture.anisotropy = 4;
    const geo = opts.radius
      ? bentPlane(opts.w, opts.h, opts.radius)
      : new THREE.PlaneGeometry(opts.w, opts.h);
    const material = () =>
      new THREE.MeshBasicMaterial({ map: this.texture, transparent: true, depthWrite: false });
    this.material = material();
    this.mesh = new THREE.Mesh(geo, this.material);
    this.mesh.renderOrder = 2;
    if (opts.depth) {
      this.shadow = material();
      this.shadow.color.setScalar(0.12);
      const behind = new THREE.Mesh(geo, this.shadow);
      behind.position.set(0, -opts.depth * 0.15, -opts.depth);
      behind.renderOrder = 1;
      this.mesh.add(behind);
    }
    this.setOpacity(0);
  }

  /** 0 = not drawn at all. */
  setOpacity(v: number) {
    this.mesh.visible = v > 0.004;
    this.material.opacity = v;
    if (this.shadow) this.shadow.opacity = v * 0.85;
  }

  set(text: string, color: string) {
    const key = `${color}|${text}`;
    if (key === this.drawn) return;
    this.drawn = key;
    const { width: W, height: H } = this.canvas;
    const { font, italic, plate, edge } = this.opts;
    const g = this.canvas.getContext('2d')!;
    g.clearRect(0, 0, W, H);
    const pad = H * (plate ? 0.35 : 0.12);
    const room = W - 2 * pad;
    const size = H * (plate ? 0.52 : 0.78);
    const setSize = (px: number) =>
      (g.font = `${italic ? 'italic ' : ''}${plate ? 700 : 800} ${px}px ${font}`);
    setSize(size);
    const full = g.measureText(text).width;
    // Too long: smaller, down to a point; then it is cut.
    const px = full > room ? Math.max(size * 0.36, (size * room) / full) : size;
    setSize(px);
    let shown = text;
    while (shown.length > 1 && g.measureText(shown).width > room + 1)
      shown = `${shown.replace(/…$/, '').slice(0, -1)}…`;
    if (plate) {
      const w = Math.min(room, g.measureText(shown).width) + 2 * pad;
      const b = H * 0.05;
      g.beginPath();
      g.roundRect((W - w) / 2 + b, b, w - 2 * b, H - 2 * b, H * 0.28);
      g.fillStyle = plate;
      g.fill();
      g.lineWidth = b;
      g.strokeStyle = color;
      g.stroke();
    }
    g.textAlign = 'center';
    g.textBaseline = 'middle';
    if (edge !== undefined) {
      g.lineJoin = 'round';
      g.lineWidth = px * 0.16;
      g.strokeStyle = `#${edge.toString(16).padStart(6, '0')}`;
      g.strokeText(shown, W / 2, H * 0.52);
    }
    g.fillStyle = color;
    g.fillText(shown, W / 2, H * 0.52);
    this.texture.needsUpdate = true;
  }
}
