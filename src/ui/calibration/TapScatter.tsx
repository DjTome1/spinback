/**
 * Where the taps fell around the beat (M11): a strip from early to late with the judgement
 * windows as bands, one mark per tap (the latest brighter) and the mean.
 */
import { tr } from '../../core/i18n';
import type { JudgeWindows } from '../../core/game/judge';

const RANGE_MS = 150;

export function TapScatter(props: {
  errors: readonly number[];
  windows: JudgeWindows;
  /** Highlight the last tap. */
  live?: boolean;
}) {
  const { errors, windows } = props;
  const x = (ms: number) => 50 + (Math.max(-RANGE_MS, Math.min(RANGE_MS, ms)) / RANGE_MS) * 50;
  const band = (ms: number, cls: string) => (
    <i class={`band ${cls}`} style={{ left: `${x(-ms)}%`, width: `${x(ms) - x(-ms)}%` }} />
  );
  const mean = errors.length > 0 ? errors.reduce((s, e) => s + e, 0) / errors.length : null;
  return (
    <div class="tap-scatter">
      <div class="tap-strip">
        {band(windows.good, 'good')}
        {band(windows.great, 'great')}
        {band(windows.perfect, 'perfect')}
        <i class="zero" />
        {errors.map((e, i) => (
          <i
            key={i}
            class={`tap ${props.live && i === errors.length - 1 ? 'last' : ''}`}
            style={{
              left: `${x(e)}%`,
              opacity: 0.35 + (0.65 * (i + 1)) / errors.length,
            }}
          />
        ))}
        {mean !== null && <i class="mean" style={{ left: `${x(mean)}%` }} />}
      </div>
      <div class="tap-axis small muted">
        <span>{tr('calibration.msEarly', { ms: RANGE_MS })}</span>
        <span>{tr('calibration.onTime2')}</span>
        <span>{tr('calibration.lateMs', { ms: RANGE_MS })}</span>
      </div>
    </div>
  );
}
