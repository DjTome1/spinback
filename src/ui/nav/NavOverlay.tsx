/** On-screen keyboard and list of choices for the turntable (see `overlay.ts`). */
import { useEffect, useLayoutEffect, useRef, useState } from 'preact/hooks';
import { tr } from '../../core/i18n';
import {
  isNumberDraft,
  moveKey,
  NUMBER_KEYS,
  TEXT_KEYS,
  type KeyAction,
  type ScreenKey,
} from '../../core/nav/keyboard';
import type { Direction } from '../../core/nav/spatial';
import { useHeadset } from '../../vr/headset';
import { NAV_BLUE, NAV_EUPHORIA, NAV_START } from '../menuNav';
import { NavHints } from './NavHints';
import { captureNav, closeField, commitField, openField, useNavField, writeField } from './overlay';

const ARROWS: Record<string, Direction> = {
  ArrowUp: 'up',
  ArrowDown: 'down',
  ArrowLeft: 'left',
  ArrowRight: 'right',
};
const ACTION_LABEL: Record<KeyAction, string> = {
  shift: '⇧',
  space: tr('nav.space'),
  delete: '⌫',
  done: tr('nav.done'),
};

/** Clicks on the overlay must not take the focus away from the field. */
const keepFocus = (e: MouseEvent) => e.preventDefault();

/** Keys that open the list of a select. */
const opensList = (e: KeyboardEvent) =>
  e.key === 'Enter' ||
  e.key === ' ' ||
  e.key === 'F4' ||
  (e.altKey && (e.key === 'ArrowDown' || e.key === 'ArrowUp'));

export function NavOverlay() {
  const field = useNavField();
  const vr = useHeadset();
  const open = useRef(false);
  open.current = field !== null;
  // The browser's own lists are windows of the system, not seen in the headset.
  useEffect(() => {
    if (!vr) return;
    const instead = (e: MouseEvent | KeyboardEvent) => {
      const el = e.target;
      if (!(el instanceof HTMLSelectElement)) return;
      if (e instanceof KeyboardEvent && !opensList(e)) return;
      e.preventDefault();
      if (open.current) return;
      e.stopPropagation();
      el.focus();
      openField(el);
    };
    window.addEventListener('mousedown', instead, true);
    window.addEventListener('keydown', instead, true);
    return () => {
      window.removeEventListener('mousedown', instead, true);
      window.removeEventListener('keydown', instead, true);
    };
  }, [vr]);
  if (!field) return null;
  return (
    <div
      class="nav-overlay"
      onMouseDown={(e) => {
        keepFocus(e);
        if (e.target === e.currentTarget) closeField();
      }}
    >
      {field.kind === 'options' ? (
        <Options el={field.el} label={field.label} />
      ) : (
        <Keyboard el={field.el} label={field.label} number={field.kind === 'number'} />
      )}
    </div>
  );
}

/** The keys of the turntable, and the same ones typed on a real keyboard. */
function useKeys(onKey: (key: string) => void, typed: readonly string[]) {
  const ref = useRef(onKey);
  ref.current = onKey;
  useLayoutEffect(() => {
    captureNav((key) => ref.current(key));
    const real = (e: KeyboardEvent) => {
      if (!e.isTrusted || !typed.includes(e.key)) return;
      e.preventDefault();
      e.stopPropagation();
      ref.current(e.key);
    };
    window.addEventListener('keydown', real, true);
    return () => {
      captureNav(null);
      window.removeEventListener('keydown', real, true);
    };
  }, []);
}

function Options({ el, label }: { el: HTMLSelectElement; label: string }) {
  const options = [...el.options].filter((o) => !o.disabled);
  const [index, setIndex] = useState(() =>
    Math.max(
      0,
      options.findIndex((o) => o.value === el.value),
    ),
  );
  const current = useRef<HTMLButtonElement>(null);
  useEffect(() => current.current?.scrollIntoView({ block: 'nearest' }), [index]);
  const pick = (i: number) => {
    const { value } = options[i]!;
    closeField();
    if (value === el.value) return;
    writeField(el, value);
    commitField(el);
  };
  useKeys(
    (key) => {
      if (key === 'Enter') pick(index);
      else if (key === 'Escape') closeField();
      else if (key === 'ArrowDown') setIndex((index + 1) % options.length);
      else if (key === 'ArrowUp') setIndex((index + options.length - 1) % options.length);
    },
    ['Enter', 'Escape', 'ArrowDown', 'ArrowUp'],
  );
  return (
    <div class="nav-panel screen-glass">
      {label && <div class="nav-label">{label}</div>}
      <div class="nav-options">
        {options.map((o, i) => (
          <button
            key={o.value}
            ref={i === index ? current : undefined}
            class={`${i === index ? 'current' : ''} ${o.value === el.value ? 'chosen' : ''}`}
            onClick={() => pick(i)}
          >
            {o.text}
          </button>
        ))}
      </div>
      <NavHints hints={{ green: tr('nav.choose'), red: tr('nav.cancel') }} />
    </div>
  );
}

function Keyboard({ el, label, number }: { el: HTMLInputElement; label: string; number: boolean }) {
  const rows = number ? NUMBER_KEYS : TEXT_KEYS;
  const [pos, setPos] = useState({ row: number ? 0 : 1, col: 0 });
  const [upper, setUpper] = useState(false);
  // Texts are written as they are typed; a number only when it is complete.
  const [value, setValue] = useState(el.value);
  useEffect(() => {
    const onInput = () => window.setTimeout(() => setValue(el.value));
    el.addEventListener('input', onInput);
    return () => el.removeEventListener('input', onInput);
  }, [el]);

  const write = (next: string) => {
    if (el.maxLength >= 0 && next.length > el.maxLength) return;
    if (number && !isNumberDraft(next)) return;
    setValue(next);
    if (!number) writeField(el, next);
  };
  const done = () => {
    closeField();
    if (number && value !== el.value && value !== '') writeField(el, value);
    commitField(el);
    // Fields that are closed by Enter (the name of the player).
    if (el.dataset.navDone !== undefined)
      el.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', code: 'Enter' }));
  };
  const type = (key: ScreenKey) => {
    if (typeof key === 'string') {
      write(value + (upper ? key.toUpperCase() : key));
      setUpper(false);
    } else if (key.action === 'shift') setUpper(!upper);
    else if (key.action === 'space') write(value + ' ');
    else if (key.action === 'delete') write(value.slice(0, -1));
    else done();
  };
  useKeys(
    (key) => {
      const dir = ARROWS[key];
      if (dir) setPos(moveKey(rows, pos, dir));
      else if (key === 'Enter') type(rows[pos.row]![pos.col]!);
      else if (key === NAV_BLUE) type({ action: 'delete' });
      else if (key === NAV_EUPHORIA) {
        if (!number) type({ action: 'space' });
      } else if (key === NAV_START) done();
      else if (key === 'Escape') {
        if (number) closeField();
        else done();
      }
    },
    ['Escape'],
  );

  return (
    <div class="nav-panel screen-glass">
      {label && <div class="nav-label">{label}</div>}
      <div class={`nav-value ${value ? '' : 'muted'}`}>
        {value || el.placeholder}
        <i />
      </div>
      <div class={`nav-keys ${number ? 'number' : ''}`}>
        {rows.map((row, r) => (
          <div key={r}>
            {row.map((key, c) => {
              const action = typeof key === 'string' ? null : key.action;
              const on = pos.row === r && pos.col === c;
              return (
                <button
                  key={c}
                  class={`${on ? 'current' : ''} ${action ?? ''} ${action === 'shift' && upper ? 'on' : ''}`}
                  onClick={() => {
                    setPos({ row: r, col: c });
                    type(key);
                  }}
                >
                  {action ? ACTION_LABEL[action] : upper ? String(key).toUpperCase() : String(key)}
                </button>
              );
            })}
          </div>
        ))}
      </div>
      <NavHints
        hints={{
          green: tr('nav.write'),
          blue: tr('nav.delete'),
          ...(number ? {} : { euphoria: tr('nav.space') }),
          start: tr('nav.done'),
          red: number ? tr('nav.cancel') : tr('nav.close'),
        }}
      />
    </div>
  );
}
