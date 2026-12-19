/** Game settings loaded from settings.json (`game` field) and saved on change. */
import { LATENCY_STORAGE_KEY } from '../audio/engine';
import { invoke } from '../native';
import { useCallback, useEffect, useRef, useState } from 'preact/hooks';
import {
  DEFAULT_GAME_SETTINGS,
  normalizeGameSettings,
  type GameSettings,
} from '../core/game/settings';
import { storeLanguage } from '../language';
import { loadSettings } from './library/libraryApi';

const SAVE_DELAY_MS = 400;

const save = (s: GameSettings) =>
  invoke('settings_set_value', { key: 'game', value: s }).catch((e) =>
    console.error('settings not saved', e),
  );

/** The audio engine reads the latency option at startup, before settings.json. */
function mirrorLatency(s: GameSettings) {
  try {
    window.localStorage.setItem(LATENCY_STORAGE_KEY, s.audioLatency);
  } catch {
    // storage unavailable: the default applies
  }
}

/** Settings, their updater, and whether settings.json was read (until then: defaults). */
export function useGameSettings(): [GameSettings, (patch: Partial<GameSettings>) => void, boolean] {
  const [settings, setSettings] = useState<GameSettings>(DEFAULT_GAME_SETTINGS);
  const [loaded, setLoaded] = useState(false);
  const timer = useRef<number | undefined>(undefined);

  useEffect(() => {
    loadSettings()
      .then((s) => {
        const loaded = normalizeGameSettings(s.game);
        mirrorLatency(loaded);
        // settings.json decides (localStorage may have been cleared).
        if (storeLanguage(loaded.language)) window.location.reload();
        setSettings(loaded);
      })
      .catch(() => undefined)
      .finally(() => setLoaded(true));
  }, []);

  const update = useCallback((patch: Partial<GameSettings>) => {
    setSettings((prev) => {
      const next = { ...prev, ...patch };
      mirrorLatency(next);
      window.clearTimeout(timer.current);
      if (next.language !== prev.language && storeLanguage(next.language))
        void save(next).then(() => window.location.reload());
      else timer.current = window.setTimeout(() => void save(next), SAVE_DELAY_MS);
      return next;
    });
  }, []);

  return [settings, update, loaded];
}
