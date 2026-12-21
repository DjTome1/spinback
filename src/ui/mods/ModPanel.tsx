/**
 * Shows the open panel of a mod (M23): full screen, over the app, in a sandboxed frame. The
 * turntable's keys go to the panel while it is open; red (Escape) closes it, and the panel can
 * close itself with a message. See `core/mods/panel.ts`.
 */
import { convertFileSrc } from '@tauri-apps/api/core';
import { useEffect, useRef } from 'preact/hooks';
import { tr } from '../../core/i18n';
import { isPanelClose, PANEL_CLOSE_KEY, panelKeyMessage } from '../../core/mods/panel';
import { closePanel, openedPanelKey, useMods } from '../../mods/modsStore';
import { capturePanelKeys } from '../menuNav';

export function ModPanelHost() {
  const { status } = useMods();
  const key = openedPanelKey();
  const panel = key ? status?.panels.find((p) => p.key === key) : undefined;
  const frame = useRef<HTMLIFrameElement>(null);
  const close = useRef<HTMLButtonElement>(null);

  useEffect(() => {
    if (!panel) return;
    capturePanelKeys((k) => {
      if (k === PANEL_CLOSE_KEY) closePanel();
      else frame.current?.contentWindow?.postMessage(panelKeyMessage(k), '*');
      return true;
    });
    // Only the frame of this panel may close it.
    const onMessage = (e: MessageEvent) => {
      if (e.source === frame.current?.contentWindow && isPanelClose(e.data)) closePanel();
    };
    const onKey = (e: KeyboardEvent) => {
      if (e.key === PANEL_CLOSE_KEY) closePanel();
    };
    window.addEventListener('message', onMessage);
    window.addEventListener('keydown', onKey);
    close.current?.focus();
    return () => {
      capturePanelKeys(null);
      window.removeEventListener('message', onMessage);
      window.removeEventListener('keydown', onKey);
    };
  }, [panel?.key]);

  if (!panel) return null;
  return (
    <div class="mod-panel" role="dialog" aria-modal="true" aria-label={panel.name}>
      <div class="mod-panel-bar">
        <b>{panel.name}</b>
        <small class="muted">{panel.modName}</small>
        <span class="muted">{tr('mods.panelHint')}</span>
        <button ref={close} onClick={closePanel}>
          {tr('mods.panelClose')}
        </button>
      </div>
      {/* No allow-same-origin: the page has an opaque origin and cannot reach the app. */}
      <iframe
        ref={frame}
        class="mod-panel-frame"
        src={convertFileSrc(panel.path)}
        sandbox="allow-scripts"
        title={panel.name}
      />
    </div>
  );
}
