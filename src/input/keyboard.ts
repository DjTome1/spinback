/** Keyboard as a game input: several keys may map to one lane (counted, not toggled). */
import type { GameButton, InputEvent, InputSource } from './inputSource';

export class KeyboardInput implements InputSource {
  private listener: ((e: InputEvent) => void) | null = null;
  private readonly codeToButton = new Map<string, GameButton>();
  private readonly downCodes = new Set<string>();
  private readonly downCount = new Map<GameButton, number>();

  constructor(laneKeys: readonly (readonly string[])[]) {
    laneKeys.forEach((codes, lane) => {
      for (const c of codes) this.codeToButton.set(c, `lane${lane}` as GameButton);
    });
    this.codeToButton.set('Escape', 'pause');
    this.codeToButton.set('ArrowUp', 'scratchUp');
    this.codeToButton.set('ArrowDown', 'scratchDown');
    this.codeToButton.set('ArrowLeft', 'faderLeft');
    this.codeToButton.set('ArrowRight', 'faderRight');
    this.codeToButton.set('Space', 'euphoria');
    this.codeToButton.set('KeyQ', 'knobLeft');
    this.codeToButton.set('KeyE', 'knobRight');
  }

  private readonly onKey = (e: KeyboardEvent) => {
    const button = this.codeToButton.get(e.code);
    // Synthetic keys come from turntable menu navigation: only Esc (red = back) applies.
    if (!button || (!e.isTrusted && button !== 'pause')) return;
    e.preventDefault();
    const down = e.type === 'keydown';
    if (down === this.downCodes.has(e.code)) return; // auto-repeat or stray keyup
    if (down) this.downCodes.add(e.code);
    else this.downCodes.delete(e.code);
    const before = this.downCount.get(button) ?? 0;
    const after = before + (down ? 1 : -1);
    this.downCount.set(button, after);
    // Only the first key down / last key up of a lane counts.
    if ((down && before === 0) || (!down && after === 0))
      this.listener?.({ button, down, time: e.timeStamp });
  };

  /** Window lost focus: release everything (keyups would be lost). */
  private readonly onBlur = () => {
    const t = performance.now();
    for (const [button, n] of this.downCount)
      if (n > 0) this.listener?.({ button, down: false, time: t });
    this.downCodes.clear();
    this.downCount.clear();
  };

  start(listener: (e: InputEvent) => void) {
    this.listener = listener;
    window.addEventListener('keydown', this.onKey);
    window.addEventListener('keyup', this.onKey);
    window.addEventListener('blur', this.onBlur);
  }

  stop() {
    this.listener = null;
    window.removeEventListener('keydown', this.onKey);
    window.removeEventListener('keyup', this.onKey);
    window.removeEventListener('blur', this.onBlur);
  }
}
