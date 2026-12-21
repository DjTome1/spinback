/** What moves the show in the menus: the music that is playing and the player's hands. */
import { getAudioEngine } from '../audio/engine';
import { normalizeCalibration } from '../core/controller/calibration';
import { getController } from '../input/controller';
import type { ShowHands, ShowLevels } from './show';

/** The real crossfader, as the player sees it (mirrored for left-handed players). */
function playerFader(): number | null {
  const c = getController();
  if (c.state.status !== 'connected' || c.fader === null) return null;
  const { lefty } = normalizeCalibration(c.state.profile?.calibration);
  return lefty ? 1 - c.fader : c.fader;
}

export function menuHands(): ShowHands {
  const { pressed } = getController();
  return {
    fader: playerFader(),
    buttons: [pressed.has('green'), pressed.has('red'), pressed.has('blue')],
  };
}

export class MenuLevels {
  private readonly freq = new Uint8Array(
    new ArrayBuffer(getAudioEngine().analyser.frequencyBinCount),
  );
  private readonly level = { bass: 0, mid: 0, high: 0 };

  /** Levels after `dt` seconds; `time` moves the idle breath. */
  read(dt: number, time: number): ShowLevels {
    const engine = getAudioEngine();
    engine.analyser.getByteFrequencyData(this.freq);
    const band = (a: number, b: number) => {
      let sum = 0;
      for (let i = a; i < b; i++) sum += this.freq[i]!;
      return sum / ((b - a) * 255);
    };
    const k = Math.min(1, dt * 12);
    this.level.bass += (band(1, 6) - this.level.bass) * k;
    this.level.mid += (band(8, 40) - this.level.mid) * k;
    this.level.high += (band(60, 140) - this.level.high) * k;
    // A slow breath when nothing is playing, so the scene never freezes.
    const idle = 0.12 * (0.5 + 0.5 * Math.sin(time * 2.1));
    const { bass, mid, high } = this.level;
    return {
      bass: Math.max(bass, idle),
      mid,
      high,
      spectrum: bass + mid > 0.01 ? this.freq : null,
      low: engine.lowLevel(),
    };
  }
}
