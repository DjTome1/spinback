/**
 * Which key does what (`KeyboardEvent.code` → game button). One player has the lanes of the
 * settings and the fixed keys; a keyboard shared by two players is split in halves, with the
 * hands of the two kept apart: crossfader and scratch on W A S D or on the arrows, lanes on
 * the other hand.
 */
import type { GameButton } from './inputSource';

export type KeyLayout = ReadonlyMap<string, GameButton>;

/** The lanes chosen in the settings (several keys each) and everything else on fixed keys. */
export function fullLayout(laneKeys: readonly (readonly string[])[]): KeyLayout {
  const m = new Map<string, GameButton>();
  laneKeys.forEach((codes, lane) => {
    for (const c of codes) m.set(c, `lane${lane}` as GameButton);
  });
  m.set('ArrowUp', 'scratchUp');
  m.set('ArrowDown', 'scratchDown');
  m.set('ArrowLeft', 'faderLeft');
  m.set('ArrowRight', 'faderRight');
  m.set('Space', 'euphoria');
  m.set('KeyQ', 'knobLeft');
  m.set('KeyE', 'knobRight');
  return m;
}

export const LEFT_HALF: KeyLayout = new Map<string, GameButton>([
  ['KeyF', 'lane0'],
  ['KeyG', 'lane1'],
  ['KeyH', 'lane2'],
  ['KeyW', 'scratchUp'],
  ['KeyS', 'scratchDown'],
  ['KeyA', 'faderLeft'],
  ['KeyD', 'faderRight'],
  ['Space', 'euphoria'],
  ['KeyQ', 'knobLeft'],
  ['KeyE', 'knobRight'],
]);

export const RIGHT_HALF: KeyLayout = new Map<string, GameButton>([
  ['KeyK', 'lane0'],
  ['KeyL', 'lane1'],
  ['Semicolon', 'lane2'],
  ['ArrowUp', 'scratchUp'],
  ['ArrowDown', 'scratchDown'],
  ['ArrowLeft', 'faderLeft'],
  ['ArrowRight', 'faderRight'],
  ['Enter', 'euphoria'],
  ['KeyO', 'knobLeft'],
  ['KeyP', 'knobRight'],
]);

/** The keys of a button in a layout, in order. */
export const keysOf = (layout: KeyLayout, button: GameButton): string[] =>
  [...layout].filter(([, b]) => b === button).map(([code]) => code);

/** Several keys on one button: down with the first, up with the last (auto-repeat dropped). */
export class KeyHolder {
  private readonly codes = new Set<string>();
  private readonly count = new Map<GameButton, number>();

  constructor(private readonly layout: KeyLayout) {}

  buttonOf(code: string): GameButton | undefined {
    return this.layout.get(code);
  }

  /** The button that changed with this key, or null. */
  feed(code: string, down: boolean): GameButton | null {
    const button = this.layout.get(code);
    if (!button || down === this.codes.has(code)) return null;
    if (down) this.codes.add(code);
    else this.codes.delete(code);
    const before = this.count.get(button) ?? 0;
    this.count.set(button, before + (down ? 1 : -1));
    return before === (down ? 0 : 1) ? button : null;
  }

  /** Everything up (the releases would be lost): the buttons that were down. */
  clear(): GameButton[] {
    const held = [...this.count].filter(([, n]) => n > 0).map(([b]) => b);
    this.codes.clear();
    this.count.clear();
    return held;
  }
}
