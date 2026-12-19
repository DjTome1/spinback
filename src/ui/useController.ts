import { useEffect, useState } from 'preact/hooks';
import { getController, type ControllerState } from '../input/controller';

/** The controller service state, re-rendering the caller when it changes. */
export function useController(): ControllerState {
  const controller = getController();
  const [state, setState] = useState(controller.state);
  useEffect(() => {
    setState(controller.state);
    return controller.onStateChange(() => setState(controller.state));
  }, [controller]);
  return state;
}
