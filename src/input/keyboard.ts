/** Keyboard as a game input: several keys may map to one lane (counted, not toggled). */
import type { InputEvent, InputSource } from './inputSource';
import { fullLayout, KeyHolder, type KeyLayout } from './keyLayouts';

/** Esc pauses; synthetic ones come from the red button of the turntable (menu navigation). */
const PAUSE: KeyLayout = new Map([['Escape', 'pause']]);

export interface KeyboardOptions {
  /** Keys → buttons. */
  layout: KeyLayout;
  /** Esc pauses (default). Off for the players of a game for two: the game listens once. */
  pause?: boolean;
  /** False = the keys keep their usual effect on the page (menus open, lobby). */
  capture?: () => boolean;
}

export class KeyboardInput implements InputSource {
  private listener: ((e: InputEvent) => void) | null = null;
  private readonly keys: KeyHolder;
  private readonly capture: () => boolean;

  /** `laneKeys` = the whole keyboard for one player, with the lanes of the settings. */
  constructor(keys: readonly (readonly string[])[] | KeyboardOptions) {
    const o: KeyboardOptions = 'layout' in keys ? keys : { layout: fullLayout(keys) };
    this.keys = new KeyHolder(o.pause === false ? o.layout : new Map([...o.layout, ...PAUSE]));
    this.capture = o.capture ?? (() => true);
  }

  private readonly onKey = (e: KeyboardEvent) => {
    const button = this.keys.buttonOf(e.code);
    // Synthetic keys come from turntable menu navigation: only Esc (red = back) applies.
    if (!button || (!e.isTrusted && button !== 'pause')) return;
    if (button === 'pause' || this.capture()) e.preventDefault();
    const down = e.type === 'keydown';
    const changed = this.keys.feed(e.code, down);
    if (changed) this.listener?.({ button: changed, down, time: e.timeStamp });
  };

  /** Window lost focus: release everything (keyups would be lost). */
  private readonly onBlur = () => {
    const time = performance.now();
    for (const button of this.keys.clear()) this.listener?.({ button, down: false, time });
  };

  start(listener: (e: InputEvent) => void) {
    this.listener = listener;
    window.addEventListener('keydown', this.onKey);
    window.addEventListener('keyup', this.onKey);
    window.addEventListener('blur', this.onBlur);
  }

  stop() {
    this.listener = null;
    this.keys.clear();
    window.removeEventListener('keydown', this.onKey);
    window.removeEventListener('keyup', this.onKey);
    window.removeEventListener('blur', this.onBlur);
  }
}
