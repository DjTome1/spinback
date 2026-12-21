/** The player's setlists: loaded once, saved after every change. */
import { useEffect, useState } from 'preact/hooks';
import { parseSetlists, serializeSetlists, type Setlist } from '../core/setlist/setlist';
import { invoke } from '../native';

let lists: readonly Setlist[] = [];
let loading: Promise<void> | null = null;
let saving: Promise<unknown> = Promise.resolve();
const listeners = new Set<() => void>();

const changed = () => {
  for (const fn of listeners) fn();
};

/** Fails when the file cannot be read, so that it is never written over. */
function loadSetlists(): Promise<void> {
  loading ??= invoke<string | null>('store_read', { name: 'setlists' })
    .then((text) => {
      lists = parseSetlists(text);
      changed();
    })
    .catch((e: unknown) => {
      loading = null;
      throw e;
    });
  return loading;
}

export async function updateSetlists(
  fn: (lists: readonly Setlist[]) => readonly Setlist[],
): Promise<void> {
  await loadSetlists();
  lists = fn(lists);
  changed();
  const contents = serializeSetlists(lists);
  // Writes in order: a slow write never overwrites a newer one.
  saving = saving.then(() =>
    invoke('store_write', { name: 'setlists', contents }).catch((e: unknown) =>
      console.error('setlists not saved', e),
    ),
  );
}

export const updateSetlist = (id: string, fn: (list: Setlist) => Setlist) =>
  updateSetlists((all) => all.map((l) => (l.id === id ? fn(l) : l)));

export function useSetlists(): readonly Setlist[] {
  const [, setTick] = useState(0);
  useEffect(() => {
    const fn = () => setTick((t) => t + 1);
    listeners.add(fn);
    loadSetlists().catch((e: unknown) => console.error('setlists not read', e));
    return () => {
      listeners.delete(fn);
    };
  }, []);
  return lists;
}
