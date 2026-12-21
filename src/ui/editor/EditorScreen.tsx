/**
 * Chart editor (spec §11.3): timeline with waveform and beat grid, notes/holds, scratch
 * segments and strokes, crossfader events; undo/redo, copy/paste, mirror, notes ↔ scratch,
 * sound of each segment (with live scratching on the turntable while paused), playback at
 * 25–100 %, regeneration around the locked elements, test from the cursor, autosave.
 */
import { currentLocale, tr } from '../../core/i18n';
import { rich } from '../rich';
import { useEffect, useMemo, useRef, useState } from 'preact/hooks';
import { getAudioEngine } from '../../audio/engine';
import { fragmentFor, loadUserSamples, ScratchVoice, type UserSample } from '../../audio/scratch';
import { computeWaveform } from '../../core/audio/waveform';
import { chartWarnings } from '../../core/chart/io';
import type { Lane, SpinbackChart } from '../../core/chart/types';
import { normalizeCalibration } from '../../core/controller/calibration';
import type { ConverterParams } from '../../core/convert/params';
import { History } from '../../core/editor/history';
import {
  addFader,
  addNote,
  addStroke,
  allIds,
  copyItems,
  cycleStrokeDir,
  deleteItems,
  itemsInRange,
  mirrorItems,
  moveItems,
  notesToScratch,
  pasteItems,
  retimeChart,
  scratchToNotes,
  segmentAt,
  setHoldEnd,
  setSegmentSample,
  unlockItems,
  type Clipboard,
  type EditResult,
} from '../../core/editor/ops';
import type { GameSettings } from '../../core/game/settings';
import { draftMap, refreshExtras, withTiming } from '../../core/generate/draft';
import { regenerateChart } from '../../core/generate/regenerate';
import { createdInfo } from '../../core/osu/created';
import type { OsuBeatmap } from '../../core/osu/types';
import { BeatGrid } from '../../core/util/beatGrid';
import { EditorPlayback } from '../../editor/playback';
import {
  COLUMNS,
  drawTimeline,
  hitTest,
  tOf,
  TIMELINE_WIDTH,
  type Column,
  type DrawState,
  type Ghost,
  type TimelineView,
} from '../../editor/timeline';
import type { ButtonId } from '../../core/controller/profile';
import { getController } from '../../input/controller';
import { saveCreated } from '../create/createdApi';
import { writeChart } from '../game/chartStore';
import {
  loadChartContext,
  type ChartContext,
  type LoadedGame,
  type PlayRequest,
} from '../game/loadGame';
import { NavHints } from '../nav/NavHints';
import { useSuspendMenuNav } from '../menuNav';
import { EditorPanel, type RegenParams } from './EditorPanel';

const AUTOSAVE_MS = 30_000;
const ZOOM_RANGE = { min: 0.06, max: 2.5, default: 0.35 };
export const SNAPS = [1, 2, 4, 8, 3, 6] as const;
export const RATES = [0.25, 0.5, 0.75, 1] as const;
const MESSAGE_MS = 3500;

interface Props {
  request: PlayRequest;
  active: boolean;
  settings: GameSettings;
  onTest: (game: LoadedGame) => void;
  onExit: () => void;
}

export function EditorScreen(props: Props) {
  const [ctx, setCtx] = useState<ChartContext | null>(null);
  const [step, setStep] = useState(tr('editor.starting'));
  const [error, setError] = useState<string | null>(null);
  useEffect(() => {
    let cancelled = false;
    loadChartContext(props.request, (s) => !cancelled && setStep(s), { forPlay: false })
      .then((c) => !cancelled && setCtx(c))
      .catch((e) => !cancelled && setError(String(e)));
    return () => {
      cancelled = true;
    };
  }, [props.request]);
  if (error)
    return (
      <div class="game-center">
        <p class="error">{tr('editor.cannotOpenTheEditor', { error })}</p>
        <button onClick={props.onExit}>{tr('editor.backToTheLibrary')}</button>
      </div>
    );
  if (!ctx) return <div class="game-center muted">{step}</div>;
  return <EditorView {...props} ctx={ctx} />;
}

function kiaiSpans(map: OsuBeatmap, end: number) {
  const spans: { start: number; end: number }[] = [];
  let from: number | null = null;
  for (const tp of [...map.timingPoints].sort((a, b) => a.time - b.time)) {
    if (tp.kiai && from === null) from = tp.time;
    else if (!tp.kiai && from !== null) {
      spans.push({ start: from, end: tp.time });
      from = null;
    }
  }
  if (from !== null) spans.push({ start: from, end });
  return spans;
}

type Drag =
  | {
      kind: 'move';
      base: SpinbackChart;
      itemTime: number;
      downT: number;
      downLane: number | null;
      label: string;
    }
  | { kind: 'resize'; base: SpinbackChart; id: string }
  | { kind: 'create'; base: SpinbackChart; time: number; lane: Lane; end: number }
  | { kind: 'anchor'; base: SpinbackChart; segId: string; anchor0: number; downT: number }
  | { kind: 'box'; t0: number; x0: number; t1: number; x1: number; base: Set<string> }
  | { kind: 'scrub' };

const isTyping = (e: Event) => {
  const tag = (e.target as HTMLElement | null)?.tagName;
  return tag === 'INPUT' || tag === 'SELECT' || tag === 'TEXTAREA';
};

function EditorView({ ctx, active, settings, onTest, onExit }: Props & { ctx: ChartContext }) {
  const engine = getAudioEngine();
  const durationMs = ctx.buffer.duration * 1000;
  const waveform = useMemo(
    () =>
      computeWaveform(
        Array.from({ length: ctx.buffer.numberOfChannels }, (_, i) => ctx.buffer.getChannelData(i)),
        ctx.buffer.sampleRate,
      ),
    [ctx.buffer],
  );
  const history = useRef(new History<SpinbackChart>(ctx.chart));
  const [chart, setChart] = useState(ctx.chart);
  // A map made here can have its tempo corrected: the grid is the one of the chart.
  const map = useMemo(
    () => (ctx.created ? withTiming(ctx.map, chart.timing) : ctx.map),
    [ctx.map, ctx.created ? chart.timing : null],
  );
  const grid = useMemo(() => new BeatGrid(map.timingPoints), [map]);
  const kiai = useMemo(() => kiaiSpans(map, durationMs), [map, durationMs]);
  /** Tempo in the map's file (written with the chart when it changes). */
  const savedTiming = useRef(ctx.chart.timing);
  const [selection, setSelection] = useState<Set<string>>(new Set());
  const [tool, setTool] = useState<'select' | 'draw'>('select');
  const [snap, setSnap] = useState<number>(4);
  const [rate, setRate] = useState<number>(1);
  const [clicks, setClicks] = useState(false);
  const [playing, setPlaying] = useState(false);
  const [message, setMessage] = useState<{ text: string; error: boolean } | null>(null);
  const [savedAt, setSavedAt] = useState<string | null>(ctx.edited ? tr('editor.fileSaved') : null);
  const [userSamples, setUserSamples] = useState<UserSample[]>([]);
  // Last chart written to disk (or, never saved, the one opened: no changes yet).
  const saved = useRef<SpinbackChart>(ctx.chart);
  const dirty = saved.current !== chart;
  const [regen, setRegen] = useState<RegenParams>(() => paramsOf(ctx.chart.generator.params));

  const view = useRef<TimelineView>({
    cursor: Math.max(0, (chart.notes[0]?.time ?? 0) - 1000),
    zoom: ZOOM_RANGE.default,
    snap,
    height: 600,
  });
  view.current.snap = snap;
  const preview = useRef<SpinbackChart | null>(null);
  const drag = useRef<Drag | null>(null);
  const ghost = useRef<Ghost | null>(null);
  const needsDraw = useRef(true);
  const canvas = useRef<HTMLCanvasElement>(null);
  const host = useRef<HTMLDivElement>(null);
  const playback = useRef<EditorPlayback | null>(null);
  const clipboard = useRef<Clipboard | null>(null);
  const voice = useRef<ScratchVoice | null>(null);
  const [voiceReady, setVoiceReady] = useState(false);
  const settingsRef = useRef(settings);
  settingsRef.current = settings;
  useSuspendMenuNav(active);

  const redraw = () => {
    needsDraw.current = true;
  };
  const flash = (text: string, error = false) => {
    setMessage({ text, error });
  };
  useEffect(() => {
    if (ctx.warning) flash(ctx.warning, true);
    // A map just created: its first chart exists from now on.
    else if (ctx.request.start && !ctx.edited) void save(true);
    else if (ctx.created && !ctx.edited) flash(tr('editor.aDraftFromTheAudioSave'));
  }, []);
  useEffect(() => {
    if (!message) return;
    const timer = window.setTimeout(() => setMessage(null), MESSAGE_MS);
    return () => window.clearTimeout(timer);
  }, [message]);

  // The single selected segment (sound panel, anchor on the waveform, live scratch).
  const selectedSegment = useMemo(() => {
    const ids = new Set<string>();
    for (const s of chart.scratchSegments) if (selection.has(s.id)) ids.add(s.id);
    for (const x of chart.scratches) if (selection.has(x.id)) ids.add(x.segmentId);
    return ids.size === 1 ? (chart.scratchSegments.find((s) => ids.has(s.id)) ?? null) : null;
  }, [chart, selection]);
  const selectedSegmentRef = useRef(selectedSegment);
  selectedSegmentRef.current = selectedSegment;

  const warnings = useMemo(() => chartWarnings(chart), [chart]);
  const noteTimes = useMemo(() => [...new Set(chart.notes.map((n) => n.time))], [chart]);

  // --- edits
  const apply = (label: string, r: EditResult) => {
    if (r.error) {
      flash(r.error, true);
      return false;
    }
    history.current.push(
      label,
      ctx.created ? refreshExtras(withTiming(ctx.map, r.chart.timing), r.chart) : r.chart,
    );
    setChart(history.current.current);
    if (r.select) setSelection(new Set(r.select));
    redraw();
    return true;
  };
  const undo = () => {
    const s = history.current.undo();
    if (!s) return flash(tr('editor.nothingToUndo'));
    setChart(history.current.current);
    flash(tr('editor.undone', { label: s.label }));
    redraw();
  };
  const redo = () => {
    const s = history.current.redo();
    if (!s) return flash(tr('editor.nothingToRedo'));
    setChart(history.current.current);
    flash(tr('editor.redone', { label: s.label }));
    redraw();
  };

  const save = async (quiet = false) => {
    const current = history.current.current;
    try {
      const info = createdInfo(ctx.map);
      const timing = current.timing[0];
      if (info && timing && savedTiming.current !== current.timing) {
        const bpm = Math.round((60000 / timing.beatLength) * 1e6) / 1e6;
        await saveCreated({ ...info, bpm, offsetMs: timing.time });
        savedTiming.current = current.timing;
      }
      const path = await writeChart(ctx.request.songId, ctx.request.id, current);
      saved.current = current;
      setSavedAt(
        new Date().toLocaleTimeString(currentLocale(), { hour: '2-digit', minute: '2-digit' }),
      );
      if (!quiet) flash(tr('editor.savedIn', { path }));
      return true;
    } catch (e) {
      flash(tr('editor.savingFailed', { error: String(e) }), true);
      return false;
    }
  };
  const dirtyRef = useRef(dirty);
  dirtyRef.current = dirty;
  useEffect(() => {
    const timer = window.setInterval(() => {
      if (dirtyRef.current) void save(true);
    }, AUTOSAVE_MS);
    return () => window.clearInterval(timer);
  }, []);

  // --- playback
  useEffect(() => {
    playback.current = new EditorPlayback(engine, ctx.buffer);
    return () => {
      playback.current?.destroy();
      playback.current = null;
    };
  }, [ctx.buffer]);
  const togglePlay = async () => {
    const p = playback.current;
    if (!p) return;
    if (p.isPlaying) {
      view.current.cursor = p.pause();
      setPlaying(false);
    } else {
      await p.play(view.current.cursor, rate);
      setPlaying(true);
    }
    redraw();
  };
  const stopPlayback = () => {
    const p = playback.current;
    if (p?.isPlaying) {
      view.current.cursor = p.pause();
      setPlaying(false);
    }
  };
  useEffect(() => {
    if (!active) stopPlayback();
  }, [active]);
  useEffect(() => {
    // A new speed restarts playback from where it is.
    const p = playback.current;
    if (p?.isPlaying) void p.play(p.position(), rate);
  }, [rate]);

  const seek = (ms: number) => {
    view.current.cursor = Math.max(0, Math.min(durationMs, ms));
    const p = playback.current;
    if (p?.isPlaying) void p.play(view.current.cursor, rate);
    redraw();
  };
  const snapT = (t: number, free = false) => (free ? Math.round(t) : grid.snap(t, snap));
  const stepMs = () => grid.sectionAt(view.current.cursor).beatLength / snap;
  const measureMs = () => {
    const s = grid.sectionAt(view.current.cursor);
    return s.beatLength * s.meter;
  };

  // --- live scratch on the turntable (paused, one segment selected)
  useEffect(() => {
    if (!active) return;
    let cancelled = false;
    void ScratchVoice.create(engine)
      .then((v) => {
        if (cancelled) v.destroy();
        else {
          voice.current = v;
          v.setVolume(settingsRef.current.scratchVolume);
          setVoiceReady(true);
        }
      })
      .catch((e) => console.warn('live scratch unavailable:', e));
    void loadUserSamples(engine).then((u) => !cancelled && setUserSamples(u));
    const controller = getController();
    const cal = normalizeCalibration(controller.state.profile?.calibration);
    const off = controller.subscribe((m) => {
      if (m.type !== 'platter') return;
      const v = cal.platterInvert ? -m.value : m.value;
      voice.current?.setRate(
        Math.abs(v) <= cal.platterDeadzone ? 0 : v * settingsRef.current.scratchGain,
      );
    });
    return () => {
      cancelled = true;
      off();
      voice.current?.destroy();
      voice.current = null;
      setVoiceReady(false);
    };
  }, [active]);
  useEffect(() => {
    const v = voice.current;
    if (!v) return;
    if (!selectedSegment || playing) {
      v.select(null);
      return;
    }
    const index = chart.scratchSegments.indexOf(selectedSegment);
    v.load('edit', fragmentFor(selectedSegment.sample, index, ctx.buffer, userSamples));
    v.select(null);
    v.select('edit');
  }, [selectedSegment, playing, userSamples, voiceReady]);

  // --- drawing
  const drawState = (): DrawState => ({
    chart: preview.current ?? history.current.current,
    selection,
    grid,
    kiai,
    waveform,
    view: view.current,
    durationMs,
    anchorSegment: (() => {
      const seg = selectedSegmentRef.current;
      if (!seg) return null;
      const c = preview.current ?? history.current.current;
      return c.scratchSegments.find((s) => s.id === seg.id) ?? null;
    })(),
    box: drag.current?.kind === 'box' ? drag.current : null,
    ghost: ghost.current,
  });
  const drawStateRef = useRef(drawState);
  drawStateRef.current = drawState;
  useEffect(redraw, [chart, selection, snap, selectedSegment]);

  useEffect(() => {
    if (!active) return;
    const c = canvas.current;
    const h = host.current;
    if (!c || !h) return;
    const resize = () => {
      const dpr = window.devicePixelRatio || 1;
      const height = h.clientHeight;
      c.width = Math.round(TIMELINE_WIDTH * dpr);
      c.height = Math.round(height * dpr);
      c.style.width = `${TIMELINE_WIDTH}px`;
      c.style.height = `${height}px`;
      view.current.height = height;
      redraw();
    };
    resize();
    const ro = new ResizeObserver(resize);
    ro.observe(h);
    let raf = 0;
    const frame = () => {
      raf = requestAnimationFrame(frame);
      const p = playback.current;
      if (p?.isPlaying) {
        view.current.cursor = p.position();
        if (clicksRef.current) p.scheduleClicks(noteTimesRef.current);
        if (view.current.cursor >= durationMs) {
          view.current.cursor = p.pause();
          setPlaying(false);
        }
        needsDraw.current = true;
      }
      if (!needsDraw.current) return;
      needsDraw.current = false;
      const g = c.getContext('2d');
      if (!g) return;
      const dpr = window.devicePixelRatio || 1;
      g.setTransform(dpr, 0, 0, dpr, 0, 0);
      drawTimeline(g, drawStateRef.current(), TIMELINE_WIDTH);
    };
    raf = requestAnimationFrame(frame);
    return () => {
      cancelAnimationFrame(raf);
      ro.disconnect();
    };
  }, [active]);
  const clicksRef = useRef(clicks);
  clicksRef.current = clicks;
  const noteTimesRef = useRef(noteTimes);
  noteTimesRef.current = noteTimes;

  // --- pointer
  const point = (e: PointerEvent) => {
    const r = canvas.current!.getBoundingClientRect();
    return { x: e.clientX - r.left, y: e.clientY - r.top };
  };
  const boxFilter = (x0: number, x1: number) => {
    const lo = Math.min(x0, x1);
    const hi = Math.max(x0, x1);
    const cols = COLUMNS.filter((c) => c.x + c.w >= lo && c.x <= hi);
    return {
      lanes: cols.filter((c) => c.kind === 'lane').map((c) => c.lane!),
      segments: cols.some((c) => c.kind === 'scratch'),
      fader: cols.some((c) => c.kind === 'fader'),
    };
  };

  const onPointerDown = (e: PointerEvent) => {
    if (!canvas.current) return;
    canvas.current.setPointerCapture(e.pointerId);
    const { x, y } = point(e);
    const s = drawState();
    const hit = hitTest(s, x, y);
    const base = history.current.current;
    if (e.button === 2) {
      if (hit.kind === 'empty' || hit.kind === 'anchor') return;
      const sel = selection.has(hit.id) ? selection : new Set([hit.id]);
      apply(tr('editor.delete'), deleteItems(base, sel));
      return;
    }
    if (e.button !== 0) return;
    if (hit.kind === 'anchor') {
      const seg = base.scratchSegments.find((g) => g.id === hit.id);
      if (seg?.sample.source === 'song')
        drag.current = {
          kind: 'anchor',
          base,
          segId: seg.id,
          anchor0: seg.sample.anchorMs,
          downT: tOf(view.current, y),
        };
      return;
    }
    if (hit.kind === 'note' && hit.part === 'tail') {
      setSelection(new Set([hit.id]));
      drag.current = { kind: 'resize', base, id: hit.id };
      return;
    }
    if (hit.kind !== 'empty') {
      let sel = selection;
      if (e.shiftKey || e.ctrlKey) {
        sel = new Set(selection);
        if (sel.has(hit.id)) sel.delete(hit.id);
        else sel.add(hit.id);
        setSelection(sel);
        return;
      }
      if (!sel.has(hit.id)) {
        sel = new Set([hit.id]);
        setSelection(sel);
      }
      drag.current = {
        kind: 'move',
        base,
        itemTime: hit.time,
        downT: tOf(view.current, y),
        downLane: hit.kind === 'note' ? hit.lane : null,
        label: tr('editor.move'),
      };
      return;
    }
    const col: Column | null = hit.column;
    if (!col || col.kind === 'ruler' || col.kind === 'wave' || col.kind === 'kiai') {
      drag.current = { kind: 'scrub' };
      seek(hit.time);
      return;
    }
    const t = snapT(hit.time, e.altKey);
    if (tool === 'draw' && col.kind === 'lane') {
      const lane = col.lane!;
      if (lane !== 1 && segmentAt(base, t, lane)) {
        apply(tr('editor.addStroke'), addStroke(base, t, lane));
        return;
      }
      drag.current = { kind: 'create', base, time: t, lane, end: t };
      ghost.current = { kind: 'note', time: t, lane };
      redraw();
      return;
    }
    if (tool === 'draw' && col.kind === 'fader') {
      apply(
        e.shiftKey ? tr('editor.addSpike') : tr('editor.addMove'),
        addFader(base, t, e.shiftKey ? 'spike' : 'move', col.pos!, grid),
      );
      return;
    }
    drag.current = {
      kind: 'box',
      t0: hit.time,
      x0: x,
      t1: hit.time,
      x1: x,
      base: e.shiftKey ? new Set(selection) : new Set(),
    };
    if (!e.shiftKey) setSelection(new Set());
  };

  const onPointerMove = (e: PointerEvent) => {
    if (!canvas.current) return;
    const { x, y } = point(e);
    const t = tOf(view.current, y);
    const d = drag.current;
    if (!d) {
      // Hover ghost of what a click would add.
      const prev = ghost.current;
      ghost.current = null;
      if (tool === 'draw') {
        const s = drawState();
        const hit = hitTest(s, x, y);
        if (hit.kind === 'empty' && hit.column?.kind === 'lane')
          ghost.current = { kind: 'note', time: snapT(t, e.altKey), lane: hit.column.lane! };
        else if (hit.kind === 'empty' && hit.column?.kind === 'fader')
          ghost.current = {
            kind: 'fader',
            time: snapT(t, e.altKey),
            pos: hit.column.pos!,
            spike: e.shiftKey,
          };
      }
      if (prev || ghost.current) redraw();
      return;
    }
    switch (d.kind) {
      case 'scrub':
        seek(t);
        return;
      case 'box':
        d.t1 = t;
        d.x1 = x;
        redraw();
        return;
      case 'create': {
        d.end = snapT(t, e.altKey);
        ghost.current = {
          kind: 'note',
          time: d.time,
          lane: d.lane,
          ...(d.end > d.time ? { endTime: d.end } : {}),
        };
        redraw();
        return;
      }
      case 'resize': {
        const r = setHoldEnd(d.base, d.id, snapT(t, e.altKey));
        if (!r.error) preview.current = r.chart;
        redraw();
        return;
      }
      case 'anchor': {
        const seg = d.base.scratchSegments.find((g) => g.id === d.segId);
        if (seg?.sample.source !== 'song') return;
        const anchorMs = Math.max(0, Math.round(d.anchor0 + (t - d.downT)));
        preview.current = setSegmentSample(d.base, d.segId, { ...seg.sample, anchorMs }).chart;
        redraw();
        return;
      }
      case 'move': {
        const target = snapT(d.itemTime + (t - d.downT), e.altKey);
        const dt = target - d.itemTime;
        const col = COLUMNS.find((c) => c.kind === 'lane' && x >= c.x && x < c.x + c.w);
        const dLane = d.downLane !== null && col ? col.lane! - d.downLane : 0;
        const r = moveItems(d.base, selection, dt, dLane);
        if (!r.error) preview.current = r.chart;
        redraw();
        return;
      }
    }
  };

  const onPointerUp = () => {
    const d = drag.current;
    drag.current = null;
    if (!d) return;
    const p = preview.current;
    preview.current = null;
    switch (d.kind) {
      case 'box': {
        const ids = itemsInRange(history.current.current, d.t0, d.t1, boxFilter(d.x0, d.x1));
        setSelection(new Set([...d.base, ...ids]));
        break;
      }
      case 'create':
        ghost.current = null;
        apply(
          d.end > d.time ? tr('editor.addHold') : tr('editor.addNote'),
          addNote(d.base, {
            time: d.time,
            lane: d.lane,
            ...(d.end > d.time ? { endTime: d.end } : {}),
          }),
        );
        break;
      case 'resize':
        if (p) apply(tr('editor.holdLength'), { chart: p, select: [d.id] });
        break;
      case 'anchor':
        if (p) apply(tr('editor.soundAnchor'), { chart: p });
        break;
      case 'move':
        if (p) apply(d.label, { chart: p, select: [...selection] });
        break;
      case 'scrub':
        break;
    }
    redraw();
  };

  const onWheel = (e: WheelEvent) => {
    e.preventDefault();
    if (e.ctrlKey) {
      const f = e.deltaY < 0 ? 1.15 : 1 / 1.15;
      view.current.zoom = Math.min(ZOOM_RANGE.max, Math.max(ZOOM_RANGE.min, view.current.zoom * f));
      redraw();
      return;
    }
    const dir = e.deltaY < 0 ? 1 : -1;
    const amount = e.shiftKey ? measureMs() : stepMs();
    seek(snapT(view.current.cursor + dir * amount));
  };

  // --- actions
  const sel = () => selection;
  const actions = {
    delete: () => apply(tr('editor.delete'), deleteItems(history.current.current, sel())),
    mirror: () => apply(tr('editor.mirror'), mirrorItems(history.current.current, sel())),
    toScratch: () =>
      apply(tr('editor.notesScratch'), notesToScratch(history.current.current, sel(), grid)),
    toNotes: () => apply(tr('editor.scratchNotes'), scratchToNotes(history.current.current, sel())),
    strokeDir: () =>
      apply(tr('editor.strokeDirection2'), cycleStrokeDir(history.current.current, sel())),
    unlock: () => apply(tr('editor.unlock'), unlockItems(history.current.current, sel())),
    copy: () => {
      clipboard.current = copyItems(history.current.current, sel());
      flash(
        clipboard.current ? tr('editor.copiedNotesAndCrossfader') : tr('editor.nothingToCopy'),
        !clipboard.current,
      );
    },
    cut: () => {
      clipboard.current = copyItems(history.current.current, sel());
      if (clipboard.current) apply(tr('editor.cut'), deleteItems(history.current.current, sel()));
    },
    paste: () => {
      if (!clipboard.current) return flash(tr('editor.clipboardEmpty'), true);
      apply(
        tr('editor.paste'),
        pasteItems(history.current.current, clipboard.current, snapT(view.current.cursor)),
      );
    },
    selectAll: () => setSelection(new Set(allIds(history.current.current))),
    setSample: (segId: string, sample: SpinbackChart['scratchSegments'][number]['sample']) =>
      apply(
        tr('editor.soundOfTheSegment'),
        setSegmentSample(history.current.current, segId, sample),
      ),
    regenerate: () => {
      const current = history.current.current;
      const { chart: next, report } = regenerateChart({
        map: ctx.created
          ? draftMap(map, ctx.analysis, current.meta.profile, ctx.request.id)
          : ctx.map,
        chart: current,
        osuMd5: ctx.request.id,
        profile: current.meta.profile,
        overrides: regenOverrides(regen),
        analysis: ctx.analysis,
      });
      if (apply(tr('editor.regenerateAroundTheLocks'), { chart: next, select: [] }))
        flash(
          tr('editor.regeneratedNotesSegmentsAnd', {
            lockedNotes: report.lockedNotes,
            lockedSegments: report.lockedSegments,
            lockedFader: report.lockedFader,
            movedNotes: report.movedNotes,
            droppedNotes: report.droppedNotes,
          }),
        );
    },
    retime: (timing: { bpm: number; offsetMs: number }) => {
      const next = retimeChart(history.current.current, timing);
      if (next !== history.current.current) apply(tr('editor.tempo'), { chart: next });
    },
    test: () => {
      stopPlayback();
      onTest({
        ...ctx,
        map,
        chart: history.current.current,
        edited: true,
        startMs: Math.max(0, view.current.cursor),
      });
    },
    exit: async () => {
      stopPlayback();
      if (dirtyRef.current && !(await save(true))) return;
      onExit();
    },
  };

  // --- keyboard
  useEffect(() => {
    if (!active) return;
    const onKey = (e: KeyboardEvent) => {
      if (isTyping(e)) return;
      // A toolbar button keeps the focus after a click: Space must not press it again.
      const target = e.target as HTMLElement | null;
      if (target?.tagName === 'BUTTON') target.blur();
      const ctrl = e.ctrlKey || e.metaKey;
      const k = e.key.toLowerCase();
      let handled = true;
      if (ctrl && k === 'z' && !e.shiftKey) undo();
      else if (ctrl && (k === 'y' || (k === 'z' && e.shiftKey))) redo();
      else if (ctrl && k === 's') void save();
      else if (ctrl && k === 'c') actions.copy();
      else if (ctrl && k === 'x') actions.cut();
      else if (ctrl && k === 'v') actions.paste();
      else if (ctrl && k === 'a') actions.selectAll();
      else if (ctrl) handled = false;
      else if (e.code === 'Space') void togglePlay();
      else if (k === '1') setTool('select');
      else if (k === '2') setTool('draw');
      else if (k === 'delete' || k === 'backspace') actions.delete();
      else if (k === 'm') actions.mirror();
      else if (k === 'x') actions.toScratch();
      else if (k === 'n') actions.toNotes();
      else if (k === 'd') actions.strokeDir();
      else if (k === 't') actions.test();
      else if (k === 'escape') setSelection(new Set());
      else if (k === 'arrowup') seek(snapT(view.current.cursor + stepMs()));
      else if (k === 'arrowdown') seek(snapT(view.current.cursor - stepMs()));
      else if (k === 'pageup') seek(view.current.cursor + measureMs());
      else if (k === 'pagedown') seek(view.current.cursor - measureMs());
      else if (k === 'home') seek(0);
      else if (k === 'end') seek(durationMs);
      else if (k === 'arrowleft' || k === 'arrowright')
        apply(
          tr('editor.move'),
          moveItems(history.current.current, selection, 0, k === 'arrowleft' ? -1 : 1),
        );
      else if (k === '+' || k === '=') {
        view.current.zoom = Math.min(ZOOM_RANGE.max, view.current.zoom * 1.2);
        redraw();
      } else if (k === '-') {
        view.current.zoom = Math.max(ZOOM_RANGE.min, view.current.zoom / 1.2);
        redraw();
      } else handled = false;
      if (handled) e.preventDefault();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  });

  // The turntable: enough to look, listen, try and go back. Writing is for mouse and keyboard.
  const onButton = useRef<(b: ButtonId) => void>(() => {});
  onButton.current = (b) => {
    if (b === 'up' || b === 'down')
      seek(snapT(view.current.cursor + (b === 'up' ? 1 : -1) * stepMs()));
    else if (b === 'left' || b === 'right')
      seek(view.current.cursor + (b === 'right' ? 1 : -1) * measureMs());
    else if (b === 'green' || b === 'euphoria') void togglePlay();
    else if (b === 'start') actions.test();
    else if (b === 'red') void actions.exit();
  };
  useEffect(() => {
    if (!active) return;
    return getController().subscribe((m) => {
      if (m.type === 'buttonDown' && document.hasFocus()) onButton.current(m.button);
    });
  }, [active]);

  const meta = chart.meta;
  return (
    <div class="editor-screen" hidden={!active}>
      <header class="editor-toolbar">
        <button onClick={() => void actions.exit()} title={tr('editor.saveIfNeededAndGoBack')}>
          {tr('editor.library')}
        </button>
        <div class="editor-title">
          <b>
            {meta.artist} — {meta.title}
          </b>{' '}
          {!ctx.created && <span class="muted">[{ctx.map.metadata.version}]</span>}
          <span class="badge">{meta.profile}</span>
        </div>
        <div class="seg" title={tr('editor.toolKeys')}>
          <button class={tool === 'select' ? 'active' : ''} onClick={() => setTool('select')}>
            {rich('editor.select1')}
          </button>
          <button class={tool === 'draw' ? 'active' : ''} onClick={() => setTool('draw')}>
            {rich('editor.draw2')}
          </button>
        </div>
        <label class="inline" title={tr('editor.snapGrid')}>
          {tr('editor.grid')}
          <select value={snap} onChange={(e) => setSnap(Number(e.currentTarget.value))}>
            {SNAPS.map((s) => (
              <option key={s} value={s}>
                1/{s}
              </option>
            ))}
          </select>
        </label>
        <button class="primary" onClick={() => void togglePlay()} title={tr('editor.space')}>
          {playing ? tr('editor.pauseButton') : tr('editor.play')}
        </button>
        <div class="seg" title={tr('editor.playbackSpeed')}>
          {RATES.map((r) => (
            <button key={r} class={rate === r ? 'active' : ''} onClick={() => setRate(r)}>
              {r * 100}%
            </button>
          ))}
        </div>
        <label class="check inline" title={tr('editor.aClickOnEveryNoteDuring')}>
          <input
            type="checkbox"
            checked={clicks}
            onChange={(e) => setClicks(e.currentTarget.checked)}
          />
          {tr('editor.click')}
        </label>
        <button onClick={undo} disabled={!history.current.undoLabel} title="Ctrl+Z">
          ↶
        </button>
        <button onClick={redo} disabled={!history.current.redoLabel} title="Ctrl+Y">
          ↷
        </button>
        <button onClick={() => void save()} title={tr('editor.ctrlSSavedAutomaticallyEvery30')}>
          {tr('editor.save')}
        </button>
        <button onClick={actions.test} title={tr('editor.tPlayFromTheCursor')}>
          {tr('editor.testFromHere')}
        </button>
        <span class="muted small editor-save">
          {dirty
            ? tr('editor.unsavedChanges')
            : savedAt
              ? tr('editor.saved', { savedAt })
              : tr('editor.noChanges')}
        </span>
      </header>
      <NavHints
        hints={{
          cross: tr('editor.navCursor'),
          green: tr('editor.navListen'),
          start: tr('editor.navTest'),
          red: tr('editor.navExit'),
        }}
      />
      <div class="editor-body">
        <div class="editor-canvas-host" ref={host}>
          <canvas
            ref={canvas}
            onPointerDown={onPointerDown}
            onPointerMove={onPointerMove}
            onPointerUp={onPointerUp}
            onPointerLeave={() => {
              if (!drag.current && ghost.current) {
                ghost.current = null;
                redraw();
              }
            }}
            onWheel={onWheel}
            onContextMenu={(e) => e.preventDefault()}
          />
          {message && (
            <div class={`editor-message ${message.error ? 'error' : ''}`}>{message.text}</div>
          )}
        </div>
        <EditorPanel
          chart={chart}
          selection={selection}
          segment={selectedSegment}
          buffer={ctx.buffer}
          userSamples={userSamples}
          warnings={warnings}
          regen={regen}
          onRegen={setRegen}
          usedAnalysis={!!ctx.analysis}
          created={ctx.created}
          liveScratch={!!selectedSegment && !playing}
          actions={actions}
        />
      </div>
    </div>
  );
}

function paramsOf(p: ConverterParams): RegenParams {
  return { scratchCoverage: p.scratchCoverage, faderDensity: p.faderDensity, maxNps: p.maxNps };
}

function regenOverrides(r: RegenParams): Partial<ConverterParams> {
  return { scratchCoverage: r.scratchCoverage, faderDensity: r.faderDensity, maxNps: r.maxNps };
}

export type EditorActions = {
  delete: () => void;
  mirror: () => void;
  toScratch: () => void;
  toNotes: () => void;
  strokeDir: () => void;
  unlock: () => void;
  copy: () => void;
  cut: () => void;
  paste: () => void;
  selectAll: () => void;
  setSample: (segId: string, sample: SpinbackChart['scratchSegments'][number]['sample']) => void;
  regenerate: () => void;
  retime: (timing: { bpm: number; offsetMs: number }) => void;
  test: () => void;
  exit: () => Promise<void>;
};
