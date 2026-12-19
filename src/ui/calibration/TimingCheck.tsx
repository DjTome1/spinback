/**
 * Timing check (M11): a metronome at any tempo with a beat light and, optionally, notes on
 * the highway; every tap shows how early or late it was. The offsets can be changed while
 * it plays, and the result is seen (and heard) at once: taps already made move with the
 * audio offset, the notes with the visual one.
 */
import { tr } from '../../core/i18n';
import { rich } from '../rich';
import { useEffect, useRef, useState } from 'preact/hooks';
import { SongClock } from '../../audio/clock';
import { getAudioEngine } from '../../audio/engine';
import { median, nearestGridError, tapStats } from '../../core/controller/calibration';
import { Judge, NoteState, TIMING_WINDOWS, type PlayNote } from '../../core/game/judge';
import { AUDIO_OFFSET_RANGE, type GameSettings } from '../../core/game/settings';
import { Highway } from '../../game/highway';
import { laneOf, mergeInputs, type InputSource } from '../../input/inputSource';
import { KeyboardInput } from '../../input/keyboard';
import { TurntableInput } from '../../input/turntable';
import { useSuspendMenuNav } from '../menuNav';
import { TapSummary } from './OffsetTests';

interface Props {
  settings: GameSettings;
  onSettings: (patch: Partial<GameSettings>) => void;
}

const HISTORY = 24;
const MIN_FOR_SUGGESTION = 8;
const BPM_RANGE = { min: 60, max: 200, step: 5 };
/** Notes generated ahead for the highway (minutes of metronome). */
const TRACK_MINUTES = 20;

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

export function TimingCheck({ settings, onSettings }: Props) {
  const [bpm, setBpm] = useState(100);
  const [showTrack, setShowTrack] = useState(true);
  const [running, setRunning] = useState(false);
  const [errors, setErrors] = useState<number[]>([]);
  const [beat, setBeat] = useState(-1);
  const host = useRef<HTMLDivElement>(null);
  const settingsRef = useRef(settings);
  settingsRef.current = settings;
  const windows = TIMING_WINDOWS[settings.timing];
  useSuspendMenuNav(running);

  const shiftAudio = (delta: number) => {
    const cur = settingsRef.current.audioOffsetMs;
    const v = clampOffset(cur + delta);
    if (v === cur) return;
    onSettings({ audioOffsetMs: v });
    settingsRef.current = { ...settingsRef.current, audioOffsetMs: v };
    // Taps are judged on the audio clock plus the offset: they move with it.
    setErrors((prev) => prev.map((e) => e + (v - cur)));
  };
  const shiftVisual = (delta: number) => {
    const cur = settingsRef.current.visualOffsetMs;
    const v = clampOffset(cur + delta);
    if (v === cur) return;
    onSettings({ visualOffsetMs: v });
    settingsRef.current = { ...settingsRef.current, visualOffsetMs: v };
  };

  useEffect(() => {
    if (!running) return;
    let disposed = false;
    const disposers: (() => void)[] = [];
    const engine = getAudioEngine();
    const period = 60000 / bpm;

    void (async () => {
      await engine.resume();
      if (disposed) return;
      engine.stop();
      engine.setVolume(settingsRef.current.volume);
      const t0 = engine.ctx.currentTime + 0.5;
      // Song time 0 = first click heard; the offset is added by hand (it changes live).
      const clock = new SongClock(engine, t0, 0);
      const songNow = () => clock.now() + settingsRef.current.audioOffsetMs;

      let next = 0;
      let stops: (() => void)[] = [];
      const schedule = () => {
        while (t0 + (next * period) / 1000 < engine.ctx.currentTime + 0.8) {
          stops.push(engine.click(t0 + (next * period) / 1000, next % 4 === 0));
          next++;
        }
        if (stops.length > 32) stops = stops.slice(-8);
      };
      schedule();
      const timer = window.setInterval(schedule, 100);
      disposers.push(() => {
        window.clearInterval(timer);
        stops.forEach((s) => s());
      });

      let judge: Judge | null = null;
      let highway: Highway | null = null;
      if (showTrack && host.current) {
        highway = await Highway.create(host.current, { hud: settingsRef.current.hud });
        if (disposed) {
          highway.destroy();
          return;
        }
        const hw = highway;
        disposers.push(() => hw.destroy());
        hw.speed = settingsRef.current.scrollSpeed;
        const count = Math.ceil((TRACK_MINUTES * 60000) / period);
        const notes: PlayNote[] = Array.from({ length: count }, (_, i) => ({
          time: i * period,
          lane: 1,
        }));
        hw.setNotes(notes);
        hw.setTiming([{ time: 0, beatLength: period, meter: 4, kiai: false }]);
        const j = new Judge(notes, windows);
        judge = j;
        const pressed = [false, false, false];
        const frameState = { multiplier: 1, euphoriaRemaining: 0 };
        hw.onTick(() => {
          const now = songNow();
          j.update(now);
          hw.frame(
            now + settingsRef.current.visualOffsetMs,
            (i) => j.state[i] ?? NoteState.Pending,
            pressed,
            frameState,
          );
        });
      }

      // Beat light, drawn with the visual offset like the notes.
      let raf = 0;
      const light = () => {
        raf = requestAnimationFrame(light);
        const t = songNow() + settingsRef.current.visualOffsetMs;
        setBeat(t < -period / 2 ? -1 : Math.round(t / period));
      };
      light();
      disposers.push(() => cancelAnimationFrame(raf));

      const input = tapInput(settingsRef.current);
      input.start((e) => {
        if (!e.down) return;
        if (e.button === 'pause') {
          setRunning(false);
          return;
        }
        const lane = laneOf(e.button);
        if (lane === null) return;
        const t = clock.at(e.time) + settingsRef.current.audioOffsetMs;
        if (t < -period / 2) return;
        setErrors((prev) => [...prev, nearestGridError(t, 0, period)].slice(-HISTORY));
        if (judge && highway) {
          judge.press(1, t);
          highway.laneHit(lane);
        }
      });
      disposers.push(() => input.stop());

      const onKey = (e: KeyboardEvent) => {
        const step = e.shiftKey ? 5 : 1;
        if (e.key === 'ArrowLeft') shiftAudio(-step);
        else if (e.key === 'ArrowRight') shiftAudio(step);
        else if (e.key === 'ArrowDown') shiftVisual(-step);
        else if (e.key === 'ArrowUp') shiftVisual(step);
        else return;
        e.preventDefault();
      };
      window.addEventListener('keydown', onKey);
      disposers.push(() => window.removeEventListener('keydown', onKey));
    })();

    return () => {
      disposed = true;
      disposers.forEach((d) => d());
      engine.stop();
      setBeat(-1);
    };
  }, [running, bpm, showTrack]);

  const stats = tapStats(errors);
  const last = errors.length > 0 ? errors[errors.length - 1]! : null;
  const grade =
    last === null
      ? null
      : Math.abs(last) <= windows.perfect
        ? 'perfect'
        : Math.abs(last) <= windows.great
          ? 'great'
          : Math.abs(last) <= windows.good
            ? 'good'
            : 'miss';
  const recent = errors.slice(-16);
  const suggestion =
    recent.length >= MIN_FOR_SUGGESTION
      ? clampOffset(settings.audioOffsetMs - median(recent))
      : null;

  return (
    <section class="calib-step timing-check">
      <h3>{tr('calibration.timingCheck')}</h3>
      <p>{rich('calibration.aMetronomeAtAnyTempoYou')}</p>
      <div class="timing-controls">
        <label>
          {tr('calibration.tempo')}{' '}
          <input
            type="number"
            min={BPM_RANGE.min}
            max={BPM_RANGE.max}
            step={BPM_RANGE.step}
            value={bpm}
            onChange={(e) => {
              const v = Number(e.currentTarget.value);
              if (Number.isFinite(v))
                setBpm(Math.min(BPM_RANGE.max, Math.max(BPM_RANGE.min, Math.round(v))));
            }}
          />{' '}
          BPM
        </label>
        <label class="check">
          <input
            type="checkbox"
            checked={showTrack}
            onChange={(e) => setShowTrack(e.currentTarget.checked)}
          />{' '}
          {tr('calibration.notesOnTheTrack')}
        </label>
        {running ? (
          <button onClick={() => setRunning(false)}>{tr('calibration.stopEsc')}</button>
        ) : (
          <button class="primary" onClick={() => setRunning(true)}>
            {tr('calibration.startTheMetronome')}
          </button>
        )}
        <button onClick={() => setErrors([])} disabled={errors.length === 0}>
          {tr('calibration.repeatTheTest')}
        </button>
      </div>

      <div class="timing-live">
        <div class="beat-light">
          {[0, 1, 2, 3].map((i) => (
            <i
              key={i}
              class={`${beat >= 0 && ((beat % 4) + 4) % 4 === i ? 'on' : ''} ${i === 0 ? 'accent' : ''}`}
            />
          ))}
        </div>
        <div class={`last-tap ${grade ?? ''}`}>
          {last === null ? (
            <span class="muted">{tr('calibration.noHits')}</span>
          ) : (
            <>
              <b>
                {last >= 0 ? '+' : '−'}
                {Math.abs(last).toFixed(0)} ms
              </b>{' '}
              {Math.abs(last) <= 15
                ? tr('calibration.onTime2')
                : last < 0
                  ? tr('calibration.early3')
                  : tr('calibration.late3')}
            </>
          )}
        </div>
        <div class="offset-tuner">
          <span>{tr('calibration.audioOffset2')}</span>
          <button onClick={() => shiftAudio(-5)}>−5</button>
          <button onClick={() => shiftAudio(-1)}>−1</button>
          <b>{settings.audioOffsetMs} ms</b>
          <button onClick={() => shiftAudio(1)}>+1</button>
          <button onClick={() => shiftAudio(5)}>+5</button>
        </div>
        <div class="offset-tuner">
          <span>{tr('calibration.visualOffset')}</span>
          <button onClick={() => shiftVisual(-5)}>−5</button>
          <button onClick={() => shiftVisual(-1)}>−1</button>
          <b>{settings.visualOffsetMs} ms</b>
          <button onClick={() => shiftVisual(1)}>+1</button>
          <button onClick={() => shiftVisual(5)}>+5</button>
        </div>
      </div>

      {showTrack && <div class="calib-highway timing-track" ref={host} />}

      {stats ? (
        <TapSummary result={stats} windows={windows} />
      ) : (
        <p class="muted small">{tr('calibration.theStatisticsAppearFromThe')}</p>
      )}
      {suggestion !== null && suggestion !== settings.audioOffsetMs && (
        <p class="notice">
          {tr('calibration.onAverageYouAreByMs', {
            earlyOrLate: median(recent) > 0 ? tr('calibration.late') : tr('calibration.early'),
            median: Math.abs(median(recent)).toFixed(0),
          })}{' '}
          <button onClick={() => shiftAudio(suggestion - settings.audioOffsetMs)}>
            {tr('calibration.setTheAudioOffsetToMs', { suggestion })}
          </button>
        </p>
      )}
    </section>
  );
}
