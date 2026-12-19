/** Option fields shared by the play panel and the settings screen. */
import type { Profile } from '../../core/convert/params';
import {
  AUDIO_OFFSET_RANGE,
  SCRATCH_DUCK_RANGE,
  SCRATCH_GAIN_RANGE,
  scratchNeedsButton,
  type GameSettings,
  type ScratchSource,
} from '../../core/game/settings';

export function OffsetField(props: {
  label: string;
  title: string;
  value: number;
  onChange: (v: number) => void;
}) {
  return (
    <label title={props.title}>
      {props.label}
      <input
        type="number"
        min={AUDIO_OFFSET_RANGE.min}
        max={AUDIO_OFFSET_RANGE.max}
        value={props.value}
        onChange={(e) => {
          const v = Math.round(Number(e.currentTarget.value));
          if (Number.isFinite(v))
            props.onChange(Math.min(AUDIO_OFFSET_RANGE.max, Math.max(AUDIO_OFFSET_RANGE.min, v)));
        }}
      />
    </label>
  );
}

export const SOURCE_LABEL: Record<ScratchSource, string> = {
  song: 'Come nel chart',
  builtin: 'Suoni integrati',
  user: 'Miei campioni',
};

export function ScratchOptions({
  settings,
  onSettings,
  profile,
  open = false,
}: {
  settings: GameSettings;
  onSettings: (patch: Partial<GameSettings>) => void;
  profile: Profile;
  /** Expanded (settings screen). */
  open?: boolean;
}) {
  return (
    <details class="scratch-options" open={open}>
      <summary>
        Scratch: suono {SOURCE_LABEL[settings.scratchSource].toLowerCase()}, tasto da tenere{' '}
        {scratchNeedsButton(settings, profile) ? 'sì' : 'no'}
      </summary>
      <div class="options">
        <label>
          <span title="Come nel chart: la canzone, oppure i suoni scelti per ogni segmento nell’editor. Le altre voci sostituiscono il suono di tutti i segmenti.">
            Suono dello scratch
          </span>
          <select
            value={settings.scratchSource}
            onChange={(e) => onSettings({ scratchSource: e.currentTarget.value as ScratchSource })}
          >
            {(Object.keys(SOURCE_LABEL) as ScratchSource[]).map((k) => (
              <option key={k} value={k}>
                {SOURCE_LABEL[k]}
              </option>
            ))}
          </select>
        </label>
        <label title="Bisogna tenere premuto il tasto della corsia mentre si gira il piatto. Automatico: sì in Hard ed Expert.">
          Scratch con tasto
          <select
            value={settings.scratchWithButton}
            onChange={(e) =>
              onSettings({
                scratchWithButton: e.currentTarget.value as GameSettings['scratchWithButton'],
              })
            }
          >
            <option value="auto">Automatico</option>
            <option value="on">Sì</option>
            <option value="off">No</option>
          </select>
        </label>
        <label>
          Volume scratch <b>{Math.round(settings.scratchVolume * 100)}%</b>
          <input
            type="range"
            min={0}
            max={1}
            step={0.05}
            value={settings.scratchVolume}
            onInput={(e) => onSettings({ scratchVolume: Number(e.currentTarget.value) })}
          />
        </label>
        <label title="Quanto veloce suona il disco per un dato movimento del piatto. Si regola meglio nella Calibrazione, prova «Scratch libero».">
          Sensibilità <b>{settings.scratchGain.toFixed(1)}</b>
          <input
            type="range"
            min={SCRATCH_GAIN_RANGE.min}
            max={SCRATCH_GAIN_RANGE.max}
            step={SCRATCH_GAIN_RANGE.step}
            value={settings.scratchGain}
            onInput={(e) => onSettings({ scratchGain: Number(e.currentTarget.value) })}
          />
        </label>
        <label title="Di quanto si abbassa la canzone durante i segmenti di scratch.">
          Canzone durante lo scratch <b>{settings.scratchDuckDb} dB</b>
          <input
            type="range"
            min={SCRATCH_DUCK_RANGE.min}
            max={SCRATCH_DUCK_RANGE.max}
            step={1}
            value={settings.scratchDuckDb}
            onInput={(e) => onSettings({ scratchDuckDb: Number(e.currentTarget.value) })}
          />
        </label>
        <label
          class="check"
          title="Solo nelle mappe senza eventi del crossfader e nella prova di scratch libero."
        >
          <input
            type="checkbox"
            checked={settings.faderCutsScratch}
            onChange={(e) => onSettings({ faderCutsScratch: e.currentTarget.checked })}
          />
          Crossfader a sinistra = scratch muto (mappe senza crossfader)
        </label>
        <label class="check">
          <input
            type="checkbox"
            checked={settings.scratchFree}
            onChange={(e) => onSettings({ scratchFree: e.currentTarget.checked })}
          />
          Scratch libero anche fuori dai segmenti (senza punti)
        </label>
      </div>
    </details>
  );
}
