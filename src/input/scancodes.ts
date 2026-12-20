/**
 * Scan codes (set 1, as Windows Raw Input gives them) → `KeyboardEvent.code`, so that the
 * keys of two keyboards told apart by Rust have the names used everywhere else.
 */
const ROWS: readonly (readonly [first: number, codes: string])[] = [
  [0x01, 'Escape Digit1 Digit2 Digit3 Digit4 Digit5 Digit6 Digit7 Digit8 Digit9 Digit0'],
  [0x0c, 'Minus Equal Backspace Tab'],
  [0x10, 'KeyQ KeyW KeyE KeyR KeyT KeyY KeyU KeyI KeyO KeyP BracketLeft BracketRight'],
  [0x1c, 'Enter ControlLeft'],
  [0x1e, 'KeyA KeyS KeyD KeyF KeyG KeyH KeyJ KeyK KeyL Semicolon Quote Backquote'],
  [0x2a, 'ShiftLeft Backslash'],
  [0x2c, 'KeyZ KeyX KeyC KeyV KeyB KeyN KeyM Comma Period Slash ShiftRight'],
  [0x37, 'NumpadMultiply AltLeft Space CapsLock'],
  [0x3b, 'F1 F2 F3 F4 F5 F6 F7 F8 F9 F10 NumLock ScrollLock'],
  [0x47, 'Numpad7 Numpad8 Numpad9 NumpadSubtract Numpad4 Numpad5 Numpad6 NumpadAdd'],
  [0x4f, 'Numpad1 Numpad2 Numpad3 Numpad0 NumpadDecimal'],
  [0x56, 'IntlBackslash F11 F12'],
];
/** With the E0 prefix. */
const EXTENDED: readonly (readonly [first: number, codes: string])[] = [
  [0x1c, 'NumpadEnter ControlRight'],
  [0x35, 'NumpadDivide'],
  [0x38, 'AltRight'],
  [0x47, 'Home ArrowUp PageUp'],
  [0x4b, 'ArrowLeft'],
  [0x4d, 'ArrowRight'],
  [0x4f, 'End ArrowDown PageDown Insert Delete'],
];

const table = (rows: typeof ROWS) =>
  new Map(
    rows.flatMap(([first, codes]) => codes.split(' ').map((c, i) => [first + i, c] as const)),
  );
const PLAIN = table(ROWS);
const WITH_E0 = table(EXTENDED);

export function codeOfScan(scan: number, extended: boolean): string | null {
  return (extended ? WITH_E0 : PLAIN).get(scan) ?? null;
}
