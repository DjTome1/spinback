/**
 * Calibration: free scratch (spec §12, M5). Scratch a built-in sound with the platter and
 * tune the sensitivity (`scratchGain`) and volume live; strokes are counted with the
 * calibrated dead zone/threshold/direction, so direction and threshold can be checked too.
 */
import { useEffect, useRef, useState } from 'preact/hooks';
import { getAudioEngine } from '../../audio/engine';
import { builtinFragment, ScratchVoice } from '../../audio/scratch';
import { BUILTIN_LABEL, BUILTIN_SAMPLES, type BuiltinSample } from '../../core/audio/synth';
import { normalizeCalibration } from '../../core/controller/calibration';
import { SCRATCH_GAIN_RANGE, type GameSettings } from '../../core/game/settings';
import { StrokeDetector } from '../../core/game/strokes';
import { getController } from '../../input/controller';
import { useController } from '../useController';
import { useFrameTick } from '../useFrameTick';
import { useSuspendMenuNav } from '../menuNav';

interface Props {
  settings: GameSettings;
  onSettings: (patch: Partial<GameSettings>) => void;
}

export function FreeScratchTest({ settings, onSettings }: Props) {
  const state = useController();
  const [running, setRunning] = useState(false);
  const [sample, setSample] = useState<BuiltinSample>('ahh');
  const [error, setError] = useState<string | null>(null);
  const live = useRef({ v: 0, up: 0, down: 0, last: 0 as 0 | 1 | -1 });
  const voice = useRef<ScratchVoice | null>(null);
  const settingsRef = useRef(settings);
  settingsRef.current = settings;
  useFrameTick(running);
  // While scratching, the turntable buttons should not move around the menus.
  useSuspendMenuNav(running);

  useEffect(() => {
    voice.current?.setVolume(settings.scratchVolume);
  }, [settings.scratchVolume]);

  useEffect(() => {
    const v = voice.current;
    if (!v || !running) return;
    if (!v.has(sample)) v.load(sample, builtinFragment(sample, getAudioEngine().ctx.sampleRate));
    v.select(sample);
  }, [sample, running]);

  useEffect(() => {
    if (!running) return;
    const controller = getController();
    const cal = normalizeCalibration(controller.state.profile?.calibration);
    const detector = new StrokeDetector({
      deadzone: cal.platterDeadzone,
      threshold: cal.scratchThreshold,
      invert: cal.platterInvert,
    });
    const stats = live.current;
    const count = (dir: 1 | -1) => {
      if (dir > 0) stats.up++;
      else stats.down++;
      stats.last = dir;
    };
    const off = controller.subscribe((m) => {
      if (m.type === 'buttonDown' && (m.button === 'red' || m.button === 'start')) {
        setRunning(false);
        return;
      }
      if (m.type !== 'platter') return;
      const v = cal.platterInvert ? -m.value : m.value;
      stats.v = v;
      voice.current?.setRate(
        Math.abs(v) <= cal.platterDeadzone ? 0 : v * settingsRef.current.scratchGain,
      );
      for (const s of detector.feed(controller.toPerf(m.tUs), m.value)) count(s.dir);
    });
    const timer = window.setInterval(() => {
      for (const s of detector.poll(performance.now())) count(s.dir);
    }, 20);
    return () => {
      off();
      window.clearInterval(timer);
    };
  }, [running]);

  useEffect(() => () => voice.current?.destroy(), []);

  const start = async () => {
    setError(null);
    try {
      const engine = getAudioEngine();
      await engine.resume();
      engine.stop();
      if (!voice.current) {
        const v = await ScratchVoice.create(engine);
        v.setVolume(settings.scratchVolume);
        voice.current = v;
      }
      live.current = { v: 0, up: 0, down: 0, last: 0 };
      setRunning(true);
    } catch (e) {
      setError(`suono dello scratch non disponibile: ${String(e)}`);
    }
  };

  const stop = () => {
    voice.current?.setRate(0);
    voice.current?.select(null);
    setRunning(false);
  };

  const s = live.current;
  const pos = (Math.max(-1, Math.min(1, s.v)) + 1) / 2;

  return (
    <section class="calib-step">
      <h3>Scratch libero</h3>
      <p>
        Gira il piatto e ascolta: il suono deve andare avanti e indietro seguendo la mano, senza
        click. Regola la <b>sensibilità</b> finché un movimento normale suona a velocità naturale.
        Controlla anche che gli scratch in su contino come «su».
      </p>
      {state.status !== 'connected' && (
        <p class="notice small">
          Il giradischi non è collegato: questa prova ha bisogno del piatto.
        </p>
      )}
      <div class="options">
        <label>
          Suono
          <select
            value={sample}
            onChange={(e) => setSample(e.currentTarget.value as BuiltinSample)}
          >
            {BUILTIN_SAMPLES.map((n) => (
              <option key={n} value={n}>
                {BUILTIN_LABEL[n]}
              </option>
            ))}
          </select>
        </label>
        <label>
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
      </div>
      {running ? (
        <>
          <div class="bar">
            <div
              class="fill"
              style={{
                left: `${Math.min(0.5, pos) * 100}%`,
                width: `${Math.abs(pos - 0.5) * 100}%`,
              }}
            />
            <div class="needle" style={{ left: `${pos * 100}%` }} />
          </div>
          <p>
            Colpi riconosciuti: su <b>{s.up}</b> · giù <b>{s.down}</b>
            {s.last !== 0 && <> · ultimo: {s.last > 0 ? '↑ su' : '↓ giù'}</>}
          </p>
          <button onClick={stop}>Ferma (rosso o Start)</button>
        </>
      ) : (
        <button class="primary" onClick={() => void start()}>
          Inizia a scratchare
        </button>
      )}
      {error && <p class="error small">{error}</p>}
    </section>
  );
}
