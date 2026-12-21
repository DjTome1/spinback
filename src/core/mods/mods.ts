/**
 * Mods (M20): what the mods folder looks like to the interface, as `src-tauri/src/mods.rs`
 * reports it, and how the stylesheets of the active mods become one text.
 */

export interface ModInfo {
  /** Empty when the manifest could not be read. */
  id: string;
  name: string;
  version: string;
  author: string;
  description: string;
  /** Name of the folder in the mods folder. */
  folder: string;
  /** Switched on in the settings. */
  enabled: boolean;
  /** Applied in this session: on, valid, and not in safe mode. */
  active: boolean;
  /** Why the mod cannot be loaded: a message key with its values (see `text.rs`). */
  error: string | null;
}

export interface ModStyle {
  id: string;
  css: string;
}

/** A 3D model of an active mod; `key` is the id the look and the cosmetics use. */
export interface ModModel {
  key: string;
  kind: 'deck' | 'venue' | string;
  name: string;
  /** Name of the mod that brings it. */
  modName: string;
  /** Absolute path of the model file (`.glb`, or `.pmx` for a character). */
  path: string;
  /** Absolute path of the mod folder. */
  root: string;
  /** How tall a character stands (scene units). */
  height: number | null;
  /** Where the record sits on a turntable (default: the built-in place). */
  platter: [number, number, number] | null;
  /** Where the video goes in a venue. */
  screen: { y: number; z: number; fill?: [number, number] } | null;
}

/** An HTML panel of an active mod (see `core/mods/panel.ts` for its messages). */
export interface ModPanel {
  key: string;
  name: string;
  modName: string;
  /** Absolute path of the page. */
  path: string;
}

export interface ModsStatus {
  safeMode: boolean;
  folder: string;
  mods: ModInfo[];
  /** Stylesheets of the active mods, in folder order. */
  styles: ModStyle[];
  /** 3D models of the active mods, in folder order. */
  models: ModModel[];
  /** HTML panels of the active mods, in folder order. */
  panels: ModPanel[];
}

/** The `<style>` element that holds the mods' CSS. */
export const MOD_STYLE_ID = 'spinback-mods';

/** One block per mod, in order: the id in a comment makes the text easy to read in devtools. */
export function modStyleText(styles: readonly ModStyle[]): string {
  return styles.map((s) => `/* mod: ${s.id} */\n${s.css}\n`).join('\n');
}
