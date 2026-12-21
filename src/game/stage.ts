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
import type { VrGame, VrRoom } from '../vr/room';
import { VR_TRACK } from '../core/vr/hudLayout';
import { bendScale, setTrackFrame } from './bend';

const BG = 0x07060f;

export interface StageOptions {
  hud: HudSettings;
  /** The player's cosmetics; what is missing takes the default. */
  look: Partial<GameLook>;
  /** The music, for the show and the light pulses. */
  music: MusicTap | null;
  /** The video of the map, for the venue's screen. */
  video: SongVideo | null;
  /** In the headset from the start: nothing is made for the window until it is needed. */
  room?: VrRoom | null;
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
  /** What draws in the window. */
  private own: { renderer: THREE.WebGLRenderer; show: Show | null } | null = null;
  /** The headset, while the game is in it. */
  private room: VrRoom | null;
  private vrGame: VrGame | null = null;
  /** Strength of the effects, 0..1 (0 = no show). */
  readonly fx: number;
  /** Frames per second, measured over half a second. */
  fps = 0;
  /** Levels of the music in this frame. */
  bass = 0;
  private readonly tracks: StageTrack[] = [];
  private readonly music: MusicTap | null;
  private readonly freq: Uint8Array<ArrayBuffer> | null;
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

  constructor(
    private readonly host: HTMLElement,
    private readonly opts: StageOptions,
    /** Tracks side by side: each has an equal part of the width. */
    private readonly parts: 1 | 2 = 1,
  ) {
    const { effects } = opts.hud;
    this.fx = effects === 'full' ? 1 : effects === 'reduced' ? 0.45 : 0;
    this.music = this.fx > 0 ? opts.music : null;
    this.video = opts.video;
    this.freq = this.music ? new Uint8Array(this.music.analyser.frequencyBinCount) : null;
    this.room = opts.room ?? null;
    if (!this.room) this.openWindow();
    this.ro = new ResizeObserver(() => {
      cancelAnimationFrame(this.resizeRaf);
      this.resizeRaf = requestAnimationFrame(() => this.resize());
    });
    this.ro.observe(host);
    if (!this.room) this.raf = requestAnimationFrame(this.loop);
  }

  private openWindow() {
    const renderer = new THREE.WebGLRenderer({
      antialias: true,
      powerPreference: 'high-performance',
    });
    renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, this.fx > 0 ? 2 : 1));
    renderer.setClearColor(BG);
    // Several passes for each frame, the show and then the tracks: `draw()` clears by itself.
    renderer.autoClear = false;
    // Under the interface, which may be there already.
    this.host.prepend(renderer.domElement);
    renderer.domElement.classList.add('highway-canvas');
    let show: Show | null = null;
    if (this.fx > 0) {
      const full = this.fx === 1;
      const { look } = this.opts;
      const palette = look.venuePalette ?? DEFAULT_LOOK.palette;
      show = new Show(true, full, {
        dj: look.dj ?? DEFAULT_LOOK.dj,
        deck: look.deck ?? DEFAULT_LOOK.deck,
        location: look.location ?? DEFAULT_LOOK.location,
        models: modelRevision(),
        palette,
        accents: palette,
      });
      if (this.video) show.setVideo(this.video.element);
      // The set does not move: its shadows are drawn once.
      renderer.shadowMap.enabled = full;
      renderer.shadowMap.type = THREE.PCFShadowMap;
      renderer.shadowMap.autoUpdate = false;
      renderer.shadowMap.needsUpdate = full;
    }
    this.own = { renderer, show };
  }

  /** The show around the track, wherever it is drawn. */
  private get show(): Show | null {
    if (this.fx === 0) return null;
    return (this.room ?? this.own)?.show ?? null;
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
    this.own?.renderer.setSize(this.width, this.height);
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
        platter: hands.find((h) => h.platter)?.platter ?? 0,
        video: this.video?.visible ?? false,
      },
    );
    const drift = Math.sin(perf / 4100) * 0.35;
    this.showCamera.position.x = drift;
    this.showCamera.lookAt(drift * 0.4, this.showLook.y, this.showLook.z);
  }

  /** The show behind (film-like colours), then the tracks in front with their exact colours. */
  draw() {
    if (!this.own) return;
    const { renderer: r, show } = this.own;
    const { width, height } = this;
    r.setScissorTest(false);
    r.setViewport(0, 0, width, height);
    r.clear();
    if (show) {
      r.toneMapping = THREE.ACESFilmicToneMapping;
      // A little darker than in the menu: the track and the HUD come first.
      r.toneMappingExposure = show.exposure * 0.85;
      r.render(show.scene, this.showCamera);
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
   * Plays in a headset (M24): the track is put in front of the player, in the room that is
   * already there, then `overlay` (metres, the player at the origin). Only for one track.
   */
  joinVr(room: VrRoom, overlay: THREE.Scene) {
    if (this.vrGame) return;
    const [track] = this.tracks;
    if (!track || this.tracks.length !== 1) throw new Error('VR works with one track only');
    cancelAnimationFrame(this.raf);
    this.room = room;
    room.show.setVideo(this.fx > 0 ? (this.video?.element ?? null) : null);
    track.scene.position.set(0, VR_TRACK.height, -VR_TRACK.distance);
    track.scene.scale.setScalar(VR_TRACK.scale);
    track.scene.rotation.x = VR_TRACK.tilt;
    bendScale.value = VR_TRACK.bend;
    setTrackFrame(track.scene);
    track.setWorldScale(VR_TRACK.scale, this.haze);
    this.vrGame = {
      update: () => {
        this.step();
        this.countFrame();
      },
      camera: track.camera,
      scenes: [track.scene, overlay],
      venue: this.fx > 0,
    };
    room.join(this.vrGame);
  }

  /** Back to the screen. */
  leaveVr() {
    const { room } = this;
    if (!room) return;
    if (this.vrGame) room.part(this.vrGame);
    this.vrGame = null;
    this.room = null;
    bendScale.value = 1;
    setTrackFrame(null);
    if (this.destroyed) return;
    if (!this.own) this.openWindow();
    else this.own.show?.setVideo(this.video?.element ?? null);
    for (const t of this.tracks) {
      t.scene.position.set(0, 0, 0);
      t.scene.scale.setScalar(1);
      t.scene.rotation.x = 0;
      t.setWorldScale(1, this.haze);
    }
    // The headset gave the track's camera its own lens.
    this.resize();
    this.raf = requestAnimationFrame(this.loop);
  }

  private step() {
    this.updateShow();
    for (const cb of this.ticks) cb();
  }

  private readonly loop = () => {
    this.raf = requestAnimationFrame(this.loop);
    this.step();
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
    this.leaveVr();
    this.own?.show?.dispose();
    this.own?.renderer.dispose();
    this.own?.renderer.domElement.remove();
  }
}
