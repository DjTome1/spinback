/**
 * Calibration step 1 (spec §11.2): checks the mapping live and measures fader ends, knob
 * ends (only for knobs with end stops), platter dead zone, scratch threshold and direction.
 * Saved into `controller-profile.json` (fader/knob raw ends + `calibration`).
 */
import { tr } from '../../core/i18n';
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
  faderMin: {
    title: tr('calibration.faderLeft'),
    text: tr('calibration.moveTheCrossfaderAllTheWay'),
    ms: 800,
  },
  faderCenter: {
    title: tr('calibration.faderCentre'),
    text: tr('calibration.moveTheCrossfaderToTheCentre'),
    ms: 800,
  },
  faderMax: {
    title: tr('calibration.faderRight'),
    text: tr('calibration.moveTheCrossfaderAllTheWay2'),
    ms: 800,
  },
  knobMin: {
    title: tr('calibration.knobAtMinimum'),
    text: tr('calibration.turnTheEffectsKnobAllThe'),
    ms: 800,
  },
  knobMax: {
    title: tr('calibration.knobAtMaximum'),
    text: tr('calibration.turnTheEffectsKnobAllThe2'),
    ms: 800,
  },
  still: {
    title: tr('calibration.platterAtRest'),
    text: tr('calibration.doNotTouchThePlatterFor'),
    ms: 2000,
  },
  scratches: {
    title: tr('calibration.5NormalScratches'),
    text: tr('calibration.make5ScratchesBackAndForth'),
    ms: 10_000,
  },
  up: {
    title: tr('calibration.upDirection'),
    text: tr('calibration.make3Or4ScratchesUp'),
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
          return fail(id, tr('calibration.onlyMovementsSeenMoveThe', { count: strokes.length }));
        setMeasures((m) => ({
          ...m,
          threshold: scratchThreshold(strokes, deadzone),
          strokes: strokes.length,
        }));
      } else if (id === 'up') {
        const dir = movementDirection(platter, deadzone);
        if (dir === 0) return fail(id, tr('calibration.directionNotClearScratchUpOnly'));
        setMeasures((m) => ({ ...m, invert: dir < 0 }));
      } else {
        if (rawValues.length === 0)
          return fail(id, tr('calibration.noReadingsFromTheControllerIs'));
        setMeasures((m) => ({ ...m, [id]: Math.round(median(rawValues)) }));
      }
    }
  };

  const describe = (id: StepId): string | null => {
    const m = measures;
    switch (id) {
      case 'still':
        return m.deadzone !== undefined
          ? tr('calibration.deadZone', { deadzone: (m.deadzone * 100).toFixed(1) })
          : null;
      case 'scratches':
        return m.threshold !== undefined
          ? tr('calibration.scratchThresholdMovements', {
              threshold: (m.threshold * 100).toFixed(0),
              strokes: m.strokes,
            })
          : null;
      case 'up':
        return m.invert !== undefined
          ? m.invert
            ? tr('calibration.upNegativeSpeedReversed')
            : tr('calibration.upPositiveSpeed')
          : null;
      default:
        return m[id] !== undefined ? tr('calibration.rawValue', { value: m[id] }) : null;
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
      setSaveMsg(tr('calibration.calibrationSavedIn', { path }));
    } catch (e) {
      setSaveMsg(tr('calibration.errorWhileSaving', { error: String(e) }));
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
      setSaveMsg(tr('calibration.turntableCalibrationRestoredTo'));
    } catch (e) {
      setSaveMsg(tr('calibration.errorWhileSaving', { error: String(e) }));
    }
  };

  return (
    <div class="calib-controller">
      <section class="calib-step">
        <h3>{tr('calibration.controlCheck')}</h3>
        <p class="muted small">{tr('calibration.pressEveryButtonAndMovePlatter')}</p>
        <LiveView session={session} />
      </section>

      <section class="calib-step">
        <h3>{tr('calibration.measurements')}</h3>
        <p class="muted small">{tr('calibration.forEachRowPlaceTheControl')}</p>
        {!knobHasEnds && knob && (
          <p class="muted small">{tr('calibration.theEffectsKnobTurnsWithoutEnd')}</p>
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
                  {result ? tr('calibration.repeat') : tr('calibration.measure')}
                </button>
              </li>
            );
          })}
        </ol>
        {faderError && <p class="error small">{tr('calibration.crossfader', { faderError })}</p>}
        <label class="check">
          <input
            type="checkbox"
            checked={lefty}
            onChange={(e) => setLefty(e.currentTarget.checked)}
          />{' '}
          {tr('calibration.leftHandedCrossfaderAndKnobTo')}
        </label>
        <div class="actions">
          <button class="primary" onClick={() => void save()} disabled={running !== null}>
            {tr('calibration.saveCalibration')}
          </button>
          {missing.length > 0 && (
            <span class="muted small">
              {tr('calibration.notMeasuredCurrentValuesAre', {
                map: missing.map((s) => STEP[s].title).join(', '),
              })}
            </span>
          )}
        </div>
        <div class="actions">
          {confirmReset ? (
            <span class="small">
              {tr('calibration.deadZoneScratchThreshold')}{' '}
              <button class="danger" onClick={() => void reset()}>
                {tr('calibration.yesRestore')}
              </button>{' '}
              <button onClick={() => setConfirmReset(false)}>{tr('calibration.cancel')}</button>
            </span>
          ) : (
            <button onClick={() => setConfirmReset(true)} disabled={running !== null}>
              {tr('calibration.restoreDefaultValues')}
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
