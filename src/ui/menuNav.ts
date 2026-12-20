/**
 * Menu navigation with the turntable (spec §11.4): cross = arrows, green = confirm,
 * red = back, select = home, blue / euphoria = screen-specific keys (`NAV_BLUE`,
 * `NAV_EUPHORIA`), and spinning the platter scrolls lists whose screen root is marked
 * `data-nav-platter` (forward = down). Turntable buttons become synthetic key events sent to
 * the focused element (or to the active screen), so screens handle them like the keyboard;
 * arrows nobody handles move the focus between the screen's controls (left and right change the
 * value of a focused slider).
 * The active screen is the last visible element marked `data-nav-root` (overlays come last).
 */
import { useEffect, useLayoutEffect, useRef } from 'preact/hooks';
import type { ButtonId } from '../core/controller/profile';
import { getController } from '../input/controller';

const NAV_KEYS: Partial<Record<ButtonId, string>> = {
  up: 'ArrowUp',
  down: 'ArrowDown',
  left: 'ArrowLeft',
  right: 'ArrowRight',
  green: 'Enter',
  red: 'Escape',
  blue: 'NavBlue',
  euphoria: 'NavEuphoria',
};
/** Synthetic keys of the blue and Euphoria buttons (screens also accept P and Space). */
export const NAV_BLUE = 'NavBlue';
export const NAV_EUPHORIA = 'NavEuphoria';
/** Platter travel (sum of velocities, -1..1 per report) for one list step. */
const PLATTER_STEP = 1.2;
const PLATTER_DEADZONE = 0.05;
let platterAcc = 0;

const FOCUSABLE =
  'button:not([disabled]), input:not([disabled]), select:not([disabled]), [tabindex]:not([tabindex="-1"])';

let suspended = 0;

const visible = (el: Element) => el.getClientRects().length > 0;

function navRoot(): HTMLElement {
  const roots = [...document.querySelectorAll<HTMLElement>('[data-nav-root]')].filter(visible);
  return roots[roots.length - 1] ?? document.body;
}

function isClickable(el: HTMLElement): boolean {
  if (el instanceof HTMLButtonElement) return true;
  return el instanceof HTMLInputElement && (el.type === 'checkbox' || el.type === 'radio');
}

const isSlider = (el: HTMLElement): el is HTMLInputElement =>
  el instanceof HTMLInputElement && el.type === 'range';

function moveFocus(root: HTMLElement, from: HTMLElement, dir: 1 | -1) {
  const items = [...root.querySelectorAll<HTMLElement>(FOCUSABLE)].filter(visible);
  if (items.length === 0) return;
  const i = items.indexOf(from);
  const next =
    i < 0 ? (dir > 0 ? 0 : items.length - 1) : Math.max(0, Math.min(items.length - 1, i + dir));
  items[next]!.focus();
}

/** Focus rings are shown while the turntable is used, hidden again at the first mouse click. */
function markNavActive() {
  const html = document.documentElement;
  if (html.classList.contains('nav-active')) return;
  html.classList.add('nav-active');
  window.addEventListener('mousedown', () => html.classList.remove('nav-active'), { once: true });
}

function press(key: string) {
  markNavActive();
  const root = navRoot();
  const active = document.activeElement as HTMLElement | null;
  const target = active && active !== document.body && root.contains(active) ? active : root;
  const init = { key, code: key, bubbles: true, cancelable: true };
  const unhandled = target.dispatchEvent(new KeyboardEvent('keydown', init));
  target.dispatchEvent(new KeyboardEvent('keyup', init));
  if (!unhandled) return;
  if (key === 'Enter') {
    if (target !== root && isClickable(target)) target.click();
  } else if (isSlider(target) && (key === 'ArrowLeft' || key === 'ArrowRight')) {
    // Synthetic keys do not move a slider by themselves.
    if (key === 'ArrowRight') target.stepUp();
    else target.stepDown();
    for (const type of ['input', 'change'])
      target.dispatchEvent(new Event(type, { bubbles: true }));
  } else if (key.startsWith('Arrow'))
    moveFocus(root, target, key === 'ArrowUp' || key === 'ArrowLeft' ? -1 : 1);
}

/** Starts turntable navigation; returns the stop function. */
export function startMenuNav(onSelect: () => void): () => void {
  return getController().subscribe((m) => {
    if (suspended > 0 || !document.hasFocus()) return;
    if (m.type === 'platter') {
      if (Math.abs(m.value) < PLATTER_DEADZONE || !navRoot().hasAttribute('data-nav-platter')) {
        platterAcc = 0;
        return;
      }
      if (Math.sign(m.value) !== Math.sign(platterAcc)) platterAcc = 0;
      platterAcc += m.value;
      // The root may name its own keys: data-nav-platter="<forward> <back>".
      const [fwd, back] = (navRoot().dataset.navPlatter || 'ArrowDown ArrowUp').split(' ');
      while (Math.abs(platterAcc) >= PLATTER_STEP) {
        press(platterAcc > 0 ? fwd! : back!);
        platterAcc -= Math.sign(platterAcc) * PLATTER_STEP;
      }
      return;
    }
    if (m.type !== 'buttonDown') return;
    if (m.button === 'select') {
      onSelect();
      return;
    }
    const key = NAV_KEYS[m.button];
    if (key) press(key);
  });
}

/**
 * While `active`, turntable buttons are left to the game (or a calibration test). A layout effect:
 * it must hold from the very press that resumes a game, not from the next frame.
 */
export function useSuspendMenuNav(active: boolean): void {
  useLayoutEffect(() => {
    if (!active) return;
    suspended++;
    return () => {
      suspended--;
    };
  }, [active]);
}

/** Ref for the control that gets the focus when it appears (menus reachable by turntable). */
export function useAutoFocus<T extends HTMLElement>() {
  const ref = useRef<T>(null);
  useEffect(() => ref.current?.focus(), []);
  return ref;
}
