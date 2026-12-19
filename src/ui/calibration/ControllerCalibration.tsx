/**
 * Calibration step 1 (spec §11.2): checks the mapping live and measures fader ends, knob
 * ends (only for knobs with end stops), platter dead zone, scratch threshold and direction.
 * Saved into `controller-profile.json` (fader/knob raw ends + `calibration`).
 */
import { useEffect, useMemo, useRef, useState } from 'preact/hooks';
import {
  DEFAULT_CALIBRATION,
  checkFaderEnds,
  detectStrokes,
  median,
  movementDirection,
  normalizeCalibration,
  scratchThreshold,
  stillDeadzone,
  type ControllerCalibration,
  type TimedValue,
} from '../../core/controller/calibration';
import {
  readAxisRaw,
  type AxisMapping,
  type ControllerProfile,
} from '../../core/controller/profile';
import { getController } from '../../input/controller';
import { saveProfile } from '../../input/hidBridge';
import { HidSession } from '../../input/hidSession';
import { LiveView } from '../inspector/LiveView';
import { useFrameTick } from '../useFrameTick';

type RawStep = 'faderMin' | 'faderCenter' | 'faderMax' | 'knobMin' | 'knobMax';
type PlatterStep = 'still' | 'scratches' | 'up';
type StepId = RawStep | PlatterStep;

const STEP: Record<StepId, { title: string; text: string; ms: number }> = {
  faderMin: { title: 'Fader a sinistra', text: 'Porta il crossfader tutto a sinistra.', ms: 800 },
  faderCenter: {
    title: 'Fader al centro',
    text: 'Porta il crossfader al centro (lo scatto).',
    ms: 800,
  },
  faderMax: { title: 'Fader a destra', text: 'Porta il crossfader tutto a destra.', ms: 800 },
  knobMin: {
    title: 'Manopola al minimo',
    text: 'Gira la manopola effetti tutta a sinistra.',
    ms: 800,
  },
  knobMax: {
    title: 'Manopola al massimo',
    text: 'Gira la manopola effetti tutta a destra.',
    ms: 800,
  },
  still: {
    title: 'Piatto fermo',
    text: 'Non toccare il piatto per 2 secondi (misuro il rumore a riposo).',
    ms: 2000,
  },
  scratches: {
    title: '5 scratch normali',
    text: 'Fai 5 scratch avanti e indietro come li faresti giocando (né piano né fortissimo).',
    ms: 10_000,
  },
  up: {
    title: 'Direzione «su»',
    text: 'Fai 3 o 4 scratch solo IN SU: spingi il disco in avanti, lontano da te, e torna a mano alzata.',
    ms: 4000,
  },
};

interface Measures {
  faderMin?: number;
  faderCenter?: number;
  faderMax?: number;
  knobMin?: number;
  knobMax?: number;
  deadzone?: number;
  threshold?: number;
  strokes?: number;
  invert?: boolean;
}

interface Props {
  profile: ControllerProfile;
}

export function ControllerCalibration({ profile }: Props) {
  const controller = getController();
  const session = useMemo(() => new HidSession(), []);
  const latestRaw = useRef<number[]>([]);
  const [running, setRunning] = useState<StepId | null>(null);
  const [progress, setProgress] = useState(0);
  const [measures, setMeasures] = useState<Measures>({});
  const [errors, setErrors] = useState<Partial<Record<StepId, string>>>({});
  const [lefty, setLefty] = useState(normalizeCalibration(profile.calibration).lefty);
  const [saveMsg, setSaveMsg] = useState<string | null>(null);
  const [confirmReset, setConfirmReset] = useState(false);
  useFrameTick(true);

  const fader = profile.axes.fader;
  const knob = profile.axes.knob;
  const knobHasEnds = !!knob && !knob.wraps;
  const current = normalizeCalibration(profile.calibration);

  useEffect(() => {
    const releaseRaw = controller.wantRaw();
    session.decoding = true;
    const off = controller.subscribe((m) => {
      if (m.type === 'raw') latestRaw.current = m.data;
      session.handle(m);
    });
    return () => {
      off();
      releaseRaw();
    };
  }, [controller, session]);

  const steps: StepId[] = [
    ...(fader ? (['faderMin', 'faderCenter', 'faderMax'] as const) : []),
    ...(knobHasEnds ? (['knobMin', 'knobMax'] as const) : []),
    'still',
    'scratches',
    'up',
  ];

  const fail = (id: StepId, msg: string) => setErrors((e) => ({ ...e, [id]: msg }));

  const measure = (id: StepId) => {
    if (running) return;
    setErrors((e) => ({ ...e, [id]: undefined }));
    setSaveMsg(null);
    setRunning(id);
    setProgress(0);
    const rawValues: number[] = [];
    const platter: TimedValue[] = [];
    const axis: AxisMapping | undefined = id.startsWith('fader')
      ? fader
      : id.startsWith('knob')
        ? knob
        : undefined;
    const deadzone = measures.deadzone ?? current.platterDeadzone;
    if (axis && latestRaw.current.length) {
      const v = readAxisRaw(latestRaw.current, axis);
      if (v !== undefined) rawValues.push(v);
    }
    const t0 = performance.now();
    // Platter events arrive on change only: start from the value in effect now.
    platter.push({ t: t0, v: session.platter });
    let done = false;
    const off = controller.subscribe((m) => {
      if (m.type === 'raw' && axis) {
        const v = readAxisRaw(m.data, axis);
        if (v !== undefined) rawValues.push(v);
      } else if (m.type === 'platter') {
        platter.push({ t: controller.toPerf(m.tUs), v: m.value });
        // Enough scratches: stop early.
        if (id === 'scratches' && detectStrokes(platter, deadzone).length >= 10) finish();
      }
    });
    const timer = window.setInterval(() => {
      const p = (performance.now() - t0) / STEP[id].ms;
      setProgress(Math.min(1, p));
      if (p >= 1) finish();
    }, 50);

    function finish() {
      if (done) return;
      done = true;
      off();
      window.clearInterval(timer);
      setRunning(null);
      setProgress(0);
      if (id === 'still') {
        setMeasures((m) => ({ ...m, deadzone: stillDeadzone(platter, performance.now()) }));
      } else if (id === 'scratches') {
        const strokes = detectStrokes(platter, deadzone);
        if (strokes.length < 4)
          return fail(
            id,
            `ho visto solo ${strokes.length} movimenti: muovi il piatto un po’ di più`,
          );
        setMeasures((m) => ({
          ...m,
          threshold: scratchThreshold(strokes, deadzone),
          strokes: strokes.length,
        }));
      } else if (id === 'up') {
        const dir = movementDirection(platter, deadzone);
        if (dir === 0)
          return fail(
            id,
            'direzione non chiara: fai gli scratch solo in su, staccando la mano al ritorno',
          );
        setMeasures((m) => ({ ...m, invert: dir < 0 }));
      } else {
        if (rawValues.length === 0) return fail(id, 'nessuna lettura dal controller: è collegato?');
        setMeasures((m) => ({ ...m, [id]: Math.round(median(rawValues)) }));
      }
    }
  };

  const describe = (id: StepId): string | null => {
    const m = measures;
    switch (id) {
      case 'still':
        return m.deadzone !== undefined ? `zona morta ${(m.deadzone * 100).toFixed(1)}%` : null;
      case 'scratches':
        return m.threshold !== undefined
          ? `soglia scratch ${(m.threshold * 100).toFixed(0)}% (${m.strokes} movimenti)`
          : null;
      case 'up':
        return m.invert !== undefined
          ? m.invert
            ? 'su = velocità negativa (invertito)'
            : 'su = velocità positiva'
          : null;
      default:
        return m[id] !== undefined ? `valore grezzo ${m[id]}` : null;
    }
  };

  const faderEnds =
    fader && m3(measures.faderMin, measures.faderCenter, measures.faderMax)
      ? { min: measures.faderMin!, center: measures.faderCenter!, max: measures.faderMax! }
      : null;
  const faderError = faderEnds ? checkFaderEnds(faderEnds) : null;
  const missing = steps.filter((s) => describe(s) === null);

  const save = async () => {
    const calibration: ControllerCalibration = {
      platterDeadzone: measures.deadzone ?? current.platterDeadzone,
      scratchThreshold: measures.threshold ?? current.scratchThreshold,
      platterInvert: measures.invert ?? current.platterInvert,
      lefty,
      calibratedAt: new Date().toISOString(),
    };
    const axes = { ...profile.axes };
    if (fader && faderEnds && !faderError) axes.fader = { ...fader, ...faderEnds };
    if (knob && knobHasEnds && measures.knobMin !== undefined && measures.knobMax !== undefined)
      axes.knob = {
        ...knob,
        min: measures.knobMin,
        max: measures.knobMax,
        center: Math.round((measures.knobMin + measures.knobMax) / 2),
      };
    const next: ControllerProfile = { ...profile, axes, calibration };
    try {
      const path = await saveProfile(next);
      controller.setProfile(next);
      setSaveMsg(`Calibrazione salvata in ${path}`);
    } catch (e) {
      setSaveMsg(`Errore nel salvataggio: ${String(e)}`);
    }
  };

  /** Platter dead zone, scratch threshold, direction and lefty back to the defaults. */
  const reset = async () => {
    setConfirmReset(false);
    const next: ControllerProfile = { ...profile, calibration: { ...DEFAULT_CALIBRATION } };
    try {
      await saveProfile(next);
      controller.setProfile(next);
      setMeasures({});
      setLefty(DEFAULT_CALIBRATION.lefty);
      setSaveMsg('Calibrazione del giradischi riportata ai valori predefiniti.');
    } catch (e) {
      setSaveMsg(`Errore nel salvataggio: ${String(e)}`);
    }
  };

  return (
    <div class="calib-controller">
      <section class="calib-step">
        <h3>Prova dei comandi</h3>
        <p class="muted small">
          Premi ogni tasto e muovi piatto, fader e manopola: devono accendersi i comandi giusti. Se
          qualcosa non torna, rifai la mappatura nell’HID Inspector.
        </p>
        <LiveView session={session} />
      </section>

      <section class="calib-step">
        <h3>Misure</h3>
        <p class="muted small">
          Per ogni riga: metti il comando come indicato, poi premi «Misura» (anche col tasto verde
          del giradischi).
        </p>
        {!knobHasEnds && knob && (
          <p class="muted small">
            La manopola effetti gira senza fine corsa: non ha un minimo e un massimo da misurare, il
            gioco userà solo i suoi movimenti.
          </p>
        )}
        <ol class="measures">
          {steps.map((id) => {
            const result = describe(id);
            return (
              <li key={id} class={running === id ? 'running' : result ? 'done' : ''}>
                <div>
                  <b>{STEP[id].title}</b> <span class="muted small">{STEP[id].text}</span>
                  {running === id && (
                    <span class="recbar recording">
                      <span style={{ width: `${progress * 100}%` }} />
                    </span>
                  )}
                  {result && <div class="small ok">✓ {result}</div>}
                  {errors[id] && <div class="small error">{errors[id]}</div>}
                </div>
                <button onClick={() => measure(id)} disabled={running !== null}>
                  {result ? 'Ripeti' : 'Misura'}
                </button>
              </li>
            );
          })}
        </ol>
        {faderError && <p class="error small">Crossfader: {faderError}</p>}
        <label class="check">
          <input
            type="checkbox"
            checked={lefty}
            onChange={(e) => setLefty(e.currentTarget.checked)}
          />{' '}
          Mancino (crossfader e manopola a sinistra del piatto: il fader viene specchiato)
        </label>
        <div class="actions">
          <button class="primary" onClick={() => void save()} disabled={running !== null}>
            Salva calibrazione
          </button>
          {missing.length > 0 && (
            <span class="muted small">
              Non misurati: {missing.map((s) => STEP[s].title).join(', ')} (restano i valori
              attuali).
            </span>
          )}
        </div>
        <div class="actions">
          {confirmReset ? (
            <span class="small">
              Zona morta, soglia dello scratch, direzione e mancino tornano ai valori predefiniti
              (la mappatura dei tasti resta).{' '}
              <button class="danger" onClick={() => void reset()}>
                Sì, ripristina
              </button>{' '}
              <button onClick={() => setConfirmReset(false)}>Annulla</button>
            </span>
          ) : (
            <button onClick={() => setConfirmReset(true)} disabled={running !== null}>
              Ripristina i valori predefiniti
            </button>
          )}
        </div>
        {saveMsg && <p class="small">{saveMsg}</p>}
      </section>
    </div>
  );
}

function m3(a?: number, b?: number, c?: number): boolean {
  return a !== undefined && b !== undefined && c !== undefined;
}
