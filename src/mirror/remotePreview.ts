/**
 * The short previews of osu!'s site for sets not in the library yet, one at a time. Streamed by
 * an `<audio>` element: they never pass through the game's audio.
 */
import { useEffect, useState } from 'preact/hooks';
import { getPreview } from '../audio/preview';
import { previewOf } from '../core/mirror/search';

let audio: HTMLAudioElement | null = null;
let current: number | null = null;
const listeners = new Set<() => void>();

function setCurrent(id: number | null) {
  current = id;
  for (const fn of listeners) fn();
}

export function stopRemotePreview() {
  audio?.pause();
  audio = null;
  if (current !== null) setCurrent(null);
}

export function toggleRemotePreview(id: number, volume: number) {
  if (current === id) return stopRemotePreview();
  stopRemotePreview();
  getPreview().stop(0.2); // the music of the menu
  const el = new Audio(previewOf(id));
  audio = el;
  el.volume = Math.max(0, Math.min(1, volume));
  const over = () => {
    if (audio === el) stopRemotePreview();
  };
  el.onended = over;
  el.onerror = over;
  setCurrent(id);
  el.play().catch(over);
}

/** The set being previewed; leaving the screen stops it. */
export function useRemotePreview(): number | null {
  const [, setTick] = useState(0);
  useEffect(() => {
    const fn = () => setTick((t) => t + 1);
    listeners.add(fn);
    return () => {
      listeners.delete(fn);
      stopRemotePreview();
    };
  }, []);
  return current;
}
