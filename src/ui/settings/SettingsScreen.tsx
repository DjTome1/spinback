/**
 * Settings (spec §11.4): map folders, game, keys, audio, scratch and crossfader, data folder.
 * Every option is saved at once in settings.json (`game`); the map folders in `mapFolders`.
 */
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

interface Props {
  settings: GameSettings;
  onSettings: (patch: Partial<GameSettings>) => void;
  /** The map folders changed: the library must scan again. */
  onFoldersChanged: () => void;
  onOpenCalibration: () => void;
}

const PROFILE_LABEL: Record<Profile | 'auto', string> = {
  auto: 'Automatico (dalle stelle)',
  easy: 'Easy',
  medium: 'Medium',
  hard: 'Hard',
  expert: 'Expert',
};
const LATENCY_LABEL: Record<AudioLatency, string> = {
  interactive: 'Minima (consigliata)',
  balanced: 'Media',
  playback: 'Alta (se l’audio gracchia)',
};
const SCENE_LABEL: Record<SceneQualitySetting, string> = {
  high: 'Completa',
  low: 'Leggera (PC meno potenti)',
  off: 'Spenta (sfondo semplice)',
};
const LANE_NAME = ['Verde', 'Rosso', 'Blu'];

/** "KeyS" → "S", "Digit1" → "1", others as they are. */
export function keyLabel(code: string): string {
  if (code.startsWith('Key')) return code.slice(3);
  if (code.startsWith('Digit')) return code.slice(5);
  if (code.startsWith('Numpad')) return `Num ${code.slice(6)}`;
  return code;
}

export function SettingsScreen({
  settings,
  onSettings,
  onFoldersChanged,
  onOpenCalibration,
}: Props) {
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
    <div class="settings-screen" data-nav-root>
      {error && <p class="error">{error}</p>}

      <section>
        <h3>Cartelle delle mappe</h3>
        <p class="muted small">
          Le cartelle con le mappe di osu! (per esempio <code>osu!/Songs</code>) o con gli archivi{' '}
          <code>.osz</code>. Vengono solo lette, mai modificate.
        </p>
        <ul class="folder-list">
          {folders.map((f) => (
            <li key={f}>
              <code>{f}</code>{' '}
              <button onClick={() => void updateFolders(folders.filter((x) => x !== f))}>
                Rimuovi
              </button>
            </li>
          ))}
          {folders.length === 0 && <li class="muted">Nessuna cartella.</li>}
        </ul>
        <button
          onClick={async () => {
            const picked = await pickFolders();
            if (picked.length) await updateFolders([...folders, ...picked]);
          }}
        >
          Aggiungi cartella…
        </button>{' '}
        {folders.length > 0 && (
          <button
            onClick={onFoldersChanged}
            title="Cerca mappe nuove o cambiate (succede anche a ogni avvio)"
          >
            Riscansiona la libreria
          </button>
        )}
      </section>

      <section>
        <h3>Gioco</h3>
        <div class="settings-grid">
          <label>
            Profilo predefinito
            <select
              value={settings.profile}
              onChange={(e) => onSettings({ profile: e.currentTarget.value as Profile | 'auto' })}
            >
              {(['auto', ...PROFILES] as const).map((p) => (
                <option key={p} value={p}>
                  {PROFILE_LABEL[p]}
                </option>
              ))}
            </select>
          </label>
          <label>
            Precisione
            <select
              value={settings.timing}
              onChange={(e) =>
                onSettings({ timing: e.currentTarget.value as GameSettings['timing'] })
              }
            >
              {TIMINGS.map((t) => (
                <option key={t} value={t}>
                  {TIMING_LABEL[t]} (±{TIMING_WINDOWS[t].perfect}/{TIMING_WINDOWS[t].great}/
                  {TIMING_WINDOWS[t].good} ms)
                </option>
              ))}
            </select>
          </label>
          <label>
            Velocità delle note <b>{settings.scrollSpeed}</b>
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
            Euphoria (frasi azzurre; tasto Euphoria o Spazio = moltiplicatore ×2 per 8 battiti)
          </label>
          <label class="check">
            <input
              type="checkbox"
              checked={settings.effects}
              onChange={(e) => onSettings({ effects: e.currentTarget.checked })}
            />
            Zone della manopola (Hard/Expert: gira la manopola o tieni Q/E sulla banda viola)
          </label>
          <label class="check">
            <input
              type="checkbox"
              checked={settings.preview}
              onChange={(e) => onSettings({ preview: e.currentTarget.checked })}
            />
            Anteprima audio automatica nella selezione dei brani
          </label>
        </div>
      </section>

      <section>
        <h3>Menu e grafica</h3>
        <div class="settings-grid">
          <label>
            Scena 3D dei menu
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
            Volume di anteprime e musica del menu <b>{Math.round(settings.previewVolume * 100)}%</b>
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
            Musica nel menu principale (un brano a caso della libreria)
          </label>
        </div>
      </section>

      <HudSection settings={settings} onSettings={onSettings} />

      <KeySettings settings={settings} onSettings={onSettings} />

      <section>
        <h3>Audio</h3>
        <div class="settings-grid">
          <label>
            Volume <b>{Math.round(settings.volume * 100)}%</b>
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
            label="Offset audio (ms)"
            title="Si misura nella Calibrazione (metronomo)."
            value={settings.audioOffsetMs}
            onChange={(audioOffsetMs) => onSettings({ audioOffsetMs })}
          />
          <OffsetField
            label="Offset visivo (ms)"
            title="Si misura nella Calibrazione (note senza audio)."
            value={settings.visualOffsetMs}
            onChange={(visualOffsetMs) => onSettings({ visualOffsetMs })}
          />
          <label title="Latenza dell’uscita audio di Windows. Vale dal prossimo avvio dell’app.">
            Latenza audio (dal prossimo avvio)
            <select
              value={settings.audioLatency}
              onChange={(e) => onSettings({ audioLatency: e.currentTarget.value as AudioLatency })}
            >
              {AUDIO_LATENCIES.map((l) => (
                <option key={l} value={l}>
                  {LATENCY_LABEL[l]}
                </option>
              ))}
            </select>
          </label>
        </div>
        <p class="muted small">
          La dimensione del buffer audio non si può scegliere: WebView2 non lo permette, la latenza
          sopra è l’unica regolazione disponibile.
        </p>
      </section>

      <section>
        <h3>Scratch e crossfader</h3>
        <ScratchOptions settings={settings} onSettings={onSettings} profile="hard" open />
      </section>

      <section>
        <h3>Giradischi</h3>
        <p class="muted small">
          Mappatura dei tasti, zona morta del piatto, soglia dello scratch, direzione e opzione
          Mancino si regolano nella Calibrazione.
        </p>
        <button onClick={onOpenCalibration}>Apri la Calibrazione</button>
      </section>

      <section>
        <h3>Dati dell’app</h3>
        <p class="small">
          Impostazioni, profilo del giradischi, chart modificati, analisi audio e mappe estratte
          stanno in <code>{dataDir || '%APPDATA%\\Spinback'}</code>. I tuoi campioni per lo scratch
          vanno nella sottocartella <code>samples</code>.
        </p>
      </section>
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
      if (e.code === 'Escape') {
        setWaiting(null);
        return;
      }
      if (RESERVED_KEYS.includes(e.code)) {
        setMessage(`${keyLabel(e.code)} è già usato dal gioco: scegline un altro.`);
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
      <h3>Tasti delle corsie</h3>
      <p class="muted small">
        Due tasti per corsia. Fissi: Esc pausa, ↑/↓ scratch, ←/→ crossfader, Spazio euphoria, Q/E
        manopola, F1/F2 (o la rotella del mouse) volume, F3/F4 velocità.
      </p>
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
                  {isWaiting ? 'premi un tasto…' : code ? keyLabel(code) : '—'}
                </button>
              );
            })}
          </div>
        ))}
        <button onClick={() => onSettings({ keys: DEFAULT_GAME_SETTINGS.keys })}>
          Ripristina (S D F / J K L)
        </button>
      </div>
      {message && <p class="warn small">{message}</p>}
    </section>
  );
}
