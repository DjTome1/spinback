import { describe, expect, it } from 'vitest';
import { isPanelClose, PANEL_KEY, panelKeyMessage } from '../../src/core/mods/panel';

describe('messages of a mod panel', () => {
  it('sends the key to the panel as a spinback:key message', () => {
    expect(panelKeyMessage('ArrowUp')).toEqual({ type: PANEL_KEY, key: 'ArrowUp' });
  });

  it('closes only on a spinback:close message', () => {
    expect(isPanelClose({ type: 'spinback:close' })).toBe(true);
    expect(isPanelClose({ type: 'spinback:key', key: 'Enter' })).toBe(false);
    expect(isPanelClose('spinback:close')).toBe(false);
    expect(isPanelClose(null)).toBe(false);
    expect(isPanelClose(undefined)).toBe(false);
  });
});
