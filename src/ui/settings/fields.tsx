/** Option fields shared by the play panel and the settings screen. */
import { tr } from '../../core/i18n';
import { rich } from '../rich';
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
  song: tr('settings.asInTheChart'),
  builtin: tr('settings.builtInSounds'),
  user: tr('settings.mySamples'),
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
        {tr('settings.scratchSoundHoldTheButton', {
          sound: SOURCE_LABEL[settings.scratchSource].toLowerCase(),
          yesOrNo: scratchNeedsButton(settings, profile) ? tr('settings.yes') : tr('settings.no'),
        })}
      </summary>
      <div class="options">
        <label>
          <span title={tr('settings.asInTheChartTheSong')}>{tr('settings.scratchSound')}</span>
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
        <label title={tr('settings.whetherYouHaveToHoldThe')}>
          {tr('settings.scratchWithButton')}
          <select
            value={settings.scratchWithButton}
            onChange={(e) =>
              onSettings({
                scratchWithButton: e.currentTarget.value as GameSettings['scratchWithButton'],
              })
            }
          >
            <option value="auto">{tr('settings.automatic')}</option>
            <option value="on">{tr('settings.yes2')}</option>
            <option value="off">{tr('settings.no2')}</option>
          </select>
        </label>
        <label>
          {rich('settings.scratchVolume', {
            scratchVolume: Math.round(settings.scratchVolume * 100),
          })}
          <input
            type="range"
            min={0}
            max={1}
            step={0.05}
            value={settings.scratchVolume}
            onInput={(e) => onSettings({ scratchVolume: Number(e.currentTarget.value) })}
          />
        </label>
        <label title={tr('settings.howFastTheRecordPlaysFor')}>
          {rich('settings.sensitivity', { scratchGain: settings.scratchGain.toFixed(1) })}
          <input
            type="range"
            min={SCRATCH_GAIN_RANGE.min}
            max={SCRATCH_GAIN_RANGE.max}
            step={SCRATCH_GAIN_RANGE.step}
            value={settings.scratchGain}
            onInput={(e) => onSettings({ scratchGain: Number(e.currentTarget.value) })}
          />
        </label>
        <label title={tr('settings.howMuchTheSongGetsQuieter')}>
          {rich('settings.songWhileScratchingDb', { scratchDuckDb: settings.scratchDuckDb })}
          <input
            type="range"
            min={SCRATCH_DUCK_RANGE.min}
            max={SCRATCH_DUCK_RANGE.max}
            step={1}
            value={settings.scratchDuckDb}
            onInput={(e) => onSettings({ scratchDuckDb: Number(e.currentTarget.value) })}
          />
        </label>
        <label class="check" title={tr('settings.onlyInMapsWithoutCrossfader')}>
          <input
            type="checkbox"
            checked={settings.faderCutsScratch}
            onChange={(e) => onSettings({ faderCutsScratch: e.currentTarget.checked })}
          />
          {tr('settings.crossfaderLeftScratchMutedMaps')}
        </label>
        <label class="check">
          <input
            type="checkbox"
            checked={settings.scratchFree}
            onChange={(e) => onSettings({ scratchFree: e.currentTarget.checked })}
          />
          {tr('settings.freeScratchOutsideTheSegments')}
        </label>
      </div>
    </details>
  );
}
