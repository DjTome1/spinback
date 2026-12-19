import { useEffect, useMemo, useRef, useState } from 'preact/hooks';
import type { AxisDetection, ButtonCandidate, Report } from '../../core/controller/detect';
import {
  BUTTON_IDS,
  type AxisMapping,
  type ButtonId,
  type ControllerProfile,
} from '../../core/controller/profile';
import {
  analyzeRecordings,
  assembleProfile,
  OPTIONAL_STEPS,
  profileWarnings,
  STEP_ORDER,
  type ButtonChoices,
  type Recordings,
  type StepId,
} from '../../core/controller/wizard';
import { hex, saveProfile, type HidDeviceInfo } from '../../input/hidBridge';
import type { HidSession } from '../../input/hidSession';
import { PREPARE_MS, STEP_TEXT } from './steps';

type Phase = 'idle' | 'prepare' | 'recording' | 'review';

const SAMPLE_INTERVAL_MS = 10;

const isButtonStep = (s: StepId): s is ButtonId => (BUTTON_IDS as readonly string[]).includes(s);

function describeButton(c: ButtonCandidate): string {
  const kind = c.kind === 'hat' ? 'croce (hat)' : c.kind === 'bit' ? 'bit' : 'multi-bit';
  return `byte ${c.mapping.byte} · maschera 0x${hex(c.mapping.mask)} · valore 0x${hex(c.mapping.value)} · ${kind} · ${Math.round(c.matchRatio * 100)}%`;
}

function describeAxis(a: AxisMapping): string {
  const where =
    a.width === 16
      ? `byte ${a.byte}-${a.byte + 1} (${a.littleEndian ? 'little' : 'big'} endian, maschera 0x${hex(a.bitMask, 4)})`
      : `byte ${a.byte}`;
  const enc = a.encoding === 'twosComplement' ? ' · con segno (complemento a 2)' : '';
  const wraps = a.wraps ? ' · senza fine corsa' : '';
  return `${where}${enc}${wraps} · min ${a.min} · centro ${a.center} · max ${a.max}`;
}

function AxisResult({ det, label }: { det: AxisDetection | null; label: string }) {
  if (!det) return <p class="error">{label}: nessun cambiamento rilevato. Ripeti.</p>;
  return (
    <div>
      <p>
        <b>{label}:</b> {describeAxis(det.mapping)}
      </p>
      {det.warnings.map((w) => (
        <p key={w} class="warn">
          ⚠ {w}
        </p>
      ))}
    </div>
  );
}

/** Records reports for `ms`: every raw report plus periodic samples of the current state. */
function record(session: HidSession, ms: number): Promise<Report[]> {
  return new Promise((resolve) => {
    const samples: Report[] = [];
    if (session.latest.length) samples.push(session.latest);
    const off = session.onRaw((r) => samples.push(r));
    const timer = setInterval(() => {
      if (session.latest.length) samples.push(session.latest);
    }, SAMPLE_INTERVAL_MS);
    setTimeout(() => {
      clearInterval(timer);
      off();
      resolve(samples);
    }, ms);
  });
}

interface Props {
  session: HidSession;
  device: HidDeviceInfo | null;
  onSaved: (path: string, profile: ControllerProfile) => void;
}

export function MappingWizard({ session, device, onSaved }: Props) {
  const [stepIdx, setStepIdx] = useState(0);
  const [phase, setPhase] = useState<Phase>('idle');
  const [recordings, setRecordings] = useState<Recordings>({});
  const [choices, setChoices] = useState<ButtonChoices>({});
  const [progress, setProgress] = useState(0);
  const [saveMsg, setSaveMsg] = useState<string | null>(null);
  const busy = useRef(false);

  const analysis = useMemo(() => analyzeRecordings(recordings), [recordings]);
  const done = stepIdx >= STEP_ORDER.length;
  const step = STEP_ORDER[stepIdx];
  const text = step ? STEP_TEXT[step] : null;

  const startRecording = async () => {
    if (!step || !text || busy.current || !session.open) return;
    busy.current = true;
    setPhase('prepare');
    const t0 = performance.now();
    const total = PREPARE_MS + text.durationMs;
    const tick = setInterval(() => setProgress((performance.now() - t0) / total), 50);
    await new Promise((r) => setTimeout(r, PREPARE_MS));
    setPhase('recording');
    const samples = await record(session, text.durationMs);
    clearInterval(tick);
    setProgress(1);
    setRecordings((r) => ({ ...r, [step]: samples }));
    setPhase('review');
    busy.current = false;
  };

  const next = () => {
    setPhase('idle');
    setProgress(0);
    setStepIdx((i) => i + 1);
  };
  const back = () => {
    setPhase('idle');
    setProgress(0);
    setStepIdx((i) => Math.max(0, i - 1));
  };
  const skip = () => {
    if (step === 'baseline') return;
    setRecordings((r) => {
      const copy = { ...r };
      if (step) delete copy[step];
      return copy;
    });
    next();
  };
  const restart = () => {
    setRecordings({});
    setChoices({});
    setStepIdx(0);
    setPhase('idle');
    setSaveMsg(null);
  };

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (done || busy.current) return;
      const k = e.key.toLowerCase();
      if (k === 'enter') {
        e.preventDefault();
        if (phase === 'idle') void startRecording();
        else if (phase === 'review') next();
      } else if (k === 'r' && phase === 'review') {
        e.preventDefault();
        void startRecording();
      } else if (k === 's' && step !== 'baseline' && phase !== 'prepare' && phase !== 'recording') {
        e.preventDefault();
        skip();
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  });

  if (!device || !session.open)
    return <p class="notice">Prima seleziona e apri il dongle nella scheda «Dispositivo».</p>;

  if (done) {
    const profile = assembleProfile(
      {
        vendorId: device.vendorId,
        productId: device.productId,
        product: device.product ?? undefined,
        usagePage: device.usagePage,
        usage: device.usage,
      },
      analysis,
      choices,
    );
    const warnings = profileWarnings(profile, analysis);
    const save = async () => {
      try {
        const path = await saveProfile(profile);
        setSaveMsg(`Profilo salvato in ${path}`);
        onSaved(path, profile);
      } catch (e) {
        setSaveMsg(`Errore nel salvataggio: ${String(e)}`);
      }
    };
    return (
      <div class="wizard">
        <h3>Riepilogo mappatura</h3>
        <table class="summary">
          <tbody>
            {BUTTON_IDS.map((id) => (
              <tr key={id}>
                <td>{STEP_TEXT[id].title}</td>
                <td>
                  {profile.buttons[id] ? (
                    `byte ${profile.buttons[id].byte} · maschera 0x${hex(profile.buttons[id].mask)} · valore 0x${hex(profile.buttons[id].value)}`
                  ) : (
                    <span class="muted">non mappato</span>
                  )}
                </td>
              </tr>
            ))}
            {(['platter', 'fader', 'knob'] as const).map((id) => (
              <tr key={id}>
                <td>{{ platter: 'Piatto', fader: 'Crossfader', knob: 'Manopola' }[id]}</td>
                <td>
                  {profile.axes[id] ? (
                    describeAxis(profile.axes[id])
                  ) : (
                    <span class="muted">non mappato</span>
                  )}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
        {warnings.map((w) => (
          <p key={w} class="warn">
            ⚠ {w}
          </p>
        ))}
        <div class="actions">
          <button class="primary" onClick={() => void save()}>
            Salva profilo
          </button>
          <button onClick={back}>Indietro</button>
          <button onClick={restart}>Ricomincia</button>
        </div>
        {saveMsg && <p class="notice">{saveMsg}</p>}
      </div>
    );
  }

  if (!step || !text) return null;
  const rec = recordings[step];
  const candidates = isButtonStep(step) ? (analysis.buttons[step] ?? []) : [];

  return (
    <div class="wizard">
      <div class="stepper">
        {STEP_ORDER.map((s, i) => (
          <span
            key={s}
            class={`dot ${i === stepIdx ? 'current' : ''} ${recordings[s] ? 'done' : ''}`}
            title={STEP_TEXT[s].title}
          />
        ))}
      </div>
      <h3>
        Passo {stepIdx + 1}/{STEP_ORDER.length}: {text.title}
        {OPTIONAL_STEPS.has(step) && <small class="muted"> (facoltativo)</small>}
      </h3>
      <p class="instruction">{text.instruction}</p>

      {(phase === 'prepare' || phase === 'recording') && (
        <div class="rec">
          <div class={`recbar ${phase}`}>
            <div style={{ width: `${Math.min(1, progress) * 100}%` }} />
          </div>
          <p>{phase === 'prepare' ? 'Preparati…' : '● Registrazione in corso: mantieni!'}</p>
        </div>
      )}

      {phase === 'review' && rec && (
        <div class="result">
          <p class="muted small">{rec.length} campioni registrati.</p>
          {step === 'baseline' && analysis.baseline && (
            <p>
              Report a riposo di {analysis.baseline.mode.length} byte. Byte rumorosi (ignorati):{' '}
              {analysis.baseline.noise.flatMap((n, i) => (n ? [i] : [])).join(', ') || 'nessuno'}.
            </p>
          )}
          {isButtonStep(step) &&
            (candidates.length === 0 ? (
              <p class="error">
                Non ho visto cambiare niente. Tieni premuto il tasto per tutta la registrazione e
                ripeti (R), oppure salta (S).
              </p>
            ) : (
              <div class="candidates">
                {candidates.map((c, i) => (
                  <label key={i}>
                    <input
                      type="radio"
                      name={`cand-${step}`}
                      checked={(choices[step] ?? 0) === i}
                      onChange={() => setChoices((ch) => ({ ...ch, [step]: i }))}
                    />{' '}
                    {describeButton(c)} {i === 0 && <b>(proposta)</b>}
                  </label>
                ))}
              </div>
            ))}
          {step === 'platterBwd' && <AxisResult det={analysis.platter} label="Piatto" />}
          {step === 'faderR' && <AxisResult det={analysis.fader} label="Crossfader" />}
          {step === 'knobSweep' && <AxisResult det={analysis.knob} label="Manopola" />}
        </div>
      )}

      <div class="actions">
        {phase === 'idle' && (
          <button class="primary" onClick={() => void startRecording()}>
            Registra (Invio)
          </button>
        )}
        {phase === 'review' && (
          <>
            <button class="primary" onClick={next}>
              Conferma e avanti (Invio)
            </button>
            <button onClick={() => void startRecording()}>Ripeti (R)</button>
          </>
        )}
        {step !== 'baseline' && (phase === 'idle' || phase === 'review') && (
          <button onClick={skip}>Salta (S)</button>
        )}
        {stepIdx > 0 && (phase === 'idle' || phase === 'review') && (
          <button onClick={back}>Indietro</button>
        )}
      </div>
    </div>
  );
}
