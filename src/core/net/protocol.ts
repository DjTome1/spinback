/**
 * What two copies of Spinback say to each other in a game over the network: one JSON object
 * for each line. Each PC plays its own track and its own audio, so nothing here has to arrive
 * at a precise moment: only the lobby, the start, the pause and the scores travel.
 * The other side is never trusted: `parseMessage` checks every field and cuts the texts.
 */
import { PROFILES, type Profile } from '../convert/params';
import type { Performance } from '../game/duel';
import { TIMINGS, type Timing } from '../game/judge';
import type { GameSettings } from '../game/settings';

/** Goes up when two versions can no longer play together. */
export const PROTOCOL = 1;
export const DEFAULT_PORT = 24872;

/** The song of the room, as the host describes it to who may not have it. */
export interface NetSong {
  /** Difficulty id (MD5 of the .osu): the same file on both sides. */
  id: string;
  /** osu! set on the mirrors; null = it cannot be downloaded. */
  setId: number | null;
  title: string;
  artist: string;
  version: string;
}

/** The host's options that change the points: the same for both. */
export type NetRules = Pick<GameSettings, 'timing' | 'euphoria' | 'effects' | 'scratchWithButton'>;

/** How the other player is doing, a few times per second. */
export interface NetLive {
  score: number;
  combo: number;
  accuracy: number;
  multiplier: number;
}

export type NetMessage =
  /** Guest, first thing. */
  | { t: 'hello'; protocol: number; name: string }
  /** Host: the question is on screen. */
  | { t: 'wait' }
  | { t: 'welcome'; name: string }
  | { t: 'refuse'; reason: 'no' | 'version' }
  | { t: 'song'; song: NetSong | null }
  /** Whether the sender has the song of the room, and the profile they play it with. */
  | { t: 'state'; has: boolean; profile: Profile | null; ready: boolean }
  /** Host: open the game number `n`. */
  | { t: 'load'; n: number; rules: NetRules }
  | { t: 'loaded'; n: number }
  | { t: 'go'; n: number }
  | { t: 'live'; n: number; live: NetLive }
  | { t: 'pause'; n: number; on: boolean }
  | { t: 'result'; n: number; result: Performance }
  /** Left the game before its end. */
  | { t: 'left'; n: number }
  | { t: 'ping'; id: number }
  | { t: 'pong'; id: number };

const TEXT_MAX = 200;
const NAME_MAX = 24;

type Raw = Record<string, unknown>;
const isRaw = (v: unknown): v is Raw => !!v && typeof v === 'object' && !Array.isArray(v);
/** Control and direction-changing characters out, no longer than `max`. */
const text = (v: unknown, max = TEXT_MAX) =>
  typeof v === 'string'
    ? v
        .replace(/[\p{Cc}\u200e\u200f\u202a-\u202e\u2066-\u2069]/gu, '')
        .trim()
        .slice(0, max)
    : '';
const count = (v: unknown) =>
  typeof v === 'number' && Number.isFinite(v) ? Math.min(1e12, Math.max(0, Math.round(v))) : 0;
const share = (v: unknown) =>
  typeof v === 'number' && Number.isFinite(v) ? Math.min(1, Math.max(0, v)) : 0;

export const netName = (v: unknown) => text(v, NAME_MAX) || 'DJ';

function parseSong(v: unknown): NetSong | null {
  if (!isRaw(v) || typeof v.id !== 'string' || !/^[0-9a-f]{32}$/.test(v.id)) return null;
  const set = count(v.setId);
  return {
    id: v.id,
    setId: set > 0 && set < 1e9 ? set : null,
    title: text(v.title),
    artist: text(v.artist),
    version: text(v.version),
  };
}

function parseRules(v: unknown): NetRules | null {
  if (!isRaw(v) || !TIMINGS.includes(v.timing as Timing)) return null;
  const button = v.scratchWithButton;
  return {
    timing: v.timing as Timing,
    euphoria: v.euphoria === true,
    effects: v.effects === true,
    scratchWithButton: button === 'on' || button === 'off' ? button : 'auto',
  };
}

function parseResult(v: unknown): Performance | null {
  if (!isRaw(v)) return null;
  const c = isRaw(v.counts) ? v.counts : {};
  return {
    score: count(v.score),
    accuracy: share(v.accuracy),
    maxCombo: count(v.maxCombo),
    counts: {
      perfect: count(c.perfect),
      great: count(c.great),
      good: count(c.good),
      miss: count(c.miss),
    },
    holds: [count((v.holds as unknown[])?.[0]), count((v.holds as unknown[])?.[1])],
    scratches: [count((v.scratches as unknown[])?.[0]), count((v.scratches as unknown[])?.[1])],
    faders: [count((v.faders as unknown[])?.[0]), count((v.faders as unknown[])?.[1])],
    euphoriaUses: count(v.euphoriaUses),
    fullCombo: v.fullCombo === true,
  };
}

/** A line from the other player, or null if it is not a message of this protocol. */
export function parseMessage(line: string): NetMessage | null {
  let o: unknown;
  try {
    o = JSON.parse(line);
  } catch {
    return null;
  }
  if (!isRaw(o)) return null;
  const n = count(o.n);
  switch (o.t) {
    case 'hello':
      return { t: 'hello', protocol: count(o.protocol), name: netName(o.name) };
    case 'wait':
      return { t: 'wait' };
    case 'welcome':
      return { t: 'welcome', name: netName(o.name) };
    case 'refuse':
      return { t: 'refuse', reason: o.reason === 'version' ? 'version' : 'no' };
    case 'song':
      return { t: 'song', song: parseSong(o.song) };
    case 'state':
      return {
        t: 'state',
        has: o.has === true,
        profile: PROFILES.includes(o.profile as Profile) ? (o.profile as Profile) : null,
        ready: o.ready === true,
      };
    case 'load': {
      const rules = parseRules(o.rules);
      return rules && { t: 'load', n, rules };
    }
    case 'loaded':
    case 'go':
    case 'left':
      return { t: o.t, n };
    case 'live': {
      const l = isRaw(o.live) ? o.live : {};
      const live = {
        score: count(l.score),
        combo: count(l.combo),
        accuracy: share(l.accuracy),
        multiplier: count(l.multiplier),
      };
      return { t: 'live', n, live };
    }
    case 'pause':
      return { t: 'pause', n, on: o.on === true };
    case 'result': {
      const result = parseResult(o.result);
      return result && { t: 'result', n, result };
    }
    case 'ping':
    case 'pong':
      return { t: o.t, id: count(o.id) };
    default:
      return null;
  }
}

/** The address typed by the player: the usual port is added when it is missing. */
export function withPort(address: string): string {
  const a = address
    .trim()
    .replace(/^\w+:\/\//, '')
    .replace(/\/+$/, '');
  if (!a) return '';
  // [IPv6]:port, IPv6 alone, name:port, name.
  if (a.startsWith('[')) return /\]:\d+$/.test(a) ? a : `${a}:${DEFAULT_PORT}`;
  if ((a.match(/:/g) ?? []).length > 1) return `[${a}]:${DEFAULT_PORT}`;
  return /:\d+$/.test(a) ? a : `${a}:${DEFAULT_PORT}`;
}

/** osu! set id of a song of the library, if it has one. */
export const setIdOf = (songId: string): number | null =>
  /^[1-9]\d{0,8}$/.test(songId) ? Number(songId) : null;
