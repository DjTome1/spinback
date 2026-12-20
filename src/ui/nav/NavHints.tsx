/** What the buttons of the turntable do here; shown while one is connected. */
import { tr } from '../../core/i18n';

export interface Hints {
  /** Cross. */
  cross?: string;
  platter?: string;
  green?: string;
  red?: string;
  blue?: string;
  euphoria?: string;
  start?: string;
  select?: string;
}

const ORDER = ['cross', 'platter', 'green', 'red', 'blue', 'euphoria', 'start', 'select'] as const;
const ICON: Partial<Record<(typeof ORDER)[number], string>> = {
  cross: '✚',
  platter: '◎',
  euphoria: '★',
  start: 'START',
  select: 'SELECT',
};

export function NavHints({ hints }: { hints: Hints }) {
  return (
    <div class="nav-hints" aria-label={tr('nav.turntableButtons')}>
      {ORDER.filter((b) => hints[b]).map((b) => (
        <span key={b}>
          <i class={`nav-btn ${b}`}>{ICON[b]}</i> {hints[b]}
        </span>
      ))}
    </div>
  );
}
