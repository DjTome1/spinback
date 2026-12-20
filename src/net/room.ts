/**
 * The room of a game over the network: who is there, the song, who is ready, and the game
 * being played. One for the whole app (`getRoom`), so it stays open while the host is in the
 * song selection. The connection itself is in Rust (`src-tauri/src/net.rs`) behind `Wire`.
 *
 * The host picks the song and starts; both load, tell each other, and begin when the host says
 * go. From there each plays alone, and only scores and pauses are exchanged.
 */
import type { Profile } from '../core/convert/params';
import type { Performance } from '../core/game/duel';
import {
  netName,
  parseMessage,
  PROTOCOL,
  type NetLive,
  type NetMessage,
  type NetRules,
  type NetSong,
} from '../core/net/protocol';

export type WireEvent =
  | { type: 'connected'; address: string }
  | { type: 'line'; text: string }
  | { type: 'disconnected' };

/** The connection: in Rust for the app, made up in the tests. */
export interface Wire {
  /** Opens the port; returns the one in use. */
  host(port: number, name: string, on: (e: WireEvent) => void): Promise<number>;
  join(address: string, on: (e: WireEvent) => void): Promise<void>;
  send(text: string): Promise<void>;
  /** Sends the guest away, keeping the room. */
  drop(): Promise<void>;
  close(): Promise<void>;
}

export type RoomStatus =
  | 'closed'
  /** Opening the port, or calling the address. */
  | 'opening'
  /** Host, nobody here. */
  | 'hosting'
  /** Host: `rival` asks to come in. */
  | 'asked'
  /** Guest: the host has to say yes. */
  | 'asking'
  | 'together';

/** Why the room is closed, for the lobby to say. */
export type RoomProblem = 'refused' | 'version' | 'lost' | 'closedByHost' | { message: string };

/** What a player has told about themselves. */
export interface Seat {
  name: string;
  has: boolean;
  profile: Profile | null;
  ready: boolean;
}

export interface NetGame {
  n: number;
  song: NetSong;
  rules: NetRules;
  /** The host said go. */
  started: boolean;
  paused: boolean;
  mine: { profile: Profile; loaded: boolean; result: Performance | null };
  rival: {
    name: string;
    profile: Profile;
    loaded: boolean;
    live: NetLive | null;
    result: Performance | null;
    /** Left, or no longer connected. */
    gone: boolean;
  };
}

const PING_EVERY_MS = 2000;
/** Silence this long = the other PC is off, asleep or out of the network. */
const SILENCE_MS = 12000;
/** Time for a refusal to arrive before the line is cut. */
const REFUSE_MS = 400;

const emptySeat = (name = ''): Seat => ({ name, has: false, profile: null, ready: false });

export class Room {
  status: RoomStatus = 'closed';
  role: 'host' | 'guest' = 'host';
  /** Host: the open port. */
  port = 0;
  problem: RoomProblem | null = null;
  song: NetSong | null = null;
  me: Seat = emptySeat();
  rival: Seat = emptySeat();
  /** Time for a message to go and come back (ms). */
  ping: number | null = null;
  /** The last game: kept until the next one, or until the room closes. */
  game: NetGame | null = null;

  private readonly listeners = new Set<() => void>();
  private gates: ((go: boolean) => void)[] = [];
  private timer: ReturnType<typeof setInterval> | null = null;
  private lastHeard = 0;
  private pings = new Map<number, number>();
  private pingId = 0;
  private games = 0;
  /** Number of the current connection attempt: what comes from an older one is dropped. */
  private session = 0;

  constructor(
    private readonly wire: Wire,
    private readonly now: () => number = () => performance.now(),
  ) {}

  subscribe(fn: () => void): () => void {
    this.listeners.add(fn);
    return () => {
      this.listeners.delete(fn);
    };
  }
  private emit() {
    for (const fn of [...this.listeners]) fn();
  }

  private send(m: NetMessage) {
    // A failed write ends the connection, which arrives as an event.
    this.wire.send(JSON.stringify(m)).catch(() => undefined);
  }

  // --- opening and closing ------------------------------------------------------------------

  async host(port: number, name: string): Promise<void> {
    const session = this.reset('opening', 'host', name);
    try {
      const open = await this.wire.host(port, this.me.name, (e) => this.onWire(session, e));
      if (session !== this.session) return;
      this.port = open;
      if (this.status === 'opening') this.status = 'hosting';
    } catch (e) {
      this.fail(session, e);
    }
    this.emit();
  }

  async join(address: string, name: string): Promise<void> {
    const session = this.reset('opening', 'guest', name);
    try {
      await this.wire.join(address, (e) => this.onWire(session, e));
    } catch (e) {
      this.fail(session, e);
      this.emit();
    }
  }

  private fail(session: number, e: unknown) {
    if (session !== this.session) return;
    this.status = 'closed';
    this.problem = { message: e instanceof Error ? e.message : String(e) };
  }

  private reset(status: RoomStatus, role: 'host' | 'guest', name: string): number {
    this.status = status;
    this.role = role;
    this.port = 0;
    this.problem = null;
    this.song = null;
    this.me = emptySeat(netName(name));
    this.game = null;
    this.forgetRival();
    this.session++;
    this.emit();
    return this.session;
  }

  close(problem: RoomProblem | null = null) {
    if (this.status === 'closed') {
      if (this.problem !== problem) {
        this.problem = problem;
        this.emit();
      }
      return;
    }
    this.reset('closed', this.role, this.me.name);
    this.problem = problem;
    this.wire.close().catch(() => undefined);
    this.emit();
  }

  private forgetRival() {
    this.rival = emptySeat();
    this.ping = null;
    this.pings.clear();
    if (this.timer) clearInterval(this.timer);
    this.timer = null;
    this.openGates(false);
  }

  // --- the other player ---------------------------------------------------------------------

  private onWire(session: number, e: WireEvent) {
    if (session !== this.session) return;
    if (e.type === 'connected') {
      this.lastHeard = this.now();
      this.timer ??= setInterval(this.watch, PING_EVERY_MS);
      if (this.role === 'guest') {
        this.status = 'asking';
        this.send({ t: 'hello', protocol: PROTOCOL, name: this.me.name });
      } else {
        this.send({ t: 'wait' });
      }
      this.emit();
    } else if (e.type === 'disconnected') this.lost();
    else {
      this.lastHeard = this.now();
      const m = parseMessage(e.text);
      if (m) this.onMessage(m);
    }
  }

  private readonly watch = () => {
    if (this.now() - this.lastHeard > SILENCE_MS) {
      if (this.role === 'host') this.wire.drop().catch(() => undefined);
      this.lost();
      return;
    }
    // Forgotten after a while: the other side may be loading.
    if (this.pings.size > 20) this.pings.clear();
    this.pings.set(++this.pingId, this.now());
    this.send({ t: 'ping', id: this.pingId });
  };

  /** The connection is over. */
  private lost() {
    if (this.status === 'closed') return;
    const { game } = this;
    if (game) {
      game.rival.gone = true;
      game.paused = false;
    }
    if (this.role === 'guest') {
      const { status } = this;
      const before = this.problem;
      this.close(before ?? (status === 'together' ? 'lost' : 'closedByHost'));
      // The game goes on alone, and its results stay.
      this.game = game;
    } else {
      this.me = { ...this.me, ready: false };
      this.forgetRival();
      if (this.status !== 'opening') this.status = 'hosting';
    }
    this.emit();
  }

  private onMessage(m: NetMessage) {
    if (m.t === 'ping') return this.send({ t: 'pong', id: m.id });
    if (m.t === 'pong') {
      const sent = this.pings.get(m.id);
      if (sent === undefined) return;
      this.pings.delete(m.id);
      this.ping = Math.round(this.now() - sent);
      return this.emit();
    }
    if (this.role === 'host' && m.t === 'hello') {
      if (this.status === 'asked' || this.status === 'together') return;
      if (m.protocol !== PROTOCOL) return this.turnAway('version');
      this.rival = emptySeat(m.name);
      this.status = 'asked';
      return this.emit();
    }
    if (this.role === 'guest' && this.status === 'asking') {
      if (m.t === 'welcome') {
        this.rival = emptySeat(m.name);
        this.status = 'together';
        this.emit();
      } else if (m.t === 'refuse') this.close(m.reason === 'version' ? 'version' : 'refused');
      return;
    }
    if (this.status !== 'together') return;
    if (this.onLobby(m)) this.emit();
    else if (this.onGame(m)) this.emit();
  }

  private turnAway(reason: 'no' | 'version') {
    this.send({ t: 'refuse', reason });
    const { session } = this;
    setTimeout(() => {
      if (session === this.session && this.status !== 'together' && this.status !== 'asked')
        this.wire.drop().catch(() => undefined);
    }, REFUSE_MS);
  }

  /** Host: lets the player who asked in, or sends them away. */
  answer(yes: boolean) {
    if (this.status !== 'asked') return;
    if (yes) {
      this.status = 'together';
      this.send({ t: 'welcome', name: this.me.name });
      this.send({ t: 'song', song: this.song });
      this.sendState();
    } else {
      this.status = 'hosting';
      this.turnAway('no');
      this.rival = emptySeat();
    }
    this.emit();
  }

  // --- the lobby ----------------------------------------------------------------------------

  private sendState() {
    const { has, profile, ready } = this.me;
    if (this.status === 'together') this.send({ t: 'state', has, profile, ready });
  }

  /** Host: the song to play. */
  setSong(song: NetSong | null) {
    if (this.role !== 'host' || this.song?.id === song?.id) return;
    this.song = song;
    this.me = { ...this.me, ready: false };
    this.rival = { ...this.rival, has: false, ready: false };
    if (this.status === 'together') this.send({ t: 'song', song });
    this.emit();
  }

  /** What the lobby knows about this player: the song is there, with a playable profile. */
  setMe(has: boolean, profile: Profile | null) {
    if (this.me.has === has && this.me.profile === profile) return;
    this.me = { ...this.me, has, profile, ready: this.me.ready && has && profile !== null };
    this.sendState();
    this.emit();
  }

  setReady(ready: boolean) {
    const on = ready && this.song !== null && this.me.has && this.me.profile !== null;
    if (this.me.ready === on) return;
    this.me = { ...this.me, ready: on };
    this.sendState();
    this.emit();
  }

  /** Host: everything is there to start. */
  get canStart(): boolean {
    const { me, rival } = this;
    return (
      this.role === 'host' &&
      this.status === 'together' &&
      this.song !== null &&
      me.has &&
      me.profile !== null &&
      rival.has &&
      rival.profile !== null &&
      rival.ready
    );
  }

  private onLobby(m: NetMessage): boolean {
    if (m.t === 'state') {
      this.rival = { ...this.rival, has: m.has, profile: m.profile, ready: m.ready };
      return true;
    }
    if (m.t === 'song' && this.role === 'guest') {
      this.song = m.song;
      this.me = { ...this.me, has: false, profile: null, ready: false };
      // Always: what was said about the song before may still be on its way.
      this.sendState();
      return true;
    }
    if (m.t === 'load' && this.role === 'guest') {
      // Only who said to be ready can be taken to a game.
      if (!this.me.ready) this.send({ t: 'left', n: m.n });
      else this.open(m.n, m.rules);
      return true;
    }
    return false;
  }

  // --- the game -----------------------------------------------------------------------------

  /** Host: opens the game on both PCs. */
  start(rules: NetRules) {
    if (!this.canStart) return;
    const n = Math.max(this.games, this.game?.n ?? 0) + 1;
    this.send({ t: 'load', n, rules });
    this.open(n, rules);
    this.emit();
  }

  private open(n: number, rules: NetRules) {
    const { song, me, rival } = this;
    if (!song || !me.profile || !rival.profile) return;
    this.games = n;
    this.openGates(false);
    this.game = {
      n,
      song,
      rules,
      started: false,
      paused: false,
      mine: { profile: me.profile, loaded: false, result: null },
      rival: {
        name: rival.name,
        profile: rival.profile,
        loaded: false,
        live: null,
        result: null,
        gone: false,
      },
    };
    // Each game wants its own "ready".
    this.me = { ...me, ready: false };
    this.rival = { ...rival, ready: false };
  }

  private gameNow(n: number): NetGame | null {
    return this.game && this.game.n === n ? this.game : null;
  }

  /**
   * This PC is ready to play; resolves when both are (true), or when there will be no start
   * (false: somebody left).
   */
  loaded(n: number): Promise<boolean> {
    const g = this.gameNow(n);
    if (!g || g.rival.gone) return Promise.resolve(false);
    g.mine.loaded = true;
    this.send({ t: 'loaded', n });
    const wait = new Promise<boolean>((resolve) => this.gates.push(resolve));
    this.goIfBoth(g);
    this.emit();
    return wait;
  }

  private goIfBoth(g: NetGame) {
    if (this.role !== 'host' || g.started || !g.mine.loaded || !g.rival.loaded) return;
    this.send({ t: 'go', n: g.n });
    g.started = true;
    this.openGates(true);
  }

  private openGates(go: boolean) {
    const { gates } = this;
    this.gates = [];
    for (const open of gates) open(go);
  }

  private onGame(m: NetMessage): boolean {
    if (!('n' in m)) return false;
    const g = this.gameNow(m.n);
    if (!g) return false;
    switch (m.t) {
      case 'loaded':
        g.rival.loaded = true;
        this.goIfBoth(g);
        return true;
      case 'go':
        if (this.role !== 'guest' || g.started || !g.mine.loaded) return false;
        g.started = true;
        this.openGates(true);
        return true;
      case 'live':
        g.rival.live = m.live;
        return true;
      case 'pause':
        g.paused = m.on;
        return true;
      case 'result':
        g.rival.result = m.result;
        return true;
      case 'left':
        g.rival.gone = true;
        // Nobody is left to resume it.
        g.paused = false;
        if (!g.started) this.openGates(false);
        return true;
      default:
        return false;
    }
  }

  sendLive(n: number, live: NetLive) {
    if (this.gameNow(n) && this.status === 'together') this.send({ t: 'live', n, live });
  }

  setPaused(n: number, on: boolean) {
    const g = this.gameNow(n);
    if (!g || g.paused === on) return;
    g.paused = on;
    if (!g.rival.gone) this.send({ t: 'pause', n, on });
    this.emit();
  }

  finish(n: number, result: Performance) {
    const g = this.gameNow(n);
    if (!g) return;
    g.mine.result = result;
    if (!g.rival.gone) this.send({ t: 'result', n, result });
    this.emit();
  }

  /** Out of the game screen: without a result it is a retreat. */
  leaveGame(n: number) {
    const g = this.gameNow(n);
    if (!g) return;
    if (!g.mine.result && !g.rival.gone) this.send({ t: 'left', n });
    this.openGates(false);
    this.game = null;
    this.emit();
  }
}
