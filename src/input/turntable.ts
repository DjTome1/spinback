/** The turntable as a game input: decoded button events from the controller service. */
import { getController } from './controller';
import { TURNTABLE_BUTTONS, type InputEvent, type InputSource } from './inputSource';

export class TurntableInput implements InputSource {
  private off: (() => void) | null = null;

  start(listener: (e: InputEvent) => void) {
    const controller = getController();
    this.off?.();
    this.off = controller.subscribe((m) => {
      if (m.type !== 'buttonDown' && m.type !== 'buttonUp') return;
      const button = TURNTABLE_BUTTONS[m.button];
      if (button)
        listener({ button, down: m.type === 'buttonDown', time: controller.toPerf(m.tUs) });
    });
  }

  stop() {
    this.off?.();
    this.off = null;
  }
}
