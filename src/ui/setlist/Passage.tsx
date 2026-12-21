/**
 * Between two songs of a setlist: how the last one went, then the next one with its title and the
 * score to beat, while the seconds go by. Green starts at once, red holds the countdown.
 */
import { currentLocale, tr } from '../../core/i18n';
import { rich } from '../rich';
import { useEffect, useRef, useState } from 'preact/hooks';
import { recordKey } from '../../core/progress/records';
import { PASSAGE_S, totalsOf, type SongPlay } from '../../core/setlist/setlist';
import { currentRecords } from '../../progress/recordStore';
import { useHeadset } from '../../vr/headset';
import { formatDuration } from '../format';
import { useAutoFocus } from '../menuNav';
import { useCover } from '../select/covers';
import { PROFILE_LABEL } from '../select/labels';
import type { SetlistRequest } from './SetlistGame';

/** Keys pressed on the last notes of the song must not skip the passage. */
const IGNORE_KEYS_MS = 900;

const number = (n: number) => n.toLocaleString(currentLocale());

export function Passage({
  setlist,
  at,
  plays,
  ready,
  error,
  onGo,
  onStop,
}: {
  setlist: SetlistRequest;
  /** The next song. */
  at: number;
  plays: readonly (SongPlay | null)[];
  /** It is loaded: it can start. */
  ready: boolean;
  /** Why it cannot be loaded: going on skips it. */
  error: string | null;
  onGo: () => void;
  onStop: () => void;
}) {
  const { song, diff } = setlist.songs[at]!;
  const cover = useCover(diff.background ? diff.id : null, diff.background);
  const image = cover ? { backgroundImage: `url(${cover})` } : undefined;
  const best = currentRecords().charts[recordKey(song.id, song.profile)]?.best;
  const last = plays[at - 1];
  const totals = totalsOf(plays);
  const first = useAutoFocus<HTMLButtonElement>();
  const shownAt = useRef(performance.now());
  const [left, setLeft] = useState(PASSAGE_S);
  const [held, setHeld] = useState(false);
  /** Asked to start, maybe before the song is loaded. */
  const [asked, setAsked] = useState(false);
  const awake = () => performance.now() - shownAt.current > IGNORE_KEYS_MS;

  useEffect(() => {
    if (held || left <= 0) return;
    const t = window.setTimeout(() => setLeft(left - 1), 1000);
    return () => window.clearTimeout(t);
  }, [held, left]);
  const due = asked || (left <= 0 && !held);
  const go = due && (ready || error !== null);
  useEffect(() => {
    if (go) onGo();
  }, [go]);

  // Taking the headset off is a pause, like in a game.
  const vr = useHeadset();
  const wasVr = useRef(vr);
  useEffect(() => {
    if (wasVr.current && !vr) setHeld(true);
    wasVr.current = vr;
  }, [vr]);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== 'Escape' || e.repeat) return;
      e.preventDefault();
      if (awake()) setHeld((h) => !h);
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, []);

  return (
    <div class="passage">
      {image && <div class="passage-back" style={image} />}
      <header class="passage-head">
        <div class="kicker">{setlist.name}</div>
        <ol class="passage-dots">
          {setlist.songs.map((s, i) => {
            const grade = plays[i]?.attempt.grade;
            const state = i === at ? 'next' : i > at ? '' : grade ? `grade-${grade}` : 'skipped';
            return (
              <li key={i} class={state} title={s.song.title}>
                {i < at ? (grade ?? '—') : i + 1}
              </li>
            );
          })}
        </ol>
        {last && (
          <p>
            {setlist.songs[at - 1]!.song.title} · <b>{number(last.attempt.score)}</b> ·{' '}
            {(last.attempt.accuracy * 100).toFixed(2)}%{' '}
            <b class={`grade-${last.attempt.grade}`}>{last.attempt.grade}</b>
            {last.newBest && <span class="setlist-record"> {tr('game.newRecord')}</span>}
          </p>
        )}
      </header>

      <div class="passage-next">
        <div class="passage-cover" style={image} />
        <div class="passage-song">
          <div class="passage-label">
            {tr('setlist.nextSong', { number: at + 1, count: setlist.songs.length })}
          </div>
          <h2>{song.title}</h2>
          <div class="passage-artist">{song.artist}</div>
          <div class="muted">
            <span class="chip">{PROFILE_LABEL[song.profile]}</span> [{diff.version}] ·{' '}
            {Math.round(diff.bpmMain)} BPM · {formatDuration(diff.lengthMs)}
          </div>
          <div class="passage-best">
            <small>{tr('setlist.topScore')}</small>
            {best ? (
              <>
                <div class="passage-score">
                  {number(best.score)} <b class={`grade-${best.grade}`}>{best.grade}</b>
                </div>
                <div>
                  {tr('select.combo', {
                    accuracy: (best.accuracy * 100).toFixed(2),
                    maxCombo: best.maxCombo,
                  })}
                  {best.fullCombo && <span class="fc-badge">FULL COMBO</span>}
                </div>
              </>
            ) : (
              <div class="passage-none">{tr('setlist.firstTime')}</div>
            )}
          </div>
        </div>
      </div>

      <footer class="passage-foot">
        {error !== null && <p class="error">{tr('setlist.skipped', { error })}</p>}
        <p class="passage-count" role="timer">
          {held && !asked
            ? tr('setlist.onHold')
            : due
              ? tr('setlist.loading')
              : rich('setlist.startsIn', { seconds: left })}
        </p>
        <span class="passage-bar">
          <i style={{ width: `${(left / PASSAGE_S) * 100}%` }} />
        </span>
        <div class="passage-actions">
          <button class="primary" ref={first} onClick={() => awake() && setAsked(true)}>
            {error === null ? tr('setlist.startNow') : tr('setlist.skip')}
          </button>
          <button onClick={() => awake() && setHeld(!held)}>
            {rich(held ? 'setlist.goOn' : 'setlist.wait')}
          </button>
          <button onClick={() => awake() && onStop()}>{tr('setlist.stop')}</button>
        </div>
        <small class="muted">
          {tr('setlist.soFar', { score: number(totals.score), count: totals.played })}
        </small>
      </footer>
    </div>
  );
}
