/**
 * Guided calibration (spec §11.2, extended in M11): controller, audio and input delay,
 * visual delay, a live timing check with a metronome, free scratch; offsets shown on top
 * with a reset to the defaults. Everything is saved at once and used by the next play.
 */
import { tr } from '../../core/i18n';
import { rich } from '../rich';
import { useState } from 'preact/hooks';
import type { GameSettings } from '../../core/game/settings';
import { getController } from '../../input/controller';
import { useController } from '../useController';
import { ControllerCalibration } from './ControllerCalibration';
import { FreeScratchTest } from './FreeScratchTest';
import { AudioOffsetTest, VisualOffsetTest } from './OffsetTests';
import { VrProbe } from './VrProbe';
import { TimingCheck } from './TimingCheck';

type Tab = 'controller' | 'audio' | 'visual' | 'check' | 'scratch';

const TABS: { id: Tab; label: string }[] = [
  { id: 'controller', label: tr('calibration.1Controller') },
  { id: 'audio', label: tr('calibration.2AudioAndInput') },
  { id: 'visual', label: tr('calibration.3Video') },
  { id: 'check', label: tr('calibration.4TimingCheck') },
  { id: 'scratch', label: tr('calibration.5FreeScratch') },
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
        return <span class="muted">{tr('calibration.starting')}</span>;
      case 'noProfile':
        return <span class="error">{tr('calibration.noTurntableProfileDoTheMapping')}</span>;
      case 'searching':
        return <span class="muted">{tr('calibration.turntableNotConnectedPlugInThe')}</span>;
      case 'manual':
        return <span class="muted">{tr('calibration.theTurntableIsInUseBy')}</span>;
      case 'connected': {
        const rtt = getController().syncRttMs;
        return (
          <span>
            <span class="led on" />{' '}
            {tr('calibration.connected', {
              product: state.device?.product ?? tr('calibration.turntable'),
            })}
            {Number.isFinite(rtt) && (
              <span class="muted small">
                {' '}
                {tr('calibration.clocksInSyncMs', { rtt: (rtt / 2).toFixed(1) })}
              </span>
            )}
          </span>
        );
      }
    }
  })();

  return (
    <div class="calibration">
      <nav class="tabs" data-nav-tabs>
        {TABS.map((t) => (
          <button key={t.id} class={tab === t.id ? 'active' : ''} onClick={() => setTab(t.id)}>
            {t.label}
          </button>
        ))}
        <span class="status">{status}</span>
      </nav>
      <div class="calib-summary small">
        <span>{rich('calibration.audioOffsetMs', { audioOffsetMs: settings.audioOffsetMs })}</span>
        <span>
          {rich('calibration.visualOffsetMs', { visualOffsetMs: settings.visualOffsetMs })}
        </span>
        <span class="muted">{tr('calibration.savedAndUsedInEveryGame')}</span>
        {confirmReset ? (
          <span class="calib-reset">
            {tr('calibration.setBothBackTo0Ms')}{' '}
            <button
              class="danger"
              onClick={() => {
                onSettings({ audioOffsetMs: 0, visualOffsetMs: 0 });
                setConfirmReset(false);
              }}
            >
              {tr('calibration.yesRestore')}
            </button>{' '}
            <button onClick={() => setConfirmReset(false)}>{tr('calibration.cancel')}</button>
          </span>
        ) : (
          <button
            class="calib-reset"
            disabled={isDefault}
            onClick={() => setConfirmReset(true)}
            title={tr('calibration.audioAndVisualOffsetTo0')}
          >
            {tr('calibration.restoreDefaultValues')}
          </button>
        )}
      </div>
      {state.error && <p class="error small">{state.error}</p>}

      {tab === 'controller' &&
        (state.status === 'connected' && state.profile ? (
          <ControllerCalibration key={state.profile.createdAt} profile={state.profile} />
        ) : (
          <section class="calib-step">
            <p>{tr('calibration.toCalibrateTheControllerYou')}</p>
            <button onClick={onOpenInspector}>
              {tr('calibration.openTheHidInspectorMapping')}
            </button>
          </section>
        ))}
      {tab === 'controller' && state.status === 'connected' && (
        <p class="muted small">
          {tr('calibration.wrongButtons')}{' '}
          <button onClick={onOpenInspector}>{tr('calibration.doTheMappingAgain')}</button>
        </p>
      )}
      {tab === 'audio' && <AudioOffsetTest settings={settings} onSettings={onSettings} />}
      {tab === 'visual' && (
        <>
          <VisualOffsetTest settings={settings} onSettings={onSettings} />
          <VrProbe />
        </>
      )}
      {tab === 'check' && <TimingCheck settings={settings} onSettings={onSettings} />}
      {tab === 'scratch' && <FreeScratchTest settings={settings} onSettings={onSettings} />}
    </div>
  );
}
