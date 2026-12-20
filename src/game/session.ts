/**
 * One play of a chart: audio + clock + input + judges + score + highway, plus the scratch
 * voice (platter-driven scrubber), the ducking of the song during scratch segments, the
 * crossfader (judged zones, muffled song in the wrong zone; scratch cut only in charts
 * without fader events). Created by the game screen, destroyed on exit or restart.
 * In demo mode (tutorial) the chart plays itself: every note, stroke and fader move is
 * performed on time and the player's buttons only pause.
 */
import { tr } from '../core/i18n';
import { SongClock } from '../audio/clock';
import { getAudioEngine } from '../audio/engine';
import { builtinFragment, fragmentFor, loadUserSamples, ScratchVoice } from '../audio/scratch';
import type {
  ChartNote,
  ChartScratch,
  EffectZone,
  FaderEvent,
  FaderPos,
  ScratchSegment,
  TimingEntry,
} from '../core/chart/types';
import { ScratchSegmentBonus } from '../core/game/bonus';
import { EffectJudge, knobDelta } from '../core/game/effects';
import { EuphoriaMeter } from '../core/game/euphoria';
import { normalizeCalibration } from '../core/controller/calibration';
import type { Profile } from '../core/convert/params';
import { FaderJudge, faderZone } from '../core/game/fader';
import { comboMilestone } from '../core/game/highwayMath';
import { Judge, TIMING_WINDOWS, type JudgeEvent, type JudgeWindows } from '../core/game/judge';
import { ScratchJudge } from '../core/game/scratchJudge';
import { Score } from '../core/game/score';
import type { GameSettings } from '../core/game/settings';
import { SCROLL_SPEED_RANGE, scratchNeedsButton } from '../core/game/settings';
import { StrokeDetector, type Stroke } from '../core/game/strokes';
import { getController } from '../input/controller';
import type { HidMessage } from '../input/hidBridge';
import { laneOf, mergeInputs, type InputEvent, type InputSource } from '../input/inputSource';
import { KeyboardInput } from '../input/keyboard';
import { SongVideo, type VideoSource } from './songVideo';
import { TurntableInput } from '../input/turntable';
import type { GameLook } from '../core/progress/cosmetics';
import { Highway, type HighwaySegment } from './highway';
import { GameHud, type HudInfo } from './hud';

/** Silence before the first note, at least. */
const MIN_LEAD_IN_MS = 2500;
/** Results appear this long after the last note. */
const OUTRO_MS = 1500;
const START_DELAY_S = 0.15;
/** The scratch sound is live this long around a segment. */
const SEGMENT_SOUND_MARGIN_MS = 300;
/** Crossfader zones (spec §9.3): L below 0.25, with 0.05 hysteresis. */
const FADER_L = 0.25;
const FADER_HYST = 0.05;
/** Keyboard scratch (↑/↓): a short push of the record. */
const KEY_SCRATCH_RATE = 1.6;
const KEY_SCRATCH_MS = 110;

export interface SessionChart {
  buffer: AudioBuffer;
  notes: readonly ChartNote[];
  scratches: readonly ChartScratch[];
  scratchSegments: readonly ScratchSegment[];
  fader: readonly FaderEvent[];
  euphoria: readonly { start: number; end: number }[];
  effects: readonly EffectZone[];
  /** Red lines (euphoria lasts 8 beats of the tempo where it starts). */
  timing: readonly TimingEntry[];
  profile: Profile;
  /** Editor test: play from here (earlier elements are left out). */
  startMs?: number;
  /** Song card and HUD title. */
  info?: HudInfo;
  /** The video of the map, shown in the venue. */
  video?: VideoSource;
  /** Plays itself (tutorial demonstrations). */
  demo?: boolean;
}

/** Editor test: the song starts this long before the cursor. */
const TEST_LEAD_IN_MS = 2000;

/** The part of a chart from `startMs` on (editor test). */
export function chartFrom(chart: SessionChart, startMs: number): SessionChart {
  return {
    ...chart,
    startMs,
    notes: chart.notes.filter((n) => n.time >= startMs),
    scratches: chart.scratches.filter((s) => s.time >= startMs),
    scratchSegments: chart.scratchSegments.filter((s) => s.end > startMs),
    fader: chart.fader.filter((f) => f.time >= startMs),
    euphoria: chart.euphoria.filter((p) => p.start >= startMs),
    effects: chart.effects.filter((z) => z.start >= startMs),
  };
}

/** Knob turned by the keyboard (Q/E held), in readings per second. */
const KEY_KNOB_SPEED = 1.2;
const DEFAULT_BEAT_MS = 500;

function beatLengthAt(timing: readonly TimingEntry[], t: number): number {
  let beat = timing[0]?.beatLength ?? DEFAULT_BEAT_MS;
  for (const e of timing) if (e.time <= t + 1) beat = e.beatLength;
  return beat >= 100 && beat <= 4000 ? beat : DEFAULT_BEAT_MS;
}

export interface GameResult {
  score: Score;
  totalNotes: number;
  totalHolds: number;
  totalScratches: number;
  totalFader: number;
  euphoriaPhrases: number;
  euphoriaCharged: number;
  euphoriaUses: number;
  effectZones: number;
  /** Strokes near a scratch that did not count, by reason. */
  scratchRejects: { direction: number; button: number };
  /** Scratch segments, and those played without a miss ("Scratch perfetto"). */
  scratchSegments: number;
  perfectSegments: number;
  durationMs: number;
  windows: JudgeWindows;
}

export interface SessionCallbacks {
  onPauseChange: (paused: boolean) => void;
  onFinish: (result: GameResult) => void;
  onSpeedChange: (speed: number) => void;
  /** Volume changed while playing (F1/F2 or the mouse wheel). */
  onVolumeChange: (volume: number) => void;
  /** Every judge event, with the combo after it (tutorial goals). */
  onEvent?: (e: JudgeEvent, combo: number) => void;
  /** Euphoria was switched on. */
  onEuphoria?: () => void;
}

export class GameSession {
  private readonly engine = getAudioEngine();
  private readonly controller = getController();
  private readonly judge: Judge;
  private readonly scratchJudge: ScratchJudge;
  private readonly faderJudge: FaderJudge;
  private readonly euphoria: EuphoriaMeter;
  private readonly segmentBonus: ScratchSegmentBonus;
  private readonly hud: GameHud;
  private euphoriaWasReady = false;
  private readonly effects: EffectJudge;
  private knobValue: number | null = null;
  private readonly knobKeys = { left: false, right: false };
  private lastTick = -1;
  private readonly score = new Score();
  private readonly input: InputSource;
  private readonly strokes: StrokeDetector;
  private readonly deadzone: number;
  private readonly invert: boolean;
  private readonly lefty: boolean;
  private readonly pressed = [false, false, false];
  private readonly segments: HighwaySegment[];
  private clock!: SongClock;
  private voice: ScratchVoice | null = null;
  private faderLeft = false;
  /** Crossfader: controller value (mirrored for lefty), keyboard keys held, current zone. */
  private faderValue: number | null = null;
  private readonly faderKeys = { left: false, right: false };
  private zone: FaderPos | null = null;
  private offController: (() => void) | null = null;
  private keyScratchTimer = 0;
  /** Free scratches: the platter is moving, or a scratch key is held. */
  private platterMoving = false;
  private readonly scratchKeys = { up: false, down: false };
  private lastSegment = -1;
  /** Demo mode: next note and stroke to play, pending key releases. */
  private demoNote = 0;
  private demoScratch = 0;
  private demoReleases: { lane: number; t: number; hold: boolean }[] = [];
  private paused = false;
  private finished = false;
  private destroyed = false;
  private readonly lastTime: number;
  private readonly firstTime: number;
  private readonly chart: SessionChart;

  private constructor(
    private readonly highway: Highway,
    host: HTMLElement,
    chart: SessionChart,
    private settings: GameSettings,
    private readonly cb: SessionCallbacks,
    private video: SongVideo | null,
    look?: GameLook,
  ) {
    this.chart = chart.startMs !== undefined ? chartFrom(chart, chart.startMs) : chart;
    chart = this.chart;
    const windows = TIMING_WINDOWS[settings.timing];
    this.judge = new Judge(chart.notes, windows);
    this.scratchJudge = new ScratchJudge(
      chart.scratches,
      windows,
      scratchNeedsButton(settings, chart.profile),
    );
    this.faderJudge = new FaderJudge(chart.fader, windows);
    this.euphoria = new EuphoriaMeter(settings.euphoria ? chart.euphoria : []);
    this.segmentBonus = new ScratchSegmentBonus(chart.scratches.map((s) => s.segmentId));
    this.hud = new GameHud(
      host,
      settings.hud,
      chart.info ?? { title: '', artist: '', version: '', tags: [] },
      look?.hudSkin,
    );
    this.effects = new EffectJudge(settings.effects ? chart.effects : []);
    this.input = mergeInputs([new KeyboardInput(settings.keys), new TurntableInput()]);
    const cal = normalizeCalibration(this.controller.state.profile?.calibration);
    this.deadzone = cal.platterDeadzone;
    this.invert = cal.platterInvert;
    this.lefty = cal.lefty;
    this.strokes = new StrokeDetector({
      deadzone: cal.platterDeadzone,
      threshold: cal.scratchThreshold,
      invert: cal.platterInvert,
    });
    const laneOfSegment = new Map(chart.scratches.map((s) => [s.segmentId, s.lane]));
    this.segments = chart.scratchSegments.map((s) => ({
      start: s.start,
      end: s.end,
      lane: laneOfSegment.get(s.id) ?? 0,
    }));
    let first = Infinity;
    let last = 0;
    for (const n of chart.notes) {
      first = Math.min(first, n.time);
      last = Math.max(last, n.endTime ?? n.time);
    }
    for (const s of chart.scratches) {
      first = Math.min(first, s.time);
      last = Math.max(last, s.time);
    }
    for (const f of chart.fader) last = Math.max(last, f.returnTime ?? f.time);
    this.firstTime = Number.isFinite(first) ? first : 0;
    this.lastTime = last;
  }

  static async start(
    host: HTMLElement,
    chart: SessionChart,
    settings: GameSettings,
    cb: SessionCallbacks,
    look?: GameLook,
  ): Promise<GameSession> {
    // The video needs the venue behind the track (graphic effects on).
    const { video: wanted, effects } = settings.hud;
    const video =
      chart.video && wanted && effects !== 'off' ? await SongVideo.open(chart.video) : null;
    const highway = await Highway.create(host, {
      hud: settings.hud,
      music: getAudioEngine(),
      video,
      ...(look ? { look } : {}),
    });
    const s = new GameSession(highway, host, chart, settings, cb, video, look);
    await s.begin();
    return s;
  }

  private async begin() {
    const engine = this.engine;
    await engine.resume();
    engine.setVolume(this.settings.volume);
    this.highway.speed = this.settings.scrollSpeed;
    this.highway.setNotes(this.chart.notes);
    this.highway.setScratches(
      this.chart.scratches,
      this.segments,
      (i) => this.scratchJudge.state[i]!,
    );
    this.highway.setFader(this.chart.fader);
    this.highway.setTiming(this.chart.timing);
    this.highway.setEuphoriaLive((t) => this.euphoria.isLive(t));
    this.highway.setExtras(
      this.settings.euphoria ? this.chart.euphoria : [],
      this.settings.effects ? this.chart.effects : [],
    );
    await this.setupVoice();
    if (this.destroyed) return;

    const fromMs =
      this.chart.startMs !== undefined
        ? this.chart.startMs - TEST_LEAD_IN_MS
        : -Math.max(0, MIN_LEAD_IN_MS - this.firstTime);
    const when = engine.ctx.currentTime + START_DELAY_S;
    // Song position 0 is output at `songStart` (context time).
    const songStart = when - fromMs / 1000;
    engine.play(this.chart.buffer, when, fromMs);
    engine.scheduleDucks(
      this.chart.scratchSegments.map((s) => ({
        from: songStart + s.start / 1000,
        to: songStart + s.end / 1000,
      })),
      this.settings.scratchDuckDb,
    );
    this.clock = new SongClock(engine, songStart, this.settings.audioOffsetMs);
    // Demo: the fader is played by the chart, the real one is ignored.
    const fader = this.chart.demo ? null : this.controller.fader;
    this.updateFaderCut(fader);
    this.setFaderValue(fader, performance.now());
    this.input.start(this.onInput);
    this.offController = this.controller.subscribe(this.onController);
    window.addEventListener('blur', this.onBlur);
    window.addEventListener('keydown', this.onKeyExtra);
    window.addEventListener('wheel', this.onWheel);
    this.highway.onTick(this.tick);
  }

  /** Creates the scrubber and sends it one fragment per segment (by source setting). */
  private async setupVoice() {
    const segs = this.chart.scratchSegments;
    if (segs.length === 0 && !this.settings.scratchFree) return;
    try {
      const voice = await ScratchVoice.create(this.engine);
      voice.setVolume(this.settings.scratchVolume);
      const mode = this.settings.scratchSource;
      const needUser =
        mode === 'user' || (mode === 'song' && segs.some((s) => s.sample.source === 'user'));
      const user = needUser ? await loadUserSamples(this.engine) : [];
      segs.forEach((seg, i) =>
        voice.load(`seg${i}`, fragmentFor(seg.sample, i, this.chart.buffer, user, mode)),
      );
      if (segs.length === 0) voice.load('seg0', builtinFragment('ahh', this.engine.ctx.sampleRate));
      if (this.destroyed) voice.destroy();
      else this.voice = voice;
    } catch (e) {
      console.warn('scratch sound unavailable:', e);
    }
  }

  private readonly onInput = (e: InputEvent) => {
    if (this.finished) return;
    if (e.button === 'pause') {
      if (e.down) this.setPaused(!this.paused);
      return;
    }
    if (this.chart.demo) return;
    if (e.button === 'euphoria') {
      if (e.down && !this.paused) {
        const t = this.clock.at(e.time);
        if (this.euphoria.activate(t, beatLengthAt(this.chart.timing, t))) this.onEuphoriaOn(t);
        else if (!this.euphoria.isActive(t) && this.chart.euphoria.length > 0)
          this.hud.hint(tr('play.euphoriaYouNeedAtLeastHalf'));
      }
      return;
    }
    if (e.button === 'knobLeft' || e.button === 'knobRight') {
      this.knobKeys[e.button === 'knobLeft' ? 'left' : 'right'] = e.down;
      return;
    }
    if (e.button === 'faderLeft' || e.button === 'faderRight') {
      this.faderKeys[e.button === 'faderLeft' ? 'left' : 'right'] = e.down;
      this.updateZone(e.time);
      return;
    }
    if (e.button === 'scratchUp' || e.button === 'scratchDown') {
      this.scratchKeys[e.button === 'scratchUp' ? 'up' : 'down'] = e.down;
      if (!e.down || this.paused) return;
      const dir = e.button === 'scratchUp' ? 1 : -1;
      this.onStroke({ t: e.time, dir });
      this.pushRecord(dir);
      return;
    }
    const lane = laneOf(e.button);
    if (lane === null) return;
    this.pressed[lane] = e.down;
    const t = this.clock.at(e.time);
    if (e.down) {
      if (!this.paused) this.handle(this.judge.press(lane, t));
    } else this.handle(this.judge.release(lane, t));
  };

  private onEuphoriaOn(t: number) {
    this.score.euphoriaFactor = this.euphoria.factor(t);
    this.hud.banner('EUPHORIA!', 'euphoria');
    this.highway.celebrate();
    this.cb.onEuphoria?.();
  }

  /** A short push of the record (keyboard scratch, demo): sound and picture. */
  private pushRecord(dir: number) {
    this.voice?.setRate(dir * KEY_SCRATCH_RATE);
    this.highway.setPlatterRate(dir * 0.6);
    window.clearTimeout(this.keyScratchTimer);
    this.keyScratchTimer = window.setTimeout(() => {
      this.voice?.setRate(0);
      this.highway.setPlatterRate(0);
    }, KEY_SCRATCH_MS);
  }

  /** Demo mode: plays what is due, on time (presses use the exact chart times). */
  private autoplay(now: number) {
    const notes = this.chart.notes;
    while (this.demoNote < notes.length && notes[this.demoNote]!.time <= now) {
      const n = notes[this.demoNote++]!;
      this.pressed[n.lane] = true;
      this.handle(this.judge.press(n.lane, n.time));
      const hold = n.endTime !== undefined;
      this.demoReleases.push({ lane: n.lane, t: hold ? n.endTime! : n.time + 90, hold });
    }
    this.demoReleases = this.demoReleases.filter((r) => {
      if (r.t > now) return true;
      this.pressed[r.lane] = false;
      this.handle(this.judge.release(r.lane, r.hold ? r.t : now));
      return false;
    });
    const strokes = this.chart.scratches;
    while (this.demoScratch < strokes.length && strokes[this.demoScratch]!.time <= now) {
      const s = strokes[this.demoScratch++]!;
      const dir = s.dir === 'down' ? -1 : 1;
      const held = [...this.pressed];
      held[s.lane] = true;
      this.handle(this.scratchJudge.stroke(s.time, dir, held));
      this.pushRecord(dir);
    }
    let zone: FaderPos = 'C';
    for (const f of this.chart.fader) {
      if (f.time > now) break;
      zone = f.kind === 'spike' && now >= (f.returnTime ?? f.time) ? (f.returnTo ?? zone) : f.to;
    }
    if (zone !== this.zone) {
      this.zone = zone;
      this.handle(this.faderJudge.setZone(now, zone));
    }
    if (this.euphoria.ready && !this.euphoria.isActive(now)) {
      if (this.euphoria.activate(now, beatLengthAt(this.chart.timing, now))) this.onEuphoriaOn(now);
    }
  }

  /** Platter and crossfader, straight from the controller (not from the render loop). */
  private readonly onController = (m: HidMessage) => {
    if (this.chart.demo) return;
    if (m.type === 'platter') {
      const v = this.invert ? -m.value : m.value;
      // Sound first: the scrubber follows the hand even between notes.
      this.voice?.setRate(Math.abs(v) <= this.deadzone ? 0 : v * this.settings.scratchGain);
      this.highway.setPlatterRate(Math.abs(v) <= this.deadzone ? 0 : v);
      this.platterMoving = Math.abs(v) > this.deadzone;
      if (this.platterMoving && this.clock && !this.paused && !this.finished)
        this.handle(
          this.scratchJudge.spin(this.clock.at(this.controller.toPerf(m.tUs)), this.pressed),
        );
      for (const s of this.strokes.feed(this.controller.toPerf(m.tUs), m.value)) this.onStroke(s);
    } else if (m.type === 'knob') {
      const prev = this.knobValue;
      this.knobValue = m.value;
      if (prev !== null && this.clock && !this.paused && !this.finished)
        this.effects.turn(this.clock.at(this.controller.toPerf(m.tUs)), knobDelta(prev, m.value));
    } else if (m.type === 'fader') {
      this.updateFaderCut(m.value);
      this.setFaderValue(m.value, this.controller.toPerf(m.tUs));
    }
  };

  private setFaderValue(value: number | null, perfTime: number) {
    this.faderValue = value === null ? null : this.lefty ? 1 - value : value;
    this.updateZone(perfTime);
  }

  /** Keyboard keys win over the controller; no controller and no key = centre. */
  private updateZone(perfTime: number) {
    const k = this.faderKeys;
    let zone: FaderPos;
    if (k.left !== k.right) zone = k.left ? 'L' : 'R';
    else if (this.faderValue !== null) zone = faderZone(this.zone, this.faderValue);
    else zone = 'C';
    if (zone === this.zone) return;
    this.zone = zone;
    if (!this.clock || this.paused || this.finished) return;
    this.handle(this.faderJudge.setZone(this.clock.at(perfTime), zone));
  }

  private onStroke(s: Stroke) {
    if (this.paused || this.finished) return;
    this.handle(this.scratchJudge.stroke(this.clock.at(s.t), s.dir, this.pressed));
  }

  private updateFaderCut(value: number | null) {
    // With fader events the fader is part of the chart: it does not cut the scratch.
    if (value === null || !this.settings.faderCutsScratch || this.chart.fader.length > 0) {
      this.voice?.setCut(true);
      return;
    }
    const v = this.lefty ? 1 - value : value;
    if (this.faderLeft ? v > FADER_L + FADER_HYST : v < FADER_L) this.faderLeft = !this.faderLeft;
    this.voice?.setCut(!this.faderLeft);
  }

  /** F1/F2: volume. F3/F4: scroll speed. */
  private readonly onKeyExtra = (e: KeyboardEvent) => {
    if (e.code === 'F1' || e.code === 'F2') {
      e.preventDefault();
      this.stepVolume(e.code === 'F2' ? 1 : -1);
      return;
    }
    if (e.code !== 'F3' && e.code !== 'F4') return;
    e.preventDefault();
    const { min, max, step } = SCROLL_SPEED_RANGE;
    const next = Math.min(
      max,
      Math.max(min, this.highway.speed + (e.code === 'F4' ? step : -step)),
    );
    this.highway.speed = next;
    this.settings = { ...this.settings, scrollSpeed: next };
    this.hud.notice(tr('play.speed', { next }));
    this.cb.onSpeedChange(next);
  };

  private readonly onWheel = (e: WheelEvent) => {
    // In the pause menu the wheel belongs to the page: the sliders are there.
    if (!this.paused && e.deltaY !== 0) this.stepVolume(e.deltaY < 0 ? 1 : -1);
  };

  private stepVolume(dir: 1 | -1) {
    if (this.finished) return;
    // Steps of 5 %.
    const volume = Math.max(0, Math.min(1, (Math.round(this.settings.volume * 20) + dir) / 20));
    this.setVolume(volume);
    this.hud.notice(tr('play.volume', { volume: Math.round(volume * 100) }));
    this.cb.onVolumeChange(volume);
  }

  /** Master volume and scratch volume, heard at once (also from the pause menu). */
  setVolume(volume: number, scratchVolume = this.settings.scratchVolume) {
    this.settings = { ...this.settings, volume, scratchVolume };
    this.engine.setVolume(volume);
    this.voice?.setVolume(scratchVolume);
  }

  /** Shows or hides the video of the map (pause menu). */
  async setVideo(on: boolean) {
    this.settings = { ...this.settings, hud: { ...this.settings.hud, video: on } };
    if (!on) {
      this.highway.setVideo(null);
      this.video?.destroy();
      this.video = null;
      return;
    }
    if (this.video || !this.chart.video || this.settings.hud.effects === 'off') return;
    const video = await SongVideo.open(this.chart.video);
    // Switched off again, opened twice or left meanwhile.
    if (!video || this.destroyed || this.video || !this.settings.hud.video) video?.destroy();
    else {
      this.video = video;
      this.highway.setVideo(video);
    }
  }

  private readonly onBlur = () => {
    if (!this.finished) this.setPaused(true);
  };

  private handle(events: JudgeEvent[]) {
    for (const e of events) {
      const comboBefore = this.score.combo;
      this.score.apply(e);
      this.euphoria.onEvent(e);
      this.cb.onEvent?.(e, this.score.combo);
      switch (e.kind) {
        case 'hit':
          if (e.lane >= 0) this.highway.laneHit(e.lane, e.grade);
          this.hud.judgement(e.grade, e.offset);
          break;
        case 'miss':
          this.hud.judgement('miss');
          this.highway.laneMiss(e.lane);
          this.engine.muffle();
          if (e.scratch) this.voice?.muffle();
          break;
        case 'holdBreak':
          this.hud.judgement('break');
          this.highway.laneMiss(e.lane);
          this.engine.muffle();
          break;
        case 'holdDone':
          this.highway.laneHit(e.lane, 'hold');
          break;
        case 'bonus':
          if (e.source === 'scratch') {
            this.hud.banner(tr('play.perfectScratch', { points: e.points }), 'scratch');
            this.highway.celebrate(0xffffff);
          }
          break;
        case 'scratchReject':
          this.hud.hint(
            e.reason === 'button'
              ? tr('play.holdWhileYouSpin', {
                  button: e.lane === 0 ? tr('play.green') : tr('play.blue'),
                })
              : tr('play.wrongDirection', {
                  direction: e.expected === 'up' ? tr('play.up') : tr('play.down'),
                }),
          );
          break;
      }
      const combo = this.score.combo;
      if (combo === 0 && comboBefore >= 10 && this.settings.hud.feedbackSounds)
        this.engine.comboBreakCue();
      const milestone = comboMilestone(comboBefore, combo);
      if (milestone !== null) this.hud.banner(`${milestone} COMBO!`, 'combo');
      const bonus = this.segmentBonus.onEvent(e);
      if (bonus) this.handle([bonus]);
    }
  }

  /** Which fragment the platter scratches now: the segment's, the last one (free scratch) or none. */
  private selectFragment(now: number) {
    const voice = this.voice;
    if (!voice) return;
    const segs = this.chart.scratchSegments;
    const i = segs.findIndex(
      (s) => now >= s.start - SEGMENT_SOUND_MARGIN_MS && now < s.end + SEGMENT_SOUND_MARGIN_MS,
    );
    if (i >= 0) {
      this.lastSegment = i;
      voice.select(`seg${i}`);
    } else if (this.settings.scratchFree) voice.select(`seg${Math.max(0, this.lastSegment)}`);
    else voice.select(null);
  }

  private readonly tick = () => {
    if (this.destroyed) return;
    const now = this.clock.now();
    for (const s of this.strokes.poll(performance.now())) this.onStroke(s);
    this.selectFragment(now);
    const perfNow = performance.now();
    const dt = this.lastTick < 0 ? 0 : Math.min(100, perfNow - this.lastTick);
    this.lastTick = perfNow;
    if (!this.paused && !this.finished) {
      this.score.euphoriaFactor = this.euphoria.factor(now);
      const k = this.knobKeys;
      if (k.left !== k.right)
        this.effects.turn(now, ((k.right ? 1 : -1) * KEY_KNOB_SPEED * dt) / 1000);
      this.handle(this.effects.update(now));
      if (this.chart.demo) this.autoplay(now);
      for (const phrase of this.euphoria.update(now))
        if (phrase.charged) this.hud.banner(tr('play.euphoriaPhrase'), 'phrase');
      const ready = this.euphoria.ready && this.euphoria.remaining(now) === 0;
      if (ready && !this.euphoriaWasReady)
        this.hud.banner(tr('play.euphoriaReadyPressEuphoria'), 'ready');
      this.euphoriaWasReady = ready;
      this.handle(this.judge.update(now));
      if (this.platterMoving || this.scratchKeys.up || this.scratchKeys.down)
        this.handle(this.scratchJudge.spin(now, this.pressed));
      this.handle(this.scratchJudge.update(now));
      if (this.zone !== null && this.faderJudge.currentZone !== this.zone)
        this.handle(this.faderJudge.setZone(now, this.zone));
      this.handle(this.faderJudge.update(now));
      const audioEnd = this.chart.buffer.duration * 1000 + 1000;
      const allJudged =
        this.judge.finished() && this.scratchJudge.finished() && this.faderJudge.finished();
      if ((allJudged && now > this.lastTime + OUTRO_MS) || now > audioEnd) {
        this.handle(this.judge.update(Infinity));
        this.handle(this.scratchJudge.update(Infinity));
        this.handle(this.faderJudge.update(Infinity));
        this.finish();
      }
    }
    const wrong = !this.paused && !this.finished && this.faderJudge.isWrong(now);
    this.engine.setFaderWrong(wrong);
    this.engine.setKnobFilter(this.paused || this.finished ? 0 : this.effects.filterAmount(now));
    this.video?.sync(now, this.engine.running && !this.paused && !this.destroyed);
    this.highway.setFaderPosition(this.faderValue, this.zone ?? 'C', wrong);
    // Drawn ahead/behind the judged time by the visual offset (calibration).
    const euphoriaRemaining = this.euphoria.remaining(now);
    this.highway.frame(
      now + this.settings.visualOffsetMs,
      (i) => this.judge.state[i]!,
      this.pressed,
      {
        multiplier: this.score.multiplier,
        euphoriaRemaining,
        effect: {
          inZone: this.effects.zoneAt(now) !== null,
          amount: this.effects.filterAmount(now),
        },
      },
    );
    this.hud.setAnchor(this.highway.anchor);
    this.hud.update({
      score: this.score.score,
      combo: this.score.combo,
      multiplier: this.score.multiplier,
      accuracy: this.score.accuracy,
      progress: this.lastTime > 0 ? now / this.lastTime : 0,
      euphoria:
        this.settings.euphoria && this.chart.euphoria.length > 0
          ? { meter: this.euphoria.meter, remaining: euphoriaRemaining }
          : null,
      fps: this.highway.fps,
      speed: this.highway.speed,
    });
  };

  private finish() {
    this.finished = true;
    this.engine.setFaderWrong(false);
    this.engine.setKnobFilter(0);
    this.engine.fadeOut(1.5);
    this.voice?.select(null);
    this.cb.onFinish({
      score: this.score,
      totalNotes: this.chart.notes.length,
      totalHolds: this.chart.notes.filter((n) => n.endTime !== undefined).length,
      totalScratches: this.chart.scratches.length,
      totalFader: this.chart.fader.length,
      euphoriaPhrases: this.settings.euphoria ? this.chart.euphoria.length : 0,
      euphoriaCharged: this.euphoria.phrasesCharged,
      euphoriaUses: this.euphoria.activations,
      scratchRejects: { ...this.scratchJudge.rejects },
      scratchSegments: this.chart.scratchSegments.length,
      perfectSegments: this.segmentBonus.perfectSegments,
      effectZones: this.settings.effects ? this.chart.effects.length : 0,
      durationMs: this.lastTime,
      windows: this.judge.windows,
    });
  }

  setPaused(paused: boolean) {
    if (paused === this.paused || this.finished || this.destroyed) return;
    this.paused = paused;
    if (paused) void this.engine.suspend();
    else void this.engine.resume();
    this.cb.onPauseChange(paused);
  }

  destroy() {
    if (this.destroyed) return;
    this.destroyed = true;
    this.input.stop();
    this.offController?.();
    window.clearTimeout(this.keyScratchTimer);
    window.removeEventListener('blur', this.onBlur);
    window.removeEventListener('keydown', this.onKeyExtra);
    window.removeEventListener('wheel', this.onWheel);
    if (!this.finished) this.engine.stop();
    this.engine.setFaderWrong(false);
    this.engine.clearDucks();
    this.voice?.destroy();
    void this.engine.resume();
    this.highway.destroy();
    this.video?.destroy();
    this.hud.destroy();
  }
}
