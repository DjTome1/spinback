import { tr } from '../../core/i18n';
import { rich } from '../rich';
import { useEffect, useMemo, useRef, useState } from 'preact/hooks';
import {
  CAPTURE_VERSION,
  changedBytes,
  fromHex,
  toHex,
  type CaptureStep,
  type CapturedReport,
  type HidCapture,
} from '../../core/controller/capture';
import { hex, saveCapture, type HidDeviceInfo } from '../../input/hidBridge';
import type { HidSession } from '../../input/hidSession';
import { PREPARE_MS } from './steps';

interface StepDef {
  id: string;
  title: string;
  instruction: string;
  durationMs: number;
}

const tap = (id: string, name: string): StepDef => ({
  id,
  title: name,
  instruction: tr('inspector.pressAndReleaseThreeTimes', { name }),
  durationMs: 6500,
});
const chord = (id: string, names: string): StepDef => ({
  id,
  title: names,
  instruction: tr('inspector.pressTogetherHoldThemFor1', { names }),
  durationMs: 5000,
});
const move = (id: string, title: string, instruction: string, durationMs = 4000): StepDef => ({
  id,
  title,
  instruction,
  durationMs,
});

const STEPS: StepDef[] = [
  move('rest', tr('inspector.rest'), tr('inspector.doNotTouchAnything'), 3000),
  tap('green', tr('inspector.theGreenButton')),
  tap('red', tr('inspector.theRedButton')),
  tap('blue', tr('inspector.theBlueButton')),
  tap('euphoria', tr('inspector.theEuphoriaButton')),
  tap('start', 'START'),
  tap('select', 'SELECT'),
  tap('ps', tr('inspector.thePsButton')),
  tap('up', tr('inspector.theDPadUp')),
  tap('down', tr('inspector.theDPadDown')),
  tap('left', tr('inspector.theDPadLeft')),
  tap('right', tr('inspector.theDPadRight')),
  chord('green+red', tr('inspector.greenRed')),
  chord('red+blue', tr('inspector.redBlue')),
  chord('green+blue', tr('inspector.greenBlue')),
  chord('green+red+blue', tr('inspector.greenRedBlue')),
  move(
    'platter-fwd-slow',
    tr('inspector.platterForwardSlow'),
    tr('inspector.spinThePlatterForwardClockwise'),
  ),
  move(
    'platter-fwd-fast',
    tr('inspector.platterForwardFast'),
    tr('inspector.spinThePlatterForwardClockwise2'),
  ),
  move(
    'platter-bwd-slow',
    tr('inspector.platterBackwardSlow'),
    tr('inspector.spinThePlatterBackward'),
  ),
  move(
    'platter-bwd-fast',
    tr('inspector.platterBackwardFast'),
    tr('inspector.spinThePlatterBackward2'),
  ),
  move(
    'platter-scratch',
    tr('inspector.scratch'),
    tr('inspector.scratchBackAndForthQuicklyLike'),
    5000,
  ),
  move(
    'green+platter',
    tr('inspector.greenPlatter'),
    tr('inspector.holdGreenAndMeanwhileSpinThe'),
    5000,
  ),
  move(
    'fader-sweep',
    tr('inspector.crossfaderFullTravel'),
    tr('inspector.moveTheCrossfaderSlowlyFromFar'),
    7000,
  ),
  move(
    'fader-left',
    tr('inspector.crossfaderLeft'),
    tr('inspector.crossfaderAllTheWayLeftStill'),
    2000,
  ),
  move(
    'fader-center',
    tr('inspector.crossfaderCentre'),
    tr('inspector.crossfaderInTheCentreStill'),
    2000,
  ),
  move(
    'fader-right',
    tr('inspector.crossfaderRight'),
    tr('inspector.crossfaderAllTheWayRightStill'),
    2000,
  ),
  move('knob-sweep', tr('inspector.effectsKnob'), tr('inspector.turnTheEffectsKnobSlowly'), 8000),
];

type Phase = 'idle' | 'prepare' | 'recording' | 'review';

function fileStamp(d: Date): string {
  const p = (n: number) => String(n).padStart(2, '0');
  return `${d.getFullYear()}${p(d.getMonth() + 1)}${p(d.getDate())}-${p(d.getHours())}${p(d.getMinutes())}${p(d.getSeconds())}`;
}

/** Records raw reports for `ms` with timestamps relative to the start. */
function recordRaw(session: HidSession, ms: number): Promise<CapturedReport[]> {
  return new Promise((resolve) => {
    const t0 = performance.now();
    const out: CapturedReport[] = [];
    if (session.latest.length) out.push([0, toHex(session.latest)]);
    const off = session.onRaw((r) => {
      out.push([Math.round((performance.now() - t0) * 10) / 10, toHex(r)]);
    });
    setTimeout(() => {
      off();
      resolve(out);
    }, ms);
  });
}

function bits(mask: number): string {
  return mask.toString(2).padStart(8, '0');
}

interface Props {
  session: HidSession;
  device: HidDeviceInfo | null;
}

export function CaptureLog({ session, device }: Props) {
  const [idx, setIdx] = useState(0);
  const [phase, setPhase] = useState<Phase>('idle');
  const [steps, setSteps] = useState<Record<string, CaptureStep>>({});
  const [progress, setProgress] = useState(0);
  const [savedPath, setSavedPath] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const fileName = useMemo(() => `capture-${fileStamp(new Date())}.json`, []);
  const createdAt = useMemo(() => new Date().toISOString(), []);
  const busy = useRef(false);

  const step = STEPS[idx];
  const done = idx >= STEPS.length;

  const persist = async (all: Record<string, CaptureStep>) => {
    if (!device) return;
    const capture: HidCapture = {
      kind: 'spinback-hid-capture',
      version: CAPTURE_VERSION,
      createdAt,
      device: {
        vendorId: device.vendorId,
        productId: device.productId,
        product: device.product ?? undefined,
        usagePage: device.usagePage,
        usage: device.usage,
      },
      steps: STEPS.flatMap((s) => (all[s.id] ? [all[s.id]!] : [])),
    };
    try {
      setSavedPath(await saveCapture(fileName, JSON.stringify(capture)));
      setError(null);
    } catch (e) {
      setError(String(e));
    }
  };

  const start = async () => {
    if (!step || busy.current || !session.open) return;
    busy.current = true;
    setPhase('prepare');
    const t0 = performance.now();
    const total = PREPARE_MS + step.durationMs;
    const tick = setInterval(() => setProgress((performance.now() - t0) / total), 50);
    await new Promise((r) => setTimeout(r, PREPARE_MS));
    setPhase('recording');
    const reports = await recordRaw(session, step.durationMs);
    clearInterval(tick);
    setProgress(1);
    const next = {
      ...steps,
      [step.id]: {
        id: step.id,
        instruction: step.instruction,
        durationMs: step.durationMs,
        reports,
      },
    };
    setSteps(next);
    setPhase('review');
    busy.current = false;
    await persist(next);
  };

  const advance = () => {
    setPhase('idle');
    setProgress(0);
    setIdx((i) => i + 1);
  };

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (done || busy.current) return;
      const k = e.key.toLowerCase();
      if (k === 'enter') {
        e.preventDefault();
        if (phase === 'idle') void start();
        else if (phase === 'review') advance();
      } else if (k === 'r' && phase === 'review') {
        e.preventDefault();
        void start();
      } else if (k === 's' && (phase === 'idle' || phase === 'review')) {
        e.preventDefault();
        advance();
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  });

  if (!device || !session.open)
    return <p class="notice">{tr('inspector.firstOpenTheDongleInThe')}</p>;

  const rec = step ? steps[step.id] : undefined;
  const changes = rec ? changedBytes(rec.reports.map(([, h]) => fromHex(h))) : [];

  return (
    <div class="wizard">
      <p class="muted small">
        {tr('inspector.recordTheRawReportsWhileYou', { path: savedPath ? `: ${savedPath}` : '.' })}
      </p>
      {error && <p class="error">{error}</p>}
      <div class="stepper">
        {STEPS.map((s, i) => (
          <span
            key={s.id}
            class={`dot ${i === idx ? 'current' : ''} ${steps[s.id] ? 'done' : ''}`}
            title={s.title}
          />
        ))}
      </div>

      {done ? (
        <div>
          <h3>{tr('inspector.logCompleted')}</h3>
          <p>{rich('inspector.savedInAttachThisFileWhen', { savedPath })}</p>
          <button onClick={() => setIdx(0)}>{tr('inspector.backToTheFirstStep')}</button>
        </div>
      ) : (
        step && (
          <>
            <h3>
              {tr('inspector.step', { step: idx + 1, count: STEPS.length, title: step.title })}
            </h3>
            <p class="instruction">{step.instruction}</p>
            {(phase === 'prepare' || phase === 'recording') && (
              <div class="rec">
                <div class={`recbar ${phase}`}>
                  <div style={{ width: `${Math.min(1, progress) * 100}%` }} />
                </div>
                <p>{phase === 'prepare' ? tr('inspector.getReady') : tr('inspector.recording')}</p>
              </div>
            )}
            {phase === 'review' && rec && (
              <div class="result">
                <p class="muted small">
                  {tr('inspector.reportsReceived', { count: rec.reports.length })}
                </p>
                {changes.length === 0 ? (
                  <p class="warn">{tr('inspector.noByteChanged')}</p>
                ) : (
                  <table class="summary">
                    <tbody>
                      {changes.map((c) => (
                        <tr key={c.byte}>
                          <td>{tr('inspector.byte', { byte: c.byte })}</td>
                          <td>
                            <code>{tr('inspector.bit', { bits: bits(c.mask) })}</code>
                          </td>
                          <td class="muted small">
                            {tr('inspector.values', { map: c.values.map((v) => hex(v)).join(' ') })}
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                )}
              </div>
            )}
            <div class="actions">
              {phase === 'idle' && (
                <button class="primary" onClick={() => void start()}>
                  {tr('inspector.recordEnter')}
                </button>
              )}
              {phase === 'review' && (
                <>
                  <button class="primary" onClick={advance}>
                    {tr('inspector.nextEnter')}
                  </button>
                  <button onClick={() => void start()}>{tr('inspector.repeatR')}</button>
                </>
              )}
              {(phase === 'idle' || phase === 'review') && (
                <button onClick={advance}>{tr('inspector.skipS')}</button>
              )}
            </div>
          </>
        )
      )}
    </div>
  );
}
