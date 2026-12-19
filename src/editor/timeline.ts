/**
 * Editor timeline (spec §11.3): vertical like the highway (time goes up, the cursor line is
 * near the bottom), drawn on a 2D canvas. Columns: bars ruler, waveform, the three lanes,
 * scratch segments, crossfader (L/C/R) and kiai. Also the hit test for the pointer.
 */
import { tr } from '../core/i18n';
import { peakBetween, type Waveform } from '../core/audio/waveform';
import type {
  ChartNote,
  ChartScratch,
  FaderEvent,
  FaderPos,
  Lane,
  ScratchSegment,
  SpinbackChart,
} from '../core/chart/types';
import type { BeatGrid } from '../core/util/beatGrid';

export const LANE_CSS = ['#2fd17a', '#ff4b5c', '#3d8bff'] as const;
const LANE_RGB = ['47,209,122', '255,75,92', '61,139,255'] as const;
const FADER_CSS = '#ffc94a';
const BG = '#0b0d12';
const COLUMN_BG = '#141824';
const HEADER_H = 22;
/** The fader slides this long before each event (as in game). */
const FADER_SLIDE_MS = 110;
const FADER_LEAD_MS = 1500;
/** Grid sections with a beat outside this range are not drawn (gimmick timing). */
const SANE_BEAT_MS = { min: 20, max: 10_000 };
const MAX_GRID_LINES = 4000;

export type ColumnKind = 'ruler' | 'wave' | 'lane' | 'scratch' | 'fader' | 'kiai';

export interface Column {
  kind: ColumnKind;
  x: number;
  w: number;
  label: string;
  lane?: Lane;
  pos?: FaderPos;
}

const PAD = 10;
const GAP = 8;

function buildColumns(): Column[] {
  const cols: Column[] = [];
  let x = PAD;
  const add = (c: Omit<Column, 'x'>, gap = 0) => {
    cols.push({ ...c, x });
    x += c.w + gap;
  };
  add({ kind: 'ruler', w: 58, label: tr('editor.bars') });
  add({ kind: 'wave', w: 110, label: tr('editor.wave') }, GAP);
  [...tr('editor.laneLetters')].forEach((label, i) =>
    add({ kind: 'lane', lane: i as Lane, w: 66, label }, i === 2 ? GAP : 0),
  );
  add({ kind: 'scratch', w: 46, label: tr('editor.scratch') }, GAP);
  (['L', 'C', 'R'] as const).forEach((pos, i) =>
    add({ kind: 'fader', pos, w: 30, label: pos }, i === 2 ? GAP : 0),
  );
  add({ kind: 'kiai', w: 40, label: 'Euph.' });
  return cols;
}

export const COLUMNS: readonly Column[] = buildColumns();
const LAST = COLUMNS[COLUMNS.length - 1]!;
export const TIMELINE_WIDTH = LAST.x + LAST.w + PAD;

const laneCol = (lane: number) => COLUMNS.find((c) => c.kind === 'lane' && c.lane === lane)!;
const faderCol = (pos: FaderPos) => COLUMNS.find((c) => c.kind === 'fader' && c.pos === pos)!;
const colOf = (kind: ColumnKind) => COLUMNS.find((c) => c.kind === kind)!;
const faderX = (pos: FaderPos) => faderCol(pos).x + faderCol(pos).w / 2;

export function columnAt(x: number): Column | null {
  return COLUMNS.find((c) => x >= c.x - GAP / 2 && x < c.x + c.w + GAP / 2) ?? null;
}

export interface TimelineView {
  /** Song time at the cursor line (ms). */
  cursor: number;
  /** Pixels per ms. */
  zoom: number;
  /** Grid divisor (1, 2, 4, 8, 3, 6). */
  snap: number;
  height: number;
}

export const cursorY = (v: TimelineView) => Math.round(v.height * 0.78);
export const yOf = (v: TimelineView, t: number) => cursorY(v) - (t - v.cursor) * v.zoom;
export const tOf = (v: TimelineView, y: number) => v.cursor + (cursorY(v) - y) / v.zoom;

export type Ghost =
  | { kind: 'note'; time: number; lane: Lane; endTime?: number }
  | { kind: 'fader'; time: number; pos: FaderPos; spike: boolean };

export interface DrawState {
  chart: SpinbackChart;
  selection: ReadonlySet<string>;
  grid: BeatGrid;
  kiai: readonly { start: number; end: number }[];
  waveform: Waveform | null;
  view: TimelineView;
  durationMs: number;
  /** Segment whose sound anchor is shown on the waveform. */
  anchorSegment: ScratchSegment | null;
  box: { t0: number; t1: number; x0: number; x1: number } | null;
  ghost: Ghost | null;
}

export type Hit =
  | { kind: 'note'; id: string; part: 'head' | 'body' | 'tail'; lane: Lane; time: number }
  | { kind: 'stroke'; id: string; lane: Lane; time: number }
  | { kind: 'segment'; id: string; time: number }
  | { kind: 'fader'; id: string; time: number }
  | { kind: 'anchor'; id: string; time: number }
  | { kind: 'empty'; column: Column | null; time: number };

const HEAD_PX = 9;
const TAIL_PX = 7;

export function hitTest(s: DrawState, x: number, y: number): Hit {
  const v = s.view;
  const t = tOf(v, y);
  const col = columnAt(x);
  if (!col) return { kind: 'empty', column: null, time: t };
  if (col.kind === 'lane') {
    const lane = col.lane!;
    for (const st of s.chart.scratches)
      if (st.lane === lane && Math.abs(yOf(v, st.time) - y) <= HEAD_PX)
        return { kind: 'stroke', id: st.id, lane, time: st.time };
    let best: Hit | null = null;
    let bestD = Infinity;
    for (const n of s.chart.notes) {
      if (n.lane !== lane) continue;
      const yh = yOf(v, n.time);
      const dh = Math.abs(yh - y);
      if (n.endTime !== undefined) {
        const ye = yOf(v, n.endTime);
        if (Math.abs(ye - y) <= TAIL_PX)
          return { kind: 'note', id: n.id, part: 'tail', lane, time: n.time };
        if (y < yh - HEAD_PX && y > ye && !best)
          best = { kind: 'note', id: n.id, part: 'body', lane, time: n.time };
      }
      if (dh <= HEAD_PX && dh < bestD) {
        bestD = dh;
        best = { kind: 'note', id: n.id, part: 'head', lane, time: n.time };
      }
    }
    if (best) return best;
  }
  if (col.kind === 'scratch') {
    const seg = s.chart.scratchSegments.find((g) => t >= g.start && t <= g.end);
    if (seg) return { kind: 'segment', id: seg.id, time: seg.start };
  }
  if (col.kind === 'fader') {
    for (const e of s.chart.fader) {
      const near = Math.abs(yOf(v, e.time) - y) <= HEAD_PX;
      const nearReturn = e.returnTime !== undefined && Math.abs(yOf(v, e.returnTime) - y) <= 5;
      if (near || nearReturn) return { kind: 'fader', id: e.id, time: e.time };
    }
  }
  if (col.kind === 'wave' && s.anchorSegment && s.anchorSegment.sample.source === 'song') {
    const { anchorMs, lengthMs } = s.anchorSegment.sample;
    if (t >= anchorMs - 4 / v.zoom && t <= anchorMs + lengthMs)
      return { kind: 'anchor', id: s.anchorSegment.id, time: anchorMs };
  }
  return { kind: 'empty', column: col, time: t };
}

// ---------------------------------------------------------------- drawing

const gcd = (a: number, b: number): number => (b === 0 ? a : gcd(b, a % b));
const SUB_COLOR: Record<number, string> = {
  2: '255,107,125',
  3: '192,123,255',
  4: '90,160,255',
  6: '192,123,255',
  8: '255,211,107',
};

export function formatTime(ms: number): string {
  const s = Math.max(0, ms) / 1000;
  const m = Math.floor(s / 60);
  return `${m}:${(s - m * 60).toFixed(2).padStart(5, '0')}`;
}

function roundRect(
  ctx: CanvasRenderingContext2D,
  x: number,
  y: number,
  w: number,
  h: number,
  r: number,
) {
  ctx.beginPath();
  ctx.roundRect(x, y, w, h, r);
}

function drawGrid(ctx: CanvasRenderingContext2D, s: DrawState, t0: number, t1: number) {
  const v = s.view;
  const left = colOf('wave').x;
  const right = LAST.x + LAST.w;
  const ruler = colOf('ruler');
  const sections = s.grid.sections;
  let lines = 0;
  ctx.font = '11px system-ui, sans-serif';
  ctx.textAlign = 'right';
  for (let i = 0; i < sections.length && lines < MAX_GRID_LINES; i++) {
    const sec = sections[i]!;
    if (sec.beatLength < SANE_BEAT_MS.min || sec.beatLength > SANE_BEAT_MS.max) continue;
    const start = i === 0 ? Math.min(sec.time, t0) : sec.time;
    const end = sections[i + 1]?.time ?? Infinity;
    const from = Math.max(t0, start);
    const to = Math.min(t1, end);
    if (from > to) continue;
    const step = sec.beatLength / v.snap;
    const kFrom = Math.ceil((from - sec.time) / step - 1e-6);
    const kTo = Math.floor((to - sec.time) / step + 1e-6);
    for (let k = kFrom; k <= kTo && lines < MAX_GRID_LINES; k++, lines++) {
      const t = sec.time + k * step;
      if (t >= end - 0.5) break;
      const y = Math.round(yOf(v, t)) + 0.5;
      const sub = ((k % v.snap) + v.snap) % v.snap;
      const beat = Math.floor(k / v.snap);
      if (sub === 0) {
        const measure = ((beat % sec.meter) + sec.meter) % sec.meter === 0;
        ctx.strokeStyle = measure ? 'rgba(232,236,245,0.55)' : 'rgba(232,236,245,0.22)';
        ctx.lineWidth = measure ? 1.5 : 1;
        if (measure) {
          const n = sec.firstMeasure + Math.floor(beat / sec.meter);
          ctx.fillStyle = '#b8c0d0';
          ctx.fillText(String(n + 1), ruler.x + ruler.w - 6, y - 3);
          ctx.fillStyle = '#6b7385';
          ctx.fillText(formatTime(t), ruler.x + ruler.w - 6, y + 11);
        }
      } else {
        const denom = v.snap / gcd(sub, v.snap);
        ctx.strokeStyle = `rgba(${SUB_COLOR[denom] ?? '140,143,163'},0.22)`;
        ctx.lineWidth = 1;
      }
      ctx.beginPath();
      ctx.moveTo(left, y);
      ctx.lineTo(right, y);
      ctx.stroke();
    }
  }
}

function drawWaveform(ctx: CanvasRenderingContext2D, s: DrawState) {
  const w = s.waveform;
  if (!w) return;
  const col = colOf('wave');
  const v = s.view;
  const mid = col.x + col.w / 2;
  ctx.fillStyle = 'rgba(140,170,220,0.55)';
  for (let y = HEADER_H; y < v.height; y++) {
    const a = tOf(v, y + 1);
    const b = tOf(v, y);
    if (b < 0 || a > s.durationMs) continue;
    const p = peakBetween(w, Math.max(0, a), b);
    const half = Math.max(0.5, (p * col.w) / 2);
    ctx.fillRect(mid - half, y, half * 2, 1);
  }
  const seg = s.anchorSegment;
  if (seg && seg.sample.source === 'song') {
    const yA = yOf(v, seg.sample.anchorMs);
    const yB = yOf(v, seg.sample.anchorMs + seg.sample.lengthMs);
    ctx.fillStyle = 'rgba(255,201,74,0.25)';
    ctx.fillRect(col.x, yB, col.w, yA - yB);
    ctx.strokeStyle = FADER_CSS;
    ctx.lineWidth = 2;
    ctx.strokeRect(col.x + 1, yB, col.w - 2, yA - yB);
    ctx.fillStyle = FADER_CSS;
    ctx.fillRect(col.x, yA - 2, col.w, 4);
    ctx.font = '10px system-ui, sans-serif';
    ctx.textAlign = 'left';
    ctx.fillText(tr('editor.scratchSound'), col.x + 4, yA - 6);
  }
}

function drawLockDot(ctx: CanvasRenderingContext2D, x: number, y: number) {
  ctx.fillStyle = '#ffffff';
  ctx.beginPath();
  ctx.arc(x, y, 2.6, 0, Math.PI * 2);
  ctx.fill();
}

function drawNote(
  ctx: CanvasRenderingContext2D,
  s: DrawState,
  n: Pick<ChartNote, 'time' | 'lane' | 'endTime' | 'locked'>,
  selected: boolean,
  alpha = 1,
) {
  const v = s.view;
  const col = laneCol(n.lane);
  const yh = yOf(v, n.time);
  ctx.globalAlpha = alpha;
  if (n.endTime !== undefined) {
    const ye = yOf(v, n.endTime);
    const bw = col.w * 0.42;
    ctx.fillStyle = `rgba(${LANE_RGB[n.lane]},0.55)`;
    ctx.fillRect(col.x + (col.w - bw) / 2, ye, bw, yh - ye);
    ctx.fillStyle = LANE_CSS[n.lane];
    ctx.fillRect(col.x + (col.w - bw) / 2 - 3, ye - 2, bw + 6, 4);
    if (selected) {
      ctx.strokeStyle = '#ffffff';
      ctx.lineWidth = 1.5;
      ctx.strokeRect(col.x + (col.w - bw) / 2, ye, bw, yh - ye);
    }
  }
  roundRect(ctx, col.x + 6, yh - 7, col.w - 12, 14, 4);
  ctx.fillStyle = LANE_CSS[n.lane];
  ctx.fill();
  if (selected) {
    ctx.strokeStyle = '#ffffff';
    ctx.lineWidth = 2.5;
    ctx.stroke();
  }
  if (n.locked) drawLockDot(ctx, col.x + col.w - 12, yh);
  ctx.globalAlpha = 1;
}

function drawChevron(ctx: CanvasRenderingContext2D, cx: number, cy: number, up: boolean) {
  const d = up ? -1 : 1;
  ctx.beginPath();
  ctx.moveTo(cx - 6, cy - d * 3);
  ctx.lineTo(cx, cy + d * 3);
  ctx.lineTo(cx + 6, cy - d * 3);
  ctx.stroke();
}

function drawStroke(
  ctx: CanvasRenderingContext2D,
  s: DrawState,
  x: ChartScratch,
  selected: boolean,
) {
  const col = laneCol(x.lane);
  const y = yOf(s.view, x.time);
  roundRect(ctx, col.x + 7, y - 8, col.w - 14, 16, 3);
  ctx.fillStyle = '#10131b';
  ctx.fill();
  ctx.strokeStyle = selected ? '#ffffff' : LANE_CSS[x.lane];
  ctx.lineWidth = selected ? 2.5 : 2;
  ctx.stroke();
  ctx.strokeStyle = '#ffffff';
  ctx.lineWidth = 2;
  const cx = col.x + col.w / 2;
  // ▲ = up, ▼ = down; "any" shows both (game: ▲ ▼ / ▲▼).
  if (x.dir === 'any') {
    drawChevron(ctx, cx - 8, y, true);
    drawChevron(ctx, cx + 8, y, false);
  } else drawChevron(ctx, cx, y, x.dir === 'up');
  if (x.locked) drawLockDot(ctx, col.x + col.w - 12, y);
}

const SOURCE_MARK: Record<ScratchSegment['sample']['source'], string> = {
  song: '♪',
  builtin: '★',
  user: '◆',
};

function drawSegments(ctx: CanvasRenderingContext2D, s: DrawState, t0: number, t1: number) {
  const v = s.view;
  const track = colOf('scratch');
  for (const seg of s.chart.scratchSegments) {
    if (seg.end < t0 || seg.start > t1) continue;
    const lane = s.chart.scratches.find((x) => x.segmentId === seg.id)?.lane ?? 0;
    const yS = yOf(v, seg.start);
    const yE = yOf(v, seg.end);
    const lc = laneCol(lane);
    ctx.fillStyle = `rgba(${LANE_RGB[lane]},0.12)`;
    ctx.fillRect(lc.x, yE, lc.w, yS - yE);
    const selected = s.selection.has(seg.id);
    roundRect(ctx, track.x + 4, yE, track.w - 8, yS - yE, 5);
    ctx.fillStyle = `rgba(${LANE_RGB[lane]},0.28)`;
    ctx.fill();
    ctx.strokeStyle = selected ? '#ffffff' : LANE_CSS[lane];
    ctx.lineWidth = selected ? 2.5 : 1.5;
    ctx.stroke();
    ctx.fillStyle = '#ffffff';
    ctx.font = '13px system-ui, sans-serif';
    ctx.textAlign = 'center';
    ctx.fillText(SOURCE_MARK[seg.sample.source], track.x + track.w / 2, yS - 8);
    if (seg.locked) drawLockDot(ctx, track.x + track.w - 10, yE + 8);
  }
}

function faderPath(events: readonly FaderEvent[]): { t: number; pos: FaderPos }[] {
  const pts: { t: number; pos: FaderPos }[] = [];
  let pos: FaderPos = 'C';
  if (events[0]) pts.push({ t: events[0].time - FADER_LEAD_MS, pos });
  for (const e of events) {
    pts.push({ t: e.time - FADER_SLIDE_MS, pos });
    if (e.kind === 'move') {
      pts.push({ t: e.time, pos: e.to });
      pos = e.to;
    } else {
      const back: FaderPos = e.returnTo ?? pos;
      const rt = e.returnTime ?? e.time + 100;
      pts.push({ t: e.time, pos: e.to });
      pts.push({ t: rt, pos: back });
      pos = back;
    }
  }
  if (pts.length) pts.push({ t: Infinity, pos });
  return pts;
}

function drawFader(ctx: CanvasRenderingContext2D, s: DrawState, t0: number, t1: number) {
  const v = s.view;
  const pts = faderPath(s.chart.fader);
  if (pts.length > 1) {
    ctx.strokeStyle = 'rgba(255,201,74,0.9)';
    ctx.lineWidth = 4;
    ctx.lineJoin = 'round';
    ctx.beginPath();
    let started = false;
    for (let i = 0; i < pts.length; i++) {
      const p = pts[i]!;
      const next = pts[i + 1];
      if (next && next.t < t0 - 1000) continue;
      const y = Number.isFinite(p.t) ? yOf(v, p.t) : -10;
      if (!started) {
        ctx.moveTo(faderX(p.pos), y);
        started = true;
      } else ctx.lineTo(faderX(p.pos), y);
      if (p.t > t1 + 1000) break;
    }
    ctx.stroke();
  }
  for (const e of s.chart.fader) {
    if (e.time < t0 - 500 || e.time > t1 + 500) continue;
    const y = yOf(v, e.time);
    const x = faderX(e.to);
    ctx.fillStyle = FADER_CSS;
    if (e.kind === 'spike') {
      // Arrowhead pointing outward at the tip.
      const d = e.to === 'L' ? -1 : 1;
      ctx.beginPath();
      ctx.moveTo(x + d * 9, y);
      ctx.lineTo(x - d * 3, y - 7);
      ctx.lineTo(x - d * 3, y + 7);
      ctx.closePath();
      ctx.fill();
    } else {
      ctx.beginPath();
      ctx.arc(x, y, 6.5, 0, Math.PI * 2);
      ctx.fill();
    }
    if (s.selection.has(e.id)) {
      ctx.strokeStyle = '#ffffff';
      ctx.lineWidth = 2;
      ctx.beginPath();
      ctx.arc(x, y, 10, 0, Math.PI * 2);
      ctx.stroke();
    }
    if (e.locked) drawLockDot(ctx, x, y);
  }
}

function drawGhost(ctx: CanvasRenderingContext2D, s: DrawState) {
  const g = s.ghost;
  if (!g) return;
  if (g.kind === 'note') {
    drawNote(ctx, s, g, false, 0.4);
    return;
  }
  ctx.globalAlpha = 0.45;
  ctx.fillStyle = FADER_CSS;
  const y = yOf(s.view, g.time);
  ctx.beginPath();
  ctx.arc(faderX(g.pos), y, g.spike ? 5 : 6.5, 0, Math.PI * 2);
  ctx.fill();
  ctx.globalAlpha = 1;
}

/** Draws the whole timeline (canvas already scaled to CSS pixels). */
export function drawTimeline(ctx: CanvasRenderingContext2D, s: DrawState, width: number) {
  const v = s.view;
  const t0 = tOf(v, v.height);
  const t1 = tOf(v, 0);
  ctx.fillStyle = BG;
  ctx.fillRect(0, 0, width, v.height);
  for (const c of COLUMNS) {
    if (c.kind === 'ruler') continue;
    ctx.fillStyle = c.kind === 'lane' ? COLUMN_BG : '#10131c';
    ctx.fillRect(c.x, 0, c.w, v.height);
  }
  // Song end and before the start.
  const yEnd = yOf(v, s.durationMs);
  if (yEnd > 0) {
    ctx.fillStyle = 'rgba(0,0,0,0.45)';
    ctx.fillRect(colOf('wave').x, 0, TIMELINE_WIDTH, Math.max(0, yEnd));
  }
  const yZero = yOf(v, 0);
  if (yZero < v.height) {
    ctx.fillStyle = 'rgba(0,0,0,0.45)';
    ctx.fillRect(colOf('wave').x, yZero, TIMELINE_WIDTH, v.height - yZero);
  }
  const kiaiCol = colOf('kiai');
  for (const k of s.kiai) {
    if (k.end < t0 || k.start > t1) continue;
    const yS = yOf(v, k.start);
    const yE = yOf(v, k.end);
    ctx.fillStyle = 'rgba(255,190,40,0.05)';
    ctx.fillRect(colOf('wave').x, yE, kiaiCol.x - colOf('wave').x, yS - yE);
    ctx.fillStyle = 'rgba(255,190,40,0.35)';
    ctx.fillRect(kiaiCol.x + 2, yE, 6, yS - yE);
  }
  // Euphoria phrases (cyan) and knob effect zones (purple) in the last column.
  for (const p of s.chart.euphoria) {
    if (p.end < t0 || p.start > t1) continue;
    const yS = yOf(v, p.start);
    const yE = yOf(v, p.end);
    ctx.fillStyle = 'rgba(95,243,255,0.6)';
    ctx.fillRect(kiaiCol.x + 11, yE, 12, yS - yE);
  }
  for (const z of s.chart.effects) {
    if (z.end < t0 || z.start > t1) continue;
    const yS = yOf(v, z.start);
    const yE = yOf(v, z.end);
    ctx.fillStyle = 'rgba(181,123,255,0.75)';
    ctx.fillRect(kiaiCol.x + 27, yE, 9, yS - yE);
  }
  drawGrid(ctx, s, t0, t1);
  drawWaveform(ctx, s);
  drawSegments(ctx, s, t0, t1);
  drawFader(ctx, s, t0, t1);
  const margin = 2000;
  for (const n of s.chart.notes) {
    if ((n.endTime ?? n.time) < t0 - 50 || n.time > t1 + margin) continue;
    drawNote(ctx, s, n, s.selection.has(n.id));
  }
  for (const x of s.chart.scratches) {
    if (x.time < t0 - 50 || x.time > t1 + 50) continue;
    drawStroke(ctx, s, x, s.selection.has(x.id));
  }
  drawGhost(ctx, s);
  if (s.box) {
    const yA = yOf(v, s.box.t0);
    const yB = yOf(v, s.box.t1);
    const x = Math.min(s.box.x0, s.box.x1);
    const w = Math.abs(s.box.x1 - s.box.x0);
    ctx.fillStyle = 'rgba(255,255,255,0.07)';
    ctx.fillRect(x, Math.min(yA, yB), w, Math.abs(yA - yB));
    ctx.strokeStyle = 'rgba(255,255,255,0.6)';
    ctx.setLineDash([4, 3]);
    ctx.lineWidth = 1;
    ctx.strokeRect(x + 0.5, Math.min(yA, yB) + 0.5, w, Math.abs(yA - yB));
    ctx.setLineDash([]);
  }
  // Cursor line.
  const cy = cursorY(v);
  ctx.fillStyle = 'rgba(232,236,245,0.9)';
  ctx.fillRect(colOf('wave').x - 4, cy - 1, TIMELINE_WIDTH - colOf('wave').x, 2);
  ctx.fillStyle = '#ffbe28';
  ctx.font = 'bold 12px system-ui, sans-serif';
  ctx.textAlign = 'right';
  ctx.fillText(formatTime(v.cursor), colOf('ruler').x + colOf('ruler').w - 4, cy - 5);
  // Column headers.
  ctx.fillStyle = 'rgba(11,13,18,0.92)';
  ctx.fillRect(0, 0, width, HEADER_H);
  ctx.font = '11px system-ui, sans-serif';
  ctx.textAlign = 'center';
  for (const c of COLUMNS) {
    ctx.fillStyle = c.kind === 'lane' ? LANE_CSS[c.lane!] : '#8c8fa3';
    ctx.fillText(c.label, c.x + c.w / 2, 15);
  }
}
