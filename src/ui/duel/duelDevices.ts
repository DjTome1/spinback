/**
 * The devices of a game for two, made from the settings: the same ones are tried in the lobby
 * and then used in the game. The second turntable and the reading of two keyboards are on only
 * while a screen that needs them is open.
 */
import { tr } from '../../core/i18n';
import { useEffect, useState } from 'preact/hooks';
import type { DuelDevices, DuelSettings } from '../../core/game/duel';
import type { GameSettings } from '../../core/game/settings';
import type { PlayerDevice } from '../../game/playerSide';
import { getController, type ControllerStatus } from '../../input/controller';
import { KeyboardInput } from '../../input/keyboard';
import { fullLayout, LEFT_HALF, RIGHT_HALF, type KeyLayout } from '../../input/keyLayouts';
import { getRawKeyboards, RawKeyboardInput } from '../../input/rawKeyboards';
import { TurntableInput } from '../../input/turntable';

type Slot = { turntable: 0 | 1 } | { keys: 'all' | 'left' | 'right' } | { keyboard: 0 | 1 };

const SLOTS: Record<DuelDevices, readonly [Slot, Slot]> = {
  turntables: [{ turntable: 0 }, { turntable: 1 }],
  mixed: [{ turntable: 0 }, { keys: 'all' }],
  split: [{ keys: 'left' }, { keys: 'right' }],
  keyboards: [{ keyboard: 0 }, { keyboard: 1 }],
};

/** What the left and the right player have. */
export function slotsOf(duel: DuelSettings): [Slot, Slot] {
  const [a, b] = SLOTS[duel.devices];
  return duel.swapped ? [b, a] : [a, b];
}

/** Keys of a player, or null with a turntable. */
export function layoutOf(slot: Slot, settings: GameSettings): KeyLayout | null {
  if ('turntable' in slot) return null;
  if ('keys' in slot && slot.keys !== 'all') return slot.keys === 'left' ? LEFT_HALF : RIGHT_HALF;
  return fullLayout(settings.keys);
}

/** `capture` = the keys are only for the game (see `KeyboardInput`). */
export function makeDevice(
  slot: Slot,
  settings: GameSettings,
  capture: () => boolean,
): PlayerDevice {
  if ('turntable' in slot) {
    const controller = getController(slot.turntable);
    return { input: new TurntableInput(controller), controller };
  }
  const layout = layoutOf(slot, settings)!;
  const input =
    'keyboard' in slot
      ? new RawKeyboardInput(slot.keyboard, layout)
      : new KeyboardInput({ layout, pause: false, capture });
  return { input, controller: null };
}

/** Turns on what the devices need, while the caller is on screen. */
export function useDuelHardware(devices: DuelDevices | null): void {
  useEffect(() => {
    if (devices === 'turntables') return getController(1).acquire();
    if (devices === 'keyboards') return getRawKeyboards().acquire();
    return undefined;
  }, [devices]);
}

export interface SlotState {
  name: string;
  ready: boolean;
  /** Why it is not ready, or what it is doing. */
  text: string;
}

const TURNTABLE_TEXT: Record<ControllerStatus, string> = {
  starting: tr('duel.lookingForTheTurntable'),
  noProfile: tr('menu.turntableToBeMapped'),
  searching: tr('duel.turntableNotConnected'),
  connected: tr('duel.connected'),
  manual: tr('menu.turntableInTheInspector'),
};

function stateOf(slot: Slot): SlotState {
  if ('turntable' in slot) {
    const { status } = getController(slot.turntable).state;
    return {
      name: slot.turntable === 0 ? tr('duel.turntable') : tr('duel.secondTurntable'),
      ready: status === 'connected',
      text: TURNTABLE_TEXT[status],
    };
  }
  if ('keyboard' in slot) {
    const raw = getRawKeyboards();
    const ready = raw.assigned[slot.keyboard] !== null;
    const turn = slot.keyboard === 0 || raw.assigned[0] !== null;
    return {
      name: slot.keyboard === 0 ? tr('duel.firstKeyboard') : tr('duel.secondKeyboard'),
      ready,
      text:
        raw.error ??
        (ready
          ? tr('duel.recognised')
          : turn
            ? tr('duel.pressAKeyOnYourKeyboard')
            : tr('duel.waitForTheOtherKeyboard')),
    };
  }
  const name =
    slot.keys === 'left'
      ? tr('duel.leftHalf')
      : slot.keys === 'right'
        ? tr('duel.rightHalf')
        : tr('duel.keyboard');
  return { name, ready: true, text: tr('duel.ready') };
}

/** Name and state of the two devices, followed as they connect. */
export function useSlotStates(slots: readonly [Slot, Slot]): [SlotState, SlotState] {
  const [, setTick] = useState(0);
  useEffect(() => {
    const changed = () => setTick((t) => t + 1);
    const off = [
      getController(0).onStateChange(changed),
      getController(1).onStateChange(changed),
      getRawKeyboards().onChange(changed),
    ];
    return () => off.forEach((f) => f());
  }, []);
  return [stateOf(slots[0]), stateOf(slots[1])];
}
