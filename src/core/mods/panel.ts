/**
 * The messages between Spinback and a mod panel (M23). A panel runs in a sandboxed frame with an
 * opaque origin: it gets no access to the app, and talks to it only with these messages.
 *  - app → panel: `{ type: 'spinback:key', key }`, one for each key of the turntable and the keyboard
 *    (`ArrowUp`, `Enter`, `NavBlue`, `NavEuphoria`, `NavStart`, `NavSelect`…). Escape is not sent:
 *    it closes the panel.
 *  - panel → app: `{ type: 'spinback:close' }` closes it.
 */
export const PANEL_KEY = 'spinback:key';
export const PANEL_CLOSE = 'spinback:close';

export interface PanelKeyMessage {
  type: typeof PANEL_KEY;
  key: string;
}

export function panelKeyMessage(key: string): PanelKeyMessage {
  return { type: PANEL_KEY, key };
}

/** True when a message from a panel asks to close it (anything else is ignored). */
export function isPanelClose(data: unknown): boolean {
  return (
    typeof data === 'object' && data !== null && (data as { type?: unknown }).type === PANEL_CLOSE
  );
}

/** Keys that close a panel instead of reaching it. */
export const PANEL_CLOSE_KEY = 'Escape';
