/**
 * The interface of a game in the headset (M24c): solid pieces that stand around the track, in
 * metres. Combo and multiplier on one side of the hit line, euphoria tube and judgement on the
 * other, score on a curved panel past the far end, messages between the two. It gets the same
 * calls as the HUD of the screen (`HudView`), which goes on by itself in the window. Places and
 * movements are in `core/vr`; here there is only the drawing.
 */
import * as THREE from 'three';
import type { FaderPos } from '../../core/chart/types';
import { EUPHORIA_RULES } from '../../core/game/euphoria';
import { comboMilestone, multiplierProgress } from '../../core/game/highwayMath';
import type { HudSettings } from '../../core/game/hudSettings';
import type { Grade } from '../../core/game/judge';
import { currentLocale, tr } from '../../core/i18n';
import type { HudSkin } from '../../core/progress/cosmetics';
import { facing, hudSlots, type HudSlot, type SlotBox } from '../../core/vr/hudLayout';
import {
  bannerPose,
  bump,
  HINT_MS,
  judgePose,
  messagePose,
  NEED_MS,
  NOTICE_MS,
  rollScore,
  type Pose,
} from '../../core/vr/hudMotion';
import {
  faderCallText,
  GRADE_TEXT,
  offsetText,
  type BannerKind,
  type HudFrame,
  type HudInfo,
  type HudView,
} from '../../game/hud';
import { additive, canvasTexture, disposeTree, haloTexture, puck } from '../../scene/toy';
import { bentPlane, GlyphAtlas, GlyphRow, Word } from './glyphs';
import { VR_PALETTES, type VrPalette } from './palette';
import { Shards } from './shards';
import { HtmlPanel } from '../panel/htmlPanel';

const SEGMENTS = 10;
/** The ring of the multiplier is open at the bottom. */
const RING_SWEEP = Math.PI * 1.55;
/** Combos shorter than this are not shown (as on screen). */
const MIN_COMBO = 5;
/** Pieces of the progress bar. */
const BAR_STEPS = 200;
const NEVER = -Infinity;
const css = (c: number) => `#${c.toString(16).padStart(6, '0')}`;

/** The first of the ten solid segments of the ring; the others are turned copies. */
function segmentGeometry(r0: number, r1: number, depth: number): THREE.BufferGeometry {
  const start = -Math.PI / 2 - (Math.PI * 2 - RING_SWEEP) / 2;
  const step = RING_SWEEP / SEGMENTS;
  const from = start - step * 0.1;
  const to = start - step * 0.9;
  const shape = new THREE.Shape();
  shape.absarc(0, 0, r1, from, to, true);
  shape.absarc(0, 0, r0, to, from, false);
  const geo = new THREE.ExtrudeGeometry(shape, {
    depth,
    bevelEnabled: true,
    bevelSize: 0.002,
    bevelThickness: 0.002,
    bevelSegments: 1,
    curveSegments: 6,
  });
  shade(geo);
  return geo;
}

/** Light from the front and above, baked in the colours of the corners: solid without lights. */
function shade(geo: THREE.BufferGeometry, color = 0xffffff, low = 0.45) {
  const n = geo.attributes.normal!;
  const c = new THREE.Color(color);
  const colors = new Float32Array(n.count * 3);
  for (let i = 0; i < n.count; i++) {
    const lit = Math.min(1, Math.max(0, 0.9 * n.getZ(i) + 0.4 * n.getY(i)));
    const k = low + (1 - low) * lit;
    colors.set([c.r * k, c.g * k, c.b * k], i * 3);
  }
  geo.setAttribute('color', new THREE.BufferAttribute(colors, 3));
}

const basic = (m: THREE.Mesh) => m.material as THREE.MeshBasicMaterial;

export class VrHud implements HudView {
  readonly scene = new THREE.Scene();
  private readonly p: VrPalette;
  private readonly slots: Record<HudSlot, SlotBox>;
  private readonly atlas: GlyphAtlas;
  private readonly halo = haloTexture();
  /** Effects off: nothing jumps or bursts. */
  private readonly calm: boolean;
  /** Pieces for each burst. */
  private readonly pieces: number;

  private readonly combo: GlyphRow;
  private readonly comboLabel: Word;
  private readonly comboShards = new Shards();
  private lastCombo = 0;
  private hitAt = NEVER;

  private readonly ring: THREE.InstancedMesh;
  private readonly ringRoot: THREE.Group;
  private readonly ringShards = new Shards();
  private readonly ringHalo: THREE.Mesh;
  private readonly multValue: GlyphRow;
  private lastMult = 1;
  private lastLit = '';
  private stepAt = NEVER;

  private readonly tube = new THREE.Group();
  private readonly liquid: THREE.Mesh;
  private readonly tubeHalo: THREE.Mesh;
  private readonly tubeLabel: Word;
  private readonly tubeHeight: number;
  private level = 0;
  private shakeAt = NEVER;

  private readonly grades: Record<Grade | 'break', Word>;
  private grade: Grade | 'break' = 'perfect';
  private readonly offset: Word;
  private judgeAt = NEVER;

  private readonly bannerWord: Word;
  private bannerAt = NEVER;
  private readonly pauseWord: Word;
  /** A menu of the app, in front of everything. */
  private page: HtmlPanel | null = null;
  private readonly call: Word;
  private faderCall: FaderPos | null = null;
  private message = { text: '', at: NEVER, ms: HINT_MS };
  private readonly noticeWord: Word;
  private noticeAt = NEVER;

  private score: GlyphRow | null = null;
  private accuracy: GlyphRow | null = null;
  private fps: GlyphRow | null = null;
  private bar: THREE.Mesh | null = null;
  private shownScore = 0;
  private lastPerf = performance.now();
  private readonly number = new Intl.NumberFormat(currentLocale());

  constructor(
    private readonly opts: HudSettings,
    info: HudInfo,
    skin: HudSkin = 'neon',
  ) {
    const p = (this.p = VR_PALETTES[skin]);
    const slots = (this.slots = hudSlots(opts.side, opts.scale));
    this.calm = opts.effects === 'off';
    this.pieces = { full: 50, reduced: 24, off: 0 }[opts.effects];
    this.atlas = new GlyphAtlas(p);

    // --- combo
    const cs = slots.combo;
    const comboRoot = this.place('combo');
    comboRoot.visible = opts.show.combo;
    this.combo = new GlyphRow(this.atlas, {
      height: cs.h * 0.8,
      maxWidth: cs.w * 0.94,
      depth: 0.035,
      layers: 7,
      edge: p.edge,
    });
    this.comboLabel = new Word({ w: 0.2, h: 0.034, font: p.font, edge: p.edge });
    this.comboLabel.set('COMBO', css(p.loose));
    this.comboLabel.mesh.position.set(0, -cs.h / 2 - 0.017, 0.01);
    comboRoot.add(this.combo.mesh, this.comboLabel.mesh, this.comboShards.mesh);

    // --- multiplier: ten solid segments around its value
    const rs = slots.multiplier;
    const r1 = rs.w / 2 - 0.004;
    this.ringRoot = this.place('multiplier');
    this.ringRoot.visible = opts.show.multiplier;
    this.ring = new THREE.InstancedMesh(
      segmentGeometry(r1 * 0.76, r1, 0.02),
      new THREE.MeshBasicMaterial({ vertexColors: true }),
      SEGMENTS,
    );
    const turn = new THREE.Matrix4();
    for (let i = 0; i < SEGMENTS; i++) {
      this.ring.setMatrixAt(i, turn.makeRotationZ((-RING_SWEEP * i) / SEGMENTS));
      this.ring.setColorAt(i, new THREE.Color(p.off));
    }
    this.ringHalo = this.haloMesh(rs.w * 1.5, rs.w * 1.5, p.steps[0]);
    this.ringHalo.position.z = -0.02;
    this.multValue = new GlyphRow(this.atlas, {
      height: rs.h * 0.3,
      maxWidth: r1 * 1.4,
      depth: 0.025,
      edge: p.edge,
      maxChars: 3,
    });
    this.multValue.mesh.position.z = 0.012;
    this.ringRoot.add(this.ringHalo, this.ring, this.multValue.mesh, this.ringShards.mesh);

    // --- euphoria: a tube that fills up. Upright: it does not lean towards the player.
    const ts = slots.euphoria;
    const r = ts.w * 0.27;
    const height = (this.tubeHeight = ts.h - 0.05);
    this.tube.position.set(ts.x, ts.y, ts.z);
    this.tube.visible = false;
    const liquid = new THREE.CylinderGeometry(r, r, 1, 24, 1).translate(0, 0.5, 0);
    shade(liquid);
    this.liquid = new THREE.Mesh(
      liquid,
      new THREE.MeshBasicMaterial({ color: p.euphoria, vertexColors: true }),
    );
    this.liquid.position.y = -height / 2;
    const wall = new THREE.CylinderGeometry(r * 1.25, r * 1.25, height, 24, 1, true);
    const back = new THREE.Mesh(
      wall,
      new THREE.MeshBasicMaterial({ color: p.off, side: THREE.BackSide }),
    );
    const glass = new THREE.Mesh(wall, additive(p.euphoria, 0.1, { side: THREE.FrontSide }));
    const cap = puck(r * 1.6, r * 1.6, 0.022, 28, 0.006);
    shade(cap, p.loose, 0.6);
    const capMat = new THREE.MeshBasicMaterial({ vertexColors: true });
    for (const side of [-1, 1]) {
      const m = new THREE.Mesh(cap, capMat);
      m.position.y = (side * height) / 2;
      this.tube.add(m);
    }
    for (let i = 1; i < 4; i++) {
      // Thin marks on the quarters, a thick one where the button starts to work.
      const need = Math.abs(i / 4 - EUPHORIA_RULES.minMeter) < 1e-6;
      const mark = new THREE.Mesh(
        new THREE.TorusGeometry(r * 1.3, need ? 0.0045 : 0.0018, 6, 28).rotateX(Math.PI / 2),
        new THREE.MeshBasicMaterial({ color: need ? p.loose : p.edge }),
      );
      mark.position.y = height * (i / 4 - 0.5);
      this.tube.add(mark);
    }
    this.tubeHalo = this.haloMesh(ts.w * 3.2, ts.h * 1.35, p.euphoria);
    this.tubeHalo.position.z = -0.04;
    this.tubeHalo.rotation.y = facing(ts).yaw;
    this.tube.add(this.tubeHalo, back, this.liquid, glass);
    this.scene.add(this.tube);
    this.tubeLabel = this.word('euphoriaLabel');

    // --- judgement: a word for each grade, ready from the start
    const judgeRoot = this.place('judge');
    const { w, h } = slots.judge;
    const grade = (g: Grade | 'break') => {
      const word = new Word({ w, h, font: p.font, italic: p.italic, edge: p.edge, depth: 0.03 });
      word.set(GRADE_TEXT[g], p.grades[g]);
      judgeRoot.add(word.mesh);
      return word;
    };
    this.grades = {
      perfect: grade('perfect'),
      great: grade('great'),
      good: grade('good'),
      miss: grade('miss'),
      break: grade('break'),
    };
    this.offset = this.word('offset');

    // --- messages
    const bs = slots.banner;
    const big = { w: bs.w, h: bs.h, radius: -bs.z, font: p.font, italic: p.italic, edge: p.edge };
    this.bannerWord = new Word({ ...big, depth: 0.045 });
    this.pauseWord = new Word({ ...big, depth: 0.045 });
    this.pauseWord.set(tr('game.pause').toUpperCase(), css(p.loose));
    this.place('banner').add(this.bannerWord.mesh, this.pauseWord.mesh);
    const ks = slots.call;
    const plate = 'rgba(10, 7, 24, 0.92)';
    this.call = new Word({ w: ks.w, h: ks.h, radius: -ks.z, font: p.font, plate });
    this.place('call').add(this.call.mesh);
    this.noticeWord = this.word('notice');

    this.buildScore(info);
  }

  /** The curved panel: title, score, accuracy, how far the song is. */
  private buildScore(info: HudInfo) {
    const { p } = this;
    const { show } = this.opts;
    const s = this.slots.score;
    const radius = -s.z;
    const panel = this.place('score');
    const inner = s.w * 0.9;
    /** `at` = share of the panel from its top. */
    const add = (mesh: THREE.Mesh, at: number, z: number, x = 0) => {
      mesh.position.set(x, s.h * (0.5 - at), z);
      panel.add(mesh);
    };
    if (p.plate && (show.score || show.accuracy || show.title || show.progress)) {
      const map = canvasTexture(1024, Math.round((1024 * s.h) / s.w), (g) => {
        const { width, height } = g.canvas;
        const b = 7;
        g.beginPath();
        g.roundRect(b, b, width - 2 * b, height - 2 * b, 40);
        g.fillStyle = p.plate!;
        g.fill();
        g.lineWidth = b;
        g.strokeStyle = p.line;
        g.stroke();
      });
      const plate = new THREE.Mesh(
        bentPlane(s.w, s.h, radius),
        new THREE.MeshBasicMaterial({ map, transparent: true, depthWrite: false }),
      );
      plate.renderOrder = -1;
      add(plate, 0.5, 0);
    }
    if (show.title && info.title) {
      const title = new Word({ w: inner, h: s.h * 0.17, radius, font: p.font });
      title.set(info.artist ? `${info.title} · ${info.artist}` : info.title, css(p.ink2));
      title.setOpacity(1);
      add(title.mesh, 0.16, 0.012);
    }
    if (show.score) {
      this.score = new GlyphRow(this.atlas, {
        height: s.h * 0.33,
        maxWidth: inner,
        depth: 0.03,
        layers: 6,
        maxChars: 13,
        edge: p.inkEdge,
      });
      add(this.score.mesh, 0.46, 0.05);
    }
    const small = (align: 0 | 1) =>
      new GlyphRow(this.atlas, {
        height: s.h * 0.12,
        maxWidth: inner / 2,
        depth: 0,
        layers: 1,
        maxChars: 8,
        align,
        edge: p.edge,
      });
    if (show.accuracy) {
      this.accuracy = small(0);
      add(this.accuracy.mesh, 0.755, 0.03);
    }
    if (show.fps) {
      this.fps = small(1);
      // Forward, where the panel curves in.
      add(this.fps.mesh, 0.755, 0.06, inner / 2);
    }
    if (show.progress) {
      const strip = (color: number) =>
        new THREE.Mesh(
          bentPlane(inner, s.h * 0.04, radius, BAR_STEPS),
          new THREE.MeshBasicMaterial({ color }),
        );
      add(strip(p.rail), 0.9, 0.01);
      this.bar = strip(p.bar);
      this.bar.geometry.setDrawRange(0, 0);
      add(this.bar, 0.9, 0.016);
    }
  }

  /** A group in its place, turned to the player. */
  private place(slot: HudSlot): THREE.Group {
    const b = this.slots[slot];
    const g = new THREE.Group();
    const { yaw, pitch } = facing(b);
    g.position.set(b.x, b.y, b.z);
    g.rotation.set(pitch, yaw, 0, 'YXZ');
    this.scene.add(g);
    return g;
  }

  /** A flat text that fills its place. */
  private word(slot: HudSlot): Word {
    const { w, h } = this.slots[slot];
    const word = new Word({ w, h, font: this.p.font, edge: this.p.edge });
    this.place(slot).add(word.mesh);
    return word;
  }

  private haloMesh(w: number, h: number, color: number): THREE.Mesh {
    return new THREE.Mesh(new THREE.PlaneGeometry(w, h), additive(color, 0, { map: this.halo }));
  }

  private pose(mesh: THREE.Object3D, pose: Pose) {
    mesh.scale.setScalar(pose.scale);
    mesh.position.z = pose.push;
  }

  /** The page (inside `canvas`) to show; null = none. */
  setPage(canvas: HTMLCanvasElement | null) {
    this.page?.dispose();
    this.page = canvas && new HtmlPanel(canvas);
    if (this.page) this.scene.add(this.page.mesh);
  }

  update(f: HudFrame) {
    const now = performance.now();
    const dt = Math.min(0.1, (now - this.lastPerf) / 1000);
    this.lastPerf = now;
    this.updateCombo(f.combo, now);
    if (this.opts.show.multiplier) this.updateMultiplier(f.combo, f.multiplier, now);
    this.updateEuphoria(f.euphoria, now, dt);

    this.shownScore = rollScore(this.shownScore, f.score, dt);
    this.score?.set(this.number.format(Math.round(this.shownScore)), this.p.ink);
    this.accuracy?.set(`${(f.accuracy * 100).toFixed(2)}%`, this.p.ink2);
    this.fps?.set(`${f.fps} fps`, this.p.ink2);
    // Two triangles for each piece: the bar grows along the curve.
    const done = Math.round(Math.max(0, Math.min(1, f.progress)) * BAR_STEPS);
    this.bar?.geometry.setDrawRange(0, done * 6);

    const judge = judgePose(now - this.judgeAt, this.calm);
    for (const [g, word] of Object.entries(this.grades))
      word.setOpacity(g === this.grade ? judge.opacity : 0);
    this.pose(this.grades[this.grade].mesh, judge);
    this.offset.setOpacity(judge.opacity);

    // The pause takes the place of the banners, the call of the fader that of the hints.
    const banner = bannerPose(now - this.bannerAt, this.calm);
    this.bannerWord.setOpacity(f.paused ? 0 : banner.opacity);
    this.pose(this.bannerWord.mesh, banner);
    // Alone only where the menu cannot be shown.
    this.pauseWord.setOpacity(f.paused && !this.page?.ready ? 1 : 0);
    if (this.faderCall !== null) {
      this.call.set(faderCallText(this.faderCall), '#ffe08a');
      this.call.setOpacity(1);
    } else {
      const { text, at, ms } = this.message;
      const { opacity } = messagePose(now - at, ms);
      if (opacity > 0) this.call.set(text, '#bdf6ff');
      this.call.setOpacity(opacity);
    }
    this.noticeWord.setOpacity(messagePose(now - this.noticeAt, NOTICE_MS).opacity);
    this.comboShards.update(now);
    this.ringShards.update(now);
  }

  private updateCombo(combo: number, now: number) {
    const { p, lastCombo } = this;
    if (!this.opts.show.combo) return;
    if (combo !== lastCombo) {
      this.lastCombo = combo;
      if (combo > lastCombo) this.hitAt = now;
      else if (lastCombo >= 10) {
        // What falls to pieces is the number that was there.
        const { points, radius } = this.combo.shape();
        this.comboShards.burst('shatter', points, radius, this.pieces, [p.loose, 0xff5d6d], now);
      }
      if (combo >= MIN_COMBO) this.combo.set(String(combo), p.loose);
      if (comboMilestone(lastCombo, combo) !== null) {
        const { points, radius } = this.combo.shape();
        const colors = [0xffd34a, 0xffffff, 0xff8a3d];
        this.comboShards.burst('explode', points, radius, this.pieces * 2, colors, now);
      }
    }
    const shown = combo >= MIN_COMBO;
    this.combo.mesh.visible = shown;
    this.comboLabel.setOpacity(shown ? 0.9 : 0);
    this.pose(this.combo.mesh, bump(now - this.hitAt, this.calm));
  }

  private updateMultiplier(combo: number, multiplier: number, now: number) {
    const { p } = this;
    const { step, fill } = multiplierProgress(combo);
    const color = p.steps[multiplier > 4 ? 4 : Math.min(3, step - 1)]!;
    const lit = Math.round(fill * SEGMENTS);
    const key = `${lit}|${color}`;
    if (key !== this.lastLit) {
      this.lastLit = key;
      const on = new THREE.Color(color);
      const off = new THREE.Color(p.off);
      for (let i = 0; i < SEGMENTS; i++) this.ring.setColorAt(i, i < lit ? on : off);
      this.ring.instanceColor!.needsUpdate = true;
      basic(this.ringHalo).color.set(color);
    }
    if (multiplier > this.lastMult) {
      this.stepAt = now;
      const r = this.slots.multiplier.w / 2;
      const rim = Array.from({ length: 32 }, (_, i): [number, number] => [
        Math.cos((i / 16) * Math.PI) * r * 0.88,
        Math.sin((i / 16) * Math.PI) * r * 0.88,
      ]);
      this.ringShards.burst('spark', rim, r, this.pieces / 2, [color, 0xffffff], now);
    }
    this.lastMult = multiplier;
    this.multValue.set(`×${multiplier}`, color);
    const age = now - this.stepAt;
    const flash = this.calm ? 0 : Math.max(0, 1 - age / 500);
    this.ringRoot.scale.setScalar(bump(age / 2, this.calm).scale);
    // The higher the multiplier, the more the ring glows.
    basic(this.ringHalo).opacity = 0.06 * (step - 1) + (multiplier > 4 ? 0.12 : 0) + 0.5 * flash;
  }

  private updateEuphoria(eu: HudFrame['euphoria'], now: number, dt: number) {
    this.tube.visible = !!eu;
    if (!eu) {
      this.tubeLabel.setOpacity(0);
      return;
    }
    this.level += (eu.level - this.level) * Math.min(1, dt * 10);
    this.liquid.visible = this.level > 0.002;
    this.liquid.scale.y = Math.max(0.001, this.level * this.tubeHeight);
    const ready = !eu.running && eu.meter >= EUPHORIA_RULES.minMeter - 1e-9;
    const live = eu.running || ready;
    const text = eu.running ? 'EUPHORIA ×2' : ready ? tr('play.euphoriaReady') : 'EUPHORIA';
    this.tubeLabel.set(text, css(live ? this.p.steps[4] : this.p.loose));
    this.tubeLabel.setOpacity(live ? 1 : 0.75);
    const wave = this.calm ? 0.5 : 0.5 + 0.5 * Math.sin(now / (eu.running ? 90 : 190));
    basic(this.tubeHalo).opacity = eu.running ? 0.45 + 0.25 * wave : ready ? 0.15 + 0.25 * wave : 0;
    // The button without enough meter: the tube shakes, as on screen.
    const shake = this.calm ? 0 : Math.max(0, 1 - (now - this.shakeAt) / 320);
    this.tube.position.x = this.slots.euphoria.x + Math.sin(now / 14) * 0.012 * shake;
  }

  judgement(grade: Grade | 'break', offset?: number) {
    this.grade = grade;
    this.offset.set(this.opts.show.offsetMs ? offsetText(grade, offset) : '', css(this.p.loose));
    this.judgeAt = performance.now();
  }

  /** A sentence goes where the messages are, but never in place of one still to be read. */
  hint(text: string) {
    const now = performance.now();
    const m = this.message;
    const left = m.at + m.ms - now;
    if (m.ms === NEED_MS && left > 0) return;
    // The same hint again: it stays, without appearing from the start.
    this.message = { text, at: m.text === text && left > 0 ? now - 120 : now, ms: HINT_MS };
  }

  needEuphoria(text: string) {
    this.shakeAt = performance.now();
    this.message = { text, at: this.shakeAt, ms: NEED_MS };
  }

  setFaderCall(to: FaderPos | null) {
    this.faderCall = to;
  }

  notice(text: string) {
    this.noticeWord.set(text, css(this.p.loose));
    this.noticeAt = performance.now();
  }

  banner(text: string, kind: BannerKind) {
    if (!this.opts.banners) return;
    this.bannerWord.set(text, this.p.banners[kind]);
    this.bannerAt = performance.now();
  }

  destroy() {
    this.setPage(null);
    disposeTree(this.scene);
    this.halo.dispose();
    this.atlas.dispose();
  }
}
