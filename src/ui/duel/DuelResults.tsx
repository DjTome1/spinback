/**
 * End of a game for two: who won, and the two performances side by side. The second one may
 * still be missing (network: the other player is still playing, or has left).
 */
import type { ComponentChildren } from 'preact';
import { currentLocale, tr } from '../../core/i18n';
import { rich } from '../rich';
import { useEffect, useRef } from 'preact/hooks';
import type { Profile } from '../../core/convert/params';
import { winnerOf, type Performance } from '../../core/game/duel';
import { gradeLetter } from '../../core/progress/records';
import type { GameResult } from '../../game/session';
import { PROFILE_LABEL } from '../select/labels';

/** The players may still be pressing keys when the song ends. */
const KEYS_AFTER_MS = 1200;

const GRADES = ['perfect', 'great', 'good', 'miss'] as const;

export function performanceOf(r: GameResult): Performance {
  const s = r.score;
  const judged = GRADES.reduce((n, g) => n + s.counts[g], 0);
  return {
    score: s.score,
    accuracy: s.accuracy,
    maxCombo: s.maxCombo,
    counts: { ...s.counts },
    holds: [s.holdsDone, r.totalHolds],
    scratches: [s.scratchesHit, r.totalScratches],
    faders: [s.fadersHit, r.totalFader],
    euphoriaUses: r.euphoriaUses,
    fullCombo: judged > 0 && s.counts.miss === 0 && s.holdsBroken === 0 && s.scratchesMissed === 0,
  };
}

export interface DuelColumn {
  name: string;
  profile: Profile;
  result: Performance | null;
}

export function DuelResults({
  title,
  columns,
  missing,
  rematch,
  onRetry,
  onExit,
}: {
  /** "Artist — Title". */
  title: string;
  columns: readonly [DuelColumn, DuelColumn];
  /** What is written in place of a result that is not there. */
  missing?: string;
  /** The button of the rematch, when it is not the usual one. */
  rematch?: ComponentChildren;
  onRetry: () => void;
  onExit: () => void;
}) {
  const [a, b] = columns.map((c) => c.result?.score ?? 0);
  const complete = columns.every((c) => c.result);
  const winner = complete ? winnerOf(a!, b!) : null;
  const number = (n: number) => n.toLocaleString(currentLocale());

  // From the opening of the screen: over the network it is drawn again at every message.
  const keysFrom = useRef(performance.now() + KEYS_AFTER_MS);
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (performance.now() < keysFrom.current) {
        e.preventDefault();
        return;
      }
      const retry = e.code === 'KeyR' || e.code === 'Enter';
      if (!retry && e.code !== 'Escape') return;
      // A focused button does its own thing with Enter.
      if (e.code === 'Enter' && e.target instanceof HTMLButtonElement) return;
      e.preventDefault();
      if (retry) onRetry();
      else onExit();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [onRetry, onExit]);

  return (
    <div class="results duel-results" data-nav-root>
      <header class="duel-winner">
        <div class="kicker">{title}</div>
        <h2>
          {!complete
            ? missing
            : winner === null
              ? tr('duel.draw')
              : tr('duel.wins', { name: columns[winner].name })}
        </h2>
        {winner !== null && (
          <p class="muted">{tr('duel.byPoints', { points: number(Math.abs(a! - b!)) })}</p>
        )}
      </header>
      <div class="duel-columns">
        {columns.map(({ name, profile, result: p }, i) => {
          const head = (
            <h3>
              {name}
              <span class="chip">{PROFILE_LABEL[profile]}</span>
            </h3>
          );
          if (!p)
            return (
              <section key={i} class={`duel-column duel-card-${i} missing`}>
                {head}
                <p class="muted">{missing}</p>
              </section>
            );
          const judged = GRADES.reduce((n, g) => n + p.counts[g], 0);
          const letter = gradeLetter(p.accuracy);
          const facts: [string, string][] = [
            [tr('game.accuracy'), `${(p.accuracy * 100).toFixed(2)}%`],
            [tr('game.maxCombo'), number(p.maxCombo)],
            [tr('game.holds'), p.holds.join('/')],
            [tr('lesson.scratch'), p.scratches.join('/')],
            [tr('lesson.crossfader'), p.faders.join('/')],
            [tr('lesson.euphoria'), number(p.euphoriaUses)],
          ];
          return (
            <section key={i} class={`duel-column duel-card-${i} ${winner === i ? 'winner' : ''}`}>
              {head}
              <div class="duel-total">
                <span class={`res-letter grade-${letter}`}>{letter}</span>
                <div>
                  <div class="res-score">{number(p.score)}</div>
                  {p.fullCombo && <span class="res-badge fc">{tr('game.fullCombo')}</span>}
                </div>
              </div>
              <div class="res-dist">
                {GRADES.map((g) => (
                  <div key={g} class={`res-bar c-${g}`}>
                    <span class="res-bar-label">{g[0]!.toUpperCase() + g.slice(1)}</span>
                    <span class="res-bar-track">
                      <i style={{ width: `${(judged ? p.counts[g] / judged : 0) * 100}%` }} />
                    </span>
                    <b>{p.counts[g]}</b>
                  </div>
                ))}
              </div>
              <dl class="duel-facts">
                {facts.map(([k, v]) => (
                  <div key={k}>
                    <dt>{k}</dt>
                    <dd>{v}</dd>
                  </div>
                ))}
              </dl>
            </section>
          );
        })}
      </div>
      <div class="actions">
        {rematch ?? (
          <button class="primary" onClick={onRetry}>
            {rich('duel.rematchR')}
          </button>
        )}
        <button onClick={onExit}>{rich('duel.backToTheLobbyEsc')}</button>
        {complete && (
          <span class="muted small">{tr('duel.together', { points: number(a! + b!) })}</span>
        )}
      </div>
    </div>
  );
}
