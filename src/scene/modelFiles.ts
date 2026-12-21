/**
 * The 3D models of the mods (M21). Each `.glb` is loaded once, in the background, and a copy
 * is made for every scene that shows it. Scenes are built at once, so a model still loading is
 * missing until it arrives: then the revision changes and the scenes are built again.
 */
import * as THREE from 'three';
import { GLTFLoader } from 'three/examples/jsm/loaders/GLTFLoader.js';
import { convertFileSrc } from '@tauri-apps/api/core';
import type { ModModel } from '../core/mods/mods';
import { loadPmx, type PmxData } from './pmxCharacter';

export type ModelState = 'loading' | 'ready' | 'failed';

const loader = new GLTFLoader();
let models: ModModel[] = [];
/** Loaded scenes, by file path. */
const scenes = new Map<string, THREE.Group>();
/** Loaded characters, by file path. */
const characters = new Map<string, PmxData>();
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
  for (const m of next) if (!states.has(m.path)) load(m);
  changed();
}

function load(m: ModModel): void {
  const { path } = m;
  states.set(path, 'loading');
  const done = (ok: boolean, e?: unknown) => {
    if (!ok) console.error('model not loaded', path, e);
    states.set(path, ok ? 'ready' : 'failed');
    changed();
  };
  if (m.kind === 'character') {
    loadPmx(path, m.root, convertFileSrc).then(
      (data) => {
        characters.set(path, data);
        done(true);
      },
      (e: unknown) => done(false, e),
    );
    return;
  }
  loader.loadAsync(convertFileSrc(path)).then(
    (gltf) => {
      scenes.set(path, gltf.scene);
      done(true);
    },
    (e: unknown) => done(false, e),
  );
}

/** The model of a look key (`mod:<mod>:<entry>`), if its mod is active. */
export const modModelByKey = (key: string): ModModel | undefined =>
  models.find((m) => m.key === key);

export const modelState = (path: string): ModelState | undefined => states.get(path);

/** A character of a look key, once its model has loaded, with how tall it stands. */
export function characterOf(key: string): { data: PmxData; height: number } | null {
  const m = modModelByKey(key);
  if (!m) return null;
  const data = characters.get(m.path);
  return data ? { data, height: m.height ?? 2.9 } : null;
}

/** A copy of the loaded model, or null while it loads (or if it failed). */
export function cloneModel(path: string): THREE.Group | null {
  const src = scenes.get(path);
  if (!src) return null;
  const copy = src.clone(true);
  copy.traverse((o) => {
    if (!(o instanceof THREE.Mesh)) return;
    o.castShadow = o.receiveShadow = true;
    // Own materials: a copy may be tinted (a pad takes its lane colour) without the others.
    o.material = Array.isArray(o.material) ? o.material.map((m) => m.clone()) : o.material.clone();
  });
  return copy;
}

/** A copy of the model of a look key (a pad, a note, a deck or a venue), if it has loaded. */
export function cloneModelOf(key: string): THREE.Group | null {
  const m = modModelByKey(key);
  return m ? cloneModel(m.path) : null;
}

/** Counts every change of the models: scenes built with an older count are built again. */
export const modelRevision = (): number => revision;

export function subscribeModels(listener: () => void): () => void {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}
