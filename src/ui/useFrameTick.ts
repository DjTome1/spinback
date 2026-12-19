import { useEffect, useState } from 'preact/hooks';

/** Re-renders the caller at most every `intervalMs` (on animation frames) while `active`. */
export function useFrameTick(active = true, intervalMs = 33): number {
  const [tick, setTick] = useState(0);
  useEffect(() => {
    if (!active) return;
    let id = 0;
    let last = 0;
    const loop = (t: number) => {
      if (t - last >= intervalMs) {
        last = t;
        setTick((x) => x + 1);
      }
      id = requestAnimationFrame(loop);
    };
    id = requestAnimationFrame(loop);
    return () => cancelAnimationFrame(id);
  }, [active, intervalMs]);
  return tick;
}
