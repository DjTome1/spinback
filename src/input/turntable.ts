/** The turntable as a game input: decoded button events from the controller service. */
import { getController, type ControllerService } from './controller';
import { TURNTABLE_BUTTONS, type InputEvent, type InputSource } from './inputSource';

export class TurntableInput implements InputSource {
  private off: (() => void) | null = null;

  constructor(private readonly controller: ControllerService = getController()) {}

  start(listener: (e: InputEvent) => void) {
    const { controller } = this;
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
