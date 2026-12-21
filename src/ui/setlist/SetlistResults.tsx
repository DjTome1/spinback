/** End of a setlist: the total, and how each song went. */
import { currentLocale, tr } from '../../core/i18n';
import { rich } from '../rich';
import { useEffect, useRef } from 'preact/hooks';
import { gradeLetter } from '../../core/progress/records';
import { totalsOf, type SongPlay } from '../../core/setlist/setlist';
import type { PlayOutcome } from '../../progress/playerStore';
import { ProgressStrip } from '../game/ResultsView';
import { PROFILE_LABEL } from '../select/labels';
import type { SetlistRequest } from './SetlistGame';

/** The player may still be pressing keys when the last song ends. */
const IGNORE_KEYS_MS = 900;

const number = (n: number) => n.toLocaleString(currentLocale());

export function SetlistResults({
  setlist,
  plays,
  outcome,
  onAgain,
  onExit,
}: {
  setlist: SetlistRequest;
  plays: readonly (SongPlay | null)[];
  /** Experience and prizes of all its songs. */
  outcome: PlayOutcome | null;
  onAgain: () => void;
  onExit: () => void;
}) {
  const totals = totalsOf(plays);
  const grade = gradeLetter(totals.accuracy);
  // From the top, whatever its length: the buttons are always in sight.
  const first = useRef<HTMLButtonElement>(null);
  useEffect(() => first.current?.focus({ preventScroll: true }), []);
  const shownAt = useRef(performance.now());
  const awake = () => performance.now() - shownAt.current > IGNORE_KEYS_MS;

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== 'Escape' && e.code !== 'KeyQ') return;
      e.preventDefault();
      if (awake()) onExit();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [onExit]);

  const facts: [string, string][] = [
    [tr('game.accuracy'), `${(totals.accuracy * 100).toFixed(2)}%`],
    [tr('setlist.songsPlayed'), `${totals.played}/${plays.length}`],
    [tr('setlist.newRecords'), String(totals.newRecords)],
    ['Full Combo', String(totals.fullCombos)],
  ];
  return (
    <div class="results setlist-results" data-nav-root>
      <header class="res-head">
        <div class="kicker">{tr('setlist.finished')}</div>
        <h2>{setlist.name}</h2>
      </header>
      <div class="setlist-total">
        <span class={`res-letter grade-${grade}`}>{grade}</span>
        <div>
          <div class="res-score">{number(totals.score)}</div>
          <div class="res-facts">
            {facts.map(([k, v]) => (
              <div key={k}>
                <small>{k}</small>
                <b>{v}</b>
              </div>
            ))}
          </div>
        </div>
      </div>
      <ol class="setlist-songs">
        {setlist.songs.map(({ song }, i) => {
          const play = plays[i];
          return (
            <li key={i} class={play ? '' : 'missing'}>
              <b class="setlist-number">{i + 1}</b>
              <span class="setlist-title">
                <b>{song.title}</b>
                <small class="muted">{song.artist}</small>
              </span>
              {play?.newBest && <span class="setlist-record">{tr('game.newRecord')}</span>}
              {play?.attempt.fullCombo && <span class="fc-badge">FULL COMBO</span>}
              <span class="chip">{PROFILE_LABEL[song.profile]}</span>
              {play && <span>{(play.attempt.accuracy * 100).toFixed(2)}%</span>}
              <span class="setlist-best">
                {play ? (
                  <>
                    <b>{number(play.attempt.score)}</b>{' '}
                    <b class={`grade-${play.attempt.grade}`}>{play.attempt.grade}</b>
                  </>
                ) : (
                  <small class="muted">{tr('setlist.notPlayed')}</small>
                )}
              </span>
            </li>
          );
        })}
      </ol>
      {outcome && <ProgressStrip outcome={outcome} />}
      <div class="actions">
        <button class="primary" ref={first} onClick={() => awake() && onExit()}>
          {rich('setlist.backToTheSetlists')}
        </button>
        <button onClick={() => awake() && onAgain()}>{tr('setlist.playAgain')}</button>
      </div>
    </div>
  );
}
