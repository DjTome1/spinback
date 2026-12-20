/**
 * Achievements (M12). Each one reads the player's profile (and what the library and the
 * record book say) and tells how far the player is: `progress → {value, target}`; reached
 * when `value >= target`. Unlocks are stored in the profile with their date.
 */
import { tr } from '../i18n';
import { CATEGORIES, type Category } from '../convert/params';
import type { RecordBook } from './records';
import { longestStreak, streak, type PlayerProfile } from './player';

export type Rarity = 'common' | 'rare' | 'epic' | 'legendary';

export const RARITY_LABEL: Record<Rarity, string> = {
  common: tr('achievement.common'),
  rare: tr('achievement.rare'),
  epic: tr('achievement.epic'),
  legendary: tr('achievement.legendary'),
};

export type AchievementGroup = 'career' | 'skill' | 'mechanics' | 'library' | 'habits';

export const GROUP_LABEL: Record<AchievementGroup, string> = {
  career: tr('achievement.career'),
  skill: tr('achievement.skill'),
  mechanics: tr('achievement.mechanics'),
  library: tr('achievement.library'),
  habits: tr('achievement.habits'),
};

export interface Completion {
  /** Difficulties of the category finished at least once (any profile). */
  done: number;
  /** Playable difficulties of the category in the library. */
  total: number;
}

export interface AchievementContext {
  profile: PlayerProfile;
  completion: Record<Category, Completion>;
  /** The library scan and its statistics are complete (else totals are partial). */
  libraryReady: boolean;
  /** Different difficulties finished at least once. */
  distinctMaps: number;
  tutorialDone: boolean;
  today: Date;
}

export interface Progress {
  value: number;
  target: number;
}

export interface Achievement {
  id: string;
  name: string;
  description: string;
  /** A glyph shown in the badge. */
  icon: string;
  rarity: Rarity;
  group: AchievementGroup;
  /** Hidden until unlocked (name and description shown as "???"). */
  hidden?: boolean;
  progress(ctx: AchievementContext): Progress;
}

const stat =
  (key: keyof PlayerProfile['stats'], target: number) =>
  (c: AchievementContext): Progress => ({ value: c.profile.stats[key], target });

const CATEGORY_NAME: Record<Category, string> = {
  easy: 'Easy',
  medium: 'Medium',
  hard: 'Hard',
};

function categoryAchievements(cat: Category, icon: string): Achievement[] {
  return [
    {
      id: `clear10-${cat}`,
      name: tr('achievement.ten', { category: CATEGORY_NAME[cat] }),
      description: tr('achievement.complete10Different', { category: CATEGORY_NAME[cat] }),
      icon,
      rarity: cat === 'hard' ? 'rare' : 'common',
      group: 'library',
      progress: (c) => ({ value: c.completion[cat].done, target: 10 }),
    },
    {
      id: `clearall-${cat}`,
      name: tr('achievement.all', { category: CATEGORY_NAME[cat] }),
      description: tr('achievement.completeEveryDifficultyInYour', {
        category: CATEGORY_NAME[cat],
      }),
      icon,
      rarity: 'legendary',
      group: 'library',
      progress: (c) => ({
        value: c.libraryReady ? c.completion[cat].done : 0,
        target: Math.max(1, c.completion[cat].total),
      }),
    },
  ];
}

export const ACHIEVEMENTS: readonly Achievement[] = [
  // Career
  {
    id: 'plays-1',
    name: tr('achievement.openingNight'),
    description: tr('achievement.finishYourFirstSong'),
    icon: '♪',
    rarity: 'common',
    group: 'career',
    progress: stat('plays', 1),
  },
  {
    id: 'plays-10',
    name: tr('achievement.regular'),
    description: tr('achievement.finish10Songs'),
    icon: '♫',
    rarity: 'common',
    group: 'career',
    progress: stat('plays', 10),
  },
  {
    id: 'plays-50',
    name: tr('achievement.behindTheDecks'),
    description: tr('achievement.finish50Songs'),
    icon: '◉',
    rarity: 'rare',
    group: 'career',
    progress: stat('plays', 50),
  },
  {
    id: 'plays-200',
    name: tr('achievement.residency'),
    description: tr('achievement.finish200Songs'),
    icon: '✺',
    rarity: 'epic',
    group: 'career',
    progress: stat('plays', 200),
  },
  {
    id: 'notes-1k',
    name: tr('achievement.aThousandHits'),
    description: tr('achievement.hit1000Notes'),
    icon: '•',
    rarity: 'common',
    group: 'career',
    progress: stat('notesHit', 1000),
  },
  {
    id: 'notes-10k',
    name: tr('achievement.tenThousand'),
    description: tr('achievement.hit10000Notes'),
    icon: '⁂',
    rarity: 'rare',
    group: 'career',
    progress: stat('notesHit', 10000),
  },
  {
    id: 'notes-100k',
    name: tr('achievement.oneHundredThousand'),
    description: tr('achievement.hit100000Notes'),
    icon: '✶',
    rarity: 'legendary',
    group: 'career',
    progress: stat('notesHit', 100000),
  },
  {
    id: 'record',
    name: tr('achievement.betterThanYesterday'),
    description: tr('achievement.beatOneOfYourPersonalRecords'),
    icon: '↑',
    rarity: 'common',
    group: 'career',
    progress: stat('newBests', 1),
  },
  {
    id: 'record-25',
    name: tr('achievement.onwardsAndUpwards'),
    description: tr('achievement.beatYourPersonalRecords25Times'),
    icon: '⇈',
    rarity: 'rare',
    group: 'career',
    progress: stat('newBests', 25),
  },
  // Skill
  {
    id: 'fc-1',
    name: tr('achievement.flawless'),
    description: tr('achievement.getAFullComboNoMistakes'),
    icon: '★',
    rarity: 'rare',
    group: 'skill',
    progress: stat('fullCombos', 1),
  },
  {
    id: 'fc-10',
    name: tr('achievement.fcCollector'),
    description: tr('achievement.get10FullCombos'),
    icon: '✪',
    rarity: 'epic',
    group: 'skill',
    progress: stat('fullCombos', 10),
  },
  {
    id: 'fc-50',
    name: tr('achievement.machine'),
    description: tr('achievement.get50FullCombos'),
    icon: '❂',
    rarity: 'legendary',
    group: 'skill',
    progress: stat('fullCombos', 50),
  },
  {
    id: 'combo-100',
    name: tr('achievement.chainOf100'),
    description: tr('achievement.reachAComboOf100'),
    icon: '×',
    rarity: 'common',
    group: 'skill',
    progress: stat('bestCombo', 100),
  },
  {
    id: 'combo-500',
    name: tr('achievement.chainOf500'),
    description: tr('achievement.reachAComboOf500'),
    icon: '✕',
    rarity: 'rare',
    group: 'skill',
    progress: stat('bestCombo', 500),
  },
  {
    id: 'combo-1000',
    name: tr('achievement.endlessChain'),
    description: tr('achievement.reachAComboOf1000'),
    icon: '∞',
    rarity: 'epic',
    group: 'skill',
    progress: stat('bestCombo', 1000),
  },
  {
    id: 'acc-95',
    name: tr('achievement.sharpEar'),
    description: tr('achievement.finishAMapOfAtLeast'),
    icon: '◎',
    rarity: 'rare',
    group: 'skill',
    progress: stat('plays95', 1),
  },
  {
    id: 'acc-98',
    name: tr('achievement.humanMetronome'),
    description: tr('achievement.finishAMapOfAtLeast2'),
    icon: '◈',
    rarity: 'epic',
    group: 'skill',
    progress: stat('plays98', 1),
  },
  {
    id: 'perfect-run',
    name: tr('achievement.allPerfect'),
    description: tr('achievement.finishAMapOfAtLeast3'),
    icon: '♛',
    rarity: 'legendary',
    group: 'skill',
    progress: stat('perfectRuns', 1),
  },
  {
    id: 'stars-4fc',
    name: tr('achievement.handsOfSteel'),
    description: tr('achievement.getAFullComboOnA'),
    icon: '⚡',
    rarity: 'epic',
    group: 'skill',
    progress: (c) => ({ value: c.profile.stats.hardestFcStars >= 4 ? 1 : 0, target: 1 }),
  },
  {
    id: 'stars-5',
    name: tr('achievement.vertigo'),
    description: tr('achievement.finishAMapOfAtLeast4'),
    icon: '▲',
    rarity: 'epic',
    group: 'skill',
    progress: (c) => ({ value: c.profile.stats.hardestStars >= 5 ? 1 : 0, target: 1 }),
  },
  {
    id: 'expert-1',
    name: tr('achievement.expertProfile'),
    description: tr('achievement.finishASongWithTheExpert'),
    icon: '◆',
    rarity: 'rare',
    group: 'skill',
    progress: stat('expertPlays', 1),
  },
  // Mechanics
  {
    id: 'scratch-100',
    name: tr('achievement.firstScratches'),
    description: tr('achievement.hit100Scratches'),
    icon: '⟲',
    rarity: 'common',
    group: 'mechanics',
    progress: stat('scratchesHit', 100),
  },
  {
    id: 'scratch-1000',
    name: tr('achievement.redHotTurntable'),
    description: tr('achievement.hit1000Scratches'),
    icon: '⟳',
    rarity: 'epic',
    group: 'mechanics',
    progress: stat('scratchesHit', 1000),
  },
  {
    id: 'segments-10',
    name: tr('achievement.perfectScratches'),
    description: tr('achievement.hitEveryStrokeIn10Scratch'),
    icon: '≈',
    rarity: 'rare',
    group: 'mechanics',
    progress: stat('perfectSegments', 10),
  },
  {
    id: 'fader-100',
    name: tr('achievement.handOnTheFader'),
    description: tr('achievement.hit100CrossfaderMoves'),
    icon: '⇆',
    rarity: 'rare',
    group: 'mechanics',
    progress: stat('fadersHit', 100),
  },
  {
    id: 'holds-100',
    name: tr('achievement.holdOnTight'),
    description: tr('achievement.complete100LongNotes'),
    icon: '▮',
    rarity: 'common',
    group: 'mechanics',
    progress: stat('holdsDone', 100),
  },
  {
    id: 'euphoria-10',
    name: tr('achievement.euphoric'),
    description: tr('achievement.activateEuphoria10Times'),
    icon: '✧',
    rarity: 'rare',
    group: 'mechanics',
    progress: stat('euphoriaUses', 10),
  },
  // Library
  {
    id: 'maps-50',
    name: tr('achievement.fullCrate'),
    description: tr('achievement.complete50Different'),
    icon: '▦',
    rarity: 'rare',
    group: 'library',
    progress: (c) => ({ value: c.distinctMaps, target: 50 }),
  },
  ...categoryAchievements('easy', '①'),
  ...categoryAchievements('medium', '②'),
  ...categoryAchievements('hard', '③'),
  // Habits
  {
    id: 'tutorial',
    name: tr('achievement.homeworkDone'),
    description: tr('achievement.completeEveryLessonOfThe'),
    icon: '✎',
    rarity: 'common',
    group: 'habits',
    progress: (c) => ({ value: c.tutorialDone ? 1 : 0, target: 1 }),
  },
  {
    id: 'time-1h',
    name: tr('achievement.anHourOfMusic'),
    description: tr('achievement.playForOneHourInTotal'),
    icon: '◷',
    rarity: 'common',
    group: 'habits',
    progress: (c) => ({ value: Math.floor(c.profile.stats.playTimeMs / 60000), target: 60 }),
  },
  {
    id: 'time-5h',
    name: tr('achievement.marathon'),
    description: tr('achievement.playForFiveHoursInTotal'),
    icon: '◶',
    rarity: 'rare',
    group: 'habits',
    progress: (c) => ({ value: Math.floor(c.profile.stats.playTimeMs / 60000), target: 300 }),
  },
  {
    id: 'streak-3',
    name: tr('achievement.threeNightsInARow'),
    description: tr('achievement.playThreeDaysInARow'),
    icon: '③',
    rarity: 'common',
    group: 'habits',
    progress: (c) => ({ value: bestStreak(c), target: 3 }),
  },
  {
    id: 'streak-7',
    name: tr('achievement.aWeekBehindTheDecks'),
    description: tr('achievement.playSevenDaysInARow'),
    icon: '⑦',
    rarity: 'epic',
    group: 'habits',
    progress: (c) => ({ value: bestStreak(c), target: 7 }),
  },
  {
    id: 'night',
    name: tr('achievement.afterClosingTime'),
    description: tr('achievement.finishASongBetweenMidnightAnd'),
    icon: '☾',
    rarity: 'rare',
    group: 'habits',
    hidden: true,
    progress: stat('nightPlays', 1),
  },
];

function bestStreak(c: AchievementContext): number {
  return Math.max(streak(c.profile.days, c.today), longestStreak(c.profile.days));
}

export const achievementById = (id: string): Achievement | undefined =>
  ACHIEVEMENTS.find((a) => a.id === id);

export function progressOf(a: Achievement, ctx: AchievementContext): Progress {
  const p = a.progress(ctx);
  return { value: Math.min(p.value, p.target), target: p.target };
}

/**
 * Achievements reached and not yet stored: returns the profile with them stamped (date =
 * `ctx.today`) and the list, in definition order.
 */
export function evaluate(ctx: AchievementContext): {
  profile: PlayerProfile;
  unlocked: Achievement[];
} {
  const unlocked = ACHIEVEMENTS.filter((a) => {
    if (a.id in ctx.profile.achievements) return false;
    const p = a.progress(ctx);
    return p.value >= p.target;
  });
  if (unlocked.length === 0) return { profile: ctx.profile, unlocked };
  const date = ctx.today.toISOString();
  const achievements = { ...ctx.profile.achievements };
  for (const a of unlocked) achievements[a.id] = date;
  return { profile: { ...ctx.profile, achievements }, unlocked };
}

/** Completion per category: difficulties finished at least once over the playable ones. */
export function completionOf(
  diffs: readonly {
    id: string;
    category: Category;
    playable: readonly unknown[];
    created?: boolean;
  }[],
  book: RecordBook,
): Record<Category, Completion> {
  const played = playedDiffs(book);
  const out = Object.fromEntries(CATEGORIES.map((c) => [c, { done: 0, total: 0 }])) as Record<
    Category,
    Completion
  >;
  for (const d of diffs) {
    // The player's own maps do not count: making one would undo a completed category.
    if (d.playable.length === 0 || d.created) continue;
    out[d.category].total++;
    if (played.has(d.id)) out[d.category].done++;
  }
  return out;
}

/** Difficulty ids with at least one finished play (any profile). */
export function playedDiffs(book: RecordBook): Set<string> {
  const s = new Set<string>();
  for (const key of Object.keys(book.charts)) s.add(key.slice(0, key.lastIndexOf(':')));
  return s;
}
