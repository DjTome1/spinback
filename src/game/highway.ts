/**
 * The 3D highway (M10, Three.js; replaces the 2D PixiJS one). Three neon lanes on a slab that
 * bends down and slightly to the side towards the far end (the vertex shader bends every
 * vertex by its world z, so whatever is drawn on the track follows the curve): notes come
 * over the crest and reach the pads on the hit line, which sit on a record that spins with
 * the platter. The crossfader is in the lanes themselves: the green one moves out to the left
 * when the fader is wanted on the left, the blue one to the right, and the pads move with the
 * player's fader, so they stay on the lanes as long as it is in the right place. Beat and bar
 * lines, scratch lanes with a ladder of chevrons, euphoria rails (and white notes while a
 * phrase is still clean), knob zones, sparks and lane flashes; side rails take the multiplier's colour. Behind it, drawn first with its
 * own camera and lights, the player's show: location, booth and DJ (`scene/show.ts`).
 *
 * Drawing only: positions come from the song time the session passes to `frame()`; the
 * judges never look at anything here. Objects are instanced and reused, so the cost per
 * frame does not grow with the chart.
 */
import * as THREE from 'three';
import type { MusicTap } from '../audio/engine';
import type { FaderPos, TimingEntry } from '../core/chart/types';
import type { PlayFader } from '../core/game/fader';
import {
  beatLines,
  lanePath,
  laneShiftAt,
  laneShiftOfFader,
  lookaheadMs,
  type LanePathPoint,
} from '../core/game/highwayMath';
import {
  DEFAULT_HUD,
  PALETTE_COLORS,
  type CameraView,
  type HudSettings,
} from '../core/game/hudSettings';
import type { PlayNote } from '../core/game/judge';
import { NoteState } from '../core/game/judge';
import type { PlayScratch } from '../core/game/scratchJudge';
import type { GameLook } from '../core/progress/cosmetics';
import { buildRecord, DECKS } from '../scene/deck';
import { DEFAULT_LOOK, Show } from '../scene/show';
import { Batch, box, canvasTexture, disposeTree, haloTexture, matte, puck } from '../scene/toy';
import { Pad } from './pads';
import type { SongVideo } from './songVideo';

export interface HighwaySegment {
  start: number;
  end: number;
  lane: 0 | 2;
}

/** Per-frame state the drawing reacts to (no scores here: the HUD shows those). */
export interface FrameState {
  multiplier: number;
  /** Share left of a running euphoria (0 = off). */
  euphoriaRemaining: number;
  /** Knob effect: inside a zone, and the filter amount 0..1. */
  effect?: { inZone: boolean; amount: number };
}

export interface HighwayOptions {
  hud?: HudSettings;
  /** The player's cosmetics; what is missing takes the default. */
  look?: Partial<GameLook>;
  /** The music, for the show and the light pulses. */
  music?: MusicTap;
  /** The video of the map, for the venue's screen. */
  video?: SongVideo | null;
}

// --- geometry of the track (world units; the hit line is at z = 0, the far end at -LENGTH)
const LANE_W = 1;
const HALF_W = 1.5 * LANE_W;
/** How far a side lane moves out with the crossfader. */
const LANE_SHIFT = 0.52;
/** Half width of the track: the lanes and, on each side, the groove a lane moves into. */
const EDGE = HALF_W + LANE_SHIFT + 0.03;
const LENGTH = 16;
/** Notes stay drawn until this far past the line (towards the camera). */
const PAST_Z = 2.2;
const BG = 0x07060f;
/** Curvature of the track beyond the hit line: y and x drop by `c·z²` (z < 0). */
const CURVE_DOWN = 0.0052;
const CURVE_SIDE = 0.003;
const curveY = (z: number) => (z < 0 ? -CURVE_DOWN * z * z : 0);
const curveX = (z: number) => (z < 0 ? -CURVE_SIDE * z * z : 0);
/** Depth segments of the static track pieces, so the bend is smooth. */
const SEGS = 48;
/** The same for what lies on a lane: it also has to follow the slides of the crossfader. */
const LANE_SEGS = 180;
/** Stretch of track (world z) covered by the lane shift texture, and its samples. */
const SHIFT_FAR = -(LENGTH + 3);
const SHIFT_NEAR = PAST_Z + 1;
const SHIFT_N = 512;

/** Replaces the projection chunk: world position, then the bend, then the view. */
const BEND_CHUNK = /* glsl */ `
vec4 mvPosition = vec4( transformed, 1.0 );
#ifdef USE_INSTANCING
  mvPosition = instanceMatrix * mvPosition;
#endif
mvPosition = modelMatrix * mvPosition;
#ifdef LANE_SHIFT
  // What stands on a side lane moves out with it, each vertex by the shift at its own z.
  vec4 laneOrigin = vec4( 0.0, 0.0, 0.0, 1.0 );
  #ifdef USE_INSTANCING
    laneOrigin = instanceMatrix * laneOrigin;
  #endif
  float laneX = ( modelMatrix * laneOrigin ).x;
  if ( abs( laneX ) > 0.5 && abs( laneX ) < 1.55 ) {
    float laneU = ( mvPosition.z - ( ${SHIFT_FAR.toFixed(3)} ) ) / ${(SHIFT_NEAR - SHIFT_FAR).toFixed(3)};
    vec2 laneOut = texture2D( laneShift, vec2( laneU, 0.5 ) ).rg * ${LANE_SHIFT.toFixed(3)};
    mvPosition.x += laneX < 0.0 ? -laneOut.r : laneOut.g;
  }
#endif
float bendZ = min( mvPosition.z, 0.0 );
mvPosition.y -= ${CURVE_DOWN.toFixed(6)} * bendZ * bendZ;
mvPosition.x -= ${CURVE_SIDE.toFixed(6)} * bendZ * bendZ;
mvPosition = viewMatrix * mvPosition;
gl_Position = projectionMatrix * mvPosition;
`;

/** Additive light fades out with the distance instead of taking the colour of the haze. */
const FADE_CHUNK = /* glsl */ `
#ifdef USE_FOG
  gl_FragColor.rgb *= 1.0 - smoothstep( fogNear, fogFar, vFogDepth );
#endif
`;

/** `shift` = texture of the lane shifts, for what lies on the lanes (null = stays put). */
function bend(material: THREE.Material, shift: THREE.Texture | null) {
  const light = material.blending === THREE.AdditiveBlending;
  material.onBeforeCompile = (shader) => {
    shader.vertexShader = shader.vertexShader.replace('#include <project_vertex>', BEND_CHUNK);
    if (shift) {
      shader.uniforms.laneShift = { value: shift };
      shader.vertexShader = `#define LANE_SHIFT\nuniform sampler2D laneShift;\n${shader.vertexShader}`;
    }
    if (light)
      shader.fragmentShader = shader.fragmentShader.replace('#include <fog_fragment>', FADE_CHUNK);
  };
  material.customProgramCacheKey = () =>
    `spinback-bend${light ? '-light' : ''}${shift ? '-lane' : ''}`;
}

const CAMERAS: Record<
  CameraView,
  { pos: [number, number, number]; look: [number, number, number] }
> = {
  low: { pos: [0, 3.4, 6.9], look: [0, 0.2, -6] },
  standard: { pos: [0, 4.9, 6.2], look: [0, 0, -5.2] },
  high: { pos: [0, 6.8, 5], look: [0, 0, -4.4] },
};

/** Arrows that tell which way to move the crossfader when it is in the wrong place. */
const FADER_HINT_COLOR = 0xffd34a;
const EUPHORIA_COLOR = 0x5ff3ff;
/** Notes of a euphoria phrase that is still clean. */
const EUPHORIA_NOTE = 0xeef6ff;
const WHITE = new THREE.Color(0xffffff);
const EDGE_BASE = new THREE.Color(0x32284a);
/** Scratch chevrons lean back by this much (rad) to face the camera. */
const STROKE_TILT = 0.95;
const EFFECT_COLOR = 0xb57bff;
const MISS_COLOR = 0xff3344;
/** Rails by multiplier step (x1..x4); euphoria overrides. */
const RAIL_COLORS = [0x6b6488, 0x3ddc84, 0xffd34a, 0xff4fb0];
const FLASH_MS = 180;
const MISS_FLASH_MS = 260;
const MISSED_DIM = 0.3;
/** A lane after a miss, until the next hit on it. */
const DEAD_COLOR = new THREE.Color(0x57545f);

const CAP = {
  notes: 320,
  holds: 96,
  beats: 480,
  scratches: 96,
  ladder: 480,
  bands: 24,
  rails: 48,
  hints: 4,
};
const SPARKS = 480;
/** Spacing of the chevrons in a scratch lane (anchored to song time, so they scroll). */
const LADDER_MS = 95;

const laneX = (lane: number) => (lane - 1) * LANE_W;

/** "^" chevron in the XZ plane pointing to −z (far = "up"); `double` = ▲▼; `down` = flipped. */
function chevronGeometry(double: boolean, down = false): THREE.BufferGeometry {
  const a = 0.25;
  const h = 0.15;
  const t = 0.085;
  const chevron = (cy: number, flip: number) => {
    const p = (x: number, y: number) => new THREE.Vector2(x, cy + flip * y);
    const pts = [
      p(-a, -h / 2 + t),
      p(0, h / 2 + t / 2),
      p(a, -h / 2 + t),
      p(a, -h / 2),
      p(0, h / 2 - t / 2),
      p(-a, -h / 2),
    ];
    return new THREE.Shape(flip < 0 ? pts.reverse() : pts);
  };
  const shapes = double ? [chevron(0.1, 1), chevron(-0.1, -1)] : [chevron(0, 1)];
  const g = new THREE.ShapeGeometry(shapes);
  g.rotateX(-Math.PI / 2);
  if (down) g.rotateY(Math.PI);
  return g;
}

/** A flat strip along a polyline in the XZ plane, rebuilt every frame (knob wave). */
class Ribbon {
  readonly mesh: THREE.Mesh;
  private readonly pos: Float32Array;
  private readonly geo = new THREE.BufferGeometry();
  constructor(
    private readonly maxPoints: number,
    material: THREE.Material,
    private readonly y: number,
  ) {
    this.pos = new Float32Array(maxPoints * 2 * 3);
    const index = new Uint16Array((maxPoints - 1) * 6);
    for (let i = 0; i < maxPoints - 1; i++) {
      const v = i * 2;
      index.set([v, v + 1, v + 2, v + 1, v + 3, v + 2], i * 6);
    }
    const attr = new THREE.BufferAttribute(this.pos, 3);
    attr.setUsage(THREE.DynamicDrawUsage);
    this.geo.setAttribute('position', attr);
    this.geo.setIndex(new THREE.BufferAttribute(index, 1));
    // Its winding depends on the direction of the line: draw both faces.
    material.side = THREE.DoubleSide;
    this.mesh = new THREE.Mesh(this.geo, material);
    this.mesh.frustumCulled = false;
  }
  /** `pts` = x0, z0, x1, z1, …; long pieces are split so the strip follows the bend. */
  set(input: readonly number[], width: number) {
    const pts: number[] = [];
    for (let i = 0; i < input.length / 2; i++) {
      const x = input[i * 2]!;
      const z = input[i * 2 + 1]!;
      if (i > 0) {
        const px = input[i * 2 - 2]!;
        const pz = input[i * 2 - 1]!;
        const steps = Math.min(64, Math.ceil(Math.abs(z - pz) / 0.4));
        for (let k = 1; k < steps; k++)
          pts.push(px + ((x - px) * k) / steps, pz + ((z - pz) * k) / steps);
      }
      pts.push(x, z);
    }
    const n = Math.min(this.maxPoints, pts.length / 2);
    if (n < 2) {
      this.geo.setDrawRange(0, 0);
      return;
    }
    for (let i = 0; i < n; i++) {
      const a = Math.max(0, i - 1);
      const b = Math.min(n - 1, i + 1);
      let dx = pts[b * 2]! - pts[a * 2]!;
      let dz = pts[b * 2 + 1]! - pts[a * 2 + 1]!;
      // A strip running across the track (a fast slide) must not collapse.
      if (Math.abs(dz) < 1e-6) dz = -1e-3;
      const len = Math.hypot(dx, dz) || 1;
      dx /= len;
      dz /= len;
      const nx = -dz * (width / 2);
      const nz = dx * (width / 2);
      const x = pts[i * 2]!;
      const z = pts[i * 2 + 1]!;
      this.pos.set([x + nx, this.y, z + nz, x - nx, this.y, z - nz], i * 6);
    }
    this.geo.attributes.position!.needsUpdate = true;
    this.geo.setDrawRange(0, (n - 1) * 6);
  }
}

/** An instanced mesh with a cursor: `put()` each visible item, `end()` hides the rest. */
class Instances {
  readonly mesh: THREE.InstancedMesh;
  private used = 0;
  private static readonly m = new THREE.Matrix4();
  private static readonly q = new THREE.Quaternion();
  private static readonly e = new THREE.Euler();
  private static readonly p = new THREE.Vector3();
  private static readonly s = new THREE.Vector3();
  private static readonly c = new THREE.Color();
  constructor(
    geometry: THREE.BufferGeometry,
    material: THREE.Material,
    readonly capacity: number,
  ) {
    this.mesh = new THREE.InstancedMesh(geometry, material, capacity);
    this.mesh.frustumCulled = false;
    this.mesh.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
    // Colours exist from the start, so the shader is compiled with them.
    for (let i = 0; i < capacity; i++) this.mesh.setColorAt(i, Instances.c.set(0xffffff));
    this.mesh.count = 0;
  }
  begin() {
    this.used = 0;
  }
  put(
    x: number,
    y: number,
    z: number,
    sx: number,
    sy: number,
    sz: number,
    color: number,
    dim = 1,
    rotY = 0,
    rotX = 0,
  ) {
    if (this.used >= this.capacity) return;
    const { m, q, e, p, s, c } = Instances;
    q.setFromEuler(e.set(rotX, rotY, 0));
    m.compose(p.set(x, y, z), q, s.set(sx, sy, sz));
    this.mesh.setMatrixAt(this.used, m);
    this.mesh.setColorAt(this.used, c.set(color).multiplyScalar(dim));
    this.used++;
  }
  end() {
    this.mesh.count = this.used;
    this.mesh.instanceMatrix.needsUpdate = true;
    if (this.mesh.instanceColor) this.mesh.instanceColor.needsUpdate = true;
  }
}

/** Note head and its top cap for each note shape (cosmetics `noteSkin`). */
function noteShapeGeometry(shape: 'disc' | 'gem' | 'ring'): {
  head: THREE.BufferGeometry;
  cap: THREE.BufferGeometry;
  flat: boolean;
} {
  switch (shape) {
    case 'gem':
      // A faceted hexagonal stone, pointed corner towards the player.
      return {
        head: new THREE.CylinderGeometry(0.3, 0.38, 0.14, 6).rotateY(Math.PI / 6),
        cap: new THREE.CylinderGeometry(0.16, 0.16, 0.02, 6).rotateY(Math.PI / 6),
        flat: true,
      };
    case 'ring':
      // A thick ring lying on the track, with a small light in the middle.
      return {
        head: new THREE.TorusGeometry(0.28, 0.085, 10, 28).rotateX(Math.PI / 2),
        cap: new THREE.CylinderGeometry(0.09, 0.09, 0.02, 16),
        flat: false,
      };
    default:
      return {
        head: puck(0.34, 0.36, 0.15, 28, 0.05),
        cap: puck(0.16, 0.16, 0.03, 20, 0.01),
        flat: false,
      };
  }
}

interface Spark {
  x: number;
  y: number;
  z: number;
  vx: number;
  vy: number;
  vz: number;
  life: number;
  max: number;
  color: THREE.Color;
}

export class Highway {
  /** Scroll speed setting (see `lookaheadMs`). */
  speed = 1000;
  private readonly renderer: THREE.WebGLRenderer;
  private readonly scene = new THREE.Scene();
  private readonly camera = new THREE.PerspectiveCamera(50, 16 / 9, 0.1, 120);
  private readonly camBase = new THREE.Vector3();
  private readonly camLook = new THREE.Vector3();
  private readonly hud: HudSettings;
  private readonly look: Partial<GameLook>;
  private readonly colors: readonly [number, number, number];
  private readonly music: MusicTap | null;
  private video: SongVideo | null;
  private readonly freq: Uint8Array<ArrayBuffer> | null;
  private readonly ro: ResizeObserver;
  private raf = 0;
  private resizeRaf = 0;
  private readonly ticks: (() => void)[] = [];
  private lastFrame = performance.now();
  private fpsFrames = 0;
  private fpsSince = performance.now();
  /** Frames per second, measured over half a second. */
  fps = 0;
  /** Where the track is on screen (px in the canvas): the hit line's ends and the far end. */
  anchor = { left: 0, right: 0, y: 0, top: 0 };

  // chart content
  private notes: readonly PlayNote[] = [];
  private firstNote = 0;
  private scratches: readonly PlayScratch[] = [];
  private segments: readonly HighwaySegment[] = [];
  private scratchStateOf: (i: number) => number = () => NoteState.Pending;
  private firstScratch = 0;
  private timing: readonly TimingEntry[] = [];
  private lanePath: readonly LanePathPoint[] = [];
  private faderValue: number | null = null;
  private faderZone: FaderPos = 'C';
  private faderWrong = false;
  private euphoriaPhrases: readonly { start: number; end: number }[] = [];
  private euphoriaLive: (t: number) => boolean = () => false;
  private effectZones: readonly { start: number; end: number }[] = [];

  // scene objects
  private readonly heads: Instances;
  private readonly caps: Instances;
  private readonly holds: Instances;
  private readonly beats: Instances;
  private readonly ladder: Instances;
  private readonly strokeGlow: Instances;
  private readonly arrows: Instances;
  private readonly arrowsDown: Instances;
  private readonly arrowsAny: Instances;
  private readonly bands: Instances;
  private readonly railsFx: Instances;
  private readonly faderHints: Instances;
  private readonly effectWave: Ribbon;
  /** Lane shifts along the track (red = green lane, green = blue lane), read by the shader. */
  private readonly shiftData = new Uint8Array(SHIFT_N * 4);
  private readonly shiftTex = new THREE.DataTexture(this.shiftData, SHIFT_N, 1);
  /** The pads' own shift (the player's fader), eased. */
  private readonly padShift = { left: 0, right: 0 };
  private readonly knobRing: THREE.Mesh;
  private readonly railMat: THREE.MeshBasicMaterial;
  private readonly hitBar: THREE.Mesh;
  private readonly laneTints: THREE.MeshBasicMaterial[] = [];
  private readonly pads: Pad[] = [];
  private readonly flashes: THREE.Mesh[] = [];
  private readonly flashUntil = [0, 0, 0];
  private readonly missUntil = [0, 0, 0];
  private readonly record: THREE.Mesh;
  private platterRate = 0;
  private readonly tmpColor = new THREE.Color();
  private readonly trackMat: THREE.MeshStandardMaterial;
  private readonly neon: THREE.MeshBasicMaterial[] = [];
  private readonly glows: THREE.MeshBasicMaterial[] = [];
  private readonly edges: THREE.MeshBasicMaterial[] = [];
  /** Lanes gone dead after a miss (grey until the next hit on them), and how grey they are. */
  private readonly dead = [false, false, false];
  private readonly grey = [0, 0, 0];
  private readonly show: Show | null = null;
  private readonly showCamera = new THREE.PerspectiveCamera(50, 16 / 9, 0.5, 220);
  private readonly showLook = new THREE.Vector3();
  private readonly sparks: Spark[] = [];
  private readonly sparkGeo = new THREE.BufferGeometry();
  private readonly sparkPos = new Float32Array(SPARKS * 3);
  private readonly sparkCol = new Float32Array(SPARKS * 3);
  private readonly sparkPoints: THREE.Points;
  private readonly noteScale: number;
  private readonly fx: number;

  private constructor(
    private readonly host: HTMLElement,
    opts: HighwayOptions,
  ) {
    this.hud = opts.hud ?? DEFAULT_HUD;
    this.look = opts.look ?? {};
    this.colors = PALETTE_COLORS[this.hud.laneColors];
    this.noteScale = this.hud.noteSize;
    this.fx = this.hud.effects === 'full' ? 1 : this.hud.effects === 'reduced' ? 0.45 : 0;
    this.music = this.fx > 0 ? (opts.music ?? null) : null;
    this.video = opts.video ?? null;
    this.freq = this.music ? new Uint8Array(this.music.analyser.frequencyBinCount) : null;

    this.renderer = new THREE.WebGLRenderer({
      antialias: true,
      powerPreference: 'high-performance',
    });
    this.renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, this.fx > 0 ? 2 : 1));
    this.renderer.setClearColor(BG);
    // Two passes for each frame, the show and then the track: `draw()` clears by itself.
    this.renderer.autoClear = false;
    host.appendChild(this.renderer.domElement);
    this.renderer.domElement.classList.add('highway-canvas');

    const cam = CAMERAS[this.hud.camera];
    this.camBase.set(...cam.pos);
    this.camLook.set(...cam.look);
    this.camera.position.copy(this.camBase);
    this.camera.lookAt(this.camLook);
    if (this.fx > 0) {
      const full = this.fx === 1;
      const palette = this.look.venuePalette ?? DEFAULT_LOOK.palette;
      this.show = new Show(true, full, {
        dj: this.look.dj ?? DEFAULT_LOOK.dj,
        deck: this.look.deck ?? DEFAULT_LOOK.deck,
        location: this.look.location ?? DEFAULT_LOOK.location,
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
    this.scene.fog = new THREE.Fog(this.show?.haze ?? BG, 17, 26);
    this.scene.add(new THREE.HemisphereLight(0xfff2e2, 0x4a3a58, 1.6));
    const sun = new THREE.DirectionalLight(0xfff1de, 1.9);
    sun.position.set(2, 6, 4);
    this.scene.add(sun);

    // --- track
    this.trackMat = new THREE.MeshStandardMaterial({
      color: 0x32284a,
      roughness: 0.8,
      metalness: 0,
      emissive: 0x000000,
    });
    this.shiftTex.minFilter = this.shiftTex.magFilter = THREE.LinearFilter;
    const track = new THREE.Mesh(
      new THREE.BoxGeometry(EDGE * 2 + 0.34, 0.2, LENGTH + 3, 1, 1, SEGS),
      matte({ color: 0x150f20, roughness: 0.9 }),
    );
    track.position.set(0, -0.16, -(LENGTH + 3) / 2 + 0.5);
    this.scene.add(track);
    // Each lane is a raised bed with a line on both edges; the side ones slide in the groove.
    const bedGeo = new THREE.BoxGeometry(LANE_W * 0.99, 0.06, LENGTH + 3, 1, 1, LANE_SEGS);
    const edgeGeo = new THREE.BoxGeometry(0.028, 0.012, LENGTH + 3, 1, 1, LANE_SEGS);
    for (let l = 0; l < 3; l++) {
      const bed = new THREE.Mesh(bedGeo, this.trackMat);
      bed.position.set(laneX(l), -0.03, -(LENGTH + 3) / 2 + 0.5);
      const line = new THREE.MeshBasicMaterial({ color: this.edgeColor(l) });
      this.edges.push(line);
      for (const side of [-1, 1]) {
        const edge = new THREE.Mesh(edgeGeo, line);
        edge.position.set(laneX(l) + side * 0.47, 0.005, -(LENGTH + 3) / 2 + 0.5);
        this.scene.add(edge);
      }
      this.scene.add(bed);
    }
    for (let l = 0; l < 3; l++) {
      const mat = new THREE.MeshBasicMaterial({
        color: this.colors[l],
        transparent: true,
        opacity: 0.06,
        blending: THREE.AdditiveBlending,
        depthWrite: false,
      });
      this.laneTints.push(mat);
      const tint = new THREE.Mesh(
        new THREE.PlaneGeometry(LANE_W * 0.96, LENGTH + 3, 1, LANE_SEGS),
        mat,
      );
      tint.rotation.x = -Math.PI / 2;
      tint.position.set(laneX(l), 0.002, -(LENGTH + 3) / 2 + 0.5);
      this.scene.add(tint);
    }
    // Neon line in the middle of each lane, with a soft glow around it.
    const glowTex = canvasTexture(64, 4, (g) => {
      const grad = g.createLinearGradient(0, 0, 64, 0);
      grad.addColorStop(0, 'rgba(255,255,255,0)');
      grad.addColorStop(0.5, 'rgba(255,255,255,1)');
      grad.addColorStop(1, 'rgba(255,255,255,0)');
      g.fillStyle = grad;
      g.fillRect(0, 0, 64, 4);
    });
    for (let l = 0; l < 3; l++) {
      const core = new THREE.MeshBasicMaterial({ color: this.colors[l] });
      this.neon.push(core);
      const line = new THREE.Mesh(
        new THREE.BoxGeometry(0.045, 0.012, LENGTH + 3, 1, 1, LANE_SEGS),
        core,
      );
      line.position.set(laneX(l), 0.008, -(LENGTH + 3) / 2 + 0.5);
      this.scene.add(line);
      const glowMat = new THREE.MeshBasicMaterial({
        color: this.colors[l],
        map: glowTex,
        transparent: true,
        opacity: 0.32,
        blending: THREE.AdditiveBlending,
        depthWrite: false,
      });
      this.glows.push(glowMat);
      const glow = new THREE.Mesh(new THREE.PlaneGeometry(0.55, LENGTH + 3, 1, LANE_SEGS), glowMat);
      glow.rotation.x = -Math.PI / 2;
      glow.position.set(laneX(l), 0.006, -(LENGTH + 3) / 2 + 0.5);
      this.scene.add(glow);
    }
    this.railMat = new THREE.MeshBasicMaterial({ color: RAIL_COLORS[0] });
    // A light tube on each side, held by a thick rounded rail in the turntable's finish.
    const deck = DECKS[this.look.deck ?? DEFAULT_LOOK.deck];
    const tube = (r: number, x: number, y: number, mat: THREE.Material) => {
      const geo = new THREE.CylinderGeometry(r, r, LENGTH + 3, 14, SEGS).rotateX(Math.PI / 2);
      const mesh = new THREE.Mesh(geo, mat);
      mesh.position.set(x, y, -(LENGTH + 3) / 2 + 0.5);
      this.scene.add(mesh);
    };
    const railBody = matte({ color: deck.platter, roughness: 0.5, metalness: deck.metalness });
    for (const side of [-1, 1]) {
      tube(0.05, side * (EDGE + 0.07), 0.04, this.railMat);
      tube(0.13, side * (EDGE + 0.24), 0.03, railBody);
    }

    // --- hit line, pads, record
    this.hitBar = new THREE.Mesh(
      box(EDGE * 2 + 0.06, 0.03, 0.06, 0.014),
      new THREE.MeshBasicMaterial({ color: 0xfff4e2 }),
    );
    this.hitBar.position.set(0, 0.012, 0);
    this.scene.add(this.hitBar);
    const flashTex = canvasTexture(4, 128, (g) => {
      const grad = g.createLinearGradient(0, 128, 0, 0);
      grad.addColorStop(0, 'rgba(255,255,255,0.95)');
      grad.addColorStop(1, 'rgba(255,255,255,0)');
      g.fillStyle = grad;
      g.fillRect(0, 0, 4, 128);
    });
    for (let l = 0; l < 3; l++) {
      const pad = new Pad(this.look.pads ?? 'ring', this.colors[l]!, this.noteScale);
      // Pads and flashes are placed by hand: the shader must not move them.
      pad.group.traverse((o) => (o.userData.still = true));
      this.pads.push(pad);
      this.scene.add(pad.group);
      const flash = new THREE.Mesh(
        new THREE.PlaneGeometry(LANE_W * 0.9, 2.4),
        new THREE.MeshBasicMaterial({
          color: this.colors[l],
          map: flashTex,
          transparent: true,
          opacity: 0,
          blending: THREE.AdditiveBlending,
          depthWrite: false,
          fog: false,
        }),
      );
      flash.position.set(laneX(l), 1.2, 0);
      flash.userData.still = true;
      this.flashes.push(flash);
      this.scene.add(flash);
    }
    this.record = buildRecord(deck, 2.1, 0.06);
    this.record.position.set(0, -0.1, 1.8);
    const plinth = new Batch()
      .add(puck(2.2, 2.24, 0.14, 64, 0.05), deck.platter, 0, -0.16, 1.8)
      .add(puck(2.44, 2.54, 0.2, 64, 0.08), deck.body, 0, -0.27, 1.8)
      .mesh({ metalness: deck.metalness, roughness: 0.55 });
    this.scene.add(this.record, plinth);

    // --- notes and the rest (instanced)
    const shape = noteShapeGeometry(this.look.noteShape ?? 'disc');
    this.heads = new Instances(
      shape.head,
      new THREE.MeshStandardMaterial({
        color: 0xffffff,
        roughness: 0.42,
        metalness: 0,
        emissive: 0x111111,
        flatShading: shape.flat,
      }),
      CAP.notes,
    );
    this.caps = new Instances(
      shape.cap,
      new THREE.MeshBasicMaterial({ color: 0xffffff }),
      CAP.notes,
    );
    this.holds = new Instances(
      new THREE.BoxGeometry(1, 1, 1, 1, 1, 120),
      new THREE.MeshBasicMaterial({
        color: 0xffffff,
        transparent: true,
        opacity: 0.85,
        depthWrite: false,
      }),
      CAP.holds,
    );
    this.beats = new Instances(
      new THREE.BoxGeometry(LANE_W, 0.012, 0.04),
      new THREE.MeshBasicMaterial({
        color: 0xffffff,
        transparent: true,
        blending: THREE.AdditiveBlending,
        depthWrite: false,
      }),
      CAP.beats,
    );
    this.ladder = new Instances(
      chevronGeometry(false),
      new THREE.MeshBasicMaterial({
        color: 0xffffff,
        transparent: true,
        blending: THREE.AdditiveBlending,
        depthWrite: false,
        side: THREE.DoubleSide,
      }),
      CAP.ladder,
    );
    const discGeo = new THREE.CircleGeometry(0.46, 28);
    discGeo.rotateX(-Math.PI / 2);
    this.strokeGlow = new Instances(
      discGeo,
      new THREE.MeshBasicMaterial({
        color: 0xffffff,
        map: haloTexture(),
        transparent: true,
        blending: THREE.AdditiveBlending,
        depthWrite: false,
      }),
      CAP.scratches,
    );
    const arrowMat = new THREE.MeshBasicMaterial({ color: 0xffffff, side: THREE.DoubleSide });
    this.arrows = new Instances(chevronGeometry(false), arrowMat, CAP.scratches);
    this.arrowsDown = new Instances(chevronGeometry(false, true), arrowMat, CAP.scratches);
    this.arrowsAny = new Instances(chevronGeometry(true), arrowMat, CAP.scratches);
    this.bands = new Instances(
      new THREE.BoxGeometry(1, 1, 1, 1, 1, 120),
      new THREE.MeshBasicMaterial({
        color: 0xffffff,
        transparent: true,
        blending: THREE.AdditiveBlending,
        depthWrite: false,
      }),
      CAP.bands * 2,
    );
    this.railsFx = new Instances(
      new THREE.BoxGeometry(1, 1, 1, 1, 1, 120),
      new THREE.MeshBasicMaterial({ color: 0xffffff }),
      CAP.rails,
    );
    const tipGeo = new THREE.ConeGeometry(0.13, 0.3, 3);
    tipGeo.rotateZ(-Math.PI / 2); // points to +x
    this.faderHints = new Instances(
      tipGeo,
      new THREE.MeshBasicMaterial({ color: 0xffffff }),
      CAP.hints,
    );
    this.faderHints.mesh.userData.still = true;
    for (const inst of [
      this.beats,
      this.bands,
      this.holds,
      this.railsFx,
      this.ladder,
      this.strokeGlow,
      this.heads,
      this.caps,
      this.arrows,
      this.arrowsDown,
      this.arrowsAny,
      this.faderHints,
    ])
      this.scene.add(inst.mesh);

    this.effectWave = new Ribbon(
      640,
      new THREE.MeshBasicMaterial({
        color: EFFECT_COLOR,
        transparent: true,
        opacity: 0.9,
        depthWrite: false,
      }),
      0.03,
    );
    this.scene.add(this.effectWave.mesh);
    this.knobRing = new THREE.Mesh(
      new THREE.TorusGeometry(0.22, 0.04, 8, 32, Math.PI * 1.6),
      new THREE.MeshBasicMaterial({ color: EFFECT_COLOR }),
    );
    this.knobRing.rotation.x = -Math.PI / 2;
    this.knobRing.position.set(EDGE + 0.55, 0.06, 0);
    this.knobRing.visible = false;
    this.scene.add(this.knobRing);

    // --- sparks
    this.sparkGeo.setAttribute(
      'position',
      new THREE.BufferAttribute(this.sparkPos, 3).setUsage(THREE.DynamicDrawUsage),
    );
    this.sparkGeo.setAttribute(
      'color',
      new THREE.BufferAttribute(this.sparkCol, 3).setUsage(THREE.DynamicDrawUsage),
    );
    this.sparkGeo.setDrawRange(0, 0);
    this.sparkPoints = new THREE.Points(
      this.sparkGeo,
      new THREE.PointsMaterial({
        size: 0.14,
        map: haloTexture(),
        vertexColors: true,
        transparent: true,
        blending: THREE.AdditiveBlending,
        depthWrite: false,
      }),
    );
    this.sparkPoints.frustumCulled = false;
    this.scene.add(this.sparkPoints);

    // Everything in this scene lies on the track: bend it (the show has its own scene).
    this.scene.traverse((o) => {
      const mat = (o as THREE.Mesh).material;
      const shift = o.userData.still ? null : this.shiftTex;
      if (mat) for (const m of Array.isArray(mat) ? mat : [mat]) bend(m, shift);
    });

    this.ro = new ResizeObserver(() => {
      cancelAnimationFrame(this.resizeRaf);
      this.resizeRaf = requestAnimationFrame(() => this.resize());
    });
    this.ro.observe(host);
    this.resize();
    this.raf = requestAnimationFrame(this.loop);
  }

  private edgeColor(lane: number): THREE.Color {
    return this.tmpColor.set(this.colors[lane]!).lerp(EDGE_BASE, 0.45);
  }

  static async create(host: HTMLElement, opts: HighwayOptions = {}): Promise<Highway> {
    const highway = new Highway(host, opts);
    // The first drawing compiles every shader: do it now, before the song is scheduled.
    highway.draw();
    return highway;
  }

  private resize() {
    const w = Math.max(1, this.host.clientWidth);
    const h = Math.max(1, this.host.clientHeight);
    this.renderer.setSize(w, h);
    const aspect = w / h;
    this.camera.aspect = aspect;
    // Narrow windows: widen the view so the three lanes and the pads still fit.
    this.camera.fov = aspect < 1.5 ? Math.min(82, (50 * 1.5) / aspect) : 50;
    this.camera.updateProjectionMatrix();
    this.camera.updateMatrixWorld();
    const screen = (x: number, z: number) => {
      const v = new THREE.Vector3(x + curveX(z), curveY(z), z).project(this.camera);
      return { x: ((v.x + 1) / 2) * w, y: ((1 - v.y) / 2) * h };
    };
    const l = screen(-EDGE, 0);
    const r = screen(EDGE, 0);
    this.anchor = { left: l.x, right: r.x, y: l.y, top: screen(0, -LENGTH).y };
    this.aimShow(1 - (2 * this.anchor.top) / h);
  }

  /** Points the show's camera so the DJ's stage stands right above the far end of the track. */
  private aimShow(farNdc: number) {
    const cam = this.showCamera;
    cam.fov = this.camera.fov;
    cam.aspect = this.camera.aspect;
    cam.position.set(0, 3, 21);
    const half = Math.tan((cam.fov * Math.PI) / 360);
    const stageZ = 2;
    const below = Math.atan2(cam.position.y, cam.position.z - stageZ);
    const pitch = below + Math.atan(Math.min(0.5, farNdc) * half);
    this.showLook.set(0, cam.position.y - Math.tan(pitch) * 20, cam.position.z - 20);
    cam.lookAt(this.showLook);
    cam.updateProjectionMatrix();
  }

  // --- chart content -------------------------------------------------------------------

  setNotes(notes: readonly PlayNote[]) {
    this.notes = notes;
    this.firstNote = 0;
  }

  setScratches(
    scratches: readonly PlayScratch[],
    segments: readonly HighwaySegment[],
    stateOf: (i: number) => number,
  ) {
    this.scratches = scratches;
    this.segments = segments;
    this.scratchStateOf = stateOf;
    this.firstScratch = 0;
  }

  /** Red lines, for the beat and bar lines. */
  setTiming(timing: readonly TimingEntry[]) {
    this.timing = timing;
  }

  /** Crossfader events → where the side lanes run. */
  setFader(events: readonly PlayFader[]) {
    this.lanePath = lanePath(events);
  }

  /** Song time → inside a euphoria phrase still clean (its notes are drawn white). */
  setEuphoriaLive(isLive: (t: number) => boolean) {
    this.euphoriaLive = isLive;
  }

  /** Phrases that charge euphoria (cyan rails) and knob effect zones (purple wave). */
  setExtras(
    euphoria: readonly { start: number; end: number }[],
    effects: readonly { start: number; end: number }[],
  ) {
    this.euphoriaPhrases = euphoria;
    this.effectZones = effects;
  }

  /** Live crossfader: value 0..1 (null = no controller: the pads go to the zone) and zone. */
  setFaderPosition(value: number | null, zone: FaderPos, wrong: boolean) {
    this.faderValue = value;
    this.faderZone = zone;
    this.faderWrong = wrong;
  }

  /** The video of the map on the venue's screen (null = none). */
  setVideo(video: SongVideo | null) {
    this.video = video;
    this.show?.setVideo(video?.element ?? null);
  }

  /** Platter speed (−1..1, forward +): the record under the pads follows it. */
  setPlatterRate(rate: number) {
    this.platterRate = rate;
  }

  // --- feedback --------------------------------------------------------------------------

  /** A note hit on `lane`: flash and sparks (more for better grades). */
  laneHit(lane: number, grade: 'perfect' | 'great' | 'good' | 'hold' = 'great') {
    if (lane < 0 || lane > 2) return;
    this.flashUntil[lane] = performance.now() + FLASH_MS;
    this.dead[lane] = false;
    const n = { perfect: 16, great: 11, good: 6, hold: 8 }[grade];
    this.burst(this.padX(lane), 0.15, 0, this.colors[lane]!, Math.round(n * this.fx));
  }

  /** A miss on `lane`: it goes grey until the next hit (−1 = not a lane: the track flashes). */
  laneMiss(lane: number) {
    const until = performance.now() + MISS_FLASH_MS;
    if (lane >= 0 && lane <= 2) {
      this.missUntil[lane] = until;
      this.dead[lane] = true;
    } else this.missUntil.fill(until);
  }

  /** Sparks along the hit line (euphoria start, perfect scratch segment…). */
  celebrate(color = EUPHORIA_COLOR) {
    for (let l = 0; l < 3; l++) this.burst(this.padX(l), 0.2, 0, color, Math.round(14 * this.fx));
  }

  private burst(x: number, y: number, z: number, color: number, count: number) {
    const mode = this.look.sparkColor ?? 'lane';
    const base = mode === 'white' ? 0xffffff : mode === 'gold' ? 0xffc93d : color;
    const c = new THREE.Color(base).lerp(new THREE.Color(0xffffff), 0.25);
    for (let i = 0; i < count; i++) {
      if (this.sparks.length >= SPARKS) this.sparks.shift();
      const a = Math.random() * Math.PI * 2;
      const sp = 1.2 + Math.random() * 2.2;
      this.sparks.push({
        x: x + (Math.random() - 0.5) * 0.4,
        y,
        z,
        vx: Math.cos(a) * sp * 0.6,
        vy: 2 + Math.random() * 3,
        vz: Math.sin(a) * sp * 0.5,
        life: 0,
        max: 0.35 + Math.random() * 0.35,
        color: mode === 'rainbow' ? new THREE.Color().setHSL(Math.random(), 1, 0.62) : c,
      });
    }
  }

  // --- per frame -------------------------------------------------------------------------

  frame(
    now: number,
    stateOf: (note: number) => number,
    pressed: readonly boolean[],
    state: FrameState,
  ) {
    const perf = performance.now();
    const dt = Math.min(0.1, (perf - this.lastFrame) / 1000);
    this.lastFrame = perf;
    const ahead = lookaheadMs(this.speed);
    const k = LENGTH / ahead; // units per ms
    const behind = PAST_Z / k;
    const zOf = (t: number) => -(t - now) * k;
    const from = now - behind;
    const to = now + ahead;
    const ns = this.noteScale;

    // Music levels (show, light pulses).
    let bass = 0;
    let mid = 0;
    let high = 0;
    const euph = state.euphoriaRemaining > 0;
    if (this.music && this.freq) {
      const f = this.freq;
      this.music.analyser.getByteFrequencyData(f);
      const avg = (a: number, b: number) => {
        let sum = 0;
        for (let i = a; i < b; i++) sum += f[i]!;
        return sum / ((b - a) * 255);
      };
      bass = avg(1, 7);
      mid = avg(10, 60);
      high = avg(80, 200);
    }
    this.show?.update(
      dt,
      perf / 1000,
      { bass, mid, high, spectrum: this.freq, low: this.music?.lowLevel() ?? 0 },
      {
        euphoria: euph,
        fader: this.faderValue,
        video: this.video?.visible ?? false,
        buttons: pressed,
      },
    );
    const drift = Math.sin(perf / 4100) * 0.35;
    this.showCamera.position.x = drift;
    this.showCamera.lookAt(drift * 0.4, this.showLook.y, this.showLook.z);
    const kick = bass * this.fx;
    this.camera.position.set(
      this.camBase.x,
      this.camBase.y - kick * 0.05,
      this.camBase.z - kick * 0.06,
    );
    this.camera.lookAt(this.camLook);

    // Rails: multiplier colour, cyan while euphoria runs.
    const step = Math.max(1, Math.min(4, euph ? state.multiplier / 2 : state.multiplier));
    this.railMat.color.set(euph ? EUPHORIA_COLOR : RAIL_COLORS[step - 1]!);
    this.railMat.color.multiplyScalar(0.75 + 0.5 * kick + (euph ? 0.25 * Math.sin(perf / 90) : 0));
    this.trackMat.emissive.set(euph ? EUPHORIA_COLOR : 0x000000);
    this.trackMat.emissiveIntensity = euph ? 0.12 + 0.05 * Math.sin(perf / 140) : 0;
    (this.hitBar.material as THREE.MeshBasicMaterial).color.setScalar(0.7 + 0.3 * kick);

    this.updateLanes(now, k, dt);

    // Pads, flashes, misses.
    for (let l = 0; l < 3; l++) {
      const flashLeft = Math.max(0, this.flashUntil[l]! - perf) / FLASH_MS;
      const missLeft = Math.max(0, this.missUntil[l]! - perf) / MISS_FLASH_MS;
      // Grey comes in behind the red flash; a hit brings the colour back at once.
      const grey = this.dead[l]
        ? this.grey[l]! + (1 - this.grey[l]!) * Math.min(1, dt * 14)
        : this.grey[l]! * Math.exp(-dt * 30);
      this.grey[l] = grey;
      this.pads[l]!.update(dt, pressed[l] ?? false, flashLeft, grey);
      this.edges[l]!.color.copy(this.edgeColor(l)).lerp(DEAD_COLOR, grey);
      this.glows[l]!.opacity = 0.32 * (1 - grey);
      this.pads[l]!.group.position.x = this.flashes[l]!.position.x = this.padX(l);
      (this.flashes[l]!.material as THREE.MeshBasicMaterial).opacity =
        0.75 * flashLeft * Math.max(0.35, this.fx);
      const tint = this.laneTints[l]!;
      tint.color.set(missLeft > 0 ? MISS_COLOR : this.colors[l]!);
      tint.opacity = missLeft > 0 ? 0.06 + 0.22 * missLeft : 0.06 * (1 - grey);
      this.neon[l]!.color.set(euph ? EUPHORIA_COLOR : this.colors[l]!)
        .lerp(DEAD_COLOR, grey)
        .multiplyScalar(pressed[l] ? 1.25 : 0.85 + 0.3 * kick);
      if (missLeft > 0) this.neon[l]!.color.set(MISS_COLOR);
    }
    this.record.rotation.y -= dt * (1.1 + this.platterRate * 16);

    // Beat and bar lines.
    this.beats.begin();
    for (const b of beatLines(this.timing, from, to)) {
      const z = zOf(b.time);
      for (let l = 0; l < 3; l++)
        this.beats.put(laneX(l), 0.008, z, 1, 1, b.bar ? 1.6 : 1, b.bar ? 0x8a7aa8 : 0x3a3150);
    }
    this.beats.end();

    // Scratch segment bands, euphoria phrases (bands + rails), knob zones.
    this.bands.begin();
    this.railsFx.begin();
    // Zones stop at the hit line (past it they would lie over the record).
    const span = (s: { start: number; end: number }) => {
      if (s.end < now || s.start > to) return null;
      const near = zOf(Math.max(s.start, now));
      const far = zOf(Math.min(s.end, to));
      return { z: (near + far) / 2, len: near - far };
    };
    // A scratch lane: tinted, edged, and filled with a ladder of chevrons that scroll with
    // the song (up and down alternated: "work the platter here").
    this.ladder.begin();
    for (const seg of this.segments) {
      const s = span(seg);
      if (!s) continue;
      const x = laneX(seg.lane);
      const c = this.colors[seg.lane]!;
      const ladderColor = this.tmpColor.set(c).lerp(WHITE, 0.45).getHex();
      this.bands.put(x, 0.004, s.z, LANE_W * 0.98, 0.004, s.len, c, 0.16);
      for (const ex of [x - LANE_W / 2 + 0.03, x + LANE_W / 2 - 0.03])
        this.railsFx.put(ex, 0.02, s.z, 0.05, 0.03, s.len, c);
      const first = Math.max(0, Math.ceil((Math.max(seg.start, now) - seg.start) / LADDER_MS));
      for (let i = first; ; i++) {
        const t = seg.start + i * LADDER_MS;
        if (t > Math.min(seg.end, to)) break;
        const up = Math.floor(i / 2) % 2 === 0;
        this.ladder.put(x, 0.012, zOf(t), 1.5, 1, 1, ladderColor, 0.6, up ? 0 : Math.PI);
      }
    }
    this.ladder.end();
    for (const p of this.euphoriaPhrases) {
      const s = span(p);
      if (!s) continue;
      this.bands.put(0, 0.003, s.z, EDGE * 2, 0.003, s.len, EUPHORIA_COLOR, 0.045);
      for (const x of [-EDGE - 0.24, EDGE + 0.24])
        this.railsFx.put(x, 0.15, s.z, 0.12, 0.06, s.len, EUPHORIA_COLOR);
    }
    this.bands.end();
    this.railsFx.end();
    const wave: number[] = [];
    for (const zn of this.effectZones) {
      if (zn.end < from || zn.start > to) continue;
      // A purple wave beside the track: "turn the knob here".
      for (let t = Math.max(zn.start, from); t <= Math.min(zn.end, to); t += 25)
        wave.push(EDGE + 0.55 + 0.12 * Math.sin((t - zn.start) / 60), zOf(t));
      break; // zones never overlap and are far apart: one at a time
    }
    this.effectWave.set(wave, 0.09);
    const inZone = state.effect?.inZone ?? false;
    this.knobRing.visible = inZone;
    if (inZone) this.knobRing.rotation.z = -(state.effect?.amount ?? 0) * Math.PI * 2;

    // Scratch strokes.
    const scratches = this.scratches;
    while (this.firstScratch < scratches.length && scratches[this.firstScratch]!.time < from)
      this.firstScratch++;
    this.strokeGlow.begin();
    this.arrows.begin();
    this.arrowsDown.begin();
    this.arrowsAny.begin();
    for (let i = this.firstScratch; i < scratches.length; i++) {
      const s = scratches[i]!;
      if (s.time > to) break;
      const st = this.scratchStateOf(i);
      if (st === NoteState.Done) continue;
      const dim = st === NoteState.Missed ? MISSED_DIM : 1;
      const x = laneX(s.lane);
      const z = zOf(s.time);
      const glow = this.euphoriaLive(s.time) ? EUPHORIA_COLOR : this.colors[s.lane]!;
      this.strokeGlow.put(x, 0.02, z, ns, 1, ns, glow, dim);
      // Big white chevrons leaning towards the player, so they read at a glance.
      const big = 1.6 * ns;
      const inst =
        s.dir === 'any' ? this.arrowsAny : s.dir === 'down' ? this.arrowsDown : this.arrows;
      inst.put(x, 0.16 * ns, z, big, 1, big, 0xffffff, dim, 0, STROKE_TILT);
    }
    this.strokeGlow.end();
    this.arrows.end();
    this.arrowsDown.end();
    this.arrowsAny.end();

    // Notes and holds.
    const notes = this.notes;
    while (
      this.firstNote < notes.length &&
      (notes[this.firstNote]!.endTime ?? notes[this.firstNote]!.time) < from
    )
      this.firstNote++;
    this.heads.begin();
    this.caps.begin();
    this.holds.begin();
    for (let i = this.firstNote; i < notes.length; i++) {
      const n = notes[i]!;
      if (n.time > to) break;
      const st = stateOf(i);
      const isHold = n.endTime !== undefined;
      if (st === NoteState.Done || (!isHold && st !== NoteState.Pending && st !== NoteState.Missed))
        continue;
      if (isHold && n.endTime! < from) continue;
      // Notes of a clean euphoria phrase are white; a mistake gives them their colour back.
      const white = this.euphoriaLive(n.time);
      const color = white ? EUPHORIA_NOTE : this.colors[n.lane]!;
      const dim = st === NoteState.Missed || st === NoteState.Broken ? MISSED_DIM : 1;
      const x = laneX(n.lane);
      let headZ = zOf(n.time);
      if (isHold) {
        const holding = st === NoteState.Holding;
        if (holding) headZ = Math.min(headZ, 0);
        const tailZ = zOf(Math.min(n.endTime!, to + 200));
        if (headZ > tailZ) {
          const lit = holding && pressed[n.lane] ? 1 : holding ? 0.55 : 0.6;
          this.holds.put(
            x,
            0.04,
            (headZ + tailZ) / 2,
            0.44 * ns,
            0.05,
            headZ - tailZ,
            color,
            dim * lit,
          );
        }
        if (holding && pressed[n.lane] && Math.random() < 0.35 * this.fx)
          this.burst(this.padX(n.lane), 0.12, 0, color, 1);
      }
      if (headZ > PAST_Z || headZ < -LENGTH - 1) continue;
      this.heads.put(x, 0.08, headZ, ns, 1, ns, color, white ? dim * 1.35 : dim);
      this.caps.put(x, 0.155, headZ, ns, 1, ns, white ? EUPHORIA_COLOR : 0xffffff, dim);
    }
    this.heads.end();
    this.caps.end();
    this.holds.end();

    this.updateSparks(dt);
  }

  /** Where the pad of a lane is now (the player's crossfader moves the side ones). */
  private padX(lane: number): number {
    const out = lane === 0 ? -this.padShift.left : lane === 2 ? this.padShift.right : 0;
    return laneX(lane) + out * LANE_SHIFT;
  }

  /**
   * Writes the lane shifts along the track for the shader (`k` = units per ms), moves the pads
   * with the player's fader, and shows which way to move it when it is in the wrong place.
   */
  private updateLanes(now: number, k: number, dt: number) {
    const path = this.lanePath;
    const moves = path.length > 0;
    for (let i = 0; i < SHIFT_N; i++) {
      const z = SHIFT_FAR + ((i + 0.5) / SHIFT_N) * (SHIFT_NEAR - SHIFT_FAR);
      const s = moves ? laneShiftAt(path, now - z / k) : null;
      this.shiftData[i * 4] = s ? Math.round(s.left * 255) : 0;
      this.shiftData[i * 4 + 1] = s ? Math.round(s.right * 255) : 0;
    }
    this.shiftTex.needsUpdate = true;

    // Without crossfader events the fader does nothing here: the pads stay on their lanes.
    const zoneValue = this.faderZone === 'L' ? 0 : this.faderZone === 'R' ? 1 : 0.5;
    const mine = laneShiftOfFader(moves ? (this.faderValue ?? zoneValue) : 0.5);
    const ease = Math.min(1, dt * 28);
    this.padShift.left += (mine.left - this.padShift.left) * ease;
    this.padShift.right += (mine.right - this.padShift.right) * ease;

    this.faderHints.begin();
    if (moves && this.faderWrong) {
      const want = laneShiftAt(path, now);
      const pulse = 1.5 + 0.35 * Math.sin(now / 70);
      for (const side of ['left', 'right'] as const) {
        const miss = want[side] - this.padShift[side];
        if (Math.abs(miss) < 0.5) continue;
        // Outwards (positive) is to the left for the green lane, to the right for the blue one.
        const right = (side === 'right') === miss > 0;
        this.faderHints.put(
          this.padX(side === 'left' ? 0 : 2) + (right ? 0.1 : -0.1),
          0.2,
          0.62,
          pulse,
          1,
          pulse,
          FADER_HINT_COLOR,
          1,
          right ? 0 : Math.PI,
        );
      }
    }
    this.faderHints.end();
  }

  private updateSparks(dt: number) {
    let n = 0;
    for (let i = this.sparks.length - 1; i >= 0; i--) {
      const s = this.sparks[i]!;
      s.life += dt;
      if (s.life >= s.max) {
        this.sparks.splice(i, 1);
        continue;
      }
      s.vy -= 9 * dt;
      s.x += s.vx * dt;
      s.y = Math.max(0.02, s.y + s.vy * dt);
      s.z += s.vz * dt;
    }
    for (const s of this.sparks) {
      const fade = 1 - s.life / s.max;
      this.sparkPos.set([s.x, s.y, s.z], n * 3);
      this.sparkCol.set([s.color.r * fade, s.color.g * fade, s.color.b * fade], n * 3);
      n++;
    }
    this.sparkGeo.attributes.position!.needsUpdate = true;
    this.sparkGeo.attributes.color!.needsUpdate = true;
    this.sparkGeo.setDrawRange(0, n);
  }

  /** Called every animation frame, before drawing. */
  onTick(cb: () => void) {
    this.ticks.push(cb);
  }

  /** The show behind (film-like colours), then the track in front with its exact colours. */
  private draw() {
    const r = this.renderer;
    r.clear();
    if (this.show) {
      r.toneMapping = THREE.ACESFilmicToneMapping;
      // A little darker than in the menu: the track and the HUD come first.
      r.toneMappingExposure = this.show.exposure * 0.85;
      r.render(this.show.scene, this.showCamera);
      r.clearDepth();
      r.toneMapping = THREE.NoToneMapping;
    }
    r.render(this.scene, this.camera);
  }

  private readonly loop = () => {
    this.raf = requestAnimationFrame(this.loop);
    for (const cb of this.ticks) cb();
    this.draw();
    this.fpsFrames++;
    const perf = performance.now();
    if (perf - this.fpsSince >= 500) {
      this.fps = Math.round((this.fpsFrames * 1000) / (perf - this.fpsSince));
      this.fpsFrames = 0;
      this.fpsSince = perf;
    }
  };

  destroy() {
    cancelAnimationFrame(this.raf);
    cancelAnimationFrame(this.resizeRaf);
    this.ro.disconnect();
    disposeTree(this.scene);
    this.shiftTex.dispose();
    this.show?.dispose();
    this.renderer.dispose();
    this.renderer.domElement.remove();
  }
}
