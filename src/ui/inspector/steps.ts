import { tr } from '../../core/i18n';
import type { StepId } from '../../core/controller/wizard';

export interface StepText {
  title: string;
  instruction: string;
  durationMs: number;
}

const HOLD_MS = 2500;
const MOVE_MS = 3000;

const button = (name: string): StepText => ({
  title: tr('inspector.button', { name }),
  instruction: tr('inspector.holdOnlyTheButtonForThe', { name }),
  durationMs: HOLD_MS,
});

const dpad = (dir: string): StepText => ({
  title: tr('inspector.dPad', { dir }),
  instruction: tr('inspector.holdTheDPadForThe', { dir: dir.toUpperCase() }),
  durationMs: HOLD_MS,
});

export const STEP_TEXT: Record<StepId, StepText> = {
  baseline: {
    title: tr('inspector.rest'),
    instruction: tr('inspector.doNotTouchAnythingPlatterStill'),
    durationMs: 2500,
  },
  green: button(tr('inspector.green2')),
  red: button(tr('inspector.red2')),
  blue: button(tr('inspector.blue2')),
  euphoria: button('EUPHORIA'),
  start: button('START'),
  select: button('SELECT'),
  ps: { ...button(tr('inspector.psTheRoundOneInThe')), title: tr('inspector.psButtonOptional') },
  up: dpad(tr('inspector.up')),
  down: dpad(tr('inspector.down')),
  left: dpad(tr('inspector.left')),
  right: dpad(tr('inspector.right')),
  platterFwd: {
    title: tr('inspector.platterForward'),
    instruction: tr('inspector.spinThePlatterForwardClockwise3'),
    durationMs: MOVE_MS,
  },
  platterBwd: {
    title: tr('inspector.platterBackward'),
    instruction: tr('inspector.spinThePlatterBackward3'),
    durationMs: MOVE_MS,
  },
  faderL: {
    title: tr('inspector.crossfaderAllTheWayLeft'),
    instruction: tr('inspector.moveTheCrossfaderAllTheWay'),
    durationMs: 2000,
  },
  faderC: {
    title: tr('inspector.crossfaderCentre2'),
    instruction: tr('inspector.moveTheCrossfaderToTheCentre'),
    durationMs: 2000,
  },
  faderR: {
    title: tr('inspector.crossfaderAllTheWayRight'),
    instruction: tr('inspector.moveTheCrossfaderAllTheWay2'),
    durationMs: 2000,
  },
  knobSweep: {
    title: tr('inspector.effectsKnob'),
    instruction: tr('inspector.turnTheEffectsKnobSlowly2'),
    durationMs: 8000,
  },
};

export const PREPARE_MS = 1500;
