/**
 * The show (M13): location, booth and DJ in one scene, the same in the menus and behind the
 * track. It owns the lights, finds the beats in the music and rebuilds only the parts of the
 * look that change. Whoever renders it brings the renderer and the camera.
 */
import * as THREE from 'three';
import { isModKey, type DeckId, type DjId, type LocationId } from '../core/progress/cosmetics';
import { FRONT_SCREEN, VR_VENUE } from '../core/vr/venue';
import { BeatPulse } from '../core/audio/beatPulse';
import { Booth } from './booth';
import { buildDj, DJ_SCALE, DJ_Z, type DjModel } from './dj';
import { PlayerBody } from './djBody';
import { resolveLocation } from './locations';
import { SetBuilder, type ShowFrame } from './set';
import { disposeTree } from './toy';
import { VideoScreen } from './videoScreen';

export interface ShowLook {
  dj: DjId;
  deck: DeckId;
  location: LocationId;
  /** Show lights. */
  palette: readonly number[];
  /** Light strips of the booth. */
  accents: readonly number[];
  /** Revision of the mod models (`modelFiles`): when it changes, the deck and the set are built again. */
  models: number;
}

export const DEFAULT_LOOK: ShowLook = {
  dj: 'classic',
  deck: 'night',
  location: 'club',
  palette: [0xff3da6, 0x3de1ff, 0x8a5cff, 0xffd34a],
  accents: [0xff3da6, 0x3de1ff, 0x8a5cff],
  models: 0,
};

const EUPHORIA_PALETTE = [0x5ff3ff, 0xffffff, 0x8af7ff, 0x3de1ff];

/** Mean levels 0..1 of the music, and the raw analyser bins. */
export interface ShowLevels {
  bass: number;
  mid: number;
  high: number;
  spectrum: Uint8Array | null;
  /** Level of the low frequencies (`AudioEngine.lowLevel`): beats and speakers. */
  low: number;
}

/** What the player does, shown on the booth. */
export interface ShowHands {
  euphoria?: boolean;
  /** Crossfader 0..1 (null = no controller). */
  fader?: number | null;
  /** Green, red and blue buttons held. */
  buttons?: readonly boolean[];
  /** Speed of the platter. */
  platter?: number;
  /** The video of the map has a picture to show now. */
  video?: boolean;
}

export class Show {
  readonly scene = new THREE.Scene();
  private look: ShowLook;
  private set!: SetBuilder;
  private readonly booth: Booth;
  private dj: DjModel;
  private readonly hemi = new THREE.HemisphereLight();
  private readonly sun = new THREE.DirectionalLight();
  private readonly pulse = new BeatPulse();
  private screen: VideoScreen | null = null;
  private round = false;
  /** The player's own body, in a headset. */
  private body: PlayerBody | null = null;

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
    return resolveLocation(this.look.location).light.exposure;
  }
  /** Haze colour of the current location. */
  get haze() {
    return resolveLocation(this.look.location).light.fog.color;
  }

  private placeDj() {
    const dj = buildDj(this.look.dj);
    dj.group.position.set(0, 0, DJ_Z);
    dj.group.scale.setScalar(DJ_SCALE);
    dj.group.visible = !this.round;
    this.scene.add(dj.group);
    return dj;
  }

  private buildLocation() {
    const { light, build } = resolveLocation(this.look.location);
    this.hemi.color.set(light.sky);
    this.hemi.groundColor.set(light.ground);
    this.hemi.intensity = light.hemi;
    this.sun.color.set(light.sun);
    this.sun.intensity = light.sunIntensity;
    // Further away along the same direction, so nothing tall is cut out of the shadows.
    this.sun.position.set(...light.sunPos).setLength(22);
    this.scene.fog = new THREE.Fog(light.fog.color, light.fog.near, light.fog.far);
    this.scene.background = new THREE.Color(light.fog.color);
    this.set = new SetBuilder(this.game, this.full, this.round);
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
    // A model that has just arrived replaces the deck and the set built without it.
    const models = look.models !== old.models;
    this.booth.setDeck(look.deck, models);
    this.booth.setAccents(look.accents);
    if (look.dj !== old.dj || models) {
      this.scene.remove(this.dj.group);
      disposeTree(this.dj.group);
      this.dj = this.placeDj();
      if (this.round) this.placeBody();
    }
    if (look.location !== old.location || models) {
      this.clearLocation();
      this.buildLocation();
    }
    return look.location !== old.location || look.dj !== old.dj || look.deck !== old.deck || models;
  }

  private placeBody() {
    const head = this.body?.head;
    if (this.body) {
      this.scene.remove(this.body.group);
      disposeTree(this.body.group);
      this.body = null;
    }
    if (!this.round) return;
    this.body = new PlayerBody(this.look.dj);
    if (head) this.body.head.copy(head);
    this.scene.add(this.body.group);
  }

  /** Where the player's eyes are now, in the set: the body goes along. */
  setHead(at: THREE.Vector3) {
    this.body?.head.copy(at);
  }

  /**
   * Seen from inside, in a headset: the location goes all the way around and the player is in
   * the DJ's place: only the body is drawn, as its eyes see it. The shadows must be drawn again.
   */
  setRound(round: boolean) {
    if (round === this.round) return;
    this.round = round;
    this.dj.group.visible = !round;
    this.booth.hold(round);
    this.placeBody();
    this.clearLocation();
    this.buildLocation();
  }

  setFull(full: boolean) {
    if (full === this.full) return;
    this.full = full;
    this.sun.castShadow = full;
    this.clearLocation();
    this.buildLocation();
  }

  /** Puts the video of the map (already loaded) on the location's screen; null = takes it off. */
  setVideo(video: HTMLVideoElement | null) {
    if (this.screen) {
      this.scene.remove(this.screen.group);
      disposeTree(this.screen.group);
      this.screen = null;
    }
    if (!video) return;
    const { screen, frontScreen } = resolveLocation(this.look.location);
    this.screen = new VideoScreen(video, this.round ? frontScreen : screen, this.set.ground);
    if (this.round && isModKey(this.look.location)) this.bringForward(this.screen.group);
    this.scene.add(this.screen.group);
  }

  /** A wall of a mod's venue may hide the screen: then it comes closer, as big as before to the eyes. */
  private bringForward(screen: THREE.Object3D) {
    const eye = new THREE.Vector3(VR_VENUE.eye.x, VR_VENUE.eye.y, VR_VENUE.eye.z);
    const ray = new THREE.Raycaster();
    ray.params.Points.threshold = 0;
    const { w, h } = FRONT_SCREEN;
    this.set.root.updateMatrixWorld(true);
    let k = 1;
    for (const [x, y] of [
      [0, 0],
      [-0.5, -0.5],
      [0.5, -0.5],
      [-0.5, 0.5],
      [0.5, 0.5],
    ] as const) {
      const way = new THREE.Vector3(x * w, y * h, 0).add(screen.position).sub(eye);
      const far = way.length();
      ray.set(eye, way.normalize());
      ray.far = far;
      const [hit] = ray.intersectObject(this.set.root, true);
      if (hit) k = Math.min(k, Math.max(0.35, (hit.distance - 0.6) / far));
    }
    screen.position.sub(eye).multiplyScalar(k).add(eye);
    screen.scale.setScalar(k);
  }

  update(dt: number, t: number, lv: ShowLevels, hands: ShowHands = {}) {
    const { pulse } = this;
    const euphoria = hands.euphoria ?? false;
    pulse.update(dt, lv.low);
    const palette = this.look.palette.length > 0 ? this.look.palette : DEFAULT_LOOK.palette;
    const f: ShowFrame = {
      dt,
      t,
      bass: lv.bass,
      mid: lv.mid,
      high: lv.high,
      spectrum: lv.spectrum,
      punch: pulse.punch,
      thump: pulse.thump,
      fader: hands.fader ?? null,
      buttons: hands.buttons ?? [],
      platter: hands.platter ?? 0,
      beat: pulse.beat,
      euphoria,
      palette: euphoria ? EUPHORIA_PALETTE : palette,
    };
    this.set.update(f);
    this.booth.update(f);
    this.screen?.update(dt, hands.video ?? false, f.punch);
    if (this.body) this.body.update(dt, f.punch, this.booth.tips());
    else this.dj.update(t, f.punch, Math.min(1, lv.bass * 1.4), euphoria);
  }

  dispose() {
    disposeTree(this.scene);
    this.sun.dispose();
  }
}
