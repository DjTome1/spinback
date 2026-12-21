/**
 * Map selection: songs as record sleeves in a crate (flip with ↑/↓ or the platter,
 * difficulties with ←/→) or as a grid of covers (arrows move, [ ] or the platter change the
 * difficulty); details and records on the right. Categories Easy/Medium/Hard come
 * from the original star rating; charts over 1000 elements are not offered.
 * Turntable: green plays, red goes back, blue cycles the profile, Euphoria toggles the preview.
 * Start moves between the songs and the controls around them (filters, sorting, editor, options).
 */
import { currentLocale, tr } from '../../core/i18n';
import { rich } from '../rich';
import { useEffect, useMemo, useRef, useState } from 'preact/hooks';
import { getPreview } from '../../audio/preview';
import { PROFILES } from '../../core/convert/params';
import type { GameSettings } from '../../core/game/settings';
import {
  categoryCounts,
  KEYS_FILTERS,
  ORIGIN_FILTERS,
  originMatch,
  querySongs,
  type CompletionFilter,
  type DiffItem,
  type KeysFilter,
  type OriginFilter,
  type SongGroup,
  type SongSort,
} from '../../core/library/songs';
import { MAX_SONGS, type Setlist } from '../../core/setlist/setlist';
import type { PlayRequest } from '../game/loadGame';
import { NAV_BLUE, NAV_EUPHORIA, NAV_START } from '../menuNav';
import { NavHints } from '../nav/NavHints';
import { Crate } from './Crate';
import { CATEGORY_LABEL, KEYS_LABEL } from './labels';
import { useLibrary } from './libraryStore';
import { SongDetails } from './SongDetails';
import { SongGrid } from './SongGrid';

const SORT_LABEL: Record<SongSort, string> = {
  title: tr('select.title'),
  artist: tr('select.artist'),
  bpm: 'BPM',
  difficulty: tr('select.difficulty'),
  length: tr('select.lengthShortestFirst'),
  lengthDesc: tr('select.lengthLongestFirst'),
};
const COMPLETION_LABEL: Record<CompletionFilter, string> = {
  all: tr('select.all2'),
  played: tr('select.played'),
  unplayed: tr('select.notPlayed'),
};
const ORIGIN_LABEL: Record<OriginFilter, string> = {
  all: tr('select.allMaps'),
  osu: 'osu!',
  spinback: 'Spinback',
};
const PREVIEW_DELAY_MS = 380;

/** A song for two players, or up to ten for a setlist, where the profile counts too. */
export type Picking = { for: 'duel' } | { for: 'setlist'; list: Setlist };

export interface SelectProps {
  settings: GameSettings;
  onSettings: (patch: Partial<GameSettings>) => void;
  onPlay: (req: PlayRequest) => void;
  /** The songs are for something else (`onPlay` only chooses them); null = to be played. */
  picking: Picking | null;
  onEdit: (req: PlayRequest) => void;
  onBack: () => void;
  onOpenSettings: () => void;
  onOpenDownloads: () => void;
  /** A song to show, whatever the filters (a new object each time it is asked for). */
  focusSong: { songId: string } | null;
  /** False while hidden (no previews, no keys). */
  active: boolean;
}

export function SelectScreen(props: SelectProps) {
  const { settings, onSettings, active, picking } = props;
  const setlist = picking?.for === 'setlist' ? picking.list : null;
  const lib = useLibrary();
  const [search, setSearch] = useState('');
  const [completion, setCompletion] = useState<CompletionFilter>('all');
  const [keys, setKeys] = useState<KeysFilter>('all');
  const category = settings.selectCategory;
  const sort = settings.selectSort;
  const origin = settings.selectOrigin;
  const grid = settings.selectView === 'grid';
  const columnsRef = useRef(1);
  const [songId, setSongId] = useState<string | null>(null);
  const [diffBySong, setDiffBySong] = useState<Record<string, string>>({});
  const searchRef = useRef<HTMLInputElement>(null);
  const rootRef = useRef<HTMLDivElement>(null);
  /** The turntable is on the controls around the songs. */
  const [controls, setControls] = useState(false);

  const counts = useMemo(
    () => categoryCounts(lib.diffs.filter((d) => originMatch(d, origin))),
    [lib.diffs, origin],
  );
  const songs = useMemo(
    () => querySongs(lib.diffs, { category, completion, search, sort, keys, origin }),
    [lib.diffs, category, completion, search, sort, keys, origin],
  );
  let index = songs.findIndex((s) => s.songId === songId);
  if (index < 0 && songs.length) index = 0;
  const song: SongGroup | null = songs[index] ?? null;
  const diff: DiffItem | null = song
    ? (song.diffs.find((d) => d.id === diffBySong[song.songId]) ?? song.diffs[0]!)
    : null;

  // A song asked for by another screen: the filters make room for it.
  const wanted = useRef<string | null>(null);
  const { focusSong } = props;
  useEffect(() => {
    if (!focusSong) return;
    wanted.current = focusSong.songId;
    setSearch('');
    setCompletion('all');
    setKeys('all');
    onSettings({ selectCategory: 'all', selectOrigin: 'all' });
  }, [focusSong]);
  // Keep the selection on a valid song as filters change.
  useEffect(() => {
    if (wanted.current && songs.some((s) => s.songId === wanted.current)) {
      setSongId(wanted.current);
      wanted.current = null;
    } else if (song && song.songId !== songId) setSongId(song.songId);
  }, [song, songId, songs, focusSong]);

  // Preview of the selected difficulty.
  const previewOn = settings.preview;
  useEffect(() => {
    if (!active || !diff || !previewOn) return;
    const timer = window.setTimeout(() => {
      void getPreview().play({
        id: diff.id,
        audioFilename: diff.audioFilename,
        previewTime: diff.previewTime,
        title: diff.titleUnicode || diff.title,
        artist: diff.artistUnicode || diff.artist,
      });
    }, PREVIEW_DELAY_MS);
    return () => window.clearTimeout(timer);
    // Only the difficulty's audio matters, not the object identity.
  }, [active, diff?.id, diff?.audioFilename, previewOn]);

  useEffect(() => {
    if (!active) return;
    setControls(false);
    rootRef.current?.focus();
  }, [active]);

  const moveSong = (delta: number) => {
    if (!songs.length) return;
    const next = songs[Math.max(0, Math.min(songs.length - 1, index + delta))]!;
    setSongId(next.songId);
  };
  const moveDiff = (delta: number) => {
    if (!song || !diff) return;
    const i = song.diffs.indexOf(diff);
    const next = song.diffs[Math.max(0, Math.min(song.diffs.length - 1, i + delta))]!;
    setDiffBySong({ ...diffBySong, [song.songId]: next.id });
  };
  const cycleProfile = () => {
    const choices = ['auto', ...PROFILES] as const;
    const i = choices.indexOf(settings.profile);
    onSettings({ profile: choices[(i + 1) % choices.length]! });
  };
  const togglePreview = () => {
    const p = getPreview();
    if (diff && p.isPlaying(diff.id)) p.stop();
    else if (diff)
      void p.play({
        id: diff.id,
        audioFilename: diff.audioFilename,
        previewTime: diff.previewTime,
        title: diff.titleUnicode || diff.title,
        artist: diff.artistUnicode || diff.artist,
      });
  };
  const playRef = useRef<() => void>(() => {});

  const toggleControls = () => {
    setControls(!controls);
    if (controls) rootRef.current?.focus();
    else rootRef.current?.querySelector<HTMLElement>('.cat-tabs .active')?.focus();
  };

  const onKeyDown = (e: KeyboardEvent) => {
    if (!active) return;
    if (!e.isTrusted) {
      if (e.key === NAV_START || (e.key === 'Escape' && controls)) {
        e.preventDefault();
        toggleControls();
        return;
      }
      // Without songs there are only the controls; `menuNav` moves between them.
      const move = e.key === 'Enter' || e.key.startsWith('Arrow');
      if (move && (controls || songs.length === 0)) return;
    }
    const tag = (e.target as HTMLElement | null)?.tagName;
    const typing = tag === 'INPUT' && e.isTrusted;
    if (e.key === 'Escape') {
      e.preventDefault();
      if (typing) rootRef.current?.focus();
      else props.onBack();
      return;
    }
    if (typing && e.key !== 'ArrowUp' && e.key !== 'ArrowDown' && e.key !== 'Enter') return;
    if (tag === 'SELECT' && e.isTrusted) return;
    switch (e.key) {
      case 'ArrowUp':
      case 'ArrowDown':
        e.preventDefault();
        moveSong((e.key === 'ArrowDown' ? 1 : -1) * (grid ? columnsRef.current : 1));
        break;
      case 'PageUp':
      case 'PageDown':
        e.preventDefault();
        moveSong((e.key === 'PageDown' ? 1 : -1) * (grid ? columnsRef.current * 3 : 8));
        break;
      case 'ArrowLeft':
      case 'ArrowRight':
        e.preventDefault();
        if (grid) moveSong(e.key === 'ArrowRight' ? 1 : -1);
        else moveDiff(e.key === 'ArrowRight' ? 1 : -1);
        break;
      case '[':
      case ']':
        e.preventDefault();
        moveDiff(e.key === ']' ? 1 : -1);
        break;
      case 'v':
      case 'V':
        e.preventDefault();
        onSettings({ selectView: grid ? 'crate' : 'grid' });
        break;
      case 'Enter':
        if (!e.isTrusted || tag !== 'BUTTON') {
          e.preventDefault();
          playRef.current();
        }
        break;
      case NAV_BLUE:
      case 'p':
      case 'P':
        e.preventDefault();
        cycleProfile();
        break;
      case NAV_EUPHORIA:
      case ' ':
        if (tag === 'BUTTON' && e.isTrusted) return;
        e.preventDefault();
        togglePreview();
        break;
      case '/':
        e.preventDefault();
        searchRef.current?.focus();
        break;
    }
  };

  const noFolders = lib.loaded && lib.folders.length === 0 && lib.diffs.length === 0;
  const analysing = lib.stats.running;

  return (
    <div
      class={`select-screen screen-glass ${controls ? 'controls' : ''}`}
      data-nav-root
      // Grid: the croce moves between covers, the platter changes the difficulty.
      data-nav-platter={grid && !controls ? '] [' : ''}
      tabIndex={-1}
      ref={rootRef}
      onKeyDown={onKeyDown}
    >
      <header class="select-head">
        <button class="back" onClick={props.onBack} title={tr('select.backToTheMenuEscRed')}>
          {setlist ? tr('setlist.back') : picking ? tr('duel.back') : tr('select.menu')}
        </button>
        <h1 class="screen-title">
          {setlist
            ? rich('setlist.choosing', { count: setlist.songs.length, max: MAX_SONGS })
            : rich(picking ? 'duel.aSongForTwo' : 'select.chooseASong')}
        </h1>
        <nav class="cat-tabs">
          {(['all', 'easy', 'medium', 'hard'] as const).map((c) => (
            <button
              key={c}
              class={`cat cat-${c} ${category === c ? 'active' : ''}`}
              onClick={() => onSettings({ selectCategory: c })}
            >
              {CATEGORY_LABEL[c]} <small>{counts[c]}</small>
            </button>
          ))}
        </nav>
        <div class="select-tools">
          <div class="view-toggle" title={tr('select.viewV')}>
            <button
              class={!grid ? 'active' : ''}
              onClick={() => onSettings({ selectView: 'crate' })}
              tabIndex={-1}
            >
              {tr('select.records')}
            </button>
            <button
              class={grid ? 'active' : ''}
              onClick={() => onSettings({ selectView: 'grid' })}
              tabIndex={-1}
            >
              {tr('select.grid')}
            </button>
          </div>
          <input
            ref={searchRef}
            type="search"
            placeholder={tr('select.searchTitleArtistMapper')}
            value={search}
            onInput={(e) => setSearch(e.currentTarget.value)}
          />
          <select
            value={sort}
            onChange={(e) => onSettings({ selectSort: e.currentTarget.value as SongSort })}
            title={tr('select.sortBy')}
          >
            {(Object.keys(SORT_LABEL) as SongSort[]).map((k) => (
              <option key={k} value={k}>
                {tr('select.sort', { order: SORT_LABEL[k] })}
              </option>
            ))}
          </select>
          <select
            value={origin}
            onChange={(e) => onSettings({ selectOrigin: e.currentTarget.value as OriginFilter })}
            title={tr('select.whereTheMapsComeFrom')}
          >
            {ORIGIN_FILTERS.map((k) => (
              <option key={k} value={k}>
                {ORIGIN_LABEL[k]}
              </option>
            ))}
          </select>
          <select
            value={completion}
            onChange={(e) => setCompletion(e.currentTarget.value as CompletionFilter)}
          >
            {(Object.keys(COMPLETION_LABEL) as CompletionFilter[]).map((k) => (
              <option key={k} value={k}>
                {COMPLETION_LABEL[k]}
              </option>
            ))}
          </select>
          <select
            value={String(keys)}
            onChange={(e) => {
              const v = e.currentTarget.value;
              setKeys(v === 'all' || v === 'many' ? v : (Number(v) as KeysFilter));
            }}
          >
            {KEYS_FILTERS.map((k) => (
              <option key={String(k)} value={String(k)}>
                {KEYS_LABEL(k)}
              </option>
            ))}
          </select>
        </div>
      </header>

      {(lib.scanning || analysing) && (
        <div class="select-progress">
          {lib.scanning ? (
            <>
              {tr('select.scanningTheLibrary')}
              {lib.scanProgress && (
                <>
                  {' '}
                  {lib.scanProgress.done.toLocaleString(currentLocale())}/
                  {lib.scanProgress.total.toLocaleString(currentLocale())}
                </>
              )}
              …
            </>
          ) : (
            <>
              {tr('select.analysingTheMapsStarsAndNotes', {
                done: lib.stats.done.toLocaleString(currentLocale()),
                total: lib.stats.total.toLocaleString(currentLocale()),
              })}
            </>
          )}
          <span class="bar">
            <span
              style={{
                width: `${
                  lib.scanning
                    ? ((lib.scanProgress?.done ?? 0) / Math.max(1, lib.scanProgress?.total ?? 1)) *
                      100
                    : (lib.stats.done / Math.max(1, lib.stats.total)) * 100
                }%`,
              }}
            />
          </span>
        </div>
      )}
      {lib.error && <p class="error">{lib.error}</p>}

      <div class="select-main">
        {noFolders ? (
          <div class="select-empty">
            <h2>{tr('select.noMapFolders')}</h2>
            <p>{rich('select.addTheFolderWithYourOsu')}</p>
            <button class="primary" onClick={props.onOpenSettings}>
              {tr('select.openTheSettings')}
            </button>
            <button onClick={props.onOpenDownloads}>{tr('select.downloadMaps')}</button>
          </div>
        ) : songs.length === 0 ? (
          <div class="select-empty">
            <h2>
              {lib.diffs.length === 0 && analysing
                ? tr('select.analysisInProgress')
                : tr('select.noSongs')}
            </h2>
            <p class="muted">
              {lib.diffs.length === 0 && analysing
                ? tr('select.songsShowUpAsTheyAre')
                : origin === 'spinback'
                  ? tr('select.makeOneFromTheMenu')
                  : tr('select.noSongsMatchTheseFiltersMaps')}
            </p>
          </div>
        ) : (
          <>
            {grid ? (
              <SongGrid
                songs={songs}
                index={index}
                onSelect={(i) => setSongId(songs[i]!.songId)}
                onPlay={() => playRef.current()}
                columnsRef={columnsRef}
              />
            ) : (
              <Crate
                songs={songs}
                index={index}
                onSelect={(i) => setSongId(songs[i]!.songId)}
                onPlay={() => playRef.current()}
              />
            )}
            {song && diff && (
              <SongDetails
                song={song}
                diff={diff}
                settings={settings}
                onSettings={onSettings}
                onPickDiff={(id) => setDiffBySong({ ...diffBySong, [song.songId]: id })}
                onPlay={props.onPlay}
                picking={picking}
                onEdit={props.onEdit}
                playRef={playRef}
                active={active}
                onTogglePreview={togglePreview}
              />
            )}
          </>
        )}
      </div>

      <footer class="select-foot muted small">
        <NavHints
          hints={
            controls
              ? {
                  cross: tr('nav.move'),
                  green: tr('nav.choose'),
                  red: tr('nav.backToTheSongs'),
                }
              : {
                  green: setlist
                    ? tr('setlist.addOrRemove')
                    : picking
                      ? tr('nav.choose')
                      : tr('select.playHint'),
                  ...(grid ? { platter: tr('select.difficulty') } : {}),
                  ...(picking?.for === 'duel' ? {} : { blue: tr('select.profile') }),
                  euphoria: tr('nav.preview'),
                  start: tr('nav.filtersAndOptions'),
                  red: tr('nav.back'),
                }
          }
        />
        <span class="nav-off">
          {grid ? (
            <>{rich('select.arrowsSongPlatterDifficulty')} </>
          ) : (
            <>{rich('select.platterSongDifficulty')} </>
          )}
          {rich('select.pBlueProfileSpaceEuphoria')}
        </span>
        <span>
          {tr('select.songsDifficulties', {
            songs: songs.length.toLocaleString(currentLocale()),
            difficulties: songs
              .reduce((n, s) => n + s.diffs.length, 0)
              .toLocaleString(currentLocale()),
          })}
        </span>
      </footer>
    </div>
  );
}
