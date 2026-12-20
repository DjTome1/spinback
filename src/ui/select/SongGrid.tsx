/**
 * Songs as a grid of covers (alternative to the crate). Virtualised: only the rows in view
 * (plus one above and below) are rendered, so thousands of songs cost nothing. The number of
 * columns follows the width and is reported to the screen for ↑/↓.
 */
import { useEffect, useLayoutEffect, useRef, useState } from 'preact/hooks';
import type { SongGroup } from '../../core/library/songs';
import { SleeveFace } from './Crate';

const CARD_MIN = 168;
const GAP = 14;
const PAD = 16;

export function SongGrid({
  songs,
  index,
  onSelect,
  onPlay,
  columnsRef,
}: {
  songs: SongGroup[];
  index: number;
  onSelect: (i: number) => void;
  onPlay: () => void;
  /** Receives the current number of columns. */
  columnsRef: { current: number };
}) {
  const ref = useRef<HTMLDivElement>(null);
  const [size, setSize] = useState({ width: 800, height: 600 });
  const [scrollTop, setScrollTop] = useState(0);

  useLayoutEffect(() => {
    const el = ref.current;
    if (!el) return;
    const measure = () => setSize({ width: el.clientWidth, height: el.clientHeight });
    measure();
    // Measured on the next frame: resizing inside the observer's callback would loop.
    let raf = 0;
    const ro = new ResizeObserver(() => {
      cancelAnimationFrame(raf);
      raf = requestAnimationFrame(measure);
    });
    ro.observe(el);
    return () => {
      ro.disconnect();
      cancelAnimationFrame(raf);
    };
  }, []);

  const inner = Math.max(CARD_MIN, size.width - PAD * 2);
  const cols = Math.max(1, Math.floor((inner + GAP) / (CARD_MIN + GAP)));
  const card = (inner - GAP * (cols - 1)) / cols;
  const rowH = card + GAP;
  const rows = Math.ceil(songs.length / cols);
  columnsRef.current = cols;

  // Keeps the selected card in view.
  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    const top = PAD + Math.floor(index / cols) * rowH;
    if (top < el.scrollTop) el.scrollTo({ top: top - PAD, behavior: 'smooth' });
    else if (top + card > el.scrollTop + el.clientHeight)
      el.scrollTo({ top: top + card - el.clientHeight + PAD, behavior: 'smooth' });
  }, [index, cols, rowH, card]);

  const firstRow = Math.max(0, Math.floor((scrollTop - PAD) / rowH) - 1);
  const lastRow = Math.min(rows - 1, Math.ceil((scrollTop + size.height) / rowH) + 1);
  const cards = [];
  for (let r = firstRow; r <= lastRow; r++)
    for (let c = 0; c < cols; c++) {
      const i = r * cols + c;
      const song = songs[i];
      if (!song) break;
      cards.push(
        <button
          key={song.songId}
          class={`grid-card ${i === index ? 'current' : ''}`}
          style={{
            left: `${PAD + c * (card + GAP)}px`,
            top: `${PAD + r * rowH}px`,
            width: `${card}px`,
            height: `${card}px`,
          }}
          onClick={() => (i === index ? onPlay() : onSelect(i))}
          tabIndex={-1}
        >
          <SleeveFace song={song} />
        </button>,
      );
    }

  return (
    <div
      class="song-grid"
      data-nav-skip
      ref={ref}
      onScroll={(e) => setScrollTop(e.currentTarget.scrollTop)}
    >
      <div style={{ height: `${PAD * 2 + Math.max(0, rows * rowH - GAP)}px` }}>{cards}</div>
    </div>
  );
}
