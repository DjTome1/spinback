/**
 * The mods of the session: reads their state from the Rust side, applies the stylesheets of the
 * active ones (a `<style>` at the end of the page, so they win over the app's own), and tells
 * the screens when something changed.
 */
import { invoke } from '../native';
import { MOD_STYLE_ID, modStyleText, type ModsStatus } from '../core/mods/mods';
import { setModCosmetics } from '../core/progress/cosmetics';
import { setModModels, subscribeModels } from '../scene/modelFiles';
import { useEffect, useState } from 'preact/hooks';

let current: ModsStatus | null = null;
let failure: string | null = null;
/** The panel open now (its key), if any. */
let opened: string | null = null;
const listeners = new Set<() => void>();

const emit = () => listeners.forEach((l) => l());
// Models finishing to load change what the screens show too.
subscribeModels(emit);

function apply(status: ModsStatus): void {
  current = status;
  failure = null;
  let el = document.getElementById(MOD_STYLE_ID) as HTMLStyleElement | null;
  if (!el) {
    el = document.createElement('style');
    el.id = MOD_STYLE_ID;
  }
  // Appended again on every change: it stays last, after the app's stylesheets.
  el.textContent = modStyleText(status.styles);
  document.head.appendChild(el);
  setModCosmetics(status.models);
  setModModels(status.models);
  // A panel whose mod was switched off closes with it.
  if (opened && !status.panels.some((p) => p.key === opened)) opened = null;
  emit();
}

/** Opens a panel of an active mod, full screen. */
export function openPanel(key: string): void {
  opened = key;
  emit();
}

export function closePanel(): void {
  if (opened === null) return;
  opened = null;
  emit();
}

export const openedPanelKey = (): string | null => opened;

/** Rereads the mods folder and applies it (also after a change made by hand in the folder). */
export async function refreshMods(): Promise<void> {
  try {
    apply(await invoke<ModsStatus>('mods_status'));
  } catch (e) {
    failure = String(e);
    emit();
  }
}

/** Switches one mod on or off; the change is applied at once. */
export async function setModEnabled(id: string, enabled: boolean): Promise<void> {
  apply(await invoke<ModsStatus>('mods_set_enabled', { id, enabled }));
}

export const openModsFolder = (): Promise<void> => invoke<void>('mods_open_folder');

/** The state of the mods, and the last error of reading them (null when all is well). */
export function useMods(): { status: ModsStatus | null; error: string | null } {
  const [, tick] = useState(0);
  useEffect(() => {
    const listener = () => tick((n) => n + 1);
    listeners.add(listener);
    return () => {
      listeners.delete(listener);
    };
  }, []);
  return { status: current, error: failure };
}
