import { useEffect } from 'preact/hooks';
import { getAudioEngine } from '../../audio/engine';

/** Sets `--beat` (0..1, bass level) on the element every frame while active, for CSS effects. */
export function useBeatPulse(ref: { current: HTMLElement | null }, active: boolean) {
  useEffect(() => {
    if (!active) return;
    const analyser = getAudioEngine().analyser;
    const data = new Uint8Array(new ArrayBuffer(analyser.frequencyBinCount));
    let level = 0;
    let raf = 0;
    const tick = () => {
      analyser.getByteFrequencyData(data);
      let sum = 0;
      for (let i = 1; i < 6; i++) sum += data[i]!;
      const v = sum / (5 * 255);
      level = v > level ? v : level * 0.9;
      ref.current?.style.setProperty('--beat', level.toFixed(3));
      raf = requestAnimationFrame(tick);
    };
    raf = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(raf);
  }, [ref, active]);
}
