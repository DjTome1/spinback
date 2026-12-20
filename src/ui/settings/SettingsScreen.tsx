/**
 * Settings (spec §11.4) in tabs: game and scratch, graphics, audio, controls, general.
 * Every option is saved at once in settings.json (`game`); the map folders in `mapFolders`.
 */
import { currentLanguage, LANGUAGES, tr } from '../../core/i18n';
import { rich } from '../rich';
import { keyLabel } from '../keyLabel';
import { useEffect, useState } from 'preact/hooks';
import { PROFILES, type Profile } from '../../core/convert/params';
import { TIMINGS, TIMING_LABEL, TIMING_WINDOWS } from '../../core/game/judge';
import {
  AUDIO_LATENCIES,
  DEFAULT_GAME_SETTINGS,
  RESERVED_KEYS,
  SCENE_QUALITIES,
  SCROLL_SPEED_RANGE,
  type AudioLatency,
  type GameSettings,
  type SceneQualitySetting,
} from '../../core/game/settings';
import { appDataDir } from '../../input/hidBridge';
import { loadSettings, pickFolders, setMapFolders } from '../library/libraryApi';
import { OffsetField, ScratchOptions } from './fields';
import { HudSection } from './HudSection';

export type SettingsTab = 'game' | 'graphics' | 'audio' | 'controls' | 'general';
const SETTINGS_TABS: SettingsTab[] = ['game', 'graphics', 'audio', 'controls', 'general'];
const TAB_LABEL: Record<SettingsTab, string> = {
  game: tr('settings.tabGame'),
  graphics: tr('settings.tabGraphics'),
  audio: tr('settings.audio'),
  controls: tr('settings.tabControls'),
  general: tr('settings.tabGeneral'),
};
/** The tab open the last time, kept while the app runs. */
let lastTab: SettingsTab = 'game';

interface Props {
  settings: GameSettings;
  onSettings: (patch: Partial<GameSettings>) => void;
  /** The map folders changed: the library must scan again. */
  onFoldersChanged: () => void;
  onOpenCalibration: () => void;
  /** Opened for something in this tab. */
  initialTab?: SettingsTab | null;
}

const PROFILE_LABEL: Record<Profile | 'auto', string> = {
  auto: tr('settings.automaticFromTheStars'),
  easy: 'Easy',
  medium: 'Medium',
  hard: 'Hard',
  expert: 'Expert',
};
const LATENCY_LABEL: Record<AudioLatency, string> = {
  interactive: tr('settings.minimalRecommended'),
  balanced: tr('settings.medium'),
  playback: tr('settings.highIfTheAudioCrackles'),
};
const SCENE_LABEL: Record<SceneQualitySetting, string> = {
  high: tr('settings.full'),
  low: tr('settings.lightSlowerPcs'),
  off: tr('settings.offPlainBackground'),
};
/** Also in English, for who opened the app in a language they cannot read. */
const LANGUAGE_TITLE =
  currentLanguage() === 'en' ? 'Language' : `${tr('settings.language')} / Language`;
const LANE_NAME = [tr('settings.green'), tr('settings.red'), tr('settings.blue')];

export function SettingsScreen({
  settings,
  onSettings,
  onFoldersChanged,
  onOpenCalibration,
  initialTab,
}: Props) {
  const [tab, setTab] = useState<SettingsTab>(initialTab ?? lastTab);
  lastTab = tab;
  const [folders, setFolders] = useState<string[]>([]);
  const [dataDir, setDataDir] = useState('');
  const [error, setError] = useState<string | null>(null);
  useEffect(() => {
    loadSettings()
      .then((s) => setFolders(s.mapFolders))
      .catch((e) => setError(String(e)));
    appDataDir()
      .then(setDataDir)
      .catch(() => undefined);
  }, []);
  const updateFolders = async (next: string[]) => {
    try {
      const s = await setMapFolders(next);
      setFolders(s.mapFolders);
      onFoldersChanged();
    } catch (e) {
      setError(String(e));
    }
  };

  return (
    <div class="settings-screen settings-tabs">
      {error && <p class="error">{error}</p>}

      <nav class="tabs" data-nav-tabs>
        {SETTINGS_TABS.map((t) => (
          <button key={t} class={tab === t ? 'active' : ''} onClick={() => setTab(t)}>
            {TAB_LABEL[t]}
          </button>
        ))}
      </nav>
      {tab === 'game' && (
        <>
          <section>
            <h3>{tr('settings.game')}</h3>
            <div class="settings-grid">
              <label>
                {tr('settings.defaultProfile')}
                <select
                  value={settings.profile}
                  onChange={(e) =>
                    onSettings({ profile: e.currentTarget.value as Profile | 'auto' })
                  }
                >
                  {(['auto', ...PROFILES] as const).map((p) => (
                    <option key={p} value={p}>
                      {PROFILE_LABEL[p]}
                    </option>
                  ))}
                </select>
              </label>
              <label>
                {tr('settings.timing')}
                <select
                  value={settings.timing}
                  onChange={(e) =>
                    onSettings({ timing: e.currentTarget.value as GameSettings['timing'] })
                  }
                >
                  {TIMINGS.map((t) => (
                    <option key={t} value={t}>
                      {tr('settings.ms', {
                        precision: TIMING_LABEL[t],
                        perfect: TIMING_WINDOWS[t].perfect,
                        great: TIMING_WINDOWS[t].great,
                        good: TIMING_WINDOWS[t].good,
                      })}
                    </option>
                  ))}
                </select>
              </label>
              <label>
                {rich('settings.noteSpeed', { scrollSpeed: settings.scrollSpeed })}
                <input
                  type="range"
                  min={SCROLL_SPEED_RANGE.min}
                  max={SCROLL_SPEED_RANGE.max}
                  step={SCROLL_SPEED_RANGE.step}
                  value={settings.scrollSpeed}
                  onInput={(e) => onSettings({ scrollSpeed: Number(e.currentTarget.value) })}
                />
              </label>
              <label class="check">
                <input
                  type="checkbox"
                  checked={settings.euphoria}
                  onChange={(e) => onSettings({ euphoria: e.currentTarget.checked })}
                />
                {tr('settings.euphoriaWhitePhrasesEuphoria')}
              </label>
              <label class="check">
                <input
                  type="checkbox"
                  checked={settings.effects}
                  onChange={(e) => onSettings({ effects: e.currentTarget.checked })}
                />
                {tr('settings.knobZonesHardExpertTurnThe')}
              </label>
              <label class="check">
                <input
                  type="checkbox"
                  checked={settings.preview}
                  onChange={(e) => onSettings({ preview: e.currentTarget.checked })}
                />
                {tr('settings.automaticAudioPreviewInTheSong')}
              </label>
            </div>
          </section>
          <section>
            <h3>{tr('settings.scratchAndCrossfader')}</h3>
            <ScratchOptions settings={settings} onSettings={onSettings} profile="hard" open />
          </section>
        </>
      )}
      {tab === 'graphics' && (
        <>
          <section>
            <h3>{tr('settings.menusAndGraphics')}</h3>
            <div class="settings-grid">
              <label>
                {tr('settings.3dSceneInTheMenus')}
                <select
                  value={settings.sceneQuality}
                  onChange={(e) =>
                    onSettings({ sceneQuality: e.currentTarget.value as SceneQualitySetting })
                  }
                >
                  {SCENE_QUALITIES.map((q) => (
                    <option key={q} value={q}>
                      {SCENE_LABEL[q]}
                    </option>
                  ))}
                </select>
              </label>
              <label>
                {rich('settings.volumeOfPreviewsAndMenuMusic', {
                  previewVolume: Math.round(settings.previewVolume * 100),
                })}
                <input
                  type="range"
                  min={0}
                  max={1}
                  step={0.05}
                  value={settings.previewVolume}
                  onInput={(e) => onSettings({ previewVolume: Number(e.currentTarget.value) })}
                />
              </label>
              <label class="check">
                <input
                  type="checkbox"
                  checked={settings.menuMusic}
                  onChange={(e) => onSettings({ menuMusic: e.currentTarget.checked })}
                />
                {tr('settings.musicInTheMainMenuA')}
              </label>
            </div>
          </section>
          <HudSection settings={settings} onSettings={onSettings} />
        </>
      )}
      {tab === 'audio' && (
        <>
          <section>
            <h3>{tr('settings.audio')}</h3>
            <div class="settings-grid">
              <label>
                {rich('settings.volume', { volume: Math.round(settings.volume * 100) })}
                <input
                  type="range"
                  min={0}
                  max={1}
                  step={0.05}
                  value={settings.volume}
                  onInput={(e) => onSettings({ volume: Number(e.currentTarget.value) })}
                />
              </label>
              <OffsetField
                label={tr('settings.audioOffsetMs')}
                title={tr('settings.measuredInCalibrationMetronome')}
                value={settings.audioOffsetMs}
                onChange={(audioOffsetMs) => onSettings({ audioOffsetMs })}
              />
              <OffsetField
                label={tr('settings.visualOffsetMs')}
                title={tr('settings.measuredInCalibrationNotes')}
                value={settings.visualOffsetMs}
                onChange={(visualOffsetMs) => onSettings({ visualOffsetMs })}
              />
              <label title={tr('settings.latencyOfTheWindowsAudioOutput')}>
                {tr('settings.audioLatencyFromTheNextStart')}
                <select
                  value={settings.audioLatency}
                  onChange={(e) =>
                    onSettings({ audioLatency: e.currentTarget.value as AudioLatency })
                  }
                >
                  {AUDIO_LATENCIES.map((l) => (
                    <option key={l} value={l}>
                      {LATENCY_LABEL[l]}
                    </option>
                  ))}
                </select>
              </label>
            </div>
            <p class="muted small">{tr('settings.theSizeOfTheAudioBuffer')}</p>
          </section>
        </>
      )}
      {tab === 'controls' && (
        <>
          <section>
            <h3>{tr('settings.turntable')}</h3>
            <p class="muted small">{tr('settings.buttonMappingPlatterDeadZone')}</p>
            <button onClick={onOpenCalibration}>{tr('settings.openCalibration')}</button>
          </section>
          <KeySettings settings={settings} onSettings={onSettings} />
        </>
      )}
      {tab === 'general' && (
        <>
          <section>
            <h3>{LANGUAGE_TITLE}</h3>
            <div class="settings-grid">
              <label title={tr('settings.languageNote')}>
                {tr('settings.language')}
                <select
                  value={settings.language}
                  onChange={(e) =>
                    onSettings({ language: e.currentTarget.value as GameSettings['language'] })
                  }
                >
                  <option value="auto">{tr('settings.languageAuto')}</option>
                  {Object.entries(LANGUAGES).map(([id, l]) => (
                    <option key={id} value={id}>
                      {l.name}
                    </option>
                  ))}
                </select>
              </label>
            </div>
          </section>
          <section>
            <h3>{tr('settings.mapFolders')}</h3>
            <p class="muted small">{rich('settings.theFoldersWithYourOsuMaps')}</p>
            <ul class="folder-list">
              {folders.map((f) => (
                <li key={f}>
                  <code>{f}</code>{' '}
                  <button onClick={() => void updateFolders(folders.filter((x) => x !== f))}>
                    {tr('settings.remove')}
                  </button>
                </li>
              ))}
              {folders.length === 0 && <li class="muted">{tr('settings.noFolders')}</li>}
            </ul>
            <button
              onClick={async () => {
                const picked = await pickFolders();
                if (picked.length) await updateFolders([...folders, ...picked]);
              }}
            >
              {tr('settings.addFolder')}
            </button>{' '}
            {folders.length > 0 && (
              <button onClick={onFoldersChanged} title={tr('settings.lookForNewOrChangedMaps')}>
                {tr('settings.scanTheLibraryAgain')}
              </button>
            )}
          </section>
          <section>
            <h3>{tr('settings.appData')}</h3>
            <p class="small">
              {rich('settings.settingsTurntableProfileEdited', {
                dataDir: dataDir || '%APPDATA%\\Spinback',
              })}
            </p>
          </section>
        </>
      )}
    </div>
  );
}

function KeySettings({ settings, onSettings }: Pick<Props, 'settings' | 'onSettings'>) {
  /** [lane, slot] waiting for a key. */
  const [waiting, setWaiting] = useState<[number, number] | null>(null);
  const [message, setMessage] = useState<string | null>(null);
  useEffect(() => {
    if (!waiting) return;
    const onKey = (e: KeyboardEvent) => {
      e.preventDefault();
      e.stopPropagation();
      // Green and the cross of the turntable are not keys.
      if (!e.isTrusted && e.code !== 'Escape') return;
      if (e.code === 'Escape') {
        setWaiting(null);
        return;
      }
      if (RESERVED_KEYS.includes(e.code)) {
        setMessage(tr('settings.isAlreadyUsedByTheGame', { code: keyLabel(e.code) }));
        return;
      }
      const [lane, slot] = waiting;
      const keys = settings.keys.map((k) => k.filter((c) => c !== e.code)) as GameSettings['keys'];
      const laneKeys = [...keys[lane]!];
      laneKeys[slot] = e.code;
      keys[lane] = laneKeys.filter(Boolean);
      onSettings({ keys });
      setMessage(null);
      setWaiting(null);
    };
    window.addEventListener('keydown', onKey, true);
    return () => window.removeEventListener('keydown', onKey, true);
  }, [waiting, settings.keys]);

  return (
    <section>
      <h3>{tr('settings.laneKeys')}</h3>
      <p class="muted small">{tr('settings.twoKeysPerLaneFixedEsc')}</p>
      <div class="key-grid">
        {LANE_NAME.map((name, lane) => (
          <div key={lane} class={`key-lane l${lane}`}>
            <span>{name}</span>
            {[0, 1].map((slot) => {
              const code = settings.keys[lane]?.[slot];
              const isWaiting = waiting?.[0] === lane && waiting[1] === slot;
              return (
                <button
                  key={slot}
                  class={isWaiting ? 'active' : ''}
                  onClick={() => setWaiting([lane, slot])}
                >
                  {isWaiting ? tr('settings.pressAKey') : code ? keyLabel(code) : '—'}
                </button>
              );
            })}
          </div>
        ))}
        <button onClick={() => onSettings({ keys: DEFAULT_GAME_SETTINGS.keys })}>
          {tr('settings.restoreSDFJK')}
        </button>
      </div>
      {message && <p class="warn small">{message}</p>}
    </section>
  );
}
