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
  instruction: `Premi e rilascia ${name} TRE volte, lentamente (circa 1 secondo premuto, 1 secondo rilasciato). Nient'altro.`,
  durationMs: 6500,
});
const chord = (id: string, names: string): StepDef => ({
  id,
  title: names,
  instruction: `Premi INSIEME ${names}, tienili premuti 1 secondo, rilascia. Fallo DUE volte.`,
  durationMs: 5000,
});
const move = (id: string, title: string, instruction: string, durationMs = 4000): StepDef => ({
  id,
  title,
  instruction,
  durationMs,
});

const STEPS: StepDef[] = [
  move('rest', 'Riposo', 'Non toccare NIENTE.', 3000),
  tap('green', 'il tasto VERDE'),
  tap('red', 'il tasto ROSSO'),
  tap('blue', 'il tasto BLU'),
  tap('euphoria', 'il tasto EUPHORIA'),
  tap('start', 'START'),
  tap('select', 'SELECT'),
  tap('ps', 'il tasto PS'),
  tap('up', 'la croce SU'),
  tap('down', 'la croce GIÙ'),
  tap('left', 'la croce SINISTRA'),
  tap('right', 'la croce DESTRA'),
  chord('green+red', 'VERDE + ROSSO'),
  chord('red+blue', 'ROSSO + BLU'),
  chord('green+blue', 'VERDE + BLU'),
  chord('green+red+blue', 'VERDE + ROSSO + BLU'),
  move(
    'platter-fwd-slow',
    'Piatto avanti lento',
    'Gira il piatto in AVANTI (senso orario) LENTAMENTE e con continuità.',
  ),
  move(
    'platter-fwd-fast',
    'Piatto avanti veloce',
    'Gira il piatto in AVANTI (senso orario) VELOCE.',
  ),
  move(
    'platter-bwd-slow',
    'Piatto indietro lento',
    'Gira il piatto all’INDIETRO (antiorario) LENTAMENTE.',
  ),
  move(
    'platter-bwd-fast',
    'Piatto indietro veloce',
    'Gira il piatto all’INDIETRO (antiorario) VELOCE.',
  ),
  move(
    'platter-scratch',
    'Scratch',
    'Fai scratch: avanti e indietro velocemente, come un DJ, con colpi brevi.',
    5000,
  ),
  move(
    'green+platter',
    'Verde + piatto',
    'Tieni premuto VERDE e intanto gira il piatto avanti e indietro.',
    5000,
  ),
  move(
    'fader-sweep',
    'Crossfader: corsa completa',
    'Muovi il crossfader LENTAMENTE da tutto a sinistra a tutto a destra e ritorno, due volte.',
    7000,
  ),
  move('fader-left', 'Crossfader a sinistra', 'Crossfader TUTTO A SINISTRA, fermo.', 2000),
  move('fader-center', 'Crossfader al centro', 'Crossfader al CENTRO, fermo.', 2000),
  move('fader-right', 'Crossfader a destra', 'Crossfader TUTTO A DESTRA, fermo.', 2000),
  move(
    'knob-sweep',
    'Manopola effetti',
    'Gira la manopola effetti LENTAMENTE in senso orario per un giro completo (o fino al fine corsa), poi torna indietro allo stesso modo.',
    8000,
  ),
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
    return <p class="notice">Prima apri il dongle nella scheda «Dispositivo».</p>;

  const rec = step ? steps[step.id] : undefined;
  const changes = rec ? changedBytes(rec.reports.map(([, h]) => fromHex(h))) : [];

  return (
    <div class="wizard">
      <p class="muted small">
        Registra i report grezzi mentre fai un'azione alla volta. Il file si salva da solo dopo ogni
        passo{savedPath ? `: ${savedPath}` : '.'}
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
          <h3>Log completato ✔</h3>
          <p>
            Salvato in <code>{savedPath}</code>. Dimmi in chat che hai finito: lo leggo io.
          </p>
          <button onClick={() => setIdx(0)}>Torna al primo passo</button>
        </div>
      ) : (
        step && (
          <>
            <h3>
              Passo {idx + 1}/{STEPS.length}: {step.title}
            </h3>
            <p class="instruction">{step.instruction}</p>
            {(phase === 'prepare' || phase === 'recording') && (
              <div class="rec">
                <div class={`recbar ${phase}`}>
                  <div style={{ width: `${Math.min(1, progress) * 100}%` }} />
                </div>
                <p>{phase === 'prepare' ? 'Preparati…' : '● Registrazione in corso'}</p>
              </div>
            )}
            {phase === 'review' && rec && (
              <div class="result">
                <p class="muted small">{rec.reports.length} report ricevuti.</p>
                {changes.length === 0 ? (
                  <p class="warn">Nessun byte è cambiato.</p>
                ) : (
                  <table class="summary">
                    <tbody>
                      {changes.map((c) => (
                        <tr key={c.byte}>
                          <td>byte {c.byte}</td>
                          <td>
                            <code>bit {bits(c.mask)}</code>
                          </td>
                          <td class="muted small">
                            valori: {c.values.map((v) => hex(v)).join(' ')}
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
                  Registra (Invio)
                </button>
              )}
              {phase === 'review' && (
                <>
                  <button class="primary" onClick={advance}>
                    Avanti (Invio)
                  </button>
                  <button onClick={() => void start()}>Ripeti (R)</button>
                </>
              )}
              {(phase === 'idle' || phase === 'review') && (
                <button onClick={advance}>Salta (S)</button>
              )}
            </div>
          </>
        )
      )}
    </div>
  );
}
