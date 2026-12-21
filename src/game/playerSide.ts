/**
 * One player of a game: their chart, input, judges, score, track, HUD and scratch voice. What
 * the players share (the song, its clock, pause, video, volume keys) is in `session.ts`, which
 * makes one of these, or two for a game for two. `side` is the player's channel of the song:
 * their mistakes muffle only that one when the two play together.
 * In demo mode (tutorial) the chart plays itself: every note, stroke and fader move is
 * performed on time and the player's buttons only pause.
 */
import { tr } from '../core/i18n';
import type { SongClock } from '../audio/clock';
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
import { AutoFader, FaderJudge, faderZone } from '../core/game/fader';
import { comboMilestone } from '../core/game/highwayMath';
import { Judge, TIMING_WINDOWS, type JudgeEvent, type JudgeWindows } from '../core/game/judge';
import { ScratchJudge } from '../core/game/scratchJudge';
import { Score } from '../core/game/score';
import type { GameSettings } from '../core/game/settings';
import { scratchNeedsButton } from '../core/game/settings';
import { StrokeDetector, type Stroke } from '../core/game/strokes';
import { getController, type ControllerService } from '../input/controller';
import type { HidMessage } from '../input/hidBridge';
import { laneOf, type InputEvent, type InputSource } from '../input/inputSource';
import type { GameLook } from '../core/progress/cosmetics';
import type { Highway, HighwaySegment } from './highway';
import { GameHud, HudGroup, type HudInfo } from './hud';
import { VrHud } from '../vr/hud/vrHud';
import type { VideoSource } from './songVideo';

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

/** What a player plays with. */
export interface PlayerDevice {
  /** Buttons: keys, turntable or both. */
  input: InputSource;
  /** Platter, crossfader and knob (null = keyboard only). */
  controller: ControllerService | null;
}

export interface PlayerCallbacks {
  /** The pause button of this player's device. */
  onPause: () => void;
  /** Every judge event, with the combo after it (tutorial goals). */
  onEvent?: ((e: JudgeEvent, combo: number) => void) | undefined;
  /** Euphoria was switched on. */
  onEuphoria?: (() => void) | undefined;
}

export interface PlayerOptions {
  highway: Highway;
  hudHost: HTMLElement;
  chart: SessionChart;
  settings: GameSettings;
  look?: GameLook | undefined;
  device: PlayerDevice;
  /** 0 = alone or on the left, 1 = on the right. */
  side: 0 | 1;
  /** Where the scratch sound comes from, −1..1. */
  pan: number;
  cb: PlayerCallbacks;
}

/** State of the game the players follow. */
export interface SharedState {
  readonly paused: boolean;
  readonly finished: boolean;
}

export class PlayerSide {
  private readonly engine = getAudioEngine();
  private readonly controller: ControllerService | null;
  private readonly judge: Judge;
  private readonly scratchJudge: ScratchJudge;
  private readonly faderJudge: FaderJudge;
  private readonly euphoria: EuphoriaMeter;
  private readonly segmentBonus: ScratchSegmentBonus;
  readonly hud: HudGroup;
  private readonly info: HudInfo;
  /** The headset is on, or about to be. */
  private vr: VrHud | null = null;
  readonly highway: Highway;
  private readonly side: 0 | 1;
  private settings: GameSettings;
  private readonly cb: PlayerCallbacks;
  private euphoriaWasReady = false;
  private readonly effects: EffectJudge;
  private knobValue: number | null = null;
  private readonly knobKeys = { left: false, right: false };
  readonly score = new Score();
  private readonly input: InputSource;
  private readonly strokes: StrokeDetector;
  private readonly deadzone: number;
  private readonly invert: boolean;
  private readonly lefty: boolean;
  private readonly pressed = [false, false, false];
  private readonly segments: HighwaySegment[];
  private voice: ScratchVoice | null = null;
  private faderLeft = false;
  /** Crossfader: controller value (mirrored for lefty), keyboard keys held, current zone. */
  private faderValue: number | null = null;
  private readonly faderKeys = { left: false, right: false };
  private zone: FaderPos | null = null;
  /** Plays the fader while euphoria runs, and in demonstrations. */
  private readonly autoFader: AutoFader;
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
  private destroyed = false;
  /** Times of the first and of the last element (ms). */
  readonly firstTime: number;
  readonly lastTime: number;
  private readonly chart: SessionChart;
  private clock: SongClock | null = null;

  constructor(
    private readonly opts: PlayerOptions,
    private readonly shared: SharedState,
  ) {
    const { chart, settings, look } = opts;
    this.highway = opts.highway;
    this.side = opts.side;
    this.settings = settings;
    this.cb = opts.cb;
    this.chart = chart;
    const windows = TIMING_WINDOWS[settings.timing];
    this.judge = new Judge(chart.notes, windows);
    this.scratchJudge = new ScratchJudge(
      chart.scratches,
      windows,
      scratchNeedsButton(settings, chart.profile),
    );
    this.faderJudge = new FaderJudge(chart.fader, windows);
    this.autoFader = new AutoFader(this.faderJudge);
    if (chart.demo) this.autoFader.start();
    this.euphoria = new EuphoriaMeter(settings.euphoria ? chart.euphoria : []);
    this.segmentBonus = new ScratchSegmentBonus(chart.scratches.map((s) => s.segmentId));
    this.info = chart.info ?? { title: '', artist: '', version: '', tags: [] };
    this.hud = new HudGroup(new GameHud(opts.hudHost, settings.hud, this.info, look?.hudSkin));
    this.effects = new EffectJudge(settings.effects ? chart.effects : []);
    this.input = opts.device.input;
    this.controller = opts.device.controller;
    // Turntables of the same model share the calibration of the app's one.
    const cal = normalizeCalibration(getController().state.profile?.calibration);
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

  /** The track gets its notes, and the scratch its sounds. */
  async prepare() {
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
  }

  /** The song is playing: `songStart` = context time of its position 0. */
  start(clock: SongClock, songStart: number) {
    this.clock = clock;
    this.engine.scheduleDucks(
      this.chart.scratchSegments.map((s) => ({
        from: songStart + s.start / 1000,
        to: songStart + s.end / 1000,
      })),
      this.settings.scratchDuckDb,
      this.side,
    );
    // Demo: the fader is played by the chart, the real one is ignored.
    const fader = this.chart.demo ? null : (this.controller?.fader ?? null);
    this.updateFaderCut(fader);
    this.setFaderValue(fader, performance.now());
    this.input.start(this.onInput);
    this.offController = this.controller?.subscribe(this.onController) ?? null;
  }

  private get playing(): boolean {
    return this.clock !== null && !this.shared.paused && !this.shared.finished;
  }

  /** Creates the scrubber and sends it one fragment per segment (by source setting). */
  private async setupVoice() {
    const segs = this.chart.scratchSegments;
    if (segs.length === 0 && !this.settings.scratchFree) return;
    try {
      const voice = await ScratchVoice.create(this.engine, this.opts.pan);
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
    const { clock } = this;
    if (this.shared.finished || !clock) return;
    if (e.button === 'pause') {
      if (e.down) this.cb.onPause();
      return;
    }
    if (this.chart.demo) return;
    if (e.button === 'euphoria') {
      if (e.down && !this.shared.paused) {
        const t = clock.at(e.time);
        if (this.euphoria.activate(t, beatLengthAt(this.chart.timing, t))) this.onEuphoriaOn(t);
        else if (!this.euphoria.isActive(t) && this.chart.euphoria.length > 0)
          this.hud.needEuphoria(
            this.euphoria.phrasesMissing === 1
              ? tr('play.euphoriaOneMorePhrase')
              : tr('play.euphoriaMorePhrases', { count: this.euphoria.phrasesMissing }),
          );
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
      if (!e.down || this.shared.paused) return;
      const dir = e.button === 'scratchUp' ? 1 : -1;
      this.onStroke({ t: e.time, dir });
      this.pushRecord(dir);
      return;
    }
    const lane = laneOf(e.button);
    if (lane === null) return;
    this.pressed[lane] = e.down;
    const t = clock.at(e.time);
    if (e.down) {
      if (!this.shared.paused) this.handle(this.judge.press(lane, t));
    } else this.handle(this.judge.release(lane, t));
  };

  private onEuphoriaOn(t: number) {
    this.score.euphoriaFactor = this.euphoria.factor(t);
    this.autoFader.start();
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
    if (this.euphoria.ready && !this.euphoria.isActive(now)) {
      if (this.euphoria.activate(now, beatLengthAt(this.chart.timing, now))) this.onEuphoriaOn(now);
    }
  }

  /** Platter and crossfader, straight from the controller (not from the render loop). */
  private readonly onController = (m: HidMessage) => {
    const { clock, controller } = this;
    if (this.chart.demo || !controller) return;
    if (m.type === 'platter') {
      const v = this.invert ? -m.value : m.value;
      // Sound first: the scrubber follows the hand even between notes.
      this.voice?.setRate(Math.abs(v) <= this.deadzone ? 0 : v * this.settings.scratchGain);
      this.highway.setPlatterRate(Math.abs(v) <= this.deadzone ? 0 : v);
      this.platterMoving = Math.abs(v) > this.deadzone;
      if (this.platterMoving && clock && this.playing)
        this.handle(this.scratchJudge.spin(clock.at(controller.toPerf(m.tUs)), this.pressed));
      for (const s of this.strokes.feed(controller.toPerf(m.tUs), m.value)) this.onStroke(s);
    } else if (m.type === 'knob') {
      const prev = this.knobValue;
      this.knobValue = m.value;
      if (prev !== null && clock && this.playing)
        this.effects.turn(clock.at(controller.toPerf(m.tUs)), knobDelta(prev, m.value));
    } else if (m.type === 'fader') {
      this.updateFaderCut(m.value);
      this.setFaderValue(m.value, controller.toPerf(m.tUs));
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
    if (!this.clock || !this.playing || this.autoFader.active) return;
    this.handle(this.faderJudge.setZone(this.clock.at(perfTime), zone));
  }

  private onStroke(s: Stroke) {
    if (!this.clock || !this.playing) return;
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

  /** Scroll speed, and what the HUD says about it. */
  setSpeed(scrollSpeed: number, text: string) {
    this.settings = { ...this.settings, scrollSpeed };
    this.highway.speed = scrollSpeed;
    this.hud.notice(text);
  }

  setScratchVolume(scratchVolume: number) {
    this.voice?.setVolume(scratchVolume);
  }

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
          this.engine.muffle(this.side);
          if (e.scratch) this.voice?.muffle();
          break;
        case 'holdBreak':
          this.hud.judgement('break');
          this.highway.laneMiss(e.lane);
          this.engine.muffle(this.side);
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

  /** One frame of the game at song time `now`, `dt` ms after the previous one. */
  update(now: number, dt: number) {
    for (const s of this.strokes.poll(performance.now())) this.onStroke(s);
    this.selectFragment(now);
    if (this.playing) {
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
      const auto = this.autoFader;
      const until = this.chart.demo ? Infinity : this.euphoria.until;
      this.handle(auto.update(now, until, this.zone ?? 'C'));
      this.hud.setFaderCall(auto.wanted);
      if (!auto.active && this.zone !== null && this.faderJudge.currentZone !== this.zone)
        this.handle(this.faderJudge.setZone(now, this.zone));
      this.handle(this.faderJudge.update(now));
    }
  }

  /** Every element was judged. */
  get done(): boolean {
    return this.judge.finished() && this.scratchJudge.finished() && this.faderJudge.finished();
  }

  /** The song is over: what is left is missed. */
  close() {
    for (const j of [this.judge, this.scratchJudge, this.faderJudge])
      this.handle(j.update(Infinity));
    this.voice?.select(null);
  }

  /** Sound of the mistakes, track and interface at song time `now`. */
  draw(now: number) {
    const { playing } = this;
    const wrong = playing && this.faderJudge.isWrong(now);
    this.engine.setFaderWrong(wrong, this.side);
    this.engine.setKnobFilter(playing ? this.effects.filterAmount(now) : 0, this.side);
    const auto = this.autoFader;
    if (auto.active) this.highway.setFaderPosition(null, auto.position, false, true);
    else this.highway.setFaderPosition(this.faderValue, this.zone ?? 'C', wrong);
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
          ? {
              meter: this.euphoria.meter,
              level: this.euphoria.level(now),
              running: euphoriaRemaining > 0,
            }
          : null,
      fps: this.highway.fps,
      speed: this.highway.speed,
      paused: this.shared.paused,
    });
  }

  get inVr(): boolean {
    return this.vr !== null;
  }

  exitVr() {
    this.highway.exitVr();
  }

  /** The page (inside `canvas`) to show in the headset; null = none. */
  setVrPage(canvas: HTMLCanvasElement | null) {
    this.vr?.setPage(canvas);
  }

  /** Plays in a headset: the track, and an interface of its own around it. */
  async enterVr(onEnd?: () => void): Promise<void> {
    if (this.vr) return;
    const view = new VrHud(this.settings.hud, this.info, this.opts.look?.hudSkin);
    const leave = () => {
      if (!this.vr) return;
      this.vr = null;
      this.hud.setExtra(null);
      view.destroy();
      onEnd?.();
    };
    this.vr = view;
    this.hud.setExtra(view);
    try {
      await this.highway.enterVr(view.scene, leave);
    } catch (e) {
      leave();
      throw e;
    }
  }

  result(): GameResult {
    return {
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
    };
  }

  destroy() {
    if (this.destroyed) return;
    this.destroyed = true;
    this.input.stop();
    this.offController?.();
    window.clearTimeout(this.keyScratchTimer);
    this.voice?.destroy();
    this.highway.destroy();
    this.hud.destroy();
  }
}
