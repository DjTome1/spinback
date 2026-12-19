import { BUTTON_IDS, type ButtonId } from '../../core/controller/profile';
import type { HidSession } from '../../input/hidSession';

const BUTTON_LABEL: Record<ButtonId, string> = {
  green: 'Verde',
  red: 'Rosso',
  blue: 'Blu',
  euphoria: 'Euphoria',
  start: 'Start',
  select: 'Select',
  ps: 'PS',
  up: '↑',
  down: '↓',
  left: '←',
  right: '→',
};

function Bar({
  value,
  signed = false,
  marks = [],
}: {
  value: number | null;
  signed?: boolean;
  marks?: number[];
}) {
  if (value === null) return <div class="bar empty">—</div>;
  const pos = signed ? (value + 1) / 2 : value;
  const from = signed ? Math.min(0.5, pos) : 0;
  const to = signed ? Math.max(0.5, pos) : pos;
  return (
    <div class="bar">
      <div class="fill" style={{ left: `${from * 100}%`, width: `${(to - from) * 100}%` }} />
      {marks.map((m) => (
        <div key={m} class="mark" style={{ left: `${m * 100}%` }} />
      ))}
      <div class="needle" style={{ left: `${pos * 100}%` }} />
    </div>
  );
}

/** Decoded events (from the Rust decoder using the saved profile). */
export function LiveView({ session }: { session: HidSession }) {
  if (!session.decoding)
    return (
      <p class="notice">
        Nessun profilo attivo per questo dispositivo. Completa la procedura guidata e salva il
        profilo: poi qui vedrai gli eventi decodificati.
      </p>
    );
  return (
    <div class="live">
      <div class="buttons">
        {BUTTON_IDS.map((id) => (
          <span key={id} class={`pill ${id} ${session.pressed.has(id) ? 'on' : ''}`}>
            {BUTTON_LABEL[id]}
          </span>
        ))}
      </div>
      <div class="axes">
        <label>
          Piatto (velocità) <code>{session.platter.toFixed(3)}</code>
          <small> picco {session.platterPeak.toFixed(3)}</small>
        </label>
        <Bar value={session.platter} signed />
        <label>
          Crossfader <code>{session.fader?.toFixed(3) ?? '—'}</code>
        </label>
        <Bar value={session.fader} marks={[0.25, 0.75]} />
        <label>
          Manopola effetti <code>{session.knob?.toFixed(3) ?? '—'}</code>
        </label>
        <Bar value={session.knob} />
      </div>
      <p class="muted small">
        Report/s: {session.reportsPerSec} · cambiati/s: {session.changedPerSec} · eventi piatto/s:{' '}
        {session.platterEventsPerSec}
      </p>
      <div class="log">
        {session.log.map((e, i) => (
          <div key={`${e.tUs}-${i}`}>
            <span class="t">{(e.tUs / 1000).toFixed(1)} ms</span> {e.text}
          </div>
        ))}
      </div>
    </div>
  );
}
