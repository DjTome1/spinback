/**
 * What opens over a field when green is pressed on it with the turntable: a keyboard for texts and
 * numbers, the list of the choices for a select. `NavOverlay.tsx` draws it; the field keeps the
 * focus, so a real keyboard can go on writing in it.
 */
import { useEffect, useState } from 'preact/hooks';

export type NavField =
  | { kind: 'text' | 'number'; el: HTMLInputElement; label: string }
  | { kind: 'options'; el: HTMLSelectElement; label: string };

let field: NavField | null = null;
let capture: ((key: string) => void) | null = null;
const listeners = new Set<() => void>();

const TYPED = ['text', 'search', 'number', 'url', 'email'];

function labelOf(el: HTMLInputElement | HTMLSelectElement): string {
  const label = [...(el.closest('label')?.childNodes ?? [])]
    .filter((n) => !n.contains(el) && !(n instanceof HTMLElement && n.matches('input, select')))
    .map((n) => n.textContent?.trim())
    .filter(Boolean)
    .join(' ');
  const hint = el instanceof HTMLInputElement ? el.placeholder : '';
  return label || el.getAttribute('aria-label') || el.title || hint;
}

function fieldOf(el: Element | null): NavField | null {
  if (el instanceof HTMLSelectElement) return { kind: 'options', el, label: labelOf(el) };
  if (!(el instanceof HTMLInputElement) || !TYPED.includes(el.type) || el.readOnly) return null;
  const number = el.type === 'number' || el.inputMode === 'numeric';
  return { kind: number ? 'number' : 'text', el, label: labelOf(el) };
}

/** Opens the overlay for a field; false = `el` is not one. */
export function openField(el: Element | null): boolean {
  const next = fieldOf(el);
  if (!next) return false;
  field = next;
  for (const fn of listeners) fn();
  return true;
}

export function closeField() {
  if (!field) return;
  field = null;
  capture = null;
  for (const fn of listeners) fn();
}

/** The overlay takes the keys of the turntable while it is open. */
export function captureNav(fn: ((key: string) => void) | null) {
  capture = fn;
}

/** True when the overlay took the key. */
export function toOverlay(key: string): boolean {
  if (field && !field.el.isConnected) closeField();
  if (!field) return false;
  capture?.(key);
  return true;
}

export function useNavField(): NavField | null {
  const [, setTick] = useState(0);
  useEffect(() => {
    const fn = () => setTick((t) => t + 1);
    listeners.add(fn);
    return () => void listeners.delete(fn);
  }, []);
  return field;
}

/** Writes in a field as if the user did: the components see their usual events. */
export function writeField(el: HTMLInputElement | HTMLSelectElement, value: string) {
  const proto = el instanceof HTMLSelectElement ? HTMLSelectElement : HTMLInputElement;
  Object.getOwnPropertyDescriptor(proto.prototype, 'value')!.set!.call(el, value);
  el.dispatchEvent(new Event('input', { bubbles: true }));
}
export const commitField = (el: HTMLElement) =>
  el.dispatchEvent(new Event('change', { bubbles: true }));
