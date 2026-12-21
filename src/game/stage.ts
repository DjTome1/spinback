/**
 * What the tracks share on screen: the canvas, the player's show behind them (location, booth
 * and DJ, `scene/show.ts`) with its own camera and lights, and the drawing loop. One track
 * fills it; the two of a game for two stand side by side in the same venue.
 */
import * as THREE from 'three';
import type { MusicTap } from '../audio/engine';
import type { HudSettings } from '../core/game/hudSettings';
import type { GameLook } from '../core/progress/cosmetics';
import { DEFAULT_LOOK, Show, type ShowHands } from '../scene/show';
import { modelRevision } from '../scene/modelFiles';
import type { SongVideo } from './songVideo';
import { useLegacyWebXRLayer } from '../vr/probe';
import { VR_TRACK } from '../core/vr/hudLayout';
import { VENUE_FLOOR, VR_VENUE } from '../core/vr/venue';
import { bendScale, setTrackFrame } from './bend';

const BG = 0x07060f;
/** The song goes on only after the headset has shown this many frames (shaders, shadows). */
const VR_WARM_UP = 3;

export interface StageOptions {
  hud: HudSettings;
  /** The player's cosmetics; what is missing takes the default. */
  look: Partial<GameLook>;
  /** The music, for the show and the light pulses. */
  music: MusicTap | null;
  /** The video of the map, for the venue's screen. */
  video: SongVideo | null;
}

/** A track on the stage. */
export interface StageTrack {
  readonly scene: THREE.Scene;
  readonly camera: THREE.PerspectiveCamera;
  /** New size of its part of the canvas; returns the y (−1..1) of the far end of the track. */
  resize(width: number, height: number): number;
  /** What its player is doing, for the booth and the DJ. */
  readonly hands: ShowHands;
  /** Fits what is measured in the world (haze, sparks) to the size the track is drawn at. */
  setWorldScale(scale: number, haze: THREE.ColorRepresentation): void;
}

/** Vertical field of view: wider in narrow windows, so the three lanes still fit. */
export const fovFor = (aspect: number) => (aspect < 1.5 ? Math.min(82, (50 * 1.5) / aspect) : 50);

export class Stage {
  readonly renderer: THREE.WebGLRenderer;
  /** Strength of the effects, 0..1 (0 = no show). */
  readonly fx: number;
  /** Frames per second, measured over half a second. */
  fps = 0;
  /** Levels of the music in this frame. */
  bass = 0;
  private readonly tracks: StageTrack[] = [];
  private readonly music: MusicTap | null;
  private readonly freq: Uint8Array<ArrayBuffer> | null;
  private readonly show: Show | null = null;
  private readonly showCamera = new THREE.PerspectiveCamera(50, 16 / 9, 0.5, 220);
  private readonly showLook = new THREE.Vector3();
  private video: SongVideo | null;
  private readonly ro: ResizeObserver;
  private raf = 0;
  private resizeRaf = 0;
  private readonly ticks: (() => void)[] = [];
  private lastFrame = performance.now();
  private fpsFrames = 0;
  private fpsSince = performance.now();
  private width = 1;
  private height = 1;
  private destroyed = false;
  private vrSession: XRSession | null = null;
  /** Drawn after the track in the headset, in metres (the 3D interface). */
  private vrOverlay: THREE.Scene | null = null;
  private onVrEnd: (() => void) | null = null;
  /** The eyes in the venue: they stand in the DJ's place (see `core/vr/venue.ts`). */
  private readonly vrRig = new THREE.Group();
  private readonly vrShowCamera = new THREE.PerspectiveCamera(50, 1, 0.1, 120);
  private vrFrames = 0;
  private onVrReady: (() => void) | null = null;

  constructor(
    private readonly host: HTMLElement,
    opts: StageOptions,
    /** Tracks side by side: each has an equal part of the width. */
    private readonly parts: 1 | 2 = 1,
  ) {
    const { effects } = opts.hud;
    this.fx = effects === 'full' ? 1 : effects === 'reduced' ? 0.45 : 0;
    this.music = this.fx > 0 ? opts.music : null;
    this.video = opts.video;
    this.freq = this.music ? new Uint8Array(this.music.analyser.frequencyBinCount) : null;
    this.renderer = new THREE.WebGLRenderer({
      antialias: true,
      powerPreference: 'high-performance',
    });
    this.renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, this.fx > 0 ? 2 : 1));
    this.renderer.setClearColor(BG);
    // Several passes for each frame, the show and then the tracks: `draw()` clears by itself.
    this.renderer.autoClear = false;
    host.appendChild(this.renderer.domElement);
    this.renderer.domElement.classList.add('highway-canvas');
    if (this.fx > 0) {
      const full = this.fx === 1;
      const palette = opts.look.venuePalette ?? DEFAULT_LOOK.palette;
      this.show = new Show(true, full, {
        dj: opts.look.dj ?? DEFAULT_LOOK.dj,
        deck: opts.look.deck ?? DEFAULT_LOOK.deck,
        location: opts.look.location ?? DEFAULT_LOOK.location,
        models: modelRevision(),
        palette,
        accents: palette,
      });
      if (this.video) this.show.setVideo(this.video.element);
      // The set does not move: its shadows are drawn once.
      this.renderer.shadowMap.enabled = full;
      this.renderer.shadowMap.type = THREE.PCFShadowMap;
      this.renderer.shadowMap.autoUpdate = false;
      this.renderer.shadowMap.needsUpdate = full;
    }
    const { eye, scale } = VR_VENUE;
    this.vrRig.position.set(eye.x, VENUE_FLOOR, eye.z);
    // The headset looks towards −z, the DJ towards the audience (+z).
    this.vrRig.rotation.y = Math.PI;
    this.vrRig.scale.setScalar(1 / scale);
    this.vrRig.add(this.vrShowCamera);
    this.vrRig.updateMatrixWorld(true);
    this.ro = new ResizeObserver(() => {
      cancelAnimationFrame(this.resizeRaf);
      this.resizeRaf = requestAnimationFrame(() => this.resize());
    });
    this.ro.observe(host);
    this.raf = requestAnimationFrame(this.loop);
  }

  /** Colour the far end of the tracks fades into. */
  get haze(): THREE.ColorRepresentation {
    return this.show?.haze ?? BG;
  }

  add(track: StageTrack) {
    this.tracks.push(track);
    this.resize();
  }

  /** The video of the map on the venue's screen (null = none). */
  setVideo(video: SongVideo | null) {
    this.video = video;
    this.show?.setVideo(video?.element ?? null);
  }

  /** Called every animation frame, before drawing. */
  onTick(cb: () => void) {
    this.ticks.push(cb);
  }

  private resize() {
    this.width = Math.max(1, this.host.clientWidth);
    this.height = Math.max(1, this.host.clientHeight);
    this.renderer.setSize(this.width, this.height);
    let far = 0;
    for (const t of this.tracks) far = t.resize(this.width / this.parts, this.height);
    this.aimShow(far);
  }

  /** Points the show's camera so the DJ's stage stands right above the far end of the track. */
  private aimShow(farNdc: number) {
    const cam = this.showCamera;
    cam.aspect = this.width / this.height;
    cam.fov = fovFor(cam.aspect);
    cam.position.set(0, 3, 21);
    const half = Math.tan((cam.fov * Math.PI) / 360);
    const stageZ = 2;
    const below = Math.atan2(cam.position.y, cam.position.z - stageZ);
    const pitch = below + Math.atan(Math.min(0.5, farNdc) * half);
    this.showLook.set(0, cam.position.y - Math.tan(pitch) * 20, cam.position.z - 20);
    cam.lookAt(this.showLook);
    cam.updateProjectionMatrix();
  }

  /** The music's levels and the show, which follows the hands of all the players. */
  private updateShow() {
    const perf = performance.now();
    const dt = Math.min(0.1, (perf - this.lastFrame) / 1000);
    this.lastFrame = perf;
    let mid = 0;
    let high = 0;
    if (this.music && this.freq) {
      const f = this.freq;
      this.music.analyser.getByteFrequencyData(f);
      const avg = (a: number, b: number) => {
        let sum = 0;
        for (let i = a; i < b; i++) sum += f[i]!;
        return sum / ((b - a) * 255);
      };
      this.bass = avg(1, 7);
      mid = avg(10, 60);
      high = avg(80, 200);
    }
    if (!this.show) return;
    const hands = this.tracks.map((t) => t.hands);
    this.show.update(
      dt,
      perf / 1000,
      { bass: this.bass, mid, high, spectrum: this.freq, low: this.music?.lowLevel() ?? 0 },
      {
        euphoria: hands.some((h) => h.euphoria),
        fader: hands.find((h) => h.fader !== null && h.fader !== undefined)?.fader ?? null,
        buttons: [0, 1, 2].map((l) => hands.some((h) => h.buttons?.[l])),
        video: this.video?.visible ?? false,
      },
    );
    const drift = Math.sin(perf / 4100) * 0.35;
    this.showCamera.position.x = drift;
    this.showCamera.lookAt(drift * 0.4, this.showLook.y, this.showLook.z);
  }

  /** The show behind (film-like colours), then the tracks in front with their exact colours. */
  draw() {
    const r = this.renderer;
    const { width, height } = this;
    r.setScissorTest(false);
    r.setViewport(0, 0, width, height);
    r.clear();
    if (this.show) {
      r.toneMapping = THREE.ACESFilmicToneMapping;
      // A little darker than in the menu: the track and the HUD come first.
      r.toneMappingExposure = this.show.exposure * 0.85;
      r.render(this.show.scene, this.showCamera);
      r.clearDepth();
      r.toneMapping = THREE.NoToneMapping;
    }
    const w = width / this.parts;
    r.setScissorTest(this.parts > 1);
    this.tracks.forEach((t, i) => {
      r.setViewport(i * w, 0, w, height);
      r.setScissor(i * w, 0, w, height);
      r.render(t.scene, t.camera);
    });
  }

  /**
   * Plays in a headset (M24b): the track is put in front of the player and drawn with the
   * headset's cameras, then `overlay` (metres, the player at the origin). `onEnd` = the session
   * is over. Only for one track; needs a click (the browser asks for the session).
   */
  async enterVr(overlay: THREE.Scene, onEnd: () => void): Promise<void> {
    if (this.vrSession) throw new Error('VR is already on');
    if (this.tracks.length !== 1) throw new Error('VR works with one track only');
    // Three.js 0.187 uses a projection layer that freezes with these runtimes: see vr/probe.ts.
    useLegacyWebXRLayer();
    const session = (await navigator.xr!.requestSession('immersive-vr', {
      optionalFeatures: ['local-floor'],
    })) as unknown as XRSession;
    this.renderer.xr.enabled = true;
    try {
      if (this.destroyed) throw new Error('the game is over');
      await this.renderer.xr.setSession(session);
    } catch (e) {
      this.renderer.xr.enabled = false;
      await session.end().catch(() => {});
      throw e;
    }
    this.vrSession = session;
    this.vrOverlay = overlay;
    this.onVrEnd = onEnd;
    const track = this.tracks[0]!;
    track.scene.position.set(0, VR_TRACK.height, -VR_TRACK.distance);
    track.scene.scale.setScalar(VR_TRACK.scale);
    track.scene.rotation.x = VR_TRACK.tilt;
    bendScale.value = VR_TRACK.bend;
    setTrackFrame(track.scene);
    track.setWorldScale(VR_TRACK.scale, this.haze);
    this.setRound(true);
    cancelAnimationFrame(this.raf);
    this.renderer.setAnimationLoop(this.loopVr);
    session.addEventListener('end', () => this.leaveVr());
    // The game was left while the session was starting.
    if (this.destroyed) return this.closeVr();
    this.vrFrames = 0;
    await new Promise<void>((resolve) => (this.onVrReady = resolve));
  }

  /** The player leaves the headset: the game goes on (paused) on the screen. */
  exitVr() {
    void this.vrSession?.end().catch(() => {});
  }

  /** Back to the screen (the session is over, or is about to be). */
  private leaveVr() {
    if (!this.vrSession) return;
    this.vrSession = null;
    this.vrOverlay = null;
    this.renderer.setAnimationLoop(null);
    const [track] = this.tracks;
    if (track) {
      track.scene.position.set(0, 0, 0);
      track.scene.scale.setScalar(1);
      track.scene.rotation.x = 0;
      track.setWorldScale(1, this.haze);
    }
    bendScale.value = 1;
    setTrackFrame(null);
    this.renderer.xr.enabled = false;
    this.onVrReady?.();
    this.onVrReady = null;
    if (!this.destroyed) {
      this.setRound(false);
      // Three.js gives back the lens of one camera only.
      this.resize();
      this.raf = requestAnimationFrame(this.loop);
    }
    const end = this.onVrEnd;
    this.onVrEnd = null;
    end?.();
  }

  /** The venue as seen from inside, or as seen from the screen. */
  private setRound(round: boolean) {
    this.show?.setRound(round);
    if (this.renderer.shadowMap.enabled) this.renderer.shadowMap.needsUpdate = true;
  }

  /**
   * The show from the DJ's place. It is not made smaller, which would change its lights and its
   * haze: the eyes go into it at its own size, so their distance from each other and every
   * movement of the head are divided by the scale instead.
   */
  private drawShowVr(show: Show) {
    const r = this.renderer;
    const { xr } = r;
    xr.updateCamera(this.vrShowCamera);
    const eyes = xr.getCamera();
    for (const c of [eyes, ...eyes.cameras]) {
      // The place of the eye as the rig makes it, without its size.
      const m = c.matrixWorld.elements;
      for (const col of [0, 4, 8]) for (let i = 0; i < 3; i++) m[col + i]! *= VR_VENUE.scale;
      c.matrixWorldInverse.copy(c.matrixWorld).invert();
    }
    xr.cameraAutoUpdate = false;
    r.toneMapping = THREE.ACESFilmicToneMapping;
    r.toneMappingExposure = show.exposure * 0.85;
    r.render(show.scene, this.vrShowCamera);
    r.toneMapping = THREE.NoToneMapping;
    xr.cameraAutoUpdate = true;
    // Track and interface are in the player's metres: another space, drawn over this one.
    r.clearDepth();
  }

  /** Ends the session: an open one would leave the headset frozen and refuse the next one. */
  private closeVr() {
    const session = this.vrSession;
    if (!session) return this.renderer.dispose();
    this.leaveVr();
    // Three.js still puts the renderer back in order when the session ends.
    void session
      .end()
      .catch(() => {})
      .finally(() => this.renderer.dispose());
  }

  private readonly loopVr = () => {
    this.updateShow();
    for (const cb of this.ticks) cb();
    // The game can end, and the stage go away, in a tick.
    if (!this.vrSession) return;
    const r = this.renderer;
    r.setScissorTest(false);
    r.clear();
    if (this.show) this.drawShowVr(this.show);
    const track = this.tracks[0]!;
    r.render(track.scene, track.camera);
    if (this.vrOverlay) r.render(this.vrOverlay, track.camera);
    this.countFrame();
    if (++this.vrFrames === VR_WARM_UP) {
      this.onVrReady?.();
      this.onVrReady = null;
    }
  };

  private readonly loop = () => {
    this.raf = requestAnimationFrame(this.loop);
    this.updateShow();
    for (const cb of this.ticks) cb();
    this.draw();
    this.countFrame();
  };

  private countFrame() {
    this.fpsFrames++;
    const perf = performance.now();
    if (perf - this.fpsSince >= 500) {
      this.fps = Math.round((this.fpsFrames * 1000) / (perf - this.fpsSince));
      this.fpsFrames = 0;
      this.fpsSince = perf;
    }
  }

  destroy() {
    this.destroyed = true;
    cancelAnimationFrame(this.raf);
    cancelAnimationFrame(this.resizeRaf);
    this.ro.disconnect();
    this.show?.dispose();
    this.closeVr();
    this.renderer.domElement.remove();
  }
}
