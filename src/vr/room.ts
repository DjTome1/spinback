/**
 * What is seen in the headset (M24): the venue all around, from the DJ's place, then the game (if
 * there is one) and the page of the app, both in the player's metres. It lives as long as the
 * session; games come and go.
 */
import * as THREE from 'three';
import { VENUE_FLOOR, VR_VENUE } from '../core/vr/venue';
import { MenuLevels, menuHands } from '../scene/menuLevels';
import { Show, type ShowLook } from '../scene/show';

const BG = 0x07060f;

/** A game in the headset. */
export interface VrGame {
  /** Its clock, its sounds and the show, before drawing. */
  update(): void;
  readonly camera: THREE.PerspectiveCamera;
  /** Drawn one after the other: the track, then its interface. */
  readonly scenes: readonly THREE.Scene[];
  /** False with the effects off: nothing around the track. */
  readonly venue: boolean;
}

export class VrRoom {
  readonly show: Show;
  private readonly renderer: THREE.WebGLRenderer;
  private readonly levels = new MenuLevels();
  private game: VrGame | null = null;
  /** The page of the app; empty where it cannot be shown. */
  readonly front = new THREE.Scene();
  private readonly camera = new THREE.PerspectiveCamera(50, 1, 0.1, 120);
  /** The eyes in the venue: they stand in the DJ's place (see `core/vr/venue.ts`). */
  private readonly rig = new THREE.Group();
  private readonly showCamera = new THREE.PerspectiveCamera(50, 1, 0.1, 120);
  private readonly head = new THREE.Vector3();
  private last = performance.now();
  private waiting: { frames: number; done: () => void }[] = [];
  private closed = false;

  constructor(
    look: ShowLook,
    private full: boolean,
  ) {
    const r = (this.renderer = new THREE.WebGLRenderer({
      antialias: true,
      powerPreference: 'high-performance',
    }));
    r.setClearColor(BG);
    // Several passes for each frame: `frame()` clears by itself.
    r.autoClear = false;
    r.shadowMap.enabled = full;
    r.shadowMap.type = THREE.PCFShadowMap;
    // The set does not move: its shadows are drawn once.
    r.shadowMap.autoUpdate = false;
    r.shadowMap.needsUpdate = full;
    this.show = new Show(true, full, look);
    this.show.setRound(true);
    const { eye, scale } = VR_VENUE;
    this.rig.position.set(eye.x, VENUE_FLOOR, eye.z);
    // The headset looks towards −z, the DJ towards the audience (+z).
    this.rig.rotation.y = Math.PI;
    this.rig.scale.setScalar(1 / scale);
    this.rig.add(this.showCamera);
    this.rig.updateMatrixWorld(true);
  }

  async start(session: XRSession): Promise<void> {
    this.renderer.xr.enabled = true;
    await this.renderer.xr.setSession(session);
    this.renderer.setAnimationLoop(this.frame);
  }

  setLook(look: ShowLook, full: boolean) {
    let shadows = this.show.setLook(look);
    if (full !== this.full) {
      this.full = shadows = full;
      this.renderer.shadowMap.enabled = full;
      this.show.setFull(full);
    }
    if (shadows) this.renderer.shadowMap.needsUpdate = true;
  }

  join(game: VrGame) {
    this.game = game;
  }

  part(game: VrGame) {
    if (this.game !== game) return;
    this.game = null;
    this.show.setVideo(null);
  }

  /** Resolves when the headset has shown this many more frames (or it is over). */
  shown(frames: number): Promise<void> {
    if (this.closed) return Promise.resolve();
    return new Promise((done) => this.waiting.push({ frames, done }));
  }

  private readonly frame = () => {
    const now = performance.now();
    const dt = Math.min(0.1, (now - this.last) / 1000);
    this.last = now;
    if (this.game) this.game.update();
    else this.show.update(dt, now / 1000, this.levels.read(dt, now / 1000), menuHands());
    // A game can end, and everything close, in its update.
    if (this.closed) return;
    const { renderer: r, game } = this;
    r.setScissorTest(false);
    r.clear();
    if (game?.venue ?? true) this.drawShow();
    for (const s of game?.scenes ?? []) r.render(s, game!.camera);
    if (this.front.children.some((o) => o.visible)) r.render(this.front, this.camera);
    for (const w of this.waiting) w.frames--;
    const done = this.waiting.filter((w) => w.frames <= 0);
    this.waiting = this.waiting.filter((w) => w.frames > 0);
    for (const w of done) w.done();
  };

  /**
   * The show from the DJ's place. It is not made smaller, which would change its lights and its
   * haze: the eyes go into it at its own size, so their distance from each other and every
   * movement of the head are divided by the scale instead.
   */
  private drawShow() {
    const { renderer: r, show } = this;
    const { xr } = r;
    xr.updateCamera(this.showCamera);
    const eyes = xr.getCamera();
    for (const c of [eyes, ...eyes.cameras]) {
      // The place of the eye as the rig makes it, without its size.
      const m = c.matrixWorld.elements;
      for (const col of [0, 4, 8]) for (let i = 0; i < 3; i++) m[col + i]! *= VR_VENUE.scale;
      c.matrixWorldInverse.copy(c.matrixWorld).invert();
    }
    show.setHead(this.head.setFromMatrixPosition(eyes.matrixWorld));
    xr.cameraAutoUpdate = false;
    r.toneMapping = THREE.ACESFilmicToneMapping;
    r.toneMappingExposure = show.exposure * 0.85;
    r.render(show.scene, this.showCamera);
    r.toneMapping = THREE.NoToneMapping;
    xr.cameraAutoUpdate = true;
    // Track and page are in the player's metres: another space, drawn over this one.
    r.clearDepth();
  }

  /** After the end of the session. */
  dispose() {
    this.closed = true;
    this.renderer.setAnimationLoop(null);
    for (const w of this.waiting) w.done();
    this.waiting = [];
    this.show.dispose();
    this.renderer.dispose();
  }
}
