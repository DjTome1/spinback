/** The other player of a network game, around the game screen: start, pause, scores, results. */
import { tr } from '../../core/i18n';
import { useEffect } from 'preact/hooks';
import type { GameSettings } from '../../core/game/settings';
import type { NetRules } from '../../core/net/protocol';
import type { GameSession } from '../../game/session';
import { getRoom, useRoom } from '../../net';
import type { NetGame } from '../../net/room';
import { useAutoFocus } from '../menuNav';
import { rich } from '../rich';
import { DuelResults, type DuelColumn } from './DuelResults';

/** A game of the room, as the game screen takes it. */
export interface NetPlay {
  n: number;
  rules: NetRules;
  /** Name of the other player. */
  rival: string;
}

const LIVE_EVERY_MS = 200;

/** The options that change the points: the host's count for both. */
export const rulesOf = (s: GameSettings): NetRules => ({
  timing: s.timing,
  euphoria: s.euphoria,
  effects: s.effects,
  scratchWithButton: s.scratchWithButton,
});

const gameOf = (net: NetPlay): NetGame | null => {
  const { game } = getRoom();
  return game?.n === net.n ? game : null;
};

/** Ties the session to the room: pauses both ways, scores both ways. Returns the undo. */
export function followRival(net: NetPlay, session: () => GameSession | null): () => void {
  const room = getRoom();
  let told = false;
  const sync = () => {
    const s = session();
    const g = gameOf(net);
    if (!s || !g) return;
    const { live, result, gone } = g.rival;
    s.showRival({
      live: result ? { ...result, combo: 0, multiplier: 1 } : live,
      state: result ? 'finished' : gone ? 'gone' : 'playing',
    });
    if (g.started) s.setPaused(g.paused);
    if (gone && g.started && !told) {
      told = true;
      s.notice(tr('net.rivalLeft', { name: net.rival }));
    }
  };
  const off = room.subscribe(sync);
  const timer = window.setInterval(() => {
    const s = session();
    sync();
    if (s && gameOf(net)?.started && !s.paused && !s.finished) room.sendLive(net.n, s.standing());
  }, LIVE_EVERY_MS);
  return () => {
    off();
    window.clearInterval(timer);
  };
}

/** Over the track until both are ready; also says when there will be no start. */
export function NetWait({ net, onExit }: { net: NetPlay; onExit: () => void }) {
  useRoom();
  const g = gameOf(net);
  if (g?.started) return null;
  return <Waiting gone={!g || g.rival.gone} name={net.rival} onExit={onExit} />;
}

function Waiting({ gone, name, onExit }: { gone: boolean; name: string; onExit: () => void }) {
  const first = useAutoFocus<HTMLButtonElement>();
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.code !== 'Escape') return;
      e.preventDefault();
      onExit();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [onExit]);
  return (
    <div class="pause-overlay" data-nav-root>
      <div class="pause-menu">
        <h2>{gone ? tr('net.rivalLeft', { name }) : tr('net.waitingFor', { name })}</h2>
        <button ref={first} onClick={onExit}>
          {rich('duel.backToTheLobbyEsc')}
        </button>
      </div>
    </div>
  );
}

export function NetResults({
  net,
  title,
  mine,
  rules,
  onExit,
}: {
  net: NetPlay;
  title: string;
  mine: DuelColumn;
  rules: NetRules;
  onExit: () => void;
}) {
  const room = useRoom();
  const g = gameOf(net);
  const theirs: DuelColumn = {
    name: net.rival,
    profile: g?.rival.profile ?? mine.profile,
    result: g?.rival.result ?? null,
  };
  const gone = !g || g.rival.gone || room.status !== 'together';
  const host = room.role === 'host';
  const again = () => {
    if (gone) return;
    if (host) room.start(rules);
    else room.setReady(!room.me.ready);
  };
  return (
    <DuelResults
      title={title}
      columns={[mine, theirs]}
      missing={tr(gone ? 'net.rivalLeft' : 'net.stillPlaying', { name: net.rival })}
      rematch={
        !gone && (
          <>
            <button
              class={`primary ${!host && room.me.ready ? 'on' : ''}`}
              disabled={host && !room.canStart}
              onClick={again}
            >
              {host || !room.me.ready ? rich('duel.rematchR') : tr('net.readyWait')}
            </button>
            {host && !room.canStart && (
              <span class="muted small">{tr('net.waitingForReady', { name: net.rival })}</span>
            )}
          </>
        )
      }
      onRetry={again}
      onExit={onExit}
    />
  );
}
