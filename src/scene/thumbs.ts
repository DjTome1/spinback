/**
 * Thumbnails of the 3D cosmetics (M13), drawn once from the real models and kept as images.
 * One small renderer lives only while there are pictures to take, one per pause of the page,
 * so opening the screen does not freeze.
 */
import * as THREE from 'three';
import type { DeckId, DjId, LocationId, PadShape } from '../core/progress/cosmetics';
import { Pad } from '../game/pads';
import { buildDeck } from './deck';
import { buildDj } from './dj';
import { DEFAULT_LOOK, Show } from './show';
import { disposeTree } from './toy';

export type ThumbSpec =
  | { kind: 'dj'; id: DjId }
  | { kind: 'deck'; id: DeckId }
  | { kind: 'location'; id: LocationId }
  | { kind: 'pads'; id: PadShape };

const W = 264;
const H = 168;
const SILENCE = { bass: 0.3, mid: 0.4, high: 0.3, spectrum: null, low: 0 };
const done = new Map<string, string>();
const waiting = new Map<string, { spec: ThumbSpec; ready: ((url: string) => void)[] }>();
let renderer: THREE.WebGLRenderer | null = null;
let running = false;

const keyOf = (s: ThumbSpec) => `${s.kind}:${s.id}`;

export const cachedThumb = (spec: ThumbSpec): string | undefined => done.get(keyOf(spec));

/** Calls `ready` with the picture (a data URL); returns the function that forgets it. */
export function requestThumb(spec: ThumbSpec, ready: (url: string) => void): () => void {
  const key = keyOf(spec);
  const url = done.get(key);
  if (url) {
    ready(url);
    return () => undefined;
  }
  const entry = waiting.get(key) ?? { spec, ready: [] };
  entry.ready.push(ready);
  waiting.set(key, entry);
  if (!running) {
    running = true;
    setTimeout(next, 60);
  }
  return () => {
    entry.ready = entry.ready.filter((r) => r !== ready);
    if (entry.ready.length === 0 && waiting.get(key) === entry) waiting.delete(key);
  };
}

function next() {
  const first = waiting.entries().next().value;
  if (!first) {
    running = false;
    renderer?.dispose();
    renderer?.forceContextLoss();
    renderer = null;
    return;
  }
  const [key, { spec, ready }] = first;
  waiting.delete(key);
  try {
    const url = take(spec);
    done.set(key, url);
    for (const r of ready) r(url);
  } catch (e) {
    console.error('Thumbnail failed', key, e);
  }
  setTimeout(next, 30);
}

function take(spec: ThumbSpec): string {
  if (!renderer) {
    renderer = new THREE.WebGLRenderer({ antialias: true, alpha: true });
    renderer.setSize(W, H, false);
    renderer.toneMapping = THREE.ACESFilmicToneMapping;
  }
  const camera = new THREE.PerspectiveCamera(32, W / H, 0.1, 220);
  const shoot = (scene: THREE.Scene, exposure: number) => {
    renderer!.toneMappingExposure = exposure;
    renderer!.render(scene, camera);
    return renderer!.domElement.toDataURL('image/webp', 0.9);
  };

  if (spec.kind === 'location') {
    const show = new Show(false, false, { ...DEFAULT_LOOK, location: spec.id });
    show.update(0.016, 1, SILENCE);
    camera.fov = 42;
    camera.updateProjectionMatrix();
    camera.position.set(2.6, 4.4, 17);
    camera.lookAt(0, 3, -3);
    const url = shoot(show.scene, show.exposure);
    show.dispose();
    return url;
  }

  const scene = new THREE.Scene();
  scene.add(new THREE.HemisphereLight(0xfff2e2, 0x6a5a80, 2));
  const sun = new THREE.DirectionalLight(0xfff1de, 2.4);
  sun.position.set(3, 5, 5);
  scene.add(sun);
  if (spec.kind === 'dj') {
    const dj = buildDj(spec.id);
    dj.update(0.4, 0, 0, false);
    dj.group.rotation.y = 0.25;
    scene.add(dj.group);
    camera.position.set(0, 2.5, 5);
    camera.lookAt(0, 1.95, 0);
  } else if (spec.kind === 'deck') {
    const deck = buildDeck(spec.id);
    deck.group.rotation.y = 0.35;
    scene.add(deck.group);
    camera.position.set(0, 4.1, 4.4);
    camera.lookAt(0, 0.1, 0.1);
  } else {
    [0x2fd17a, 0xff4b5c, 0x3d8bff].forEach((color, i) => {
      const pad = new Pad(spec.id, color);
      pad.group.position.x = i - 1;
      pad.update(1, i === 1, 0);
      scene.add(pad.group);
    });
    camera.position.set(0, 3.2, 4);
    camera.lookAt(0, 0, 0);
  }
  const url = shoot(scene, 1);
  disposeTree(scene);
  return url;
}
