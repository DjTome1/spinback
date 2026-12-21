/**
 * Menu navigation with the turntable (spec §11.4). Cross = moves the focus to the control in that
 * direction (held = repeats), green = confirm, red = back, select = main menu. Blue goes to the
 * next tab, unless the screen uses it (`NAV_BLUE`); Euphoria and Start are for the screens
 * (`NAV_EUPHORIA`, `NAV_START`). The platter moves up and down on the screens marked
 * `data-nav-platter`.
 *
 * The buttons become synthetic key events sent to the focused element (or to the active screen),
 * so screens handle them like the keyboard; what nobody handles is done here: left and right on a
 * slider change it, green on a text or on a select opens `nav/NavOverlay`, and where there is
 * nothing to focus the page scrolls.
 *
 * Attributes: `data-nav-root` = a screen (the active one is the last visible, overlays come
 * last), `data-nav-tabs` = its tabs, `data-nav-first` = the control to start from,
 * `data-nav-skip` = controls inside are not for the cross.
 */
import { useEffect, useLayoutEffect, useRef } from 'preact/hooks';
import type { ButtonId } from '../core/controller/profile';
import { nearestBox, nextBox, type Box, type Direction } from '../core/nav/spatial';
import { getController } from '../input/controller';
import { closeField, openField, toOverlay } from './nav/overlay';

const NAV_KEYS: Partial<Record<ButtonId, string>> = {
  up: 'ArrowUp',
  down: 'ArrowDown',
  left: 'ArrowLeft',
  right: 'ArrowRight',
  green: 'Enter',
  red: 'Escape',
  blue: 'NavBlue',
  euphoria: 'NavEuphoria',
  start: 'NavStart',
};
/** Synthetic keys of the other buttons (screens also accept P and Space for the first two). */
export const NAV_BLUE = 'NavBlue';
export const NAV_EUPHORIA = 'NavEuphoria';
export const NAV_START = 'NavStart';
export const NAV_SELECT = 'NavSelect';
/** Platter travel (sum of velocities, -1..1 per report) for one list step. */
const PLATTER_STEP = 1.2;
const PLATTER_DEADZONE = 0.05;
let platterAcc = 0;

const ARROWS: Record<string, Direction> = {
  ArrowUp: 'up',
  ArrowDown: 'down',
  ArrowLeft: 'left',
  ArrowRight: 'right',
};
/** The cross held down. */
const REPEAT_AFTER_MS = 420;
const REPEAT_EVERY_MS = 110;
/** Content without controls longer than this part of the view is scrolled, not jumped over. */
const READ_PART = 0.3;
const SCROLL_PART = 0.6;
/** Time for a screen to appear after a press, before looking for its first control. */
const SETTLE_MS = 90;

const FOCUSABLE =
  'button:not([disabled]), input:not([disabled]), select:not([disabled]), summary, [tabindex]:not([tabindex="-1"])';

let suspended = 0;
/** Pages open in the headset: the window may have lost the focus to the headset's program. */
let headset = 0;

const visible = (el: Element) => el.getClientRects().length > 0;

export function navRoot(): HTMLElement {
  const roots = [...document.querySelectorAll<HTMLElement>('[data-nav-root]')].filter(visible);
  return roots[roots.length - 1] ?? document.body;
}

/** The controls the cross can reach. */
export const navItems = (root: HTMLElement): HTMLElement[] =>
  [...root.querySelectorAll<HTMLElement>(FOCUSABLE)].filter(
    (el) => visible(el) && !el.closest('[data-nav-skip]'),
  );

function isClickable(el: HTMLElement): boolean {
  if (el instanceof HTMLButtonElement || el.tagName === 'SUMMARY') return true;
  return el instanceof HTMLInputElement && (el.type === 'checkbox' || el.type === 'radio');
}

const isSlider = (el: HTMLElement): el is HTMLInputElement =>
  el instanceof HTMLInputElement && el.type === 'range';

const boxOf = (el: HTMLElement): Box => el.getBoundingClientRect();

/** Where the focus was on each screen, for when its control is replaced or removed. */
const lastBox = new WeakMap<HTMLElement, Box>();

function focusOn(root: HTMLElement, el: HTMLElement) {
  el.focus({ preventScroll: true });
  el.scrollIntoView({ block: 'nearest', inline: 'nearest', behavior: 'smooth' });
  lastBox.set(root, boxOf(el));
}

/** The part of the page that scrolls around `el`. */
function scrollerOf(el: HTMLElement): HTMLElement | null {
  for (let p = el.parentElement; p; p = p.parentElement)
    if (p.scrollHeight > p.clientHeight + 1 && /auto|scroll/.test(getComputedStyle(p).overflowY))
      return p;
  return null;
}

function moveFocus(root: HTMLElement, from: HTMLElement, dir: Direction) {
  const items = navItems(root).filter((el) => el !== from);
  const pick = (box: Box, among: HTMLElement[]) => among[nextBox(box, among.map(boxOf), dir)];
  const at = boxOf(from);
  const scroller = dir === 'up' || dir === 'down' ? scrollerOf(from) : null;
  if (!scroller) {
    const next = pick(at, items);
    if (next) focusOn(root, next);
    return;
  }
  // Up and down go through the part that scrolls before leaving it: a control may be out of view.
  const view = scroller.getBoundingClientRect();
  const down = dir === 'down';
  const next = pick(
    at,
    items.filter((el) => scroller.contains(el)),
  );
  const left = down
    ? scroller.scrollHeight - scroller.clientHeight - scroller.scrollTop
    : scroller.scrollTop;
  const to = next && boxOf(next);
  const away = !to ? Infinity : down ? to.bottom - view.bottom : view.top - to.top;
  if (left > 1 && away > view.height * READ_PART) {
    const step = Math.min(left, view.height * SCROLL_PART);
    scroller.scrollBy({ top: down ? step : -step, behavior: 'smooth' });
    return;
  }
  const inView = (y: number) => Math.min(view.bottom, Math.max(view.top, y));
  const edge = { left: at.left, right: at.right, top: inView(at.top), bottom: inView(at.bottom) };
  const leave =
    next ??
    pick(
      edge,
      items.filter((el) => !scroller.contains(el)),
    );
  if (leave) focusOn(root, leave);
}

/** The control to start from: where the focus was, or the first one. */
function enterScreen(root: HTMLElement) {
  const items = navItems(root);
  const was = lastBox.get(root);
  const near = was ? items[nearestBox(was, items.map(boxOf))] : undefined;
  const marked = items.find((el) => el.closest('[data-nav-first]'));
  const el = near ?? marked ?? items.find((i) => !i.classList.contains('back')) ?? items[0];
  if (el) focusOn(root, el);
}

/** The focused element of the screen; null when there is none (the screen itself counts). */
function focusedIn(root: HTMLElement): HTMLElement | null {
  const active = document.activeElement as HTMLElement | null;
  return active && active !== document.body && root.contains(active) && visible(active)
    ? active
    : null;
}

/** After a press: a new screen, or one whose control is gone, gets its focus back. */
function settle() {
  window.setTimeout(() => {
    if (suspended > 0 || !document.documentElement.classList.contains('nav-active')) return;
    const root = navRoot();
    if (root !== document.body && !focusedIn(root)) enterScreen(root);
  }, SETTLE_MS);
}

function nextTab(root: HTMLElement) {
  const tabs = [...root.querySelectorAll<HTMLButtonElement>('[data-nav-tabs] button')].filter(
    visible,
  );
  if (tabs.length === 0) return;
  const tab = tabs[(tabs.findIndex((t) => t.classList.contains('active')) + 1) % tabs.length]!;
  tab.click();
  focusOn(root, tab);
}

/** Focus rings are shown while the turntable is used, hidden again at the first mouse click. */
function markNavActive() {
  const html = document.documentElement;
  if (html.classList.contains('nav-active')) return;
  html.classList.add('nav-active');
  window.addEventListener('mousedown', () => html.classList.remove('nav-active'), { once: true });
}

/** Set while a mod panel is open: it takes the keys of the turntable (true = taken). */
let panelKeys: ((key: string) => boolean) | null = null;

export function capturePanelKeys(fn: ((key: string) => boolean) | null): void {
  panelKeys = fn;
}

export function press(key: string, repeat = false) {
  markNavActive();
  if (panelKeys?.(key)) return;
  if (toOverlay(key)) return;
  const root = navRoot();
  const focused = focusedIn(root);
  const target = focused ?? root;
  if (key === 'Enter' && openField(focused)) return;
  const init = { key, code: key, repeat, bubbles: true, cancelable: true };
  const unhandled = target.dispatchEvent(new KeyboardEvent('keydown', init));
  target.dispatchEvent(new KeyboardEvent('keyup', init));
  settle();
  if (!unhandled) return;
  const dir = ARROWS[key];
  if (key === 'Enter') {
    if (!focused || !isClickable(focused)) return;
    focused.click();
    // A button that turns into a text to write ("change name").
    window.setTimeout(() => {
      const now = document.activeElement;
      if (now !== focused && now instanceof HTMLInputElement && now.dataset.navDone !== undefined)
        openField(now);
    }, SETTLE_MS);
  } else if (key === NAV_BLUE) nextTab(root);
  else if (!dir) return;
  else if (!focused || focused === root) enterScreen(root);
  else if (isSlider(focused) && (dir === 'left' || dir === 'right')) {
    // Synthetic keys do not move a slider by themselves.
    if (dir === 'right') focused.stepUp();
    else focused.stepDown();
    for (const type of ['input', 'change'])
      focused.dispatchEvent(new Event(type, { bubbles: true }));
  } else moveFocus(root, focused, dir);
}

/** Starts turntable navigation; returns the stop function. */
export function startMenuNav(onSelect: () => void): () => void {
  const controller = getController();
  const idle = () => suspended > 0 || (headset === 0 && !document.hasFocus());
  let repeat = 0;
  const hold = (button: ButtonId, key: string, after: number) => {
    window.clearTimeout(repeat);
    repeat = window.setTimeout(() => {
      if (idle() || !controller.pressed.has(button)) return;
      press(key, true);
      hold(button, key, REPEAT_EVERY_MS);
    }, after);
  };
  const off = controller.subscribe((m) => {
    if (idle()) return;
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
      // With a panel open, Select is the panel's key: the menu underneath stays where it is.
      if (panelKeys) {
        press(NAV_SELECT);
        return;
      }
      closeField();
      onSelect();
      settle();
      return;
    }
    const key = NAV_KEYS[m.button];
    if (!key) return;
    press(key);
    if (key in ARROWS) hold(m.button, key, REPEAT_AFTER_MS);
  });
  return () => {
    window.clearTimeout(repeat);
    off();
  };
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

/** While mounted, the turntable works also with another window in front (see `ui/vr/VrPage`). */
export function useHeadsetNav(): void {
  useLayoutEffect(() => {
    headset++;
    return () => {
      headset--;
    };
  }, []);
}

/** Ref for the control that gets the focus when it appears (menus reachable by turntable). */
export function useAutoFocus<T extends HTMLElement>() {
  const ref = useRef<T>(null);
  useEffect(() => ref.current?.focus(), []);
  return ref;
}
