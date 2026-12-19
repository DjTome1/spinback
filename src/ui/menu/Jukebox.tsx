/**
 * The menu's jukebox panel: the song playing, ⏮ ⏯ ⏭ and a seek bar (whole songs; a
 * selection preview that is still playing shows as "anteprima", without the bar).
 */
import { useEffect, useState } from 'preact/hooks';
import { getJukebox } from '../../audio/jukebox';
import { formatDuration } from '../format';
import { usePreviewState } from '../select/SongDetails';

export function Jukebox({ active, enabled }: { active: boolean; enabled: boolean }) {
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
      ? 'Carico…'
      : preview.state === 'paused'
        ? 'In pausa'
        : preview.state === 'error'
          ? 'Audio non leggibile'
          : !hasTrack
            ? 'Jukebox'
            : full
              ? 'In riproduzione'
              : 'Anteprima';

  const seek = (e: MouseEvent) => {
    const bar = e.currentTarget as HTMLElement;
    const r = bar.getBoundingClientRect();
    preview.seek(((e.clientX - r.left) / r.width) * duration);
  };

  return (
    <div class="jukebox">
      <div class="jb-row">
        <span class={`np-disc ${playing ? 'spin' : ''}`} />
        <span class="np-text">
          <small>{label}</small>
          <b>{hasTrack ? preview.track!.title : 'Musica ferma'}</b>
          <span>{hasTrack ? preview.track!.artist : 'Premi ▶ per un brano a caso'}</span>
        </span>
      </div>
      <div class="jb-row">
        <div class="jb-buttons">
          <button
            class="np-btn"
            title="Brano precedente / da capo (←)"
            onClick={() => jukebox.prev()}
            tabIndex={-1}
          >
            ⏮
          </button>
          <button
            class="np-btn main"
            title="Play / pausa (Spazio, euphoria)"
            onClick={() => jukebox.toggle()}
            tabIndex={-1}
          >
            {playing || preview.state === 'loading' ? '⏸' : '▶'}
          </button>
          <button
            class="np-btn"
            title="Brano successivo (→)"
            onClick={() => jukebox.next()}
            tabIndex={-1}
          >
            ⏭
          </button>
        </div>
        {full && duration > 0 && (
          <div class="jb-seek">
            <span class="small muted">{formatDuration(position * 1000)}</span>
            <span class="jb-bar" onClick={seek} title="Vai a questo punto">
              <span style={{ width: `${(position / duration) * 100}%` }} />
            </span>
            <span class="small muted">{formatDuration(duration * 1000)}</span>
          </div>
        )}
      </div>
    </div>
  );
}
