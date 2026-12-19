/**
 * Guided calibration (spec §11.2, extended in M11): controller, audio and input delay,
 * visual delay, a live timing check with a metronome, free scratch; offsets shown on top
 * with a reset to the defaults. Everything is saved at once and used by the next play.
 */
import { useState } from 'preact/hooks';
import type { GameSettings } from '../../core/game/settings';
import { getController } from '../../input/controller';
import { useController } from '../useController';
import { ControllerCalibration } from './ControllerCalibration';
import { FreeScratchTest } from './FreeScratchTest';
import { AudioOffsetTest, VisualOffsetTest } from './OffsetTests';
import { TimingCheck } from './TimingCheck';

type Tab = 'controller' | 'audio' | 'visual' | 'check' | 'scratch';

const TABS: { id: Tab; label: string }[] = [
  { id: 'controller', label: '1 · Controller' },
  { id: 'audio', label: '2 · Audio e input' },
  { id: 'visual', label: '3 · Video' },
  { id: 'check', label: '4 · Prova del tempo' },
  { id: 'scratch', label: '5 · Scratch libero' },
];

interface Props {
  settings: GameSettings;
  onSettings: (patch: Partial<GameSettings>) => void;
  onOpenInspector: () => void;
}

export function CalibrationScreen({ settings, onSettings, onOpenInspector }: Props) {
  const [tab, setTab] = useState<Tab>('controller');
  const [confirmReset, setConfirmReset] = useState(false);
  const state = useController();
  const isDefault = settings.audioOffsetMs === 0 && settings.visualOffsetMs === 0;

  const status = (() => {
    switch (state.status) {
      case 'starting':
        return <span class="muted">Avvio…</span>;
      case 'noProfile':
        return <span class="error">Nessun profilo del giradischi: fai prima la mappatura.</span>;
      case 'searching':
        return (
          <span class="muted">
            Giradischi non collegato: inserisci il dongle e accendi il giradischi (lo cerco da solo
            ogni 2 secondi). Intanto puoi calibrare l’audio con la tastiera.
          </span>
        );
      case 'manual':
        return <span class="muted">Il giradischi è usato dall’HID Inspector.</span>;
      case 'connected': {
        const rtt = getController().syncRttMs;
        return (
          <span>
            <span class="led on" /> {state.device?.product ?? 'Giradischi'} collegato
            {Number.isFinite(rtt) && (
              <span class="muted small"> · orologi sincronizzati (±{(rtt / 2).toFixed(1)} ms)</span>
            )}
          </span>
        );
      }
    }
  })();

  return (
    <div class="calibration" data-nav-root>
      <nav class="tabs">
        {TABS.map((t) => (
          <button key={t.id} class={tab === t.id ? 'active' : ''} onClick={() => setTab(t.id)}>
            {t.label}
          </button>
        ))}
        <span class="status">{status}</span>
      </nav>
      <div class="calib-summary small">
        <span>
          Offset audio <b>{settings.audioOffsetMs} ms</b>
        </span>
        <span>
          Offset visivo <b>{settings.visualOffsetMs} ms</b>
        </span>
        <span class="muted">salvati e usati in ogni partita</span>
        {confirmReset ? (
          <span class="calib-reset">
            Riportare entrambi a 0 ms?{' '}
            <button
              class="danger"
              onClick={() => {
                onSettings({ audioOffsetMs: 0, visualOffsetMs: 0 });
                setConfirmReset(false);
              }}
            >
              Sì, ripristina
            </button>{' '}
            <button onClick={() => setConfirmReset(false)}>Annulla</button>
          </span>
        ) : (
          <button
            class="calib-reset"
            disabled={isDefault}
            onClick={() => setConfirmReset(true)}
            title="Offset audio e visivo a 0 ms"
          >
            Ripristina i valori predefiniti
          </button>
        )}
      </div>
      {state.error && <p class="error small">{state.error}</p>}

      {tab === 'controller' &&
        (state.status === 'connected' && state.profile ? (
          <ControllerCalibration key={state.profile.createdAt} profile={state.profile} />
        ) : (
          <section class="calib-step">
            <p>Per calibrare il controller serve il giradischi collegato con un profilo salvato.</p>
            <button onClick={onOpenInspector}>Apri l’HID Inspector (mappatura)</button>
          </section>
        ))}
      {tab === 'controller' && state.status === 'connected' && (
        <p class="muted small">
          Tasti sbagliati? <button onClick={onOpenInspector}>Rifai la mappatura</button>
        </p>
      )}
      {tab === 'audio' && <AudioOffsetTest settings={settings} onSettings={onSettings} />}
      {tab === 'visual' && <VisualOffsetTest settings={settings} onSettings={onSettings} />}
      {tab === 'check' && <TimingCheck settings={settings} onSettings={onSettings} />}
      {tab === 'scratch' && <FreeScratchTest settings={settings} onSettings={onSettings} />}
    </div>
  );
}
