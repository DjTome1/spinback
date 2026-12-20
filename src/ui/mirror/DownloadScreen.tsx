/**
 * "Download maps": search on the osu! mirrors, preview, download into the app's own folder and
 * play. The downloads (`mirror/downloads.ts`) go on when the screen is closed.
 * Turntable: cross and platter move, green presses, Euphoria previews the map in focus.
 */
import { tr } from '../../core/i18n';
import { useEffect, useMemo, useRef, useState } from 'preact/hooks';
import type { GameSettings } from '../../core/game/settings';
import { KEYS_FILTERS, type KeysFilter } from '../../core/library/songs';
import {
  DEFAULT_QUERY,
  MIRROR_SORTS,
  STATUS_FILTERS,
  type MirrorQuery,
  type MirrorSort,
  type StatusFilter,
} from '../../core/mirror/search';
import { useDownloads } from '../../mirror/downloads';
import { toggleRemotePreview, useRemotePreview } from '../../mirror/remotePreview';
import { searchSets, type SearchPage } from '../../mirror/searchService';
import { NAV_EUPHORIA, useAutoFocus } from '../menuNav';
import { CATEGORY_LABEL, KEYS_LABEL } from '../select/labels';
import { MyDownloads } from './MyDownloads';
import { SetCard } from './SetCard';
import { usePresence } from './usePresence';

const SORT_LABEL: Record<MirrorSort, string> = {
  plays: tr('download.mostPlayed'),
  favourites: tr('download.mostLiked'),
  newest: tr('download.newest'),
  relevance: tr('download.bestMatch'),
};
const STATUS_LABEL: Record<StatusFilter, string> = {
  ranked: 'Ranked',
  loved: 'Loved',
  any: tr('download.anyStatus'),
};
const TYPING_MS = 450;

/** Kept while the app is open: coming back from a song finds the same results. */
const memory: { query: MirrorQuery; results: SearchPage | null } = {
  query: DEFAULT_QUERY,
  results: null,
};

interface SearchProps {
  settings: GameSettings;
  onSettings: (patch: Partial<GameSettings>) => void;
  /** Of the previews, 0..1. */
  volume: number;
  onOpen: (id: number) => void;
}

export function DownloadScreen({
  settings,
  onSettings,
  onOpenSong,
}: {
  settings: GameSettings;
  onSettings: (patch: Partial<GameSettings>) => void;
  /** Shows a song of the library in the selection. */
  onOpenSong: (songId: string) => void;
}) {
  const downloads = useDownloads();
  const [tab, setTab] = useState<'search' | 'mine'>('search');
  const volume = settings.previewVolume * settings.volume;
  const open = (id: number) => onOpenSong(String(id));

  const onKeyDown = (e: KeyboardEvent) => {
    const target = e.target as HTMLElement;
    if (e.key === 'Escape' && e.isTrusted && target.tagName === 'INPUT') {
      e.preventDefault();
      target.blur();
    } else if (e.key === NAV_EUPHORIA) {
      e.preventDefault();
      const id = target.closest<HTMLElement>('[data-set]')?.dataset.set;
      if (id) toggleRemotePreview(Number(id), volume);
    }
  };

  return (
    <div class="download-screen" data-nav-root data-nav-platter="" onKeyDown={onKeyDown}>
      <nav class="tabs">
        <button class={tab === 'search' ? 'active' : ''} onClick={() => setTab('search')}>
          {tr('download.search')}
        </button>
        <button class={tab === 'mine' ? 'active' : ''} onClick={() => setTab('mine')}>
          {tr('download.downloaded', { count: downloads.done.length })}
          {downloads.active > 0 && ` · ⬇ ${downloads.active}`}
        </button>
      </nav>
      {tab === 'search' ? (
        <Search settings={settings} onSettings={onSettings} volume={volume} onOpen={open} />
      ) : (
        <MyDownloads onOpen={open} />
      )}
    </div>
  );
}

function Search({ settings, onSettings, volume, onOpen }: SearchProps) {
  const [query, setQuery] = useState(memory.query);
  const [results, setResults] = useState(memory.results);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const inputRef = useAutoFocus<HTMLInputElement>();
  const request = useRef<AbortController | null>(null);
  const previewing = useRemotePreview();
  const presence = usePresence(useMemo(() => results?.sets.map((s) => s.id) ?? [], [results]));

  /** The first page of a search, or the one after `before`. */
  const load = async (q: MirrorQuery, before: SearchPage | null) => {
    request.current?.abort();
    const abort = new AbortController();
    request.current = abort;
    setBusy(true);
    setError(null);
    try {
      const page = await searchSets(q, before?.next ?? 0, abort.signal, before?.mirror);
      if (abort.signal.aborted) return;
      const seen = new Set(before?.sets.map((s) => s.id));
      const sets = [...(before?.sets ?? []), ...page.sets.filter((s) => !seen.has(s.id))];
      memory.query = q;
      memory.results = { ...page, sets };
      setResults(memory.results);
    } catch (e) {
      if (abort.signal.aborted) return;
      setError(e instanceof Error ? e.message : String(e));
    }
    setBusy(false);
  };
  useEffect(() => () => request.current?.abort(), []);

  // A new search shortly after the last change; not for the results found again.
  useEffect(() => {
    if (memory.results && memory.query === query) return;
    const typed = query.text !== memory.query.text;
    const timer = window.setTimeout(() => void load(query, null), typed ? TYPING_MS : 0);
    return () => window.clearTimeout(timer);
  }, [query]);

  const change = (patch: Partial<MirrorQuery>) => setQuery({ ...query, ...patch });
  const more = results && results.next !== null && memory.query === query;

  return (
    <>
      <div class="download-tools select-tools">
        <input
          ref={inputRef}
          type="search"
          placeholder={tr('download.songArtistMapper')}
          value={query.text}
          onInput={(e) => change({ text: e.currentTarget.value })}
        />
        <div class="seg">
          {(['all', 'easy', 'medium', 'hard'] as const).map((c) => (
            <button
              key={c}
              class={query.category === c ? 'active' : ''}
              onClick={() => change({ category: c })}
            >
              {CATEGORY_LABEL[c]}
            </button>
          ))}
        </div>
        <select
          value={String(query.keys)}
          onChange={(e) => {
            const v = e.currentTarget.value;
            change({ keys: v === 'all' || v === 'many' ? v : (Number(v) as KeysFilter) });
          }}
        >
          {KEYS_FILTERS.map((k) => (
            <option key={String(k)} value={String(k)}>
              {KEYS_LABEL(k)}
            </option>
          ))}
        </select>
        <select
          value={query.status}
          title={tr('download.statusOnOsu')}
          onChange={(e) => change({ status: e.currentTarget.value as StatusFilter })}
        >
          {STATUS_FILTERS.map((s) => (
            <option key={s} value={s}>
              {STATUS_LABEL[s]}
            </option>
          ))}
        </select>
        <select
          value={query.sort}
          onChange={(e) => change({ sort: e.currentTarget.value as MirrorSort })}
        >
          {MIRROR_SORTS.map((s) => (
            <option key={s} value={s}>
              {SORT_LABEL[s]}
            </option>
          ))}
        </select>
        <label class="download-video" title={tr('download.videosMakeDownloadsBigger')}>
          <input
            type="checkbox"
            checked={settings.downloadVideo}
            onChange={(e) => onSettings({ downloadVideo: e.currentTarget.checked })}
          />{' '}
          {tr('download.withVideo')}
        </label>
      </div>

      {error && (
        <p class="error">
          {tr('download.searchFailed', { error })}{' '}
          <button onClick={() => void load(query, more ? results : null)}>
            {tr('download.tryAgain')}
          </button>
        </p>
      )}
      {results?.mirror === 'catboy.best' && (
        <p class="muted small">{tr('download.spareMirrorNoSorting')}</p>
      )}
      <ul class={`set-grid ${busy ? 'busy' : ''}`}>
        {results?.sets.map((s) => (
          <SetCard
            key={s.id}
            set={s}
            query={query}
            presence={presence(s.id)}
            playing={previewing === s.id}
            video={settings.downloadVideo}
            onPreview={() => toggleRemotePreview(s.id, volume)}
            onOpen={() => onOpen(s.id)}
          />
        ))}
      </ul>
      <div class="download-more">
        {busy ? (
          <span class="muted">{tr('download.searching')}</span>
        ) : more ? (
          <button onClick={() => void load(query, results)}>{tr('download.moreResults')}</button>
        ) : (
          results?.sets.length === 0 && !error && <span>{tr('download.nothingFound')}</span>
        )}
      </div>
      <p class="muted small">{tr('download.whereEverythingComesFrom')}</p>
    </>
  );
}
