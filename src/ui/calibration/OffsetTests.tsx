/**
 * Calibration steps 2 and 3 (spec §11.2): audio offset (metronome + taps) and visual
 * offset (silent notes + taps). Taps come from the keyboard (lane keys, Space) or the
 * turntable (green/red/blue); Esc or Start cancels.
 */
import { useEffect, useRef, useState } from 'preact/hooks';
import { SongClock } from '../../audio/clock';
import { getAudioEngine } from '../../audio/engine';
import { analyzeTaps, type TapAnalysis } from '../../core/controller/calibration';
import {
  Judge,
  NoteState,
  TIMING_WINDOWS,
  type JudgeWindows,
  type PlayNote,
} from '../../core/game/judge';
import { AUDIO_OFFSET_RANGE, type GameSettings } from '../../core/game/settings';
import { Highway } from '../../game/highway';
import { laneOf, mergeInputs, type InputEvent, type InputSource } from '../../input/inputSource';
import { KeyboardInput } from '../../input/keyboard';
import { TurntableInput } from '../../input/turntable';
import { useSuspendMenuNav } from '../menuNav';
import { TapScatter } from './TapScatter';

const BEAT_MS = 600; // 100 BPM
const COUNT_IN = 4;
const TAPS = 16;
const MIN_GOOD_TAPS = 8;
const VISUAL_LEAD_MS = 2500;

interface Props {
  settings: GameSettings;
  onSettings: (patch: Partial<GameSettings>) => void;
}

type Phase =
  | { kind: 'idle' }
  | { kind: 'running'; taps: number }
  | { kind: 'done'; result: TapAnalysis | null };

const clampOffset = (v: number) =>
  Math.min(AUDIO_OFFSET_RANGE.max, Math.max(AUDIO_OFFSET_RANGE.min, Math.round(v)));

function tapInput(settings: GameSettings): InputSource {
  const keys: GameSettings['keys'] = [
    [...settings.keys[0], 'Space'],
    settings.keys[1],
    settings.keys[2],
  ];
  return mergeInputs([new KeyboardInput(keys), new TurntableInput()]);
}

/** Shared run logic: collects tap times (song ms) until `endMs`, then analyses them. */
function useTapRun() {
  const [phase, setPhase] = useState<Phase>({ kind: 'idle' });
  const cleanup = useRef<(() => void) | null>(null);
  useSuspendMenuNav(phase.kind === 'running');
  useEffect(() => () => cleanup.current?.(), []);

  const stop = () => {
    cleanup.current?.();
    cleanup.current = null;
  };

  /**
   * `clockAt` converts an input event time to song ms. Returns the tap list (filled live)
   * and a finish callback.
   */
  const run = (
    settings: GameSettings,
    clockAt: (perf: number) => number,
    beats: number[],
    endMs: () => boolean,
    extraCleanup: () => void,
    onTap?: (e: InputEvent, t: number) => void,
  ) => {
    stop();
    const taps: number[] = [];
    const input = tapInput(settings);
    let finished = false;
    const finish = (cancelled: boolean) => {
      if (finished) return;
      finished = true;
      stop();
      const valid = taps.filter((t) => t > beats[0]! - 300);
      const result = cancelled ? null : analyzeTaps(valid, beats);
      setPhase(cancelled ? { kind: 'idle' } : { kind: 'done', result });
    };
    input.start((e) => {
      if (!e.down) return;
      if (e.button === 'pause') {
        finish(true);
        return;
      }
      if (laneOf(e.button) === null) return;
      const t = clockAt(e.time);
      taps.push(t);
      onTap?.(e, t);
      setPhase({ kind: 'running', taps: taps.filter((x) => x > beats[0]! - 300).length });
    });
    const timer = window.setInterval(() => {
      if (endMs()) finish(false);
    }, 50);
    cleanup.current = () => {
      input.stop();
      window.clearInterval(timer);
      extraCleanup();
    };
    setPhase({ kind: 'running', taps: 0 });
  };
  const cancel = () => {
    stop();
    setPhase({ kind: 'idle' });
  };
  return { phase, run, cancel };
}

/** Statistics of a run: delay, deviation, early/late, and where every tap fell. */
export function TapSummary({ result, windows }: { result: TapAnalysis; windows: JudgeWindows }) {
  const late = result.mean >= 0;
  return (
    <div class="tap-summary">
      <dl class="tap-stats">
        <div>
          <dt>Ritardo medio</dt>
          <dd>
            {late ? '+' : '−'}
            {Math.abs(result.mean).toFixed(0)} ms{' '}
            <small>{late ? 'in ritardo' : 'in anticipo'}</small>
          </dd>
        </div>
        <div>
          <dt>Mediana</dt>
          <dd>
            {result.median >= 0 ? '+' : '−'}
            {Math.abs(result.median).toFixed(0)} ms
          </dd>
        </div>
        <div>
          <dt>Deviazione</dt>
          <dd>±{result.std.toFixed(0)} ms</dd>
        </div>
        <div>
          <dt>Colpi</dt>
          <dd>
            <span class="early">{result.early} presto</span> ·{' '}
            <span class="ontime">{result.onTime} a tempo</span> ·{' '}
            <span class="late">{result.late} tardi</span>
          </dd>
        </div>
      </dl>
      <TapScatter errors={result.errors} windows={windows} />
    </div>
  );
}

function ResultBox(props: {
  result: TapAnalysis | null;
  what: string;
  newValue: number | null;
  current: number;
  windows: JudgeWindows;
  onApply: () => void;
  onRetry: () => void;
}) {
  const { result } = props;
  if (!result || result.errors.length < MIN_GOOD_TAPS)
    return (
      <div class="calib-result">
        <p class="error">
          Pochi colpi a tempo ({result?.errors.length ?? 0} su {TAPS}): riprova cercando di seguire
          il ritmo dall’inizio alla fine.
        </p>
        <button class="primary" onClick={props.onRetry}>
          Riprova
        </button>
      </div>
    );
  return (
    <div class="calib-result">
      <TapSummary result={result} windows={props.windows} />
      {result.spread > 40 && (
        <p class="notice small">
          I colpi sono molto irregolari: la misura è poco affidabile, conviene ripeterla.
        </p>
      )}
      <p>
        {props.what} consigliato: <b>{props.newValue} ms</b>{' '}
        <span class="muted">(ora {props.current} ms; calcolato dalla mediana)</span>
      </p>
      <div class="actions">
        <button class="primary" onClick={props.onApply}>
          Applica
        </button>
        <button onClick={props.onRetry}>Ripeti</button>
      </div>
    </div>
  );
}

export function AudioOffsetTest({ settings, onSettings }: Props) {
  const { phase, run, cancel } = useTapRun();
  const [applied, setApplied] = useState(false);

  const start = async () => {
    setApplied(false);
    const engine = getAudioEngine();
    await engine.resume();
    engine.stop();
    engine.setVolume(settings.volume);
    const t0 = engine.ctx.currentTime + 0.6;
    const stops: (() => void)[] = [];
    for (let i = 0; i < COUNT_IN + TAPS; i++)
      stops.push(engine.click(t0 + (i * BEAT_MS) / 1000, i < COUNT_IN));
    // Song time 0 = the first click leaving the speakers; offset 0: we measure the raw error.
    const clock = new SongClock(engine, t0, 0);
    const beats = Array.from({ length: TAPS }, (_, i) => (COUNT_IN + i) * BEAT_MS);
    const end = (COUNT_IN + TAPS) * BEAT_MS + 400;
    run(
      settings,
      (perf) => clock.at(perf),
      beats,
      () => clock.now() > end,
      () => stops.forEach((s) => s()),
    );
  };

  const value = phase.kind === 'done' && phase.result ? clampOffset(-phase.result.median) : null;

  return (
    <section class="calib-step">
      <h3>Ritardo audio e input</h3>
      <p>
        Senti 4 colpi di preparazione (più acuti), poi 16 colpi: premi <b>verde</b> sul giradischi
        (o Spazio, S, J sulla tastiera) <b>a tempo con ogni colpo</b>, ascoltando senza guardare lo
        schermo. Misuro quando arriva ogni tuo colpo rispetto al suono — il ritardo dell’audio più
        quello del comando — e ti mostro ritardo medio, deviazione, colpi in anticipo e in ritardo e
        l’offset audio che li corregge.
      </p>
      {phase.kind === 'idle' && (
        <button class="primary" onClick={() => void start()}>
          Avvia il metronomo
        </button>
      )}
      {phase.kind === 'running' && (
        <p>
          In corso… colpi registrati: <b>{phase.taps}</b> / {TAPS}{' '}
          <button onClick={cancel}>Annulla (Esc)</button>
        </p>
      )}
      {phase.kind === 'done' &&
        (applied ? (
          <p>
            Offset audio impostato a <b>{settings.audioOffsetMs} ms</b>. Ora fai la prova
            dell’offset visivo.
          </p>
        ) : (
          <ResultBox
            result={phase.result}
            what="Offset audio"
            newValue={value}
            current={settings.audioOffsetMs}
            windows={TIMING_WINDOWS[settings.timing]}
            onApply={() => {
              if (value !== null) onSettings({ audioOffsetMs: value });
              setApplied(true);
            }}
            onRetry={() => void start()}
          />
        ))}
    </section>
  );
}

export function VisualOffsetTest({ settings, onSettings }: Props) {
  const { phase, run, cancel } = useTapRun();
  const [applied, setApplied] = useState(false);
  const host = useRef<HTMLDivElement>(null);

  const start = async () => {
    if (!host.current) return;
    setApplied(false);
    const engine = getAudioEngine();
    await engine.resume();
    engine.stop();
    const highway = await Highway.create(host.current, { hud: settings.hud });
    highway.speed = settings.scrollSpeed;
    const beats = Array.from({ length: TAPS }, (_, i) => VISUAL_LEAD_MS + i * BEAT_MS);
    const notes: PlayNote[] = beats.map((time) => ({ time, lane: 1 }));
    highway.setNotes(notes);
    const judge = new Judge(notes, TIMING_WINDOWS.normal);
    // Silent: the audio clock still runs, with the calibrated audio offset applied.
    const clock = new SongClock(engine, engine.ctx.currentTime + 0.1, settings.audioOffsetMs);
    const pressed = [false, false, false];
    const visual = settings.visualOffsetMs;
    const frameState = { multiplier: 1, euphoriaRemaining: 0 };
    highway.onTick(() => {
      const now = clock.now();
      judge.update(now);
      highway.frame(now + visual, (i) => judge.state[i] ?? NoteState.Pending, pressed, frameState);
    });
    const end = beats[beats.length - 1]! + 800;
    run(
      settings,
      (perf) => clock.at(perf),
      beats,
      () => clock.now() > end,
      () => highway.destroy(),
      (e, t) => {
        // Every lane counts as a tap; the note disappears when hit, to show it was seen.
        const lane = laneOf(e.button) ?? 1;
        highway.laneHit(lane);
        judge.press(1, t);
      },
    );
  };

  const value =
    phase.kind === 'done' && phase.result
      ? clampOffset(settings.visualOffsetMs + phase.result.median)
      : null;

  return (
    <section class="calib-step">
      <h3>Offset visivo</h3>
      <p>
        Scendono 16 note <b>senza audio</b>: premi <b>verde</b> (o Spazio, S, J) nel momento esatto
        in cui ogni nota tocca la linea. Fallo dopo l’offset audio: questa prova corregge solo il
        ritardo dello schermo.
      </p>
      {/* Always laid out: the highway takes its size from the host when the test starts. */}
      <div class="calib-highway" ref={host} />
      {phase.kind === 'idle' && (
        <button class="primary" onClick={() => void start()}>
          Avvia la prova
        </button>
      )}
      {phase.kind === 'running' && (
        <p>
          Colpi registrati: <b>{phase.taps}</b> / {TAPS}{' '}
          <button onClick={cancel}>Annulla (Esc)</button>
        </p>
      )}
      {phase.kind === 'done' &&
        (applied ? (
          <p>
            Offset visivo impostato a <b>{settings.visualOffsetMs} ms</b>. Fatto: prova una canzone!
          </p>
        ) : (
          <ResultBox
            result={phase.result}
            what="Offset visivo"
            newValue={value}
            current={settings.visualOffsetMs}
            windows={TIMING_WINDOWS[settings.timing]}
            onApply={() => {
              if (value !== null) onSettings({ visualOffsetMs: value });
              setApplied(true);
            }}
            onRetry={() => void start()}
          />
        ))}
    </section>
  );
}
