/** Names of the keys shown to the player, from their `KeyboardEvent.code`. */
import { tr } from '../core/i18n';

const NAMES: Record<string, string> = {
  ArrowUp: '↑',
  ArrowDown: '↓',
  ArrowLeft: '←',
  ArrowRight: '→',
  Space: tr('settings.spaceBar'),
  Enter: tr('settings.enterKey'),
  // Only until the real layout is known.
  Semicolon: ';',
};

/** What the keys write on the keyboard in use ("ò" instead of ";" on an Italian one). */
let layout: ReadonlyMap<string, string> | null = null;
type KeyboardApi = { getLayoutMap?: () => Promise<ReadonlyMap<string, string>> };
void (globalThis.navigator as (Navigator & { keyboard?: KeyboardApi }) | undefined)?.keyboard
  ?.getLayoutMap?.()
  .then((m) => (layout = m))
  .catch(() => undefined);

/** "KeyS" → "S", "Digit1" → "1", "Semicolon" → "Ò" on an Italian keyboard. */
export function keyLabel(code: string): string {
  if (code.startsWith('Key')) return code.slice(3);
  if (code.startsWith('Digit')) return code.slice(5);
  if (code.startsWith('Numpad')) return `Num ${code.slice(6)}`;
  return layout?.get(code)?.toUpperCase() ?? NAMES[code] ?? code;
}
