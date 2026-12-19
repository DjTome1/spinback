/**
 * The player's profile (M12): loaded once, saved after every change. A finished play goes
 * through `recordFinishedPlay` (statistics, experience, achievements); the screens read it
 * with `usePlayer()` and change name, avatar and cosmetics with `updatePlayer`.
 */
import { invoke } from '@tauri-apps/api/core';
import { useEffect, useState } from 'preact/hooks';
import {
  completionOf,
  evaluate,
  playedDiffs,
  type Achievement,
  type AchievementContext,
} from '../core/progress/achievements';
import { newlyUnlocked, type Cosmetic } from '../core/progress/cosmetics';
import {
  applyPlay,
  defaultProfile,
  levelInfo,
  parseProfile,
  profileFromRecords,
  xpForPlay,
  type LevelInfo,
  type PlayerProfile,
  type PlayFacts,
} from '../core/progress/player';
import { LESSONS } from '../core/tutorial/lessons';
import { libraryState, subscribeLibrary } from '../ui/select/libraryStore';
import { currentRecords, loadRecords } from './recordStore';

type Listener = (p: PlayerProfile) => void;

let profile: PlayerProfile = defaultProfile();
let loading: Promise<PlayerProfile> | null = null;
const listeners = new Set<Listener>();
/** Lessons completed (from the settings); kept here so every check can read it. */
let tutorialLessons: readonly string[] = [];

export function loadPlayer(): Promise<PlayerProfile> {
  loading ??= invoke<string | null>('store_read', { name: 'profile' })
    .then(async (text) => {
      if (text) return (profile = parseProfile(text));
      // First start with M12: plays recorded before count too.
      profile = profileFromRecords(await loadRecords());
      if (profile.stats.plays > 0) commit(profile);
      return profile;
    })
    .catch(() => profile);
  return loading;
}

export const currentPlayer = () => profile;

export function subscribePlayer(fn: Listener): () => void {
  listeners.add(fn);
  return () => listeners.delete(fn);
}

let saveChain: Promise<unknown> = Promise.resolve();

function commit(next: PlayerProfile) {
  profile = next;
  for (const fn of listeners) fn(profile);
  const text = JSON.stringify(profile);
  // Writes in order: a slow write never overwrites a newer one.
  saveChain = saveChain.then(() =>
    invoke('store_write', { name: 'profile', contents: text }).catch((e: unknown) =>
      console.error('profile not saved', e),
    ),
  );
}

/** Name, equipped cosmetics… (anything but statistics). */
export async function updatePlayer(fn: (p: PlayerProfile) => PlayerProfile): Promise<void> {
  await loadPlayer();
  commit(fn(profile));
}

export function setTutorialLessons(ids: readonly string[]) {
  tutorialLessons = ids;
}

const tutorialComplete = () =>
  LESSONS.filter((l) => l.practice).every((l) => tutorialLessons.includes(l.id));

function context(p: PlayerProfile): AchievementContext {
  const lib = libraryState();
  const book = currentRecords();
  return {
    profile: p,
    completion: completionOf(lib.diffs, book),
    libraryReady: lib.loaded && !lib.scanning && !lib.stats.running && lib.diffs.length > 0,
    distinctMaps: playedDiffs(book).size,
    tutorialDone: tutorialComplete(),
    today: new Date(),
  };
}

/** The achievement context for the screens (progress bars). */
export const achievementContext = () => context(profile);

type UnlockListener = (achievements: Achievement[], cosmetics: Cosmetic[]) => void;
const unlockListeners = new Set<UnlockListener>();

/** Unlocks outside a play (tutorial, library): the app shows them as toasts. */
export function subscribeUnlocks(fn: UnlockListener): () => void {
  unlockListeners.add(fn);
  return () => unlockListeners.delete(fn);
}

/** Checks the achievements that do not need a play (after the tutorial, a scan…). */
export async function checkAchievements(): Promise<Achievement[]> {
  await Promise.all([loadPlayer(), loadRecords()]);
  const before = profile;
  const { profile: next, unlocked } = evaluate(context(profile));
  if (unlocked.length === 0) return [];
  commit(next);
  const cosmetics = newlyUnlocked(before, next);
  for (const fn of unlockListeners) fn(unlocked, cosmetics);
  return unlocked;
}

let started = false;

/** At startup: loads the profile, checks once, and again when the library is fully read. */
export function startPlayer() {
  if (started) return;
  started = true;
  let wasReady = false;
  subscribeLibrary(() => {
    const ready = context(profile).libraryReady;
    if (ready && !wasReady) void checkAchievements();
    wasReady = ready;
  });
  void checkAchievements();
}

export interface PlayOutcome {
  xp: number;
  before: LevelInfo;
  after: LevelInfo;
  achievements: Achievement[];
  cosmetics: Cosmetic[];
}

/** A finished play: statistics, experience, achievements; saved. */
export async function recordFinishedPlay(facts: PlayFacts): Promise<PlayOutcome> {
  await Promise.all([loadPlayer(), loadRecords()]);
  const before = profile;
  const played = applyPlay(profile, facts);
  const { profile: next, unlocked } = evaluate(context(played));
  commit(next);
  return {
    xp: xpForPlay(facts),
    before: levelInfo(before.xp),
    after: levelInfo(next.xp),
    achievements: unlocked,
    cosmetics: newlyUnlocked(before, next),
  };
}

export function usePlayer(): PlayerProfile {
  const [p, setP] = useState(profile);
  useEffect(() => {
    const off = subscribePlayer(setP);
    // The load promise holds the profile as first read: take the current one.
    void loadPlayer().then(() => setP(profile));
    return off;
  }, []);
  return p;
}
