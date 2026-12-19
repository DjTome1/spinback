/**
 * The show (M13): location, booth and DJ in one scene, the same in the menus and behind the
 * track. It owns the lights, finds the beats in the music and rebuilds only the parts of the
 * look that change. Whoever renders it brings the renderer and the camera.
 */
import * as THREE from 'three';
import type { DeckId, DjId, LocationId } from '../core/progress/cosmetics';
import { Booth } from './booth';
import { buildDj, type DjModel } from './dj';
import { LOCATIONS } from './locations';
import { SetBuilder, type ShowFrame } from './set';
import { disposeTree } from './toy';

export interface ShowLook {
  dj: DjId;
  deck: DeckId;
  location: LocationId;
  /** Show lights. */
  palette: readonly number[];
  /** Light strips of the booth. */
  accents: readonly number[];
}

export const DEFAULT_LOOK: ShowLook = {
  dj: 'classic',
  deck: 'night',
  location: 'club',
  palette: [0xff3da6, 0x3de1ff, 0x8a5cff, 0xffd34a],
  accents: [0xff3da6, 0x3de1ff, 0x8a5cff],
};

const EUPHORIA_PALETTE = [0x5ff3ff, 0xffffff, 0x8af7ff, 0x3de1ff];

/** Mean levels 0..1 of the music, and the raw analyser bins. */
export interface ShowLevels {
  bass: number;
  mid: number;
  high: number;
  spectrum: Uint8Array | null;
}

export class Show {
  readonly scene = new THREE.Scene();
  private look: ShowLook;
  private set!: SetBuilder;
  private readonly booth: Booth;
  private dj: DjModel;
  private readonly hemi = new THREE.HemisphereLight();
  private readonly sun = new THREE.DirectionalLight();
  private bassEnv = 0;
  private beat = 0;
  private lastBeatAt = -10;

  constructor(
    private readonly game: boolean,
    private full: boolean,
    look: ShowLook,
  ) {
    this.look = look;
    const shadow = this.sun.shadow;
    shadow.mapSize.set(2048, 2048);
    shadow.camera.left = shadow.camera.bottom = -16;
    shadow.camera.right = shadow.camera.top = 16;
    shadow.camera.far = 45;
    shadow.normalBias = 0.05;
    shadow.radius = 5;
    this.sun.castShadow = full;
    this.scene.add(this.hemi, this.sun);
    this.booth = new Booth(look.deck);
    this.booth.setAccents(look.accents);
    this.dj = this.placeDj();
    this.scene.add(this.booth.group);
    this.buildLocation();
  }

  /** Tone mapping exposure of the current location. */
  get exposure() {
    return LOCATIONS[this.look.location].light.exposure;
  }
  /** Haze colour of the current location. */
  get haze() {
    return LOCATIONS[this.look.location].light.fog.color;
  }

  private placeDj() {
    const dj = buildDj(this.look.dj);
    dj.group.position.set(0, 0, -2.05);
    dj.group.scale.setScalar(1.22);
    this.scene.add(dj.group);
    return dj;
  }

  private buildLocation() {
    const { light, build } = LOCATIONS[this.look.location];
    this.hemi.color.set(light.sky);
    this.hemi.groundColor.set(light.ground);
    this.hemi.intensity = light.hemi;
    this.sun.color.set(light.sun);
    this.sun.intensity = light.sunIntensity;
    // Further away along the same direction, so nothing tall is cut out of the shadows.
    this.sun.position.set(...light.sunPos).setLength(22);
    this.scene.fog = new THREE.Fog(light.fog.color, light.fog.near, light.fog.far);
    this.scene.background = new THREE.Color(light.fog.color);
    this.set = new SetBuilder(this.game, this.full);
    build(this.set);
    this.scene.add(this.set.root);
  }

  private clearLocation() {
    this.scene.remove(this.set.root);
    disposeTree(this.set.root);
  }

  /** Changes only what is different; true if the shadows must be drawn again. */
  setLook(look: ShowLook): boolean {
    const old = this.look;
    this.look = look;
    this.booth.setDeck(look.deck);
    this.booth.setAccents(look.accents);
    if (look.dj !== old.dj) {
      this.scene.remove(this.dj.group);
      disposeTree(this.dj.group);
      this.dj = this.placeDj();
    }
    if (look.location !== old.location) {
      this.clearLocation();
      this.buildLocation();
    }
    return look.location !== old.location || look.dj !== old.dj || look.deck !== old.deck;
  }

  setFull(full: boolean) {
    if (full === this.full) return;
    this.full = full;
    this.sun.castShadow = full;
    this.clearLocation();
    this.buildLocation();
  }

  update(dt: number, t: number, lv: ShowLevels, euphoria = false) {
    // A crude beat detector on the bass: a jump over its envelope.
    if (lv.bass > this.bassEnv * 1.25 + 0.08 && t - this.lastBeatAt > 0.25) {
      this.lastBeatAt = t;
      this.beat++;
    }
    this.bassEnv += (lv.bass - this.bassEnv) * Math.min(1, dt * 6);
    const palette = this.look.palette.length > 0 ? this.look.palette : DEFAULT_LOOK.palette;
    const f: ShowFrame = {
      dt,
      t,
      bass: lv.bass,
      mid: lv.mid,
      high: lv.high,
      spectrum: lv.spectrum,
      punch: Math.exp(-(t - this.lastBeatAt) * 6),
      beat: this.beat,
      euphoria,
      palette: euphoria ? EUPHORIA_PALETTE : palette,
    };
    this.set.update(f);
    this.booth.update(f);
    this.dj.update(t, f.punch, Math.min(1, lv.bass * 1.4), euphoria);
  }

  dispose() {
    disposeTree(this.scene);
    this.sun.dispose();
  }
}
