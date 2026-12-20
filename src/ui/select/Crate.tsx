/**
 * Songs as record sleeves standing in a crate: the selected one is pulled up and faces the
 * player, the others lean back above and below it (CSS 3D). Only a window of sleeves around
 * the selection is rendered, so thousands of songs cost nothing.
 */
import { tr } from '../../core/i18n';
import type { SongGroup } from '../../core/library/songs';
import { useCover } from './covers';
import { OriginTag } from './OriginTag';
import { VideoIcon } from './VideoIcon';

const VISIBLE = 5;

/** What a sleeve shows: cover (or a record), title, artist, categories, best grade. Shared by
 * the crate and the grid. */
export function SleeveFace({ song }: { song: SongGroup }) {
  const withCover = song.diffs.find((d) => d.background) ?? song.diffs[0]!;
  const cover = useCover(withCover.id, withCover.background);
  const best = song.diffs
    .map((d) => d.record?.record.best)
    .filter((r) => !!r)
    .sort((x, y) => y.score - x.score)[0];
  const cats = [...new Set(song.diffs.map((d) => d.category))];
  return (
    <>
      <span class="sleeve-art" style={cover ? { backgroundImage: `url(${cover})` } : undefined}>
        {!cover && <span class="sleeve-vinyl" />}
      </span>
      <span class="sleeve-label">
        <span class="sleeve-title">{song.title}</span>
        <span class="sleeve-artist">{song.artist}</span>
      </span>
      <span class="sleeve-cats">
        {cats.map((c) => (
          <i key={c} class={`dot cat-${c}`} />
        ))}
        {song.diffs.some((d) => d.hasVideo) && <VideoIcon />}
        <OriginTag diffs={song.diffs} />
      </span>
      {best && (
        <span class={`sleeve-grade grade-${best.grade}`} title={tr('select.yourBestGrade')}>
          {best.fullCombo ? 'FC' : best.grade}
        </span>
      )}
    </>
  );
}

function Sleeve({
  song,
  offset,
  onClick,
}: {
  song: SongGroup;
  offset: number;
  onClick: () => void;
}) {
  const a = Math.abs(offset);
  const sign = Math.sign(offset);
  const style = {
    transform:
      offset === 0
        ? 'translate3d(0, 0, 90px) rotateX(0deg)'
        : `translate3d(${a * 6}px, ${offset * 56 + sign * 150}px, ${-a * 70}px) rotateX(${-sign * 52}deg)`,
    opacity: Math.max(0, 1 - a * 0.16),
    zIndex: 100 - a,
  };
  return (
    <button
      class={`sleeve ${offset === 0 ? 'current' : ''}`}
      style={style}
      onClick={onClick}
      tabIndex={-1}
    >
      <SleeveFace song={song} />
    </button>
  );
}

export function Crate({
  songs,
  index,
  onSelect,
  onPlay,
}: {
  songs: SongGroup[];
  index: number;
  onSelect: (i: number) => void;
  onPlay: () => void;
}) {
  const from = Math.max(0, index - VISIBLE);
  const to = Math.min(songs.length - 1, index + VISIBLE);
  const shown = [];
  for (let i = from; i <= to; i++) shown.push(i);
  return (
    <div
      class="crate"
      data-nav-skip
      onWheel={(e) => {
        e.preventDefault();
        if (Math.abs(e.deltaY) > 4)
          onSelect(Math.max(0, Math.min(songs.length - 1, index + Math.sign(e.deltaY))));
      }}
    >
      <div class="crate-stage">
        {/* The record slides out of the selected sleeve once the sleeve has settled in front;
            the outer element moves it, the inner one spins (two transforms, two elements). */}
        <div class="crate-record" key={`rec-${songs[index]?.songId ?? ''}`}>
          <div class="crate-disc" />
        </div>
        {shown.map((i) => (
          <Sleeve
            key={songs[i]!.songId}
            song={songs[i]!}
            offset={i - index}
            onClick={() => (i === index ? onPlay() : onSelect(i))}
          />
        ))}
      </div>
      <div class="crate-pos small muted">
        {index + 1} / {songs.length}
      </div>
    </div>
  );
}
