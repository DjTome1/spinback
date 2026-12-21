import { currentLocale, tr } from '../../core/i18n';
import { rich } from '../rich';
import { useEffect, useState } from 'preact/hooks';
import { useAutoFocus } from '../menuNav';
import { DEFAULT_WINDOWS } from '../../core/game/judge';
import { offsetStats } from '../../core/game/score';
import { gradeLetter, type AddResult } from '../../core/progress/records';
import type { GameResult } from '../../game/session';
import type { PlayOutcome } from '../../progress/playerStore';
import { AchievementBadge } from '../progress/AchievementBadge';
import { PROFILE_LABEL } from '../select/labels';
import type { LoadedGame } from './loadGame';

interface Props {
  result: GameResult;
  game: LoadedGame;
  audioOffsetMs: number;
  /** Record book update (null while saving, or for editor tests). */
  record?: AddResult | null;
  /** Profile update (null while saving, or for editor tests). */
  outcome?: PlayOutcome | null;
  onRetry: () => void;
  onExit: () => void;
}

const GRAPH_W = 720;
const GRAPH_H = 200;
/** Offsets beyond this are drawn at the edge (same scale for every preset). */
const GRAPH_RANGE_MS = DEFAULT_WINDOWS.good + 20;
/** A mean offset above this suggests changing the audio offset. */
const OFFSET_HINT_MS = 12;

const letter = gradeLetter;

/** Hit offsets over the song: each dot a note (red = miss), bands = judgement windows. */
function OffsetGraph({ result }: { result: GameResult }) {
  const { hits } = result.score;
  const dur = Math.max(1, result.durationMs);
  const y = (o: number) =>
    GRAPH_H / 2 +
    (Math.max(-GRAPH_RANGE_MS, Math.min(GRAPH_RANGE_MS, o)) / GRAPH_RANGE_MS) * (GRAPH_H / 2 - 4);
  const band = (ms: number, color: string) => (
    <rect x={0} y={y(-ms)} width={GRAPH_W} height={y(ms) - y(-ms)} fill={color} />
  );
  return (
    <svg class="offset-graph" viewBox={`0 0 ${GRAPH_W} ${GRAPH_H}`} preserveAspectRatio="none">
      {band(result.windows.good, 'rgba(255,211,107,0.07)')}
      {band(result.windows.great, 'rgba(125,255,154,0.08)')}
      {band(result.windows.perfect, 'rgba(159,247,255,0.10)')}
      <line x1={0} x2={GRAPH_W} y1={GRAPH_H / 2} y2={GRAPH_H / 2} stroke="#3a4256" />
      {hits.map((h, i) => {
        const x = (Math.max(0, h.time) / dur) * GRAPH_W;
        return h.offset === null ? (
          <line key={i} x1={x} x2={x} y1={0} y2={GRAPH_H} stroke="rgba(255,93,93,0.35)" />
        ) : (
          <circle key={i} cx={x} cy={y(h.offset)} r={1.8} fill="#cfe3ff" />
        );
      })}
    </svg>
  );
}

/** A number that counts up to `target` (score, accuracy) once, at mount. */
function useCountUp(target: number, ms = 1100): number {
  const [v, setV] = useState(0);
  useEffect(() => {
    const t0 = performance.now();
    let raf = 0;
    const step = () => {
      const k = Math.min(1, (performance.now() - t0) / ms);
      setV(target * (1 - Math.pow(1 - k, 3)));
      if (k < 1) raf = requestAnimationFrame(step);
    };
    raf = requestAnimationFrame(step);
    return () => cancelAnimationFrame(raf);
  }, [target, ms]);
  return v;
}

const GRADES = [
  ['perfect', 'Perfect'],
  ['great', 'Great'],
  ['good', 'Good'],
  ['miss', 'Miss'],
] as const;

/** Experience gained, level bar, achievements and rewards of the play. */
export function ProgressStrip({ outcome }: { outcome: PlayOutcome }) {
  const { before, after } = outcome;
  const levels = after.level - before.level;
  // The bar fills from where it was to where it is (a level up starts from empty).
  const from = levels > 0 ? 0 : before.into / before.need;
  const to = after.into / after.need;
  const [w, setW] = useState(from);
  useEffect(() => {
    const t = window.setTimeout(() => setW(to), 250);
    return () => window.clearTimeout(t);
  }, [to]);
  return (
    <section class="res-progress">
      <div class="res-xp">
        <span class="res-level">{tr('game.lv', { level: after.level })}</span>
        <span class="res-xp-track">
          <i style={{ width: `${w * 100}%` }} />
        </span>
        <b>{tr('game.xp', { xp: outcome.xp })}</b>
        {levels > 0 && <span class="res-levelup">{tr('game.level', { level: after.level })}</span>}
      </div>
      {outcome.achievements.length > 0 && (
        <div class="res-unlocks">
          {outcome.achievements.map((a) => (
            <AchievementBadge key={a.id} achievement={a} unlocked compact />
          ))}
        </div>
      )}
      {outcome.cosmetics.length > 0 && (
        <p class="res-rewards">
          {tr('game.unlockedChooseItInCareer', {
            map: outcome.cosmetics.map((c) => c.name).join(', '),
          })}
        </p>
      )}
    </section>
  );
}

export function ResultsView({
  result,
  game,
  audioOffsetMs,
  record,
  outcome,
  onRetry,
  onExit,
}: Props) {
  const s = result.score;
  const st = offsetStats(s.hits);
  const fullCombo = s.counts.miss === 0 && s.holdsBroken === 0 && s.scratchesMissed === 0;
  const allPerfect = fullCombo && s.counts.great === 0 && s.counts.good === 0;
  const suggested = Math.round(audioOffsetMs - st.mean);
  const first = useAutoFocus<HTMLButtonElement>();
  const shownScore = useCountUp(s.score);
  const shownAcc = useCountUp(s.accuracy * 100);
  const grade = letter(s.accuracy);
  const judged = s.counts.perfect + s.counts.great + s.counts.good + s.counts.miss;
  const hit = s.counts.perfect + s.counts.great + s.counts.good;
  const total = result.totalNotes + result.totalScratches + result.totalFader;
  const prev = record?.previous ?? null;
  const meta = game.map.metadata;

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      // A focused button does its own thing.
      if (e.code === 'Enter' && e.target instanceof HTMLButtonElement) return;
      if (e.code === 'KeyR' || e.code === 'Enter') {
        e.preventDefault();
        onRetry();
      }
      if (e.code === 'Escape' || e.code === 'KeyQ') {
        e.preventDefault();
        onExit();
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [onRetry, onExit]);

  const extras: [string, string][] = [];
  extras.push([tr('game.holds'), `${s.holdsDone}/${result.totalHolds}`]);
  if (result.totalScratches > 0) {
    const rejects = result.scratchRejects.direction + result.scratchRejects.button;
    extras.push([
      tr('lesson.scratch'),
      `${s.scratchesHit}/${result.totalScratches}` +
        (result.scratchSegments > 0
          ? tr('game.perfect', {
              perfectSegments: result.perfectSegments,
              scratchSegments: result.scratchSegments,
              scratchBonus: s.scratchBonus,
            })
          : '') +
        (rejects > 0
          ? tr('game.notCountedWrongWayWithoutThe', {
              direction: result.scratchRejects.direction,
              button: result.scratchRejects.button,
            })
          : ''),
    ]);
  }
  if (result.totalFader > 0)
    extras.push([
      tr('lesson.crossfader'),
      tr('game.inZone', {
        fadersHit: s.fadersHit,
        totalFader: result.totalFader,
        faderBonus: s.faderBonus,
      }),
    ]);
  if (result.euphoriaPhrases > 0)
    extras.push([
      tr('lesson.euphoria'),
      tr('game.phrasesUsed', {
        charged: result.euphoriaCharged,
        phrases: result.euphoriaPhrases,
        uses: result.euphoriaUses,
        times: result.euphoriaUses === 1 ? tr('game.time') : tr('game.times'),
      }),
    ]);
  if (result.effectZones > 0)
    extras.push([
      tr('game.knob'),
      tr('game.pointsInZones', { effectBonus: s.effectBonus, effectZones: result.effectZones }),
    ]);

  return (
    <div class="results" data-nav-root>
      <header class="res-head">
        <div class="kicker">{meta.artistUnicode || meta.artist}</div>
        <h2>{meta.titleUnicode || meta.title}</h2>
        <div class="res-sub">
          <span>[{meta.version}]</span>
          <span class="chip">{PROFILE_LABEL[game.chart.meta.profile]}</span>
          {game.edited && !game.created && <span class="chip plain">{tr('game.edited')}</span>}
        </div>
      </header>

      <div class="res-main">
        <div class={`res-grade grade-${grade}`}>
          <span class="res-letter">{grade}</span>
          {allPerfect ? (
            <span class="res-badge ap">{tr('game.allPerfect')}</span>
          ) : (
            fullCombo && <span class="res-badge fc">{tr('game.fullCombo')}</span>
          )}
        </div>

        <div class="res-score-box">
          <div class="res-score">{Math.round(shownScore).toLocaleString(currentLocale())}</div>
          {record?.newBest ? (
            <div class="new-record">
              {tr('game.newRecord')}
              {prev && (
                <span class="muted small">
                  {' '}
                  {tr('game.onThePreviousOne', {
                    score: (s.score - prev.score).toLocaleString(currentLocale()),
                  })}
                </span>
              )}
            </div>
          ) : (
            prev && (
              <div class="muted small">
                {tr('game.recordShort', {
                  score: prev.score.toLocaleString(currentLocale()),
                  accuracy: (prev.accuracy * 100).toFixed(2),
                  grade: prev.grade,
                  missing: (prev.score - s.score).toLocaleString(currentLocale()),
                })}
              </div>
            )
          )}
          <div class="res-facts">
            <div>
              <small>{tr('game.accuracy')}</small>
              <b>{shownAcc.toFixed(2)}%</b>
            </div>
            <div>
              <small>{tr('game.maxCombo')}</small>
              <b>{s.maxCombo}</b>
            </div>
            <div>
              <small>{tr('game.notesHit')}</small>
              <b>
                {hit}
                <span class="muted">/{total}</span>
              </b>
            </div>
          </div>
        </div>

        <div class="res-dist">
          {GRADES.map(([k, label]) => {
            const n = s.counts[k];
            const share = judged ? n / judged : 0;
            return (
              <div key={k} class={`res-bar c-${k}`}>
                <span class="res-bar-label">{label}</span>
                <span class="res-bar-track">
                  <i style={{ width: `${share * 100}%` }} />
                </span>
                <b>{n}</b>
              </div>
            );
          })}
        </div>
      </div>

      <dl class="res-extras">
        {extras.map(([k, v]) => (
          <div key={k}>
            <dt>{k}</dt>
            <dd>{v}</dd>
          </div>
        ))}
      </dl>

      {outcome && <ProgressStrip outcome={outcome} />}

      <OffsetGraph result={result} />
      <p class="muted small">
        {tr('game.averageOffsetMsDeviationMsOver', {
          sign: st.mean >= 0 ? '+' : '',
          mean: st.mean.toFixed(1),
          earlyOrLate: st.mean >= 0 ? tr('game.late') : tr('game.early'),
          deviation: st.sd.toFixed(1),
          count: st.n,
        })}
        {Math.abs(st.mean) > OFFSET_HINT_MS && st.n >= 30 && (
          <> {rich('game.ifItFeltOutOfTime', { suggested, audioOffsetMs })}</>
        )}
      </p>
      <div class="actions">
        <button class="primary" ref={first} onClick={onRetry}>
          {rich('game.retryR')}
        </button>
        <button onClick={onExit}>{rich('game.songSelectionEsc')}</button>
      </div>
    </div>
  );
}
