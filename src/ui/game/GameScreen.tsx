import { tr } from '../../core/i18n';
import { rich } from '../rich';
import { useEffect, useRef, useState } from 'preact/hooks';
import { getPreview } from '../../audio/preview';
import type { GameSettings } from '../../core/game/settings';
import { isPlayableVideo } from '../../core/game/videoSync';
import { categoryOf } from '../../core/convert/params';
import { maniaStarRating } from '../../core/osu/starRating';
import { gameLookOf } from '../../core/progress/cosmetics';
import type { PlayFacts } from '../../core/progress/player';
import type { AddResult, Attempt } from '../../core/progress/records';
import { getMapStats } from '../../library/mapStatsService';
import { currentPlayer, recordFinishedPlay, type PlayOutcome } from '../../progress/playerStore';
import { attemptFromResult, recordPlay } from '../../progress/recordStore';
import {
  GameSession,
  type GameResult,
  type SessionCallbacks,
  type SessionChart,
} from '../../game/session';
import { makeDevice, slotsOf, useDuelHardware } from '../duel/duelDevices';
import { DuelResults, performanceOf, type DuelColumn } from '../duel/DuelResults';
import type { DuelRequest } from '../duel/DuelScreen';
import { followRival, NetResults, NetWait, rulesOf, type NetPlay } from '../duel/NetGame';
import { getRoom } from '../../net';
import { useAutoFocus, useSuspendMenuNav } from '../menuNav';
import { PROFILE_LABEL } from '../select/labels';
import { dirOf, joinPath, loadChartContext, type LoadedGame, type PlayRequest } from './loadGame';
import { getHeadset, useHeadset } from '../../vr/headset';
import { LevelUpScreen } from './LevelUpScreen';
import { ResultsView } from './ResultsView';

/** A finished play, already in the records (null = they could not be updated). */
export interface FinishedPlay {
  attempt: Attempt;
  record: AddResult | null;
  outcome: PlayOutcome | null;
}

export interface SetlistPlace {
  /** Which song it is, from 1. */
  number: number;
  count: number;
  onFinished: (play: FinishedPlay) => void;
}

interface Props {
  /** A play from the library… */
  request?: PlayRequest;
  /** …or one already loaded (editor test from the cursor). */
  preloaded?: LoadedGame;
  /** …or a game for two on the same song (no records nor experience). */
  duel?: DuelRequest;
  /** With `request`: the other player is on another PC. */
  net?: NetPlay;
  /** With `request`: a song of a setlist, which goes on by itself when it is over. */
  setlist?: SetlistPlace;
  settings: GameSettings;
  onSettings: (patch: Partial<GameSettings>) => void;
  onExit: () => void;
}

type Phase =
  | { kind: 'loading'; step: string }
  | { kind: 'error'; message: string }
  | { kind: 'playing' }
  | { kind: 'results'; result: GameResult; all: readonly GameResult[] };

export function GameScreen(props: Props) {
  const { request, preloaded, duel, net, setlist, settings, onSettings, onExit } = props;
  const [phase, setPhase] = useState<Phase>({ kind: 'loading', step: tr('game.starting') });
  /** One for each player. */
  const [games, setGames] = useState<readonly LoadedGame[]>([]);
  const game = games[0] ?? null;
  const [attempt, setAttempt] = useState(0);
  const [paused, setPaused] = useState(false);
  const vr = useHeadset();
  const [vrError, setVrError] = useState<string | null>(null);
  /** Record book update of the last finished play (not for editor tests). */
  const [record, setRecord] = useState<AddResult | null>(null);
  /** Profile update of the last finished play (experience, achievements). */
  const [outcome, setOutcome] = useState<PlayOutcome | null>(null);
  /** After a finished play: saving it, then the new level (if any), then the results. */
  const [after, setAfter] = useState<'saving' | 'level' | 'results'>('results');
  /** Number of the play on screen: what an older one still had to save is not shown. */
  const playNo = useRef(0);
  const host = useRef<HTMLDivElement>(null);
  const session = useRef<GameSession | null>(null);
  // Settings are read when a play starts, not live (except speed and volume, changed in game).
  const settingsRef = useRef(settings);
  settingsRef.current = settings;
  const setlistRef = useRef(setlist);
  setlistRef.current = setlist;
  // While playing, the turntable buttons are lanes, not menu keys.
  useSuspendMenuNav(phase.kind === 'playing' && !paused);
  useDuelHardware(duel ? settings.duel.devices : null);

  useEffect(() => {
    // The library's focused button stays in the (hidden) DOM: keys must not reach it.
    (document.activeElement as HTMLElement | null)?.blur();
    getPreview().stop(0.15);
    let cancelled = false;
    const onStep = (step: string) => !cancelled && setPhase({ kind: 'loading', step });
    const load = async (): Promise<LoadedGame[]> => {
      if (preloaded) return [preloaded];
      const requests = duel?.plays ?? (request ? [request] : []);
      if (requests.length === 0) throw new Error(tr('game.noMapChosen'));
      const out: LoadedGame[] = [];
      // One after the other: the second finds the audio and its analysis ready.
      for (const r of requests) out.push(await loadChartContext(r, onStep));
      return out;
    };
    load()
      .then((loaded) => {
        if (cancelled) return;
        for (const { chart: c } of loaded)
          if (c.notes.length + c.scratches.length + c.fader.length === 0)
            throw new Error(tr('game.theConversionProducedNoNotes'));
        setGames(loaded);
        setPhase({ kind: 'playing' });
      })
      .catch((e) => !cancelled && setPhase({ kind: 'error', message: String(e) }));
    return () => {
      cancelled = true;
    };
  }, [request, preloaded, duel]);

  useEffect(() => {
    if (!game || phase.kind !== 'playing' || !host.current) return;
    let cancelled = false;
    let created: GameSession | null = null;
    setPaused(false);
    // In the headset the page goes away at once and comes back when the game is over: between a
    // game and the next one it would be empty.
    const alone = !net && !duel;
    if (alone) getHeadset().setView('hidden');
    const callbacks: SessionCallbacks = {
      onPauseChange: (on) => {
        setPaused(on);
        if (net) getRoom().setPaused(net.n, on);
      },
      onFinish: (result, all) => {
        if (net) getRoom().finish(net.n, performanceOf(result));
        setRecord(null);
        setOutcome(null);
        const counts = request !== undefined && request !== null && game.startMs === undefined;
        setAfter(counts ? 'saving' : 'results');
        setPhase({ kind: 'results', result, all });
        if (counts) {
          // Not `cancelled`: the session of this play closes as soon as the results appear.
          const play = playNo.current;
          const current = () => playNo.current === play;
          const attempt = attemptFromResult(result);
          let added: AddResult | null = null;
          void recordPlay(request.id, game.chart.meta.profile, attempt)
            .then((r) => {
              added = r;
              if (current()) setRecord(r);
              return recordFinishedPlay(playFacts(game, request.id, attempt, result, r));
            })
            .then((o) => {
              if (!current()) return;
              const place = setlistRef.current;
              if (place) return place.onFinished({ attempt, record: added, outcome: o });
              setOutcome(o);
              setAfter(o.after.level > o.before.level ? 'level' : 'results');
            })
            .catch((e: unknown) => {
              console.error('profile not updated', e);
              if (!current()) return;
              const place = setlistRef.current;
              if (place) place.onFinished({ attempt, record: added, outcome: null });
              else setAfter('results');
            });
        }
      },
      onSpeedChange: (scrollSpeed) => onSettings({ scrollSpeed }),
      onVolumeChange: (volume) => onSettings({ volume }),
    };
    // Over the network the host's rules count for both.
    const now = net ? { ...settingsRef.current, ...net.rules } : settingsRef.current;
    const look = gameLookOf(currentPlayer());
    const start = () => {
      if (!duel)
        return GameSession.start(
          host.current!,
          sessionChart(game),
          now,
          callbacks,
          look,
          net && { name: net.rival, gate: () => getRoom().loaded(net.n) },
          alone,
        );
      const slots = slotsOf(now.duel);
      const capture = () => !created?.paused;
      const player = (i: 0 | 1) => ({
        chart: sessionChart(games[i]!, duel.names[i]),
        device: makeDevice(slots[i], now, capture),
      });
      return GameSession.startDuel(host.current!, [player(0), player(1)], now, callbacks, look);
    };
    start()
      .then((s) => {
        if (cancelled) s.destroy();
        else {
          created = s;
          session.current = s;
        }
      })
      .catch((e) => !cancelled && setPhase({ kind: 'error', message: String(e) }));
    const unfollow = net && followRival(net, () => created);
    return () => {
      cancelled = true;
      unfollow?.();
      created?.destroy();
      if (alone) getHeadset().setView('page');
      session.current = null;
    };
    // A new attempt (restart) recreates the session.
  }, [games, phase.kind === 'playing', attempt]);

  const restart = () => {
    playNo.current++;
    setPhase({ kind: 'playing' });
    setAttempt((a) => a + 1);
  };

  useEffect(() => {
    if (!paused) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.code === 'KeyR' && !net) restart();
      if (e.code === 'KeyQ') onExit();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  });

  const pauseMenu = () => (
    <PauseMenu
      title={
        (setlist ? `${setlist.number}/${setlist.count} · ` : '') +
        (game ? game.map.metadata.titleUnicode || game.map.metadata.title : '')
      }
      volume={settings.volume}
      scratchVolume={settings.scratchVolume}
      onVolume={(volume, scratchVolume) => {
        session.current?.setVolume(volume, scratchVolume);
        onSettings({ volume, scratchVolume });
      }}
      video={
        game?.map.video && isPlayableVideo(game.map.video.file) && settings.hud.effects !== 'off'
          ? settings.hud.video
          : null
      }
      onVideo={(video) => {
        void session.current?.setVideo(video);
        onSettings({ hud: { ...settings.hud, video } });
      }}
      onResume={() => session.current?.setPaused(false)}
      onVr={
        vr || net || duel || !getHeadset().possible
          ? null
          : () => {
              setVrError(null);
              getHeadset()
                .enter()
                .then(() => session.current?.setPaused(false))
                .catch((e: unknown) => setVrError(e instanceof Error ? e.message : String(e)));
            }
      }
      onLeaveVr={vr ? () => getHeadset().leave() : null}
      vrError={vrError}
      onRestart={net ? null : restart}
      inSetlist={setlist !== undefined}
      onExit={onExit}
    />
  );

  const column = (g: LoadedGame, name: string, i: number): DuelColumn => ({
    name,
    profile: g.chart.meta.profile,
    result: phase.kind === 'results' ? performanceOf(phase.all[i]!) : null,
  });

  return (
    <div class="game-screen" data-nav-root>
      {phase.kind === 'loading' && <div class="game-center muted">{phase.step}</div>}
      {phase.kind === 'error' && (
        <div class="game-center">
          <p class="error">{tr('game.cannotStartTheGame', { message: phase.message })}</p>
          <button onClick={onExit}>{tr('game.goBack')}</button>
        </div>
      )}
      {phase.kind === 'playing' && (
        <>
          <div class="game-host" ref={host} />
          {games.find((g) => g.warning) && (
            <div class="game-warning">⚠ {games.find((g) => g.warning)!.warning}</div>
          )}
          {net && <NetWait net={net} onExit={onExit} />}
          {paused && pauseMenu()}
        </>
      )}
      {phase.kind === 'results' && duel && (
        <DuelResults
          title={songLine(game!)}
          columns={[column(games[0]!, duel.names[0], 0), column(games[1]!, duel.names[1], 1)]}
          onRetry={restart}
          onExit={onExit}
        />
      )}
      {phase.kind === 'results' && after === 'level' && outcome && (
        <LevelUpScreen
          outcome={outcome}
          sound={settings.hud.feedbackSounds}
          onContinue={() => setAfter('results')}
        />
      )}
      {phase.kind === 'results' && after === 'results' && net && game && (
        <NetResults
          net={net}
          title={songLine(game)}
          mine={column(game, currentPlayer().name, 0)}
          rules={rulesOf(settings)}
          onExit={onExit}
        />
      )}
      {phase.kind === 'results' && after === 'results' && !duel && !net && game && (
        <ResultsView
          result={phase.result}
          game={game}
          audioOffsetMs={settings.audioOffsetMs}
          record={record}
          outcome={outcome}
          onRetry={restart}
          onExit={onExit}
        />
      )}
    </div>
  );
}

const songLine = ({ map: { metadata: m } }: LoadedGame) =>
  `${m.artistUnicode || m.artist} — ${m.titleUnicode || m.title}`;

/** The chart as the game takes it; `player` = name on the HUD in a game for two. */
function sessionChart(game: LoadedGame, player?: string): SessionChart {
  const { chart, map } = game;
  const test = game.startMs !== undefined;
  return {
    buffer: game.buffer,
    notes: chart.notes,
    scratches: chart.scratches,
    scratchSegments: chart.scratchSegments,
    fader: chart.fader,
    euphoria: chart.euphoria,
    effects: chart.effects,
    timing: chart.timing,
    profile: chart.meta.profile,
    ...(game.startMs !== undefined ? { startMs: game.startMs } : {}),
    info: {
      title: map.metadata.titleUnicode || map.metadata.title,
      artist: map.metadata.artistUnicode || map.metadata.artist,
      version: map.metadata.version,
      tags: [
        PROFILE_LABEL[chart.meta.profile],
        ...(game.edited && !game.created ? [tr('game.editedTag')] : []),
        ...(test ? [tr('game.testFromTheEditor')] : []),
      ],
      ...(player ? { player } : {}),
    },
    ...(map.video
      ? { video: { path: joinPath(dirOf(game.osuPath), map.video.file), startMs: map.video.start } }
      : {}),
  };
}

/** What a finished play tells the player's profile. */
function playFacts(
  game: LoadedGame,
  diffId: string,
  attempt: Attempt,
  result: GameResult,
  record: AddResult,
): PlayFacts {
  const meta = game.map.metadata;
  const stars = getMapStats().get(diffId)?.stars ?? maniaStarRating(game.map);
  const s = result.score;
  return {
    ...attempt,
    diffId,
    profile: game.chart.meta.profile,
    category: categoryOf(stars),
    stars: Math.round(stars * 100) / 100,
    title: meta.titleUnicode || meta.title,
    artist: meta.artistUnicode || meta.artist,
    version: meta.version,
    scratchesHit: s.scratchesHit,
    holdsDone: s.holdsDone,
    fadersHit: s.fadersHit,
    euphoriaUses: result.euphoriaUses,
    perfectSegments: result.perfectSegments,
    durationMs: result.durationMs,
    beatOwnRecord: record.newBest && record.previous !== null,
  };
}

function VolumeSlider(props: { label: string; value: number; onChange: (v: number) => void }) {
  return (
    <label class="pause-volume">
      <span>
        {props.label} <b>{Math.round(props.value * 100)}%</b>
      </span>
      <input
        type="range"
        min={0}
        max={1}
        step={0.05}
        value={props.value}
        onInput={(e) => props.onChange(Number(e.currentTarget.value))}
      />
    </label>
  );
}

function PauseMenu(props: {
  title: string;
  volume: number;
  scratchVolume: number;
  onVolume: (volume: number, scratchVolume: number) => void;
  /** Video of the map on or off; null = the map has none. */
  video: boolean | null;
  onVideo: (on: boolean) => void;
  onResume: () => void;
  /** Plays in a headset; null = not possible (network, duel, no WebXR). */
  onVr: (() => void) | null;
  /** In the headset: back to the screen. */
  onLeaveVr: (() => void) | null;
  vrError: string | null;
  /** null = not possible (network). */
  onRestart: (() => void) | null;
  /** Leaving stops the whole setlist. */
  inSetlist: boolean;
  onExit: () => void;
}) {
  const first = useAutoFocus<HTMLButtonElement>();
  return (
    <div class="pause-overlay" data-nav-root>
      <div class="pause-menu">
        <small class="kicker">{props.title}</small>
        <h2>{tr('game.pause')}</h2>
        <button class="primary" ref={first} onClick={props.onResume}>
          {rich('game.resumeEscStart')}
        </button>
        {props.onVr && <button onClick={props.onVr}>{tr('game.playVr')}</button>}
        {props.onLeaveVr && <button onClick={props.onLeaveVr}>{tr('game.leaveVr')}</button>}
        {props.vrError && <p class="error">{tr('game.vrError', { error: props.vrError })}</p>}
        {props.onRestart && <button onClick={props.onRestart}>{rich('game.restartR')}</button>}
        <button onClick={props.onExit}>
          {rich(props.inSetlist ? 'setlist.stopQ' : 'game.quitQ')}
        </button>
        {props.video !== null && (
          <button onClick={() => props.onVideo(!props.video)}>
            {props.video ? tr('game.videoOn') : tr('game.videoOff')}
          </button>
        )}
        <VolumeSlider
          label={tr('game.volume')}
          value={props.volume}
          onChange={(v) => props.onVolume(v, props.scratchVolume)}
        />
        <VolumeSlider
          label={tr('game.scratchVolume')}
          value={props.scratchVolume}
          onChange={(v) => props.onVolume(props.volume, v)}
        />
      </div>
    </div>
  );
}
