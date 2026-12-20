/**
 * The menu's jukebox panel: the song playing, ⏮ ⏯ ⏭ and a seek bar (whole songs; a
 * selection preview that is still playing shows as "anteprima", without the bar), and
 * "Gioca", which opens the selection on that song.
 */
import { tr } from '../../core/i18n';
import { useEffect, useState } from 'preact/hooks';
import { getJukebox } from '../../audio/jukebox';
import { formatDuration } from '../format';
import { usePreviewState } from '../select/SongDetails';

export function Jukebox({
  active,
  enabled,
  onPlay,
}: {
  active: boolean;
  enabled: boolean;
  /** Goes to the song playing; null = it is not one of the library's. */
  onPlay: (() => void) | null;
}) {
  const preview = usePreviewState();
  const jukebox = getJukebox();
  const [, setTick] = useState(0);
  const playing = preview.state === 'playing';

  // Moves the seek bar while the song plays.
  useEffect(() => {
    if (!active || !playing) return;
    const timer = window.setInterval(() => setTick((t) => t + 1), 250);
    return () => window.clearInterval(timer);
  }, [active, playing]);

  if (!enabled) return null;
  const full = preview.mode === 'full';
  const duration = preview.duration;
  const position = preview.position();
  const hasTrack = !!preview.track && preview.state !== 'idle';
  const label =
    preview.state === 'loading'
      ? tr('menu.loading')
      : preview.state === 'paused'
        ? tr('menu.paused')
        : preview.state === 'error'
          ? tr('menu.audioCannotBeRead')
          : !hasTrack
            ? 'Jukebox'
            : full
              ? tr('menu.nowPlaying')
              : tr('menu.preview');

  const seek = (e: MouseEvent) => {
    const bar = e.currentTarget as HTMLElement;
    const r = bar.getBoundingClientRect();
    preview.seek(((e.clientX - r.left) / r.width) * duration);
  };

  return (
    <div class="jukebox" data-nav-skip>
      <div class="jb-row">
        <span class={`np-disc ${playing ? 'spin' : ''}`} />
        <span class="np-text">
          <small>{label}</small>
          <b>{hasTrack ? preview.track!.title : tr('menu.musicStopped')}</b>
          <span>{hasTrack ? preview.track!.artist : tr('menu.pressForARandomSong')}</span>
        </span>
        {onPlay && (
          <button
            class="primary jb-play"
            title={tr('menu.goToThisSong')}
            onClick={onPlay}
            tabIndex={-1}
          >
            {tr('menu.play')}
          </button>
        )}
      </div>
      <div class="jb-row">
        <div class="jb-buttons">
          <button
            class="np-btn"
            title={tr('menu.previousSongFromTheStart')}
            onClick={() => jukebox.prev()}
            tabIndex={-1}
          >
            ⏮
          </button>
          <button
            class="np-btn main"
            title={tr('menu.playPauseSpaceEuphoria')}
            onClick={() => jukebox.toggle()}
            tabIndex={-1}
          >
            {playing || preview.state === 'loading' ? '⏸' : '▶'}
          </button>
          <button
            class="np-btn"
            title={tr('menu.nextSong')}
            onClick={() => jukebox.next()}
            tabIndex={-1}
          >
            ⏭
          </button>
        </div>
        {full && duration > 0 && (
          <div class="jb-seek">
            <span class="small muted">{formatDuration(position * 1000)}</span>
            <span class="jb-bar" onClick={seek} title={tr('menu.goToThisPoint')}>
              <span style={{ width: `${(position / duration) * 100}%` }} />
            </span>
            <span class="small muted">{formatDuration(duration * 1000)}</span>
          </div>
        )}
      </div>
    </div>
  );
}
