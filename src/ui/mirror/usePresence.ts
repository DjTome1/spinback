import { useMemo } from 'preact/hooks';
import { getMapStats } from '../../library/mapStatsService';
import { useLibrary } from '../select/libraryStore';

/** `preparing`: in the library, but its notes are still being counted. */
export type Presence = 'absent' | 'preparing' | 'playable' | 'unplayable';

/** Whether the sets are in the library, and whether something in them can be played. */
export function usePresence(ids: readonly number[]): (id: number) => Presence {
  const lib = useLibrary();
  return useMemo(() => {
    const wanted = new Set(ids.map(String));
    const playable = new Set<string>();
    for (const d of lib.diffs) if (wanted.has(d.songId)) playable.add(d.songId);
    const stats = getMapStats();
    /** Sets in the library → all their difficulties counted. */
    const counted = new Map<string, boolean>();
    for (const it of lib.items) {
      if (!wanted.has(it.songId)) continue;
      counted.set(it.songId, (counted.get(it.songId) ?? true) && stats.get(it.id) !== undefined);
    }
    return (id) => {
      const songId = String(id);
      if (playable.has(songId)) return 'playable';
      if (!counted.has(songId)) return 'absent';
      return counted.get(songId) ? 'unplayable' : 'preparing';
    };
  }, [ids, lib.items, lib.diffs]);
}
