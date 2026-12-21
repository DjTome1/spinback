/**
 * One play of a chart, alone or in two: the song and its clock, the pause, the video, the
 * volume and speed keys, and one `PlayerSide` for each player (input, judges, score, track).
 * Two players share the song, the venue and the canvas, side by side. Created by the game
 * screen, destroyed on exit or restart.
 */
import { tr } from '../core/i18n';
import { SongClock } from '../audio/clock';
import { getAudioEngine } from '../audio/engine';
import type { JudgeEvent } from '../core/game/judge';
import type { GameSettings } from '../core/game/settings';
import { SCROLL_SPEED_RANGE } from '../core/game/settings';
import { getController } from '../input/controller';
import { mergeInputs } from '../input/inputSource';
import { KeyboardInput } from '../input/keyboard';
import { getHeadset } from '../vr/headset';
import { fullLayout } from '../input/keyLayouts';
import { SongVideo } from './songVideo';
import { TurntableInput } from '../input/turntable';
import type { GameLook } from '../core/progress/cosmetics';
import { DuelBar, RivalBar, type RivalNow } from './duelBar';
import type { NetLive } from '../core/net/protocol';
import { Highway } from './highway';
import {
  chartFrom,
  PlayerSide,
  type GameResult,
  type PlayerDevice,
  type SessionChart,
} from './playerSide';

export { chartFrom, type GameResult, type PlayerDevice, type SessionChart } from './playerSide';

/** Silence before the first note, at least. */
const MIN_LEAD_IN_MS = 2500;
/** Editor test: the song starts this long before the cursor. */
const TEST_LEAD_IN_MS = 2000;
/** Results appear this long after the last note. */
const OUTRO_MS = 1500;
const START_DELAY_S = 0.15;
/** In two, each scratch comes from its player's side. */
const PAN = 0.75;

export interface SessionCallbacks {
  onPauseChange: (paused: boolean) => void;
  /** `all` = one result for each player. */
  onFinish: (result: GameResult, all: readonly GameResult[]) => void;
  onSpeedChange: (speed: number) => void;
  /** Volume changed while playing (F1/F2 or the mouse wheel). */
  onVolumeChange: (volume: number) => void;
  /** Every judge event, with the combo after it (tutorial goals). */
  onEvent?: (e: JudgeEvent, combo: number) => void;
  /** Euphoria was switched on. */
  onEuphoria?: () => void;
}

/** A player: what they play and what they play it with. */
export interface SessionPlayer {
  chart: SessionChart;
  device: PlayerDevice;
}

/** A game over the network: the other player is on another PC. */
export interface SessionRival {
  name: string;
  /** Everything is ready here: resolves when both can start (false = there will be no game). */
  gate: () => Promise<boolean>;
}

export class GameSession {
  private readonly engine = getAudioEngine();
  private readonly players: PlayerSide[];
  private readonly bar: DuelBar | null;
  private readonly rivalBar: RivalBar | null;
  /** Esc in a game for two: the players' devices do not listen to it. */
  private readonly escape: KeyboardInput | null;
  private clock!: SongClock;
  private lastTick = -1;
  paused = false;
  finished = false;
  private destroyed = false;
  private started = false;
  private offHeadset: (() => void) | null = null;
  /** The charts played, from where they start. */
  private readonly charts: readonly SessionChart[];
  private readonly lastTime: number;

  private constructor(
    private readonly highways: readonly Highway[],
    host: HTMLElement,
    entries: readonly SessionPlayer[],
    private settings: GameSettings,
    private readonly cb: SessionCallbacks,
    private video: SongVideo | null,
    look?: GameLook,
    private readonly rival?: SessionRival,
  ) {
    const duel = entries.length > 1;
    this.charts = entries.map((e) => e.chart);
    this.players = entries.map((e, i) => {
      const side = i === 0 ? 0 : 1;
      let hudHost = host;
      if (duel) {
        hudHost = document.createElement('div');
        hudHost.className = `duel-side duel-side-${side}`;
        host.appendChild(hudHost);
      }
      return new PlayerSide(
        {
          highway: highways[i]!,
          hudHost,
          chart: e.chart,
          settings: duel ? duelSettings(settings) : settings,
          look,
          device: e.device,
          side,
          pan: duel ? (side === 0 ? -PAN : PAN) : 0,
          cb: {
            onPause: () => this.setPaused(!this.paused),
            onEvent: cb.onEvent,
            onEuphoria: cb.onEuphoria,
          },
        },
        this,
      );
    });
    this.lastTime = Math.max(...this.players.map((p) => p.lastTime));
    this.bar = duel ? new DuelBar(host, this.charts[0]!.info, look?.hudSkin) : null;
    this.rivalBar = rival ? new RivalBar(host, rival.name, look?.hudSkin) : null;
    this.escape = duel ? new KeyboardInput({ layout: new Map() }) : null;
  }

  static async start(
    host: HTMLElement,
    chart: SessionChart,
    settings: GameSettings,
    cb: SessionCallbacks,
    look?: GameLook,
    rival?: SessionRival,
    /** Plays in the headset when it is on (otherwise the track is on the page). */
    vr = false,
  ): Promise<GameSession> {
    let session: GameSession | null = null;
    // In the pause menu the keys go back to the buttons and the sliders.
    const capture = () => !session?.paused;
    const keyboard = new KeyboardInput({ layout: fullLayout(settings.keys), capture });
    const device: PlayerDevice = {
      input: mergeInputs([keyboard, new TurntableInput()]),
      controller: getController(),
    };
    session = await GameSession.open(host, [{ chart, device }], settings, cb, look, rival, vr);
    return session;
  }

  /** Two players on the same song, each with their own chart and device. */
  static startDuel(
    host: HTMLElement,
    players: readonly [SessionPlayer, SessionPlayer],
    settings: GameSettings,
    cb: SessionCallbacks,
    look?: GameLook,
  ): Promise<GameSession> {
    return GameSession.open(host, players, settings, cb, look);
  }

  private static async open(
    host: HTMLElement,
    players: readonly SessionPlayer[],
    settings: GameSettings,
    cb: SessionCallbacks,
    look?: GameLook,
    rival?: SessionRival,
    vr = false,
  ): Promise<GameSession> {
    // The video needs the venue behind the track (graphic effects on).
    const { video: wanted, effects } = settings.hud;
    const source = players[0]!.chart.video;
    const video = source && wanted && effects !== 'off' ? await SongVideo.open(source) : null;
    const highways = await Highway.createAll(
      host,
      players.map(() => ({
        hud: settings.hud,
        music: getAudioEngine(),
        video,
        room: vr ? getHeadset().room : null,
        ...(look ? { look } : {}),
      })),
    );
    const entries = players.map((p) => {
      const { startMs } = p.chart;
      return startMs === undefined ? p : { ...p, chart: chartFrom(p.chart, startMs) };
    });
    const s = new GameSession(highways, host, entries, settings, cb, video, look, rival);
    if (vr) {
      s.followHeadset();
      s.offHeadset = getHeadset().subscribe(s.followHeadset);
    }
    await s.begin();
    return s;
  }

  private async begin() {
    const engine = this.engine;
    await engine.resume();
    engine.setVolume(this.settings.volume);
    await Promise.all(this.players.map((p) => p.prepare()));
    if (this.rival && !(await this.rival.gate())) return;
    // Shaders of the track, before the song is scheduled (in the window: `Highway.createAll`).
    if (this.players[0]!.inVr) await getHeadset().warmUp();
    if (this.destroyed) return;
    this.started = true;

    const { buffer, startMs } = this.charts[0]!;
    const firstTime = Math.min(...this.players.map((p) => p.firstTime));
    const fromMs =
      startMs !== undefined ? startMs - TEST_LEAD_IN_MS : -Math.max(0, MIN_LEAD_IN_MS - firstTime);
    const when = engine.ctx.currentTime + START_DELAY_S;
    // Song position 0 is output at `songStart` (context time).
    const songStart = when - fromMs / 1000;
    engine.play(buffer, when, fromMs, 1, this.players.length > 1 ? 2 : 1);
    this.clock = new SongClock(engine, songStart, this.settings.audioOffsetMs);
    for (const p of this.players) p.start(this.clock, songStart);
    this.escape?.start((e) => e.down && this.setPaused(!this.paused));
    window.addEventListener('blur', this.onBlur);
    window.addEventListener('keydown', this.onKeyExtra);
    window.addEventListener('wheel', this.onWheel);
    this.highways[0]!.onTick(this.tick);
  }

  /** F1/F2: volume. F3/F4: scroll speed. */
  private readonly onKeyExtra = (e: KeyboardEvent) => {
    if (e.code === 'F1' || e.code === 'F2') {
      e.preventDefault();
      this.stepVolume(e.code === 'F2' ? 1 : -1);
      return;
    }
    if (e.code !== 'F3' && e.code !== 'F4') {
      // Two keyboards are read by Rust: their keys must not press or scroll anything here.
      if (this.players.length > 1 && !this.paused && !this.finished) e.preventDefault();
      return;
    }
    e.preventDefault();
    const { min, max, step } = SCROLL_SPEED_RANGE;
    const speed = this.settings.scrollSpeed + (e.code === 'F4' ? step : -step);
    const next = Math.min(max, Math.max(min, speed));
    this.settings = { ...this.settings, scrollSpeed: next };
    for (const p of this.players) p.setSpeed(next, tr('play.speed', { next }));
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
    const text = tr('play.volume', { volume: Math.round(volume * 100) });
    for (const p of this.players) p.hud.notice(text);
    this.cb.onVolumeChange(volume);
  }

  /** Master volume and scratch volume, heard at once (also from the pause menu). */
  setVolume(volume: number, scratchVolume = this.settings.scratchVolume) {
    this.settings = { ...this.settings, volume, scratchVolume };
    this.engine.setVolume(volume);
    for (const p of this.players) p.setScratchVolume(scratchVolume);
  }

  /** This player's state, for the other PC. */
  standing(): NetLive {
    const { score, combo, accuracy, multiplier } = this.players[0]!.score;
    return { score, combo, accuracy, multiplier };
  }

  showRival(now: RivalNow) {
    this.rivalBar?.setRival(now);
  }

  notice(text: string) {
    for (const p of this.players) p.hud.notice(text);
  }

  /** Follows the headset: in it, or back to the screen (paused: the player was in another place). */
  private readonly followHeadset = () => {
    const headset = getHeadset();
    const [player] = this.players;
    if (headset.room) player!.joinVr(headset.room);
    else {
      player!.leaveVr();
      if (this.started) this.setPaused(true);
    }
    this.showPage();
  };

  /** In the headset the app is only seen in the pause. */
  private showPage() {
    if (this.players[0]!.inVr) getHeadset().setView(this.paused ? 'card' : 'hidden');
  }

  /** Shows or hides the video of the map (pause menu). */
  async setVideo(on: boolean) {
    const highway = this.highways[0]!;
    const source = this.charts[0]!.video;
    this.settings = { ...this.settings, hud: { ...this.settings.hud, video: on } };
    if (!on) {
      highway.setVideo(null);
      this.video?.destroy();
      this.video = null;
      return;
    }
    if (this.video || !source || this.settings.hud.effects === 'off') return;
    const video = await SongVideo.open(source);
    // Switched off again, opened twice or left meanwhile.
    if (!video || this.destroyed || this.video || !this.settings.hud.video) video?.destroy();
    else {
      this.video = video;
      highway.setVideo(video);
    }
  }

  private readonly onBlur = () => {
    if (!this.finished) this.setPaused(true);
  };

  private readonly tick = () => {
    if (this.destroyed) return;
    const now = this.clock.now();
    const perfNow = performance.now();
    const dt = this.lastTick < 0 ? 0 : Math.min(100, perfNow - this.lastTick);
    this.lastTick = perfNow;
    for (const p of this.players) p.update(now, dt);
    if (!this.paused && !this.finished) {
      const audioEnd = this.charts[0]!.buffer.duration * 1000 + 1000;
      const done = this.players.every((p) => p.done);
      if ((done && now > this.lastTime + OUTRO_MS) || now > audioEnd) this.finish();
    }
    this.video?.sync(now, this.engine.running && !this.paused && !this.destroyed);
    for (const p of this.players) p.draw(now);
    this.bar?.update(
      this.players.map((p) => p.score.score),
      this.lastTime > 0 ? now / this.lastTime : 0,
    );
    this.rivalBar?.update(this.players[0]!.score.score);
  };

  private finish() {
    for (const p of this.players) p.close();
    this.finished = true;
    this.engine.openFilters();
    this.engine.fadeOut(1.5);
    const results = this.players.map((p) => p.result());
    this.cb.onFinish(results[0]!, results);
  }

  setPaused(paused: boolean) {
    if (paused === this.paused || this.finished || this.destroyed) return;
    this.paused = paused;
    if (paused) void this.engine.suspend();
    else void this.engine.resume();
    this.showPage();
    this.cb.onPauseChange(paused);
  }

  destroy() {
    if (this.destroyed) return;
    this.destroyed = true;
    this.escape?.stop();
    this.offHeadset?.();
    const inVr = this.players[0]!.inVr;
    window.removeEventListener('blur', this.onBlur);
    window.removeEventListener('keydown', this.onKeyExtra);
    window.removeEventListener('wheel', this.onWheel);
    if (!this.finished) this.engine.stop();
    this.engine.openFilters();
    this.engine.clearDucks();
    for (const p of this.players) p.destroy();
    // The rest of the app takes the place of the track.
    if (inVr) getHeadset().setView('page');
    if (this.players.length > 1) this.highways[0]!.destroyStage();
    void this.engine.resume();
    this.video?.destroy();
    this.bar?.destroy();
    this.rivalBar?.destroy();
  }
}

/** Half of the screen each: a smaller interface, and the song is named once, in the middle. */
function duelSettings(s: GameSettings): GameSettings {
  const { hud } = s;
  const show = { ...hud.show, title: false, progress: false, hints: false, fps: false };
  return { ...s, hud: { ...hud, side: 'right', scale: Math.min(0.9, hud.scale * 0.85), show } };
}
