/**
 * BPM and first beat of a new map: proposed from the audio analysis, checked by ear with a
 * metronome over the song (accent on the first beat of the bar), corrected by hand.
 */
import { tr } from '../../core/i18n';
import { useEffect, useRef, useState } from 'preact/hooks';
import { getAnalysis } from '../../audio/analysis';
import { getAudioEngine } from '../../audio/engine';
import type { AudioAnalysis } from '../../core/audio/analysis';
import { BPM_RANGE, estimateTempo, findBeats, OSU_LEAD_MS } from '../../core/audio/tempo';
import { EditorPlayback } from '../../editor/playback';
import { formatDuration } from '../format';
import { joinPath } from '../game/loadGame';

interface Tempo {
  bpm: number;
  offsetMs: number;
}

interface Props extends Tempo {
  folder: string;
  file: string;
  onChange: (t: Partial<Tempo>) => void;
  onReady: () => void;
}

/** Below this the proposal is marked as uncertain. */
const SURE = 0.4;
/** Taps older than this start a new count. */
const TAP_RESET_MS = 2500;
const MIN_TAPS = 4;

const clampBpm = (v: number) => Math.min(BPM_RANGE.max, Math.max(BPM_RANGE.min, v));
const round3 = (v: number) => Math.round(v * 1000) / 1000;

export function TempoPicker({ folder, file, bpm, offsetMs, onChange, onReady }: Props) {
  const [step, setStep] = useState<string | null>(tr('create.loading'));
  const [error, setError] = useState<string | null>(null);
  const [buffer, setBuffer] = useState<AudioBuffer | null>(null);
  const [analysis, setAnalysis] = useState<AudioAnalysis | null>(null);
  const [confidence, setConfidence] = useState(0);
  const [playing, setPlaying] = useState(false);
  const [beat, setBeat] = useState(-1);
  const [position, setPosition] = useState(0);
  const playback = useRef<EditorPlayback | null>(null);
  const tempo = useRef<Tempo>({ bpm, offsetMs });
  tempo.current = { bpm, offsetMs };
  const taps = useRef<number[]>([]);

  const change = (t: Partial<Tempo>) => {
    tempo.current = { ...tempo.current, ...t };
    playback.current?.dropClicks();
    onChange(t);
  };

  useEffect(() => {
    let gone = false;
    void (async () => {
      try {
        const loaded = await getAudioEngine().loadFileWithHash(joinPath(folder, file));
        if (gone) return;
        setBuffer(loaded.buffer);
        playback.current = new EditorPlayback(getAudioEngine(), loaded.buffer);
        const a = await getAnalysis(loaded.md5, loaded.buffer, (f) => {
          if (!gone) setStep(tr('create.listening', { percent: Math.round(f * 100) }));
        });
        if (gone) return;
        setAnalysis(a);
        if (a) {
          const e = estimateTempo(a);
          setConfidence(e.confidence);
          change({ bpm: e.bpm, offsetMs: e.offsetMs });
        }
        setStep(null);
        onReady();
      } catch (e) {
        if (!gone) setError(String(e));
      }
    })();
    return () => {
      gone = true;
      playback.current?.destroy();
      playback.current = null;
    };
  }, [folder, file]);

  useEffect(() => {
    if (!playing) return;
    let raf = 0;
    const frame = () => {
      raf = requestAnimationFrame(frame);
      const p = playback.current;
      if (!p) return;
      const now = p.position();
      // Beats are written a little before they sound: the clicks go on the sound.
      const b = tempo.current.bpm;
      const o = tempo.current.offsetMs + OSU_LEAD_MS;
      const L = 60000 / b;
      // Beats around now: enough for the clicks scheduled ahead.
      const k = Math.floor((now - o) / L);
      const near: number[] = [];
      for (let i = k - 1; i <= k + 4; i++) near.push(o + i * L);
      p.scheduleClicks(near, (t) => Math.round((t - o) / L) % 4 === 0);
      setBeat(((k % 4) + 4) % 4);
      setPosition(now);
      if (now >= p.durationMs) {
        p.pause();
        setPlaying(false);
      }
    };
    raf = requestAnimationFrame(frame);
    return () => cancelAnimationFrame(raf);
  }, [playing]);

  const toggle = async () => {
    const p = playback.current;
    if (!p) return;
    if (p.isPlaying) {
      p.pause();
      setPlaying(false);
      setBeat(-1);
    } else {
      await p.play(p.position(), 1);
      setPlaying(true);
    }
  };
  const seek = (ms: number) => {
    const p = playback.current;
    if (!p) return;
    setPosition(ms);
    if (p.isPlaying) void p.play(ms, 1);
    else p.seek(ms);
  };

  /** A different tempo needs its beats found again. */
  const setBpm = (v: number) => {
    if (!Number.isFinite(v) || v <= 0) return;
    const next = round3(clampBpm(v));
    const found = analysis ? findBeats(analysis, next) : null;
    if (found) setConfidence(found.confidence);
    change({ bpm: next, ...(found ? { offsetMs: found.offsetMs } : {}) });
  };
  const setOffset = (v: number) => {
    if (Number.isFinite(v)) change({ offsetMs: Math.round(v) });
  };
  const tap = () => {
    const now = performance.now();
    const list = taps.current;
    if (list.length && now - list[list.length - 1]! > TAP_RESET_MS) list.length = 0;
    list.push(now);
    if (list.length < MIN_TAPS) return;
    const per = (list[list.length - 1]! - list[0]!) / (list.length - 1);
    setBpm(Math.round(600000 / per) / 10);
  };

  const beatMs = 60000 / bpm;
  const off = !!step;
  const unsure = confidence < SURE;
  return (
    <section class="tempo-picker">
      <h2>{tr('create.tempo')}</h2>
      {error ? (
        <p class="error">{tr('create.theSongCannotBeRead', { error })}</p>
      ) : step ? (
        <p class="muted">{step}</p>
      ) : (
        <p class={unsure ? 'warn small' : 'muted small'}>
          {unsure ? tr('create.theTempoIsNotClear') : tr('create.listenWithTheMetronome')}
        </p>
      )}
      <div class="tempo-play">
        <button type="button" disabled={off} onClick={() => void toggle()}>
          {playing ? tr('create.stop') : tr('create.listen')}
        </button>
        <span class="tempo-beats">
          {[0, 1, 2, 3].map((i) => (
            <i key={i} class={`${beat === i ? 'on' : ''} ${i === 0 ? 'first' : ''}`} />
          ))}
        </span>
        <input
          type="range"
          min={0}
          max={Math.round((buffer?.duration ?? 1) * 1000)}
          value={position}
          disabled={off}
          onInput={(e) => seek(Number(e.currentTarget.value))}
          aria-label={tr('create.position')}
        />
        <span class="small muted tempo-time">{formatDuration(position)}</span>
      </div>
      <div class="tempo-row">
        <span class="label">BPM</span>
        <input
          type="number"
          step="any"
          min={BPM_RANGE.min}
          max={BPM_RANGE.max}
          value={bpm}
          disabled={off}
          onChange={(e) => setBpm(Number(e.currentTarget.value))}
        />
        <button type="button" disabled={off} onClick={() => setBpm(bpm / 2)}>
          ÷2
        </button>
        <button type="button" disabled={off} onClick={() => setBpm(bpm * 2)}>
          ×2
        </button>
        <button type="button" disabled={off} onClick={tap} title={tr('create.tapInTime')}>
          {tr('create.tap')}
        </button>
      </div>
      <div class="tempo-row">
        <span class="label">{tr('create.firstBeatMs')}</span>
        <input
          type="number"
          step={1}
          value={offsetMs}
          disabled={off}
          onChange={(e) => setOffset(Number(e.currentTarget.value))}
        />
        {[-10, -2, 2, 10].map((d) => (
          <button key={d} type="button" disabled={off} onClick={() => setOffset(offsetMs + d)}>
            {d > 0 ? `+${d}` : `−${-d}`}
          </button>
        ))}
        <button
          type="button"
          disabled={off}
          onClick={() => setOffset(offsetMs + beatMs / 2)}
          title={tr('create.ifTheClickFallsBetween')}
        >
          {tr('create.halfABeat')}
        </button>
        <button
          type="button"
          disabled={off}
          onClick={() => setOffset(offsetMs + beatMs)}
          title={tr('create.ifTheAccentIsOnThe')}
        >
          {tr('create.oneBeat')}
        </button>
      </div>
    </section>
  );
}
