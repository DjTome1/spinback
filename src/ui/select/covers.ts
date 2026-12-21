/**
 * Map covers (the `.osu` background image), read through the library (folder or inside the
 * `.osz`, never extracted), shrunk to a small JPEG and kept in an LRU of object URLs.
 */
import { invoke } from '../../native';
import { useEffect, useState } from 'preact/hooks';

const COVER_WIDTH = 480;
const CACHE_SIZE = 80;
const PARALLEL = 3;

const cache = new Map<string, Promise<string | null>>();
let running = 0;
const waiting: (() => void)[] = [];

async function slot<T>(fn: () => Promise<T>): Promise<T> {
  if (running >= PARALLEL) await new Promise<void>((r) => waiting.push(r));
  running++;
  try {
    return await fn();
  } finally {
    running--;
    waiting.shift()?.();
  }
}

const MIME: Record<string, string> = { png: 'image/png', jpg: 'image/jpeg', jpeg: 'image/jpeg' };

async function loadCover(id: string, name: string): Promise<string | null> {
  const bytes = await invoke<ArrayBuffer>('library_read_file', { id, name });
  const ext = name.split('.').pop()?.toLowerCase() ?? '';
  const blob = new Blob([bytes], { type: MIME[ext] ?? 'image/jpeg' });
  const bitmap = await createImageBitmap(blob, {
    resizeWidth: COVER_WIDTH,
    resizeQuality: 'medium',
  });
  const canvas = new OffscreenCanvas(bitmap.width, bitmap.height);
  canvas.getContext('2d')!.drawImage(bitmap, 0, 0);
  bitmap.close();
  const small = await canvas.convertToBlob({ type: 'image/jpeg', quality: 0.82 });
  return URL.createObjectURL(small);
}

async function loadSetCover(setId: number): Promise<string> {
  const bytes = await invoke<ArrayBuffer>('mirror_cover', { id: setId });
  return URL.createObjectURL(new Blob([bytes], { type: 'image/jpeg' }));
}

export function coverUrl(id: string, name: string | null): Promise<string | null> {
  return name ? cached(`${id}/${name}`, () => loadCover(id, name)) : Promise.resolve(null);
}

function cached(key: string, load: () => Promise<string | null>): Promise<string | null> {
  const hit = cache.get(key);
  if (hit) {
    cache.delete(key);
    cache.set(key, hit);
    return hit;
  }
  const p = slot(load).catch(() => null);
  cache.set(key, p);
  while (cache.size > CACHE_SIZE) {
    const oldest = cache.keys().next().value!;
    void cache.get(oldest)?.then((url) => url && URL.revokeObjectURL(url));
    cache.delete(oldest);
  }
  return p;
}

/** The cover of a difficulty, null while loading or without an image. */
export function useCover(id: string | null, name: string | null): string | null {
  const [url, setUrl] = useState<string | null>(null);
  useEffect(() => {
    setUrl(null);
    if (!id) return;
    let alive = true;
    void coverUrl(id, name).then((u) => alive && setUrl(u));
    return () => {
      alive = false;
    };
  }, [id, name]);
  return url;
}

/** The cover of a set of the osu! site as a local image: the only kind the headset can show. */
export function useSetCover(setId: number | null): string | null {
  const [url, setUrl] = useState<string | null>(null);
  useEffect(() => {
    setUrl(null);
    if (setId === null) return;
    let alive = true;
    void cached(`set/${setId}`, () => loadSetCover(setId)).then((u) => alive && setUrl(u));
    return () => {
      alive = false;
    };
  }, [setId]);
  return url;
}
