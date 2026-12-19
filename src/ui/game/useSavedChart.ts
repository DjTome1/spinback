import { useEffect, useState } from 'preact/hooks';
import type { SpinbackChart } from '../../core/chart/types';
import type { Profile } from '../../core/convert/params';
import { readSavedChart } from './chartStore';

/** The chart saved by the editor for this difficulty and profile, if any. */
export function useSavedChart(
  songId: string | null,
  diffId: string | null,
  profile: Profile | null,
  active = true,
) {
  const [chart, setChart] = useState<SpinbackChart | null>(null);
  const [version, setVersion] = useState(0);
  useEffect(() => {
    setChart(null);
    if (!active || !songId || !diffId || !profile) return;
    let cancelled = false;
    readSavedChart(songId, diffId, profile)
      .then((c) => !cancelled && setChart(c))
      .catch(() => !cancelled && setChart(null));
    return () => {
      cancelled = true;
    };
  }, [songId, diffId, profile, active, version]);
  return { chart, reload: () => setVersion((v) => v + 1) };
}
