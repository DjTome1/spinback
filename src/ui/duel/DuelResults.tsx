/** End of a game for two: who won, and the two performances side by side. */
import { currentLocale, tr } from '../../core/i18n';
import { rich } from '../rich';
import { useEffect } from 'preact/hooks';
import { winnerOf } from '../../core/game/duel';
import { gradeLetter } from '../../core/progress/records';
import type { GameResult } from '../../game/session';
import type { LoadedGame } from '../game/loadGame';
import { PROFILE_LABEL } from '../select/labels';

/** The players may still be pressing keys when the song ends. */
const KEYS_AFTER_MS = 1200;

const GRADES = ['perfect', 'great', 'good', 'miss'] as const;

export function DuelResults({
  results,
  games,
  names,
  onRetry,
  onExit,
}: {
  results: readonly GameResult[];
  games: readonly LoadedGame[];
  names: readonly [string, string];
  onRetry: () => void;
  onExit: () => void;
}) {
  const [a, b] = results.map((r) => r.score.score);
  const winner = winnerOf(a ?? 0, b ?? 0);
  const meta = games[0]!.map.metadata;
  const number = (n: number) => n.toLocaleString(currentLocale());

  useEffect(() => {
    const from = performance.now() + KEYS_AFTER_MS;
    const onKey = (e: KeyboardEvent) => {
      if (performance.now() < from) {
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
        <div class="kicker">
          {meta.artistUnicode || meta.artist} — {meta.titleUnicode || meta.title}
        </div>
        <h2>{winner === null ? tr('duel.draw') : tr('duel.wins', { name: names[winner] })}</h2>
        {winner !== null && (
          <p class="muted">{tr('duel.byPoints', { points: number(Math.abs(a! - b!)) })}</p>
        )}
      </header>
      <div class="duel-columns">
        {results.map((r, i) => {
          const s = r.score;
          const judged = GRADES.reduce((n, g) => n + s.counts[g], 0);
          const fullCombo =
            judged > 0 && s.counts.miss === 0 && s.holdsBroken === 0 && s.scratchesMissed === 0;
          const letter = gradeLetter(s.accuracy);
          const facts: [string, string][] = [
            [tr('game.accuracy'), `${(s.accuracy * 100).toFixed(2)}%`],
            [tr('game.maxCombo'), number(s.maxCombo)],
            ['Hold', `${s.holdsDone}/${r.totalHolds}`],
            ['Scratch', `${s.scratchesHit}/${r.totalScratches}`],
            ['Crossfader', `${s.fadersHit}/${r.totalFader}`],
            ['Euphoria', number(r.euphoriaUses)],
          ];
          return (
            <section key={i} class={`duel-column duel-card-${i} ${winner === i ? 'winner' : ''}`}>
              <h3>
                {names[i as 0 | 1]}
                <span class="chip">{PROFILE_LABEL[games[i]!.chart.meta.profile]}</span>
              </h3>
              <div class="duel-total">
                <span class={`res-letter grade-${letter}`}>{letter}</span>
                <div>
                  <div class="res-score">{number(s.score)}</div>
                  {fullCombo && <span class="res-badge fc">{tr('game.fullCombo')}</span>}
                </div>
              </div>
              <div class="res-dist">
                {GRADES.map((g) => (
                  <div key={g} class={`res-bar c-${g}`}>
                    <span class="res-bar-label">{g[0]!.toUpperCase() + g.slice(1)}</span>
                    <span class="res-bar-track">
                      <i style={{ width: `${(judged ? s.counts[g] / judged : 0) * 100}%` }} />
                    </span>
                    <b>{s.counts[g]}</b>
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
        <button class="primary" onClick={onRetry}>
          {rich('duel.rematchR')}
        </button>
        <button onClick={onExit}>{rich('duel.backToTheLobbyEsc')}</button>
        <span class="muted small">
          {tr('duel.together', { points: number((a ?? 0) + (b ?? 0)) })}
        </span>
      </div>
    </div>
  );
}
