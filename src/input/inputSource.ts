/**
 * Game input abstraction: keyboard and turntable.
 * Events carry a performance.now() timestamp, converted to song time by the game.
 */

/** scratchUp/Down: keyboard stand-in for a platter stroke (spec §4.3: ↑/↓). */
export type GameButton =
  | 'lane0'
  | 'lane1'
  | 'lane2'
  | 'pause'
  | 'scratchUp'
  | 'scratchDown'
  /** Keyboard crossfader: held = fader on that side, neither = centre. */
  | 'faderLeft'
  | 'faderRight'
  | 'euphoria'
  /** Keyboard knob (Q/E held): turns left/right. */
  | 'knobLeft'
  | 'knobRight';

export interface InputEvent {
  button: GameButton;
  down: boolean;
  /** performance.now() time of the physical event. */
  time: number;
}

export interface InputSource {
  start(listener: (e: InputEvent) => void): void;
  stop(): void;
}

export const laneOf = (b: GameButton): number | null =>
  b === 'lane0' ? 0 : b === 'lane1' ? 1 : b === 'lane2' ? 2 : null;

/** Turntable buttons used in game (the platter arrives with scratches in M5). */
export const TURNTABLE_BUTTONS: Readonly<Partial<Record<string, GameButton>>> = {
  green: 'lane0',
  red: 'lane1',
  blue: 'lane2',
  start: 'pause',
  euphoria: 'euphoria',
};

/**
 * Several sources as one: a button is down while any source holds it, so the game sees
 * only the first press and the last release (keyboard and turntable can be mixed).
 */
export function mergeInputs(sources: readonly InputSource[]): InputSource {
  const down = new Map<GameButton, number>();
  return {
    start(listener) {
      down.clear();
      for (const s of sources)
        s.start((e) => {
          const before = down.get(e.button) ?? 0;
          const after = Math.max(0, before + (e.down ? 1 : -1));
          down.set(e.button, after);
          if ((e.down && before === 0) || (!e.down && before > 0 && after === 0)) listener(e);
        });
    },
    stop() {
      for (const s of sources) s.stop();
      down.clear();
    },
  };
}
