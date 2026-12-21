/**
 * A setlist being played: each song is a normal game (records and experience included), then a
 * passage of 15 seconds that shows the next one while it is loaded, and at the end the results of
 * them all. A song that cannot be loaded is skipped.
 */
import { useEffect, useMemo, useRef, useState } from 'preact/hooks';
import { getPreview } from '../../audio/preview';
import type { GameSettings } from '../../core/game/settings';
import type { DiffItem } from '../../core/library/songs';
import { joinOutcomes, type SetlistSong, type SongPlay } from '../../core/setlist/setlist';
import type { PlayOutcome } from '../../progress/playerStore';
import { GameScreen, type FinishedPlay } from '../game/GameScreen';
import { LevelUpScreen } from '../game/LevelUpScreen';
import { loadChartContext, type LoadedGame, type PlayRequest } from '../game/loadGame';
import { Passage } from './Passage';
import { SetlistResults } from './SetlistResults';

export interface SetlistRequest {
  name: string;
  songs: readonly { song: SetlistSong; diff: DiffItem }[];
}

interface Props {
  setlist: SetlistRequest;
  settings: GameSettings;
  onSettings: (patch: Partial<GameSettings>) => void;
  onExit: () => void;
}

export function SetlistGame(props: Props) {
  const [run, setRun] = useState(0);
  return <Run key={run} {...props} onAgain={() => setRun(run + 1)} />;
}

function Run({ setlist, settings, onSettings, onExit, onAgain }: Props & { onAgain: () => void }) {
  const { songs } = setlist;
  const requests = useMemo(
    () => songs.map(({ song: { id, songId, profile } }): PlayRequest => ({ id, songId, profile })),
    [songs],
  );
  /** The song being played or, in the passage, the next one. */
  const [at, setAt] = useState(0);
  const [stage, setStage] = useState<'game' | 'passage' | 'level' | 'end'>('game');
  const [plays, setPlays] = useState<readonly (SongPlay | null)[]>(() => songs.map(() => null));
  const [outcomes, setOutcomes] = useState<readonly PlayOutcome[]>([]);
  const [loaded, setLoaded] = useState<LoadedGame | null>(null);
  const [error, setError] = useState<string | null>(null);
  const joined = useMemo(() => joinOutcomes(outcomes), [outcomes]);

  // While the passage is on screen the next song is loaded, and heard.
  const preview = useRef(settings.preview);
  useEffect(() => {
    if (stage !== 'passage') return;
    let alive = true;
    loadChartContext(requests[at]!, () => {})
      .then((game) => alive && setLoaded(game))
      .catch((e: unknown) => alive && setError(e instanceof Error ? e.message : String(e)));
    const { diff, song } = songs[at]!;
    if (preview.current)
      void getPreview().play({
        id: diff.id,
        audioFilename: diff.audioFilename,
        previewTime: diff.previewTime,
        title: song.title,
        artist: song.artist,
      });
    return () => {
      alive = false;
      getPreview().stop(0.3);
    };
  }, [stage, at]);

  const end = (all: readonly PlayOutcome[]) => {
    const total = joinOutcomes(all);
    setStage(total && total.after.level > total.before.level ? 'level' : 'end');
  };
  const goOn = (all: readonly PlayOutcome[]) => {
    if (at + 1 >= songs.length) return end(all);
    setLoaded(null);
    setError(null);
    setAt(at + 1);
    setStage('passage');
  };
  const onFinished = ({ attempt, record, outcome }: FinishedPlay) => {
    const all = outcome ? [...outcomes, outcome] : outcomes;
    setOutcomes(all);
    setPlays(plays.map((p, i) => (i === at ? { attempt, newBest: record?.newBest ?? false } : p)));
    goOn(all);
  };
  /** Stopped before the end: what was played still has its results. */
  const stop = () => (plays.some(Boolean) ? end(outcomes) : onExit());

  if (stage === 'game')
    return (
      <GameScreen
        key={at}
        request={requests[at]!}
        {...(loaded ? { preloaded: loaded } : {})}
        setlist={{ number: at + 1, count: songs.length, onFinished }}
        settings={settings}
        onSettings={onSettings}
        onExit={stop}
      />
    );
  return (
    <div class="game-screen" data-nav-root>
      {stage === 'passage' && (
        <Passage
          key={at}
          setlist={setlist}
          at={at}
          plays={plays}
          ready={loaded !== null}
          error={error}
          onGo={() => (error === null ? setStage('game') : goOn(outcomes))}
          onStop={stop}
        />
      )}
      {stage === 'level' && joined && (
        <LevelUpScreen
          outcome={joined}
          sound={settings.hud.feedbackSounds}
          onContinue={() => setStage('end')}
        />
      )}
      {stage === 'end' && (
        <SetlistResults
          setlist={setlist}
          plays={plays}
          outcome={joined}
          onAgain={onAgain}
          onExit={onExit}
        />
      )}
    </div>
  );
}
