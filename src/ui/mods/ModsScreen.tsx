/**
 * Gestione mod (M20): the mods of the mods folder, each one on or off. Usable with the
 * turntable alone: the buttons are in order, the folder and reload buttons come first.
 */
import { localizeNative, tr, type MessageKey } from '../../core/i18n';
import type { ModInfo } from '../../core/mods/mods';
import {
  openModsFolder,
  openPanel,
  refreshMods,
  setModEnabled,
  useMods,
} from '../../mods/modsStore';
import { modelState } from '../../scene/modelFiles';
import { useState } from 'preact/hooks';
import { useHeadset } from '../../vr/headset';

/** The label of each kind of model. */
const KIND_KEY: Record<string, MessageKey> = {
  deck: 'mods.kindDeck',
  venue: 'mods.kindVenue',
  character: 'mods.kindCharacter',
  pad: 'mods.kindPad',
  note: 'mods.kindNote',
  panel: 'mods.kindPanel',
};

/** How a model of a mod is doing: loading, ready, or not loaded (a wrong file). */
function modelText(path: string): string {
  const s = modelState(path);
  return s === 'ready'
    ? tr('mods.modelReady')
    : s === 'failed'
      ? tr('mods.modelFailed')
      : tr('mods.modelLoading');
}

function details(m: ModInfo): string {
  return [
    m.version ? tr('mods.versionOf', { version: m.version }) : '',
    m.author ? tr('mods.byAuthor', { author: m.author }) : '',
  ]
    .filter(Boolean)
    .join(' · ');
}

export function ModsScreen() {
  const { status, error } = useMods();
  const vr = useHeadset();
  const [note, setNote] = useState<string | null>(null);

  const run = (action: () => Promise<void>) => {
    setNote(null);
    action().catch((e: unknown) => setNote(String(e)));
  };

  return (
    <section class="mods">
      {status?.safeMode && <p class="mods-safe">{tr('mods.safeMode')}</p>}
      <p class="mods-intro muted">{tr('mods.intro')}</p>
      <div class="mods-bar">
        <button onClick={() => run(openModsFolder)}>{tr('mods.openFolder')}</button>
        <button onClick={() => run(refreshMods)}>{tr('mods.reload')}</button>
      </div>
      {(error || note) && <p class="notice">{localizeNative(error ?? note ?? '')}</p>}
      {status && status.mods.length === 0 && <p class="muted">{tr('mods.empty')}</p>}
      <ul class="mods-list">
        {status?.mods.map((m) => (
          <li key={m.folder} class={`mod-card ${m.error ? 'broken' : m.enabled ? 'on' : ''}`}>
            <div class="mod-head">
              <b>{m.name}</b>
              {details(m) && <small>{details(m)}</small>}
            </div>
            {m.description && <p class="mod-text">{m.description}</p>}
            {m.error && <p class="mod-error">{localizeNative(m.error)}</p>}
            {(status?.models ?? [])
              .filter((x) => x.key.startsWith(`mod:${m.id}:`))
              .map((x) => (
                <p class="mod-model" key={x.key}>
                  {tr(KIND_KEY[x.kind] ?? 'mods.kindDeck')}: {x.name}
                  {' · '}
                  {modelText(x.path)}
                </p>
              ))}
            {(status?.panels ?? [])
              .filter((x) => x.key.startsWith(`mod:${m.id}:`))
              .map((x) => (
                <p class="mod-model" key={x.key}>
                  {tr('mods.kindPanel')}: {x.name}{' '}
                  {/* A page of its own, which the browser does not draw in the headset. */}
                  <button disabled={vr} onClick={() => openPanel(x.key)}>
                    {vr ? tr('mods.panelNotInVr') : tr('mods.openPanel')}
                  </button>
                </p>
              ))}
            <div class="mod-actions">
              {m.error || !m.id ? (
                <span class="muted">{tr('mods.broken')}</span>
              ) : (
                <button
                  aria-pressed={m.enabled}
                  onClick={() => run(() => setModEnabled(m.id, !m.enabled))}
                >
                  {m.enabled ? tr('mods.on') : tr('mods.off')}
                </button>
              )}
              <small class="muted">{m.folder}</small>
            </div>
          </li>
        ))}
      </ul>
    </section>
  );
}
