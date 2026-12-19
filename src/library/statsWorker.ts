/** Web Worker: map statistics (stars, chart sizes per profile) for a batch of difficulties. */
import { computeMapStats, type MapStatsEntry } from '../core/library/mapStats';
import { parseOsu } from '../core/osu/parser';

export interface StatsRequest {
  items: { id: string; text: string | null }[];
}

export interface StatsReply {
  /** Null = the difficulty could not be read or parsed (not playable). */
  results: { id: string; stats: MapStatsEntry | null }[];
}

self.onmessage = (e: MessageEvent<StatsRequest>) => {
  const results: StatsReply['results'] = e.data.items.map(({ id, text }) => {
    if (text === null) return { id, stats: null };
    try {
      return { id, stats: computeMapStats(parseOsu(text), id) };
    } catch {
      return { id, stats: null };
    }
  });
  self.postMessage({ results } satisfies StatsReply);
};
