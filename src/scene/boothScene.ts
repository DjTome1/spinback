/**
 * The 3D backdrop of the menus: the player's show (`show.ts`: DJ, turntable, location) seen
 * by a camera with one preset for each screen; moves are eased. While the player customizes
 * the look, the camera goes to the piece being changed. Purely visual: it never touches the
 * game clock, and it stops rendering in game and in the editor.
 */
import * as THREE from 'three';
import { getAudioEngine } from '../audio/engine';
import { normalizeCalibration } from '../core/controller/calibration';
import { getController } from '../input/controller';
import { DEFAULT_LOOK, Show, type ShowLook } from './show';

export type CameraPreset =
  | 'menu'
  | 'select'
  | 'settings'
  | 'calibration'
  | 'quick'
  | 'custom-dj'
  | 'custom-deck'
  | 'custom-location'
  | 'custom-booth';
export type SceneQuality = 'high' | 'low';

interface Preset {
  pos: [number, number, number];
  target: [number, number, number];
  /** Moves the subject to the right by this share of the width (a panel covers the left). */
  shift?: number;
}

const PRESETS: Record<CameraPreset, Preset> = {
  menu: { pos: [1.2, 3.1, 9.2], target: [-2.6, 1.8, 0] },
  select: { pos: [-1.9, 5.2, 4.6], target: [-1.9, 1.0, -0.4] },
  settings: { pos: [0, 6, 14], target: [0, 2.2, -2] },
  calibration: { pos: [2.6, 2.6, 4.2], target: [1.8, 1.1, 0] },
  quick: { pos: [-1.6, 2.6, 3.6], target: [-1.6, 1.2, 0] },
  'custom-dj': { pos: [1.6, 3.1, 6], target: [0, 2.1, -2], shift: 0.28 },
  'custom-deck': { pos: [-1.9, 5.5, 4.6], target: [-1.95, 1.3, -0.1], shift: 0.25 },
  'custom-location': { pos: [2.6, 4.4, 15.5], target: [0, 3, -3], shift: 0.26 },
  'custom-booth': { pos: [1, 4, 12.5], target: [0, 1.9, -1], shift: 0.27 },
};
const MOVE_S = 1.4;

/** The real crossfader, as the player sees it (mirrored for left-handed players). */
function playerFader(): number | null {
  const c = getController();
  if (c.state.status !== 'connected' || c.fader === null) return null;
  const { lefty } = normalizeCalibration(c.state.profile?.calibration);
  return lefty ? 1 - c.fader : c.fader;
}

const playerButtons = () => {
  const { pressed } = getController();
  return [pressed.has('green'), pressed.has('red'), pressed.has('blue')];
};

const ease = (t: number) => (t < 0.5 ? 4 * t * t * t : 1 - Math.pow(-2 * t + 2, 3) / 2);

export class BoothScene {
  private readonly renderer: THREE.WebGLRenderer;
  private readonly show: Show;
  private readonly camera = new THREE.PerspectiveCamera(42, 1, 0.1, 200);
  private readonly timer = new THREE.Timer();
  private readonly freq: Uint8Array<ArrayBuffer>;
  private raf = 0;
  private active = false;
  private quality: SceneQuality = 'high';
  private readonly level = { bass: 0, mid: 0, high: 0 };

  // camera move
  private readonly from = { pos: new THREE.Vector3(), target: new THREE.Vector3(), shift: 0 };
  private readonly to = { pos: new THREE.Vector3(), target: new THREE.Vector3(), shift: 0 };
  private readonly target = new THREE.Vector3();
  private shift = 0;
  private moveT = 1;

  constructor(
    private readonly canvas: HTMLCanvasElement,
    look: ShowLook = DEFAULT_LOOK,
  ) {
    this.renderer = new THREE.WebGLRenderer({
      canvas,
      antialias: true,
      powerPreference: 'high-performance',
    });
    this.renderer.toneMapping = THREE.ACESFilmicToneMapping;
    this.renderer.shadowMap.enabled = true;
    this.renderer.shadowMap.type = THREE.PCFShadowMap;
    this.freq = new Uint8Array(new ArrayBuffer(getAudioEngine().analyser.frequencyBinCount));
    this.show = new Show(false, true, look);
    this.renderer.toneMappingExposure = this.show.exposure;
    this.setPreset('menu', true);
    this.applyQuality();
  }

  setLook(look: ShowLook) {
    this.show.setLook(look);
    this.renderer.toneMappingExposure = this.show.exposure;
  }

  setQuality(q: SceneQuality) {
    if (q === this.quality) return;
    this.quality = q;
    this.applyQuality();
  }

  private applyQuality() {
    const high = this.quality === 'high';
    const dpr = window.devicePixelRatio || 1;
    this.renderer.setPixelRatio(high ? Math.min(dpr, 2) : Math.min(dpr, 1) * 0.75);
    this.show.setFull(high);
    this.resize();
  }

  setPreset(name: CameraPreset, instant = false) {
    const p = PRESETS[name];
    this.from.pos.copy(this.camera.position);
    this.from.target.copy(this.target);
    this.from.shift = this.shift;
    this.to.pos.set(...p.pos);
    this.to.target.set(...p.target);
    this.to.shift = p.shift ?? 0;
    this.moveT = instant ? 1 : 0;
    if (instant) {
      this.camera.position.copy(this.to.pos);
      this.target.copy(this.to.target);
      this.shift = this.to.shift;
      this.resize();
    }
  }

  setActive(active: boolean) {
    if (active === this.active) return;
    this.active = active;
    if (active) {
      this.timer.reset();
      this.raf = requestAnimationFrame(this.frame);
    } else cancelAnimationFrame(this.raf);
  }

  resize() {
    const parent = this.canvas.parentElement;
    const w = parent?.clientWidth || window.innerWidth;
    const h = parent?.clientHeight || window.innerHeight;
    this.renderer.setSize(w, h, false);
    this.camera.aspect = w / Math.max(1, h);
    this.applyShift();
  }

  private applyShift() {
    const { width, height } = this.canvas;
    if (Math.abs(this.shift) > 1e-4)
      this.camera.setViewOffset(width, height, -this.shift * width, 0, width, height);
    else this.camera.clearViewOffset();
    this.camera.updateProjectionMatrix();
  }

  private readLevels(dt: number) {
    getAudioEngine().analyser.getByteFrequencyData(this.freq);
    const band = (a: number, b: number) => {
      let sum = 0;
      for (let i = a; i < b; i++) sum += this.freq[i]!;
      return sum / ((b - a) * 255);
    };
    const k = Math.min(1, dt * 12);
    this.level.bass += (band(1, 6) - this.level.bass) * k;
    this.level.mid += (band(8, 40) - this.level.mid) * k;
    this.level.high += (band(60, 140) - this.level.high) * k;
  }

  private readonly frame = () => {
    if (!this.active) return;
    this.raf = requestAnimationFrame(this.frame);
    this.timer.update();
    const dt = Math.min(0.05, this.timer.getDelta());
    const time = this.timer.getElapsed();
    this.readLevels(dt);

    if (this.moveT < 1) {
      this.moveT = Math.min(1, this.moveT + dt / MOVE_S);
      const e = ease(this.moveT);
      this.camera.position.lerpVectors(this.from.pos, this.to.pos, e);
      this.target.lerpVectors(this.from.target, this.to.target, e);
      const shift = this.from.shift + (this.to.shift - this.from.shift) * e;
      if (shift !== this.shift) {
        this.shift = shift;
        this.applyShift();
      }
    }
    // Gentle hand-held drift.
    this.camera.lookAt(
      this.target.x + Math.sin(time * 0.31) * 0.12,
      this.target.y + Math.sin(time * 0.23) * 0.08,
      this.target.z,
    );
    // A slow breath when nothing is playing, so the scene never freezes.
    const idle = 0.12 * (0.5 + 0.5 * Math.sin(time * 2.1));
    const { bass, mid, high } = this.level;
    this.show.update(
      dt,
      time,
      {
        bass: Math.max(bass, idle),
        mid,
        high,
        spectrum: bass + mid > 0.01 ? this.freq : null,
        low: getAudioEngine().lowLevel(),
      },
      { fader: playerFader(), buttons: playerButtons() },
    );
    this.renderer.render(this.show.scene, this.camera);
  };

  dispose() {
    this.setActive(false);
    this.show.dispose();
    this.renderer.dispose();
  }
}
