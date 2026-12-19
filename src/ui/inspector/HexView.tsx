import { useState } from 'preact/hooks';
import { hex } from '../../input/hidBridge';
import type { HidSession } from '../../input/hidSession';

const RECENT_MS = 400;

/** Live raw report: bytes that just changed glow, bytes that ever changed are tinted. */
export function HexView({ session }: { session: HidSession }) {
  const [selected, setSelected] = useState<number | null>(null);
  const report = session.latest;
  const now = performance.now();

  if (report.length === 0)
    return <p class="muted">Nessun report ricevuto. Muovi qualcosa sul controller.</p>;

  const sel = selected !== null ? report[selected] : undefined;
  return (
    <div class="hexview">
      <div class="hexgrid">
        {report.map((b, i) => {
          const age = now - (session.lastChangeAt[i] ?? -Infinity);
          const recent = age < RECENT_MS ? 1 - age / RECENT_MS : 0;
          const cls = [
            'hexcell',
            session.everChanged[i] ? 'ever' : '',
            selected === i ? 'selected' : '',
          ].join(' ');
          return (
            <button
              key={i}
              class={cls}
              style={{ '--glow': recent.toFixed(2) }}
              onClick={() => setSelected(selected === i ? null : i)}
              title={`byte ${i}`}
            >
              <span class="idx">{i}</span>
              <span class="val">{hex(b)}</span>
            </button>
          );
        })}
      </div>
      {selected !== null && sel !== undefined && (
        <p class="bytedetail">
          byte <b>{selected}</b>: 0x{hex(sel)} · dec {sel} · bin{' '}
          <code>{sel.toString(2).padStart(8, '0')}</code>
        </p>
      )}
      <p class="muted small">
        Clicca un byte per vederne il valore in binario. Lunghezza report: {report.length} byte.
      </p>
    </div>
  );
}
