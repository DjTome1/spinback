/**
 * Quick Play: a short "shuffle" of random sleeves, then the chosen song with a countdown.
 * Only playable charts (≤ 1000 elements) can come out. Green/Enter plays now, blue/P draws
 * another, ←/→ changes category, red/Esc cancels.
 */
import { tr } from '../../core/i18n';
import { rich } from '../rich';
import { useEffect, useRef, useState } from 'preact/hooks';
import { getPreview } from '../../audio/preview';
import type { GameSettings } from '../../core/game/settings';
import { resolvePlayableProfile } from '../../core/library/mapStats';
import { pickRandom, type CategoryFilter, type DiffItem } from '../../core/library/songs';
import type { PlayRequest } from '../game/loadGame';
import { NAV_BLUE } from '../menuNav';
import { useCover } from '../select/covers';
import { CATEGORY_LABEL, PROFILE_LABEL } from '../select/labels';
import { useLibrary } from '../select/libraryStore';

const SHUFFLE_MS = 1300;
const COUNTDOWN_S = 5;
const CATS: CategoryFilter[] = ['all', 'easy', 'medium', 'hard'];

function QuickCover({ diff, spinning }: { diff: DiffItem; spinning: boolean }) {
  const cover = useCover(diff.background ? diff.id : null, diff.background);
  return (
    <div
      class={`quick-cover ${spinning ? 'spinning' : ''}`}
      style={cover ? { backgroundImage: `url(${cover})` } : undefined}
    />
  );
}

export function QuickPlay({
  settings,
  onSettings,
  onPlay,
  onClose,
}: {
  settings: GameSettings;
  onSettings: (patch: Partial<GameSettings>) => void;
  onPlay: (req: PlayRequest) => void;
  onClose: () => void;
}) {
  const lib = useLibrary();
  const category = settings.selectCategory;
  const [pick, setPick] = useState<DiffItem | null>(null);
  const [shuffling, setShuffling] = useState(true);
  const [count, setCount] = useState(COUNTDOWN_S);
  const [round, setRound] = useState(0);
  const rootRef = useRef<HTMLDivElement>(null);
  const diffsRef = useRef(lib.diffs);
  diffsRef.current = lib.diffs;

  // Shuffle: show random sleeves, then settle on the pick.
  useEffect(() => {
    setShuffling(true);
    setCount(COUNTDOWN_S);
    const iv = window.setInterval(() => setPick(pickRandom(diffsRef.current, category)), 110);
    const stop = window.setTimeout(() => {
      window.clearInterval(iv);
      const d = pickRandom(diffsRef.current, category);
      setPick(d);
      setShuffling(false);
      if (d)
        void getPreview().play({
          id: d.id,
          audioFilename: d.audioFilename,
          previewTime: d.previewTime,
          title: d.titleUnicode || d.title,
          artist: d.artistUnicode || d.artist,
        });
    }, SHUFFLE_MS);
    rootRef.current?.focus();
    return () => {
      window.clearInterval(iv);
      window.clearTimeout(stop);
    };
  }, [round, category]);

  const profile = pick ? resolvePlayableProfile(settings.profile, pick.stats) : null;
  const start = () => {
    if (pick && profile && !shuffling) onPlay({ id: pick.id, songId: pick.songId, profile });
  };
  const startRef = useRef(start);
  startRef.current = start;

  useEffect(() => {
    if (shuffling || !pick) return;
    if (count <= 0) {
      startRef.current();
      return;
    }
    const t = window.setTimeout(() => setCount((c) => c - 1), 1000);
    return () => window.clearTimeout(t);
  }, [shuffling, count, pick]);

  const onKeyDown = (e: KeyboardEvent) => {
    switch (e.key) {
      case 'Escape':
        e.preventDefault();
        onClose();
        break;
      case 'Enter':
        e.preventDefault();
        start();
        break;
      case NAV_BLUE:
      case 'p':
      case 'P':
        e.preventDefault();
        setRound((r) => r + 1);
        break;
      case 'ArrowLeft':
      case 'ArrowRight': {
        e.preventDefault();
        if (e.repeat) break;
        const i = CATS.indexOf(category);
        const next = CATS[(i + (e.key === 'ArrowRight' ? 1 : CATS.length - 1)) % CATS.length]!;
        onSettings({ selectCategory: next });
        break;
      }
    }
  };

  return (
    <div class="quick-overlay" data-nav-root tabIndex={-1} ref={rootRef} onKeyDown={onKeyDown}>
      <div class="quick-card">
        <h2 class="screen-title">{rich('menu.quickPlay2')}</h2>
        <div class="cat-tabs small">
          {CATS.map((c) => (
            <button
              key={c}
              class={`cat cat-${c} ${category === c ? 'active' : ''}`}
              onClick={() => onSettings({ selectCategory: c })}
              tabIndex={-1}
            >
              {CATEGORY_LABEL[c]}
            </button>
          ))}
        </div>
        {pick ? (
          <>
            <QuickCover diff={pick} spinning={shuffling} />
            <div class="quick-info">
              <div class="kicker">{pick.artistUnicode || pick.artist}</div>
              <h3>{pick.titleUnicode || pick.title}</h3>
              <div class="small muted">
                [{pick.version}] · {pick.keyCount}K · ★{pick.stats.stars.toFixed(2)}
                {profile && <> {tr('menu.profile', { profile: PROFILE_LABEL[profile] })}</>}
              </div>
            </div>
            {!shuffling && (
              <div class="quick-count">
                {profile ? (
                  <>{rich('menu.startingIn', { count })}</>
                ) : (
                  <span class="warn">{tr('menu.theChosenProfileHasMoreThan')}</span>
                )}
              </div>
            )}
          </>
        ) : (
          <p class="muted">
            {lib.stats.running
              ? tr('menu.theLibraryIsStillBeingAnalysed')
              : tr('menu.noPlayableSongInThisCategory')}
          </p>
        )}
        <div class="quick-actions">
          <button class="primary" onClick={start} disabled={!pick || !profile || shuffling}>
            {tr('menu.playNow')}
          </button>
          <button onClick={() => setRound((r) => r + 1)}>{tr('menu.anotherOnePBlue')}</button>
          <button onClick={onClose}>{tr('menu.cancel')}</button>
        </div>
      </div>
    </div>
  );
}
