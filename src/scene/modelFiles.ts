/**
 * The 3D models of the mods (M21). Each `.glb` is loaded once, in the background, and a copy
 * is made for every scene that shows it. Scenes are built at once, so a model still loading is
 * missing until it arrives: then the revision changes and the scenes are built again.
 */
import * as THREE from 'three';
import { GLTFLoader } from 'three/examples/jsm/loaders/GLTFLoader.js';
import { convertFileSrc } from '@tauri-apps/api/core';
import type { ModModel } from '../core/mods/mods';

export type ModelState = 'loading' | 'ready' | 'failed';

const loader = new GLTFLoader();
let models: ModModel[] = [];
/** Loaded scenes, by file path. */
const scenes = new Map<string, THREE.Group>();
const states = new Map<string, ModelState>();
let revision = 0;
const listeners = new Set<() => void>();

function changed(): void {
  revision++;
  listeners.forEach((l) => l());
}

/** The models of the active mods: starts loading the ones not loaded yet. */
export function setModModels(next: readonly ModModel[]): void {
  models = [...next];
  for (const m of next) if (!states.has(m.path)) load(m.path);
  changed();
}

function load(path: string): void {
  states.set(path, 'loading');
  loader.loadAsync(convertFileSrc(path)).then(
    (gltf) => {
      scenes.set(path, gltf.scene);
      states.set(path, 'ready');
      changed();
    },
    (e: unknown) => {
      console.error('model not loaded', path, e);
      states.set(path, 'failed');
      changed();
    },
  );
}

/** The model of a look key (`mod:<mod>:<entry>`), if its mod is active. */
export const modModelByKey = (key: string): ModModel | undefined =>
  models.find((m) => m.key === key);

export const modelState = (path: string): ModelState | undefined => states.get(path);

/** A copy of the loaded model, or null while it loads (or if it failed). */
export function cloneModel(path: string): THREE.Group | null {
  const src = scenes.get(path);
  if (!src) return null;
  const copy = src.clone(true);
  copy.traverse((o) => {
    if (o instanceof THREE.Mesh) o.castShadow = o.receiveShadow = true;
  });
  return copy;
}

/** Counts every change of the models: scenes built with an older count are built again. */
export const modelRevision = (): number => revision;

export function subscribeModels(listener: () => void): () => void {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}
