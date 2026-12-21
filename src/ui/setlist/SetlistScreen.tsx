/**
 * The setlists: which one, its songs in order (up to ten, each with its profile and record), and
 * the button that plays them one after another. Songs are added from the selection.
 */
import { currentLocale, tr } from '../../core/i18n';
import { useEffect, useState } from 'preact/hooks';
import { resolvePlayableProfile } from '../../core/library/mapStats';
import type { DiffItem } from '../../core/library/songs';
import { recordKey } from '../../core/progress/records';
import {
  MAX_SONGS,
  moveSong,
  NAME_MAX,
  removeSong,
  type Setlist,
  type SetlistSong,
} from '../../core/setlist/setlist';
import { currentRecords } from '../../progress/recordStore';
import { updateSetlist, updateSetlists, useSetlists } from '../../progress/setlistStore';
import { formatDuration } from '../format';
import { useCover } from '../select/covers';
import { PROFILE_LABEL } from '../select/labels';
import { useLibrary } from '../select/libraryStore';
import type { SetlistRequest } from './SetlistGame';

/** The setlist shown the last time, kept while the app runs. */
let lastId: string | null = null;

const canPlay = (song: SetlistSong, diff: DiffItem | undefined): diff is DiffItem =>
  diff !== undefined && resolvePlayableProfile(song.profile, diff.stats) !== null;

export function SetlistScreen({
  onAddSongs,
  onPlay,
}: {
  /** Opens the selection, which adds to this setlist and comes back. */
  onAddSongs: (id: string) => void;
  onPlay: (req: SetlistRequest) => void;
}) {
  const lists = useSetlists();
  const lib = useLibrary();
  const [id, setId] = useState(lastId);
  const list = lists.find((l) => l.id === id) ?? lists[0] ?? null;
  if (list) lastId = list.id;
  const [confirming, setConfirming] = useState(false);
  useEffect(() => setConfirming(false), [list?.id]);

  const create = () => {
    const made: Setlist = {
      id: crypto.randomUUID(),
      name: tr('setlist.defaultName', { number: lists.length + 1 }),
      songs: [],
    };
    void updateSetlists((all) => [...all, made]);
    setId(made.id);
  };
  const remove = () => {
    if (!list) return;
    if (!confirming) return setConfirming(true);
    void updateSetlists((all) => all.filter((l) => l.id !== list.id));
    setConfirming(false);
  };

  if (!list)
    return (
      <div class="setlist-empty">
        <h2>{tr('setlist.noneYet')}</h2>
        <p class="muted">{tr('setlist.whatItIs', { max: MAX_SONGS })}</p>
        <button class="primary big" data-nav-first onClick={create}>
          {tr('setlist.new')}
        </button>
      </div>
    );

  const change = (fn: (l: Setlist) => Setlist) => void updateSetlist(list.id, fn);
  const songs = list.songs.map((song) => ({ song, diff: lib.diffs.find((d) => d.id === song.id) }));
  const ready = songs.flatMap(({ song, diff }) => (canPlay(song, diff) ? [{ song, diff }] : []));
  const length = ready.reduce((ms, { diff }) => ms + diff.lengthMs, 0);
  const full = list.songs.length >= MAX_SONGS;

  return (
    <div class="setlist-screen">
      <nav class="setlist-names">
        <div class="setlist-tabs" data-nav-tabs>
          {lists.map((l) => (
            <button key={l.id} class={l === list ? 'active' : ''} onClick={() => setId(l.id)}>
              <span>{l.name || '—'}</span>
              <small>{l.songs.length}</small>
            </button>
          ))}
        </div>
        <button onClick={create}>{tr('setlist.new')}</button>
      </nav>
      <section class="setlist-one">
        <header class="setlist-head">
          <input
            value={list.name}
            maxLength={NAME_MAX}
            aria-label={tr('setlist.nameOfTheSetlist')}
            onInput={(e) => {
              const name = e.currentTarget.value;
              change((l) => ({ ...l, name }));
            }}
          />
          <span class="muted">
            {tr('setlist.songsAndLength', {
              count: list.songs.length,
              max: MAX_SONGS,
              length: formatDuration(length),
            })}
          </span>
        </header>
        <div class="setlist-actions">
          <button
            class="primary big"
            data-nav-first={ready.length > 0 || undefined}
            disabled={ready.length === 0}
            onClick={() => onPlay({ name: list.name, songs: ready })}
          >
            {tr('setlist.play')}
          </button>
          <button
            data-nav-first={ready.length === 0 || undefined}
            disabled={full}
            onClick={() => onAddSongs(list.id)}
          >
            {full ? tr('setlist.full') : tr('setlist.addSongs')}
          </button>
          <button class={confirming ? 'danger' : ''} onClick={remove}>
            {confirming ? tr('select.areYouSure') : tr('setlist.delete')}
          </button>
        </div>
        {songs.length === 0 ? (
          <p class="muted">{tr('setlist.whatItIs', { max: MAX_SONGS })}</p>
        ) : (
          <ol class="setlist-songs">
            {songs.map(({ song, diff }, i) => (
              <SongRow
                key={`${song.id}:${song.profile}`}
                number={i + 1}
                last={i === songs.length - 1}
                song={song}
                diff={diff}
                missing={lib.loaded && !lib.stats.running && !canPlay(song, diff)}
                onMove={(by) => change((l) => moveSong(l, i, by))}
                onRemove={() => change((l) => removeSong(l, i))}
              />
            ))}
          </ol>
        )}
      </section>
    </div>
  );
}

function SongRow(props: {
  number: number;
  last: boolean;
  song: SetlistSong;
  diff: DiffItem | undefined;
  /** Neither in the library nor playable: it will be left out. */
  missing: boolean;
  onMove: (by: -1 | 1) => void;
  onRemove: () => void;
}) {
  const { song, diff, number } = props;
  const cover = useCover(diff?.background ? diff.id : null, diff?.background ?? null);
  const best = currentRecords().charts[recordKey(song.id, song.profile)]?.best;
  return (
    <li class={props.missing ? 'missing' : ''}>
      <b class="setlist-number">{number}</b>
      <span
        class="setlist-thumb"
        style={cover ? { backgroundImage: `url(${cover})` } : undefined}
      />
      <span class="setlist-title">
        <b>{song.title}</b>
        <small class="muted">
          {song.artist}
          {diff && ` · [${diff.version}] · ${formatDuration(diff.lengthMs)}`}
        </small>
      </span>
      <span class="chip">{PROFILE_LABEL[song.profile]}</span>
      <span class="setlist-best">
        {props.missing ? (
          <small class="warn">{tr('setlist.cannotBePlayed')}</small>
        ) : best ? (
          <>
            <b>{best.score.toLocaleString(currentLocale())}</b>{' '}
            <b class={`grade-${best.grade}`}>{best.grade}</b>
          </>
        ) : (
          <small class="muted">{tr('setlist.noRecord')}</small>
        )}
      </span>
      <span class="setlist-tools">
        <button
          disabled={number === 1}
          title={tr('setlist.moveUp')}
          onClick={() => props.onMove(-1)}
        >
          ▲
        </button>
        <button
          disabled={props.last}
          title={tr('setlist.moveDown')}
          onClick={() => props.onMove(1)}
        >
          ▼
        </button>
        <button title={tr('setlist.remove')} onClick={props.onRemove}>
          ✕
        </button>
      </span>
    </li>
  );
}
