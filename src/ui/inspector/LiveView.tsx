import { tr } from '../../core/i18n';
import { rich } from '../rich';
import { BUTTON_IDS, type ButtonId } from '../../core/controller/profile';
import type { HidSession } from '../../input/hidSession';

const BUTTON_LABEL: Record<ButtonId, string> = {
  green: tr('inspector.green'),
  red: tr('inspector.red'),
  blue: tr('inspector.blue'),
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
    return <p class="notice">{tr('inspector.noActiveProfileForThisDevice')}</p>;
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
          {rich('inspector.platterSpeedPeak', {
            platter: session.platter.toFixed(3),
            platterPeak: session.platterPeak.toFixed(3),
          })}
        </label>
        <Bar value={session.platter} signed />
        <label>{rich('inspector.crossfader', { fader: session.fader?.toFixed(3) ?? '—' })}</label>
        <Bar value={session.fader} marks={[0.25, 0.75]} />
        <label>{rich('inspector.effectsKnob2', { knob: session.knob?.toFixed(3) ?? '—' })}</label>
        <Bar value={session.knob} />
      </div>
      <p class="muted small">
        {tr('inspector.reportsSChangedSPlatterEvents', {
          reportsPerSec: session.reportsPerSec,
          changedPerSec: session.changedPerSec,
          platterEventsPerSec: session.platterEventsPerSec,
        })}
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
