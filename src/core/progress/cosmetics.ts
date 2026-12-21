/**
 * Cosmetics (M12): everything the player can choose for the look of the game, some free,
 * some unlocked by an achievement or a level. A new item is one entry in `COSMETICS`; the
 * screens and the game read the equipped one through `equippedOf`.
 */
import { tr } from '../i18n';
import { levelInfo, type PlayerProfile } from './player';
import type { ModModel } from '../mods/mods';

export type CosmeticKind =
  | 'dj'
  | 'deck'
  | 'location'
  | 'pads'
  | 'hudSkin'
  | 'theme'
  | 'venue'
  | 'noteSkin'
  | 'hitFx'
  | 'avatar'
  | 'title'
  | 'transition';

/** 3D models and looks (M13); the drawing code has one entry for each id. */
export type BuiltinDjId = 'classic' | 'robot' | 'cat' | 'explorer' | 'astronaut';
export type DjId = BuiltinDjId | ModKey;
export type BuiltinDeckId = 'night' | 'wood' | 'candy' | 'neon' | 'gold';
export type BuiltinLocationId = 'club' | 'forest' | 'desert' | 'rooftop';
/** A model brought by a mod: `mod:<mod id>:<entry id>` (see `src-tauri/src/mods.rs`). */
export type ModKey = `mod:${string}`;
export type DeckId = BuiltinDeckId | ModKey;
export type LocationId = BuiltinLocationId | ModKey;
export const isModKey = (id: string): id is ModKey => id.startsWith('mod:');
export type BuiltinPadShape = 'ring' | 'arcade' | 'square' | 'hex';
export type PadShape = BuiltinPadShape | ModKey;
export type HudSkin = 'neon' | 'toy' | 'minimal' | 'lcd';

export type Unlock =
  { type: 'free' } | { type: 'achievement'; id: string } | { type: 'level'; level: number };

/** Menu colours (CSS accents). */
export interface ThemeData {
  accent: string;
  accent2: string;
  accent3: string;
}
/** Show lights in the menu and in game (the euphoria colours stay cyan and white). */
export interface VenueData {
  palette: [number, number, number, number];
}
export type BuiltinNoteShape = 'disc' | 'gem' | 'ring';
export type NoteSkinData = { shape: BuiltinNoteShape | ModKey };
export type HitFxData = { color: 'lane' | 'gold' | 'rainbow' | 'white' };
export interface AvatarData {
  glyph: string;
  from: string;
  to: string;
}
export type TitleData = { text: string };
export type TransitionData = { style: 'zoom' | 'slide' | 'fade' };

interface Base<K extends CosmeticKind, D> {
  id: string;
  kind: K;
  name: string;
  unlock: Unlock;
  data: D;
}

export type Cosmetic =
  | Base<'dj', { dj: DjId }>
  | Base<'deck', { deck: DeckId }>
  | Base<'location', { location: LocationId }>
  | Base<'pads', { pads: PadShape }>
  | Base<'hudSkin', { skin: HudSkin }>
  | Base<'theme', ThemeData>
  | Base<'venue', VenueData>
  | Base<'noteSkin', NoteSkinData>
  | Base<'hitFx', HitFxData>
  | Base<'avatar', AvatarData>
  | Base<'title', TitleData>
  | Base<'transition', TransitionData>;

export type CosmeticOf<K extends CosmeticKind> = Extract<Cosmetic, { kind: K }>;

const free = { type: 'free' } as const;
const ach = (id: string): Unlock => ({ type: 'achievement', id });
const lvl = (level: number): Unlock => ({ type: 'level', level });

export const COSMETIC_KINDS: { kind: CosmeticKind; label: string; hint: string }[] = [
  { kind: 'dj', label: tr('cosmetic.character'), hint: tr('cosmetic.whoIsBehindTheDecksIn') },
  { kind: 'deck', label: tr('cosmetic.turntable'), hint: tr('cosmetic.theBoothAndTheRecordUnder') },
  { kind: 'location', label: tr('cosmetic.venue'), hint: tr('cosmetic.whereTheShowIsInThe') },
  { kind: 'pads', label: tr('cosmetic.pads'), hint: tr('cosmetic.theThreePadsOnTheHit') },
  {
    kind: 'hudSkin',
    label: tr('cosmetic.gameInterface'),
    hint: tr('cosmetic.scoreComboAndBarsWhileYou'),
  },
  { kind: 'avatar', label: tr('cosmetic.avatar'), hint: tr('cosmetic.theSymbolOfYourProfile') },
  { kind: 'title', label: tr('cosmetic.title'), hint: tr('cosmetic.shownUnderYourName') },
  { kind: 'theme', label: tr('cosmetic.menuTheme'), hint: tr('cosmetic.theColoursOfTheMenusAnd') },
  { kind: 'venue', label: tr('cosmetic.showLights'), hint: tr('cosmetic.theColoursOfTheVenues') },
  {
    kind: 'noteSkin',
    label: tr('cosmetic.noteShape'),
    hint: tr('cosmetic.whatTheNotesOnTheTrack'),
  },
  { kind: 'hitFx', label: tr('cosmetic.sparks'), hint: tr('cosmetic.theColourOfTheSparksWhen') },
  {
    kind: 'transition',
    label: tr('cosmetic.transitions'),
    hint: tr('cosmetic.howTheMenuScreensComeIn'),
  },
];

export const COSMETICS: readonly Cosmetic[] = [
  // Characters
  {
    id: 'dj-classic',
    kind: 'dj',
    name: tr('cosmetic.hoodieAndHeadphones'),
    unlock: free,
    data: { dj: 'classic' },
  },
  { id: 'dj-robot', kind: 'dj', name: tr('cosmetic.robot'), unlock: free, data: { dj: 'robot' } },
  { id: 'dj-cat', kind: 'dj', name: tr('cosmetic.cat'), unlock: lvl(4), data: { dj: 'cat' } },
  {
    id: 'dj-explorer',
    kind: 'dj',
    name: tr('cosmetic.explorer'),
    unlock: ach('tutorial'),
    data: { dj: 'explorer' },
  },
  {
    id: 'dj-astronaut',
    kind: 'dj',
    name: tr('cosmetic.astronaut'),
    unlock: lvl(12),
    data: { dj: 'astronaut' },
  },
  // Turntables
  {
    id: 'deck-night',
    kind: 'deck',
    name: tr('cosmetic.night'),
    unlock: free,
    data: { deck: 'night' },
  },
  {
    id: 'deck-wood',
    kind: 'deck',
    name: tr('cosmetic.wood'),
    unlock: free,
    data: { deck: 'wood' },
  },
  {
    id: 'deck-candy',
    kind: 'deck',
    name: tr('cosmetic.candy'),
    unlock: lvl(3),
    data: { deck: 'candy' },
  },
  {
    id: 'deck-neon',
    kind: 'deck',
    name: tr('cosmetic.neon'),
    unlock: ach('scratch-1000'),
    data: { deck: 'neon' },
  },
  {
    id: 'deck-gold',
    kind: 'deck',
    name: tr('cosmetic.gold'),
    unlock: ach('fc-10'),
    data: { deck: 'gold' },
  },
  // Locations
  {
    id: 'loc-club',
    kind: 'location',
    name: tr('cosmetic.club'),
    unlock: free,
    data: { location: 'club' },
  },
  {
    id: 'loc-forest',
    kind: 'location',
    name: tr('cosmetic.forestCamp'),
    unlock: free,
    data: { location: 'forest' },
  },
  {
    id: 'loc-desert',
    kind: 'location',
    name: tr('cosmetic.desertOasis'),
    unlock: lvl(4),
    data: { location: 'desert' },
  },
  {
    id: 'loc-rooftop',
    kind: 'location',
    name: tr('cosmetic.cityRooftop'),
    unlock: lvl(7),
    data: { location: 'rooftop' },
  },
  // Pads
  {
    id: 'pads-ring',
    kind: 'pads',
    name: tr('cosmetic.rings'),
    unlock: free,
    data: { pads: 'ring' },
  },
  {
    id: 'pads-arcade',
    kind: 'pads',
    name: tr('cosmetic.arcade'),
    unlock: free,
    data: { pads: 'arcade' },
  },
  {
    id: 'pads-square',
    kind: 'pads',
    name: tr('cosmetic.squarePads'),
    unlock: lvl(5),
    data: { pads: 'square' },
  },
  {
    id: 'pads-hex',
    kind: 'pads',
    name: tr('cosmetic.hexagons'),
    unlock: ach('combo-500'),
    data: { pads: 'hex' },
  },
  // In-game interface
  {
    id: 'hud-neon',
    kind: 'hudSkin',
    name: tr('cosmetic.neon'),
    unlock: free,
    data: { skin: 'neon' },
  },
  { id: 'hud-toy', kind: 'hudSkin', name: tr('cosmetic.toy'), unlock: free, data: { skin: 'toy' } },
  {
    id: 'hud-minimal',
    kind: 'hudSkin',
    name: tr('cosmetic.minimal'),
    unlock: free,
    data: { skin: 'minimal' },
  },
  {
    id: 'hud-lcd',
    kind: 'hudSkin',
    name: tr('cosmetic.lcdDisplay'),
    unlock: lvl(6),
    data: { skin: 'lcd' },
  },
  // Themes
  {
    id: 'theme-neon',
    kind: 'theme',
    name: tr('cosmetic.neon'),
    unlock: free,
    data: { accent: '#ff3da6', accent2: '#3de1ff', accent3: '#8a5cff' },
  },
  {
    id: 'theme-mono',
    kind: 'theme',
    name: tr('cosmetic.blackAndWhite'),
    unlock: free,
    data: { accent: '#f2f2f2', accent2: '#9aa4b8', accent3: '#5b6275' },
  },
  {
    id: 'theme-sunset',
    kind: 'theme',
    name: tr('cosmetic.sunset'),
    unlock: lvl(5),
    data: { accent: '#ff7a3d', accent2: '#ffd34a', accent3: '#c2417a' },
  },
  {
    id: 'theme-aqua',
    kind: 'theme',
    name: tr('cosmetic.lagoon'),
    unlock: ach('fc-1'),
    data: { accent: '#2ee6c5', accent2: '#3d9bff', accent3: '#1f5fd1' },
  },
  {
    id: 'theme-gold',
    kind: 'theme',
    name: tr('cosmetic.gold'),
    unlock: ach('combo-1000'),
    data: { accent: '#ffc93d', accent2: '#fff1b8', accent3: '#b8860b' },
  },
  // Venue lights
  {
    id: 'venue-club',
    kind: 'venue',
    name: tr('cosmetic.club'),
    unlock: free,
    data: { palette: [0xff3da6, 0x3de1ff, 0x8a5cff, 0xffd34a] },
  },
  {
    id: 'venue-sunset',
    kind: 'venue',
    name: tr('cosmetic.sunset'),
    unlock: lvl(3),
    data: { palette: [0xff7a3d, 0xffd34a, 0xff3d6e, 0xc2417a] },
  },
  {
    id: 'venue-ice',
    kind: 'venue',
    name: tr('cosmetic.ice'),
    unlock: ach('notes-10k'),
    data: { palette: [0x9ff7ff, 0x3d9bff, 0xffffff, 0x6f7dff] },
  },
  {
    id: 'venue-forest',
    kind: 'venue',
    name: tr('cosmetic.forest'),
    unlock: lvl(10),
    data: { palette: [0x39ff8f, 0xb6ff3d, 0x2ee6c5, 0xffd34a] },
  },
  {
    id: 'venue-gold',
    kind: 'venue',
    name: tr('cosmetic.gold'),
    unlock: ach('fc-10'),
    data: { palette: [0xffc93d, 0xfff1b8, 0xff9a3d, 0xffe066] },
  },
  // Note shapes
  {
    id: 'note-disc',
    kind: 'noteSkin',
    name: tr('cosmetic.disc'),
    unlock: free,
    data: { shape: 'disc' },
  },
  {
    id: 'note-gem',
    kind: 'noteSkin',
    name: tr('cosmetic.gem'),
    unlock: lvl(8),
    data: { shape: 'gem' },
  },
  {
    id: 'note-ring',
    kind: 'noteSkin',
    name: tr('cosmetic.ring'),
    unlock: ach('combo-500'),
    data: { shape: 'ring' },
  },
  // Sparks
  {
    id: 'fx-lane',
    kind: 'hitFx',
    name: tr('cosmetic.laneColour'),
    unlock: free,
    data: { color: 'lane' },
  },
  {
    id: 'fx-white',
    kind: 'hitFx',
    name: tr('cosmetic.white'),
    unlock: free,
    data: { color: 'white' },
  },
  {
    id: 'fx-gold',
    kind: 'hitFx',
    name: tr('cosmetic.gold'),
    unlock: ach('acc-98'),
    data: { color: 'gold' },
  },
  {
    id: 'fx-rainbow',
    kind: 'hitFx',
    name: tr('cosmetic.rainbow'),
    unlock: lvl(15),
    data: { color: 'rainbow' },
  },
  // Avatars
  {
    id: 'av-note',
    kind: 'avatar',
    name: tr('cosmetic.note'),
    unlock: free,
    data: { glyph: '♪', from: '#ff3da6', to: '#8a5cff' },
  },
  {
    id: 'av-disc',
    kind: 'avatar',
    name: tr('cosmetic.vinyl'),
    unlock: free,
    data: { glyph: '◉', from: '#3de1ff', to: '#3d5bff' },
  },
  {
    id: 'av-star',
    kind: 'avatar',
    name: tr('cosmetic.star'),
    unlock: free,
    data: { glyph: '✦', from: '#ffd34a', to: '#ff7a3d' },
  },
  {
    id: 'av-wave',
    kind: 'avatar',
    name: tr('cosmetic.wave'),
    unlock: free,
    data: { glyph: '≋', from: '#39ff8f', to: '#2e9bff' },
  },
  {
    id: 'av-bolt',
    kind: 'avatar',
    name: tr('cosmetic.lightning'),
    unlock: ach('plays-50'),
    data: { glyph: 'ϟ', from: '#fff04a', to: '#ff3d6e' },
  },
  {
    id: 'av-moon',
    kind: 'avatar',
    name: tr('cosmetic.moon'),
    unlock: ach('night'),
    data: { glyph: '☾', from: '#6f7dff', to: '#1c1452' },
  },
  {
    id: 'av-crown',
    kind: 'avatar',
    name: tr('cosmetic.crown'),
    unlock: ach('perfect-run'),
    data: { glyph: '♛', from: '#ffc93d', to: '#b8860b' },
  },
  {
    id: 'av-diamond',
    kind: 'avatar',
    name: tr('cosmetic.diamond'),
    unlock: lvl(20),
    data: { glyph: '◆', from: '#9ff7ff', to: '#3d9bff' },
  },
  // Titles
  {
    id: 'title-rookie',
    kind: 'title',
    name: tr('cosmetic.beginner'),
    unlock: free,
    data: { text: tr('cosmetic.beginner') },
  },
  {
    id: 'title-student',
    kind: 'title',
    name: tr('cosmetic.keenStudent'),
    unlock: ach('tutorial'),
    data: { text: tr('cosmetic.keenStudent') },
  },
  {
    id: 'title-resident',
    kind: 'title',
    name: tr('cosmetic.residentDj'),
    unlock: ach('plays-10'),
    data: { text: tr('cosmetic.residentDj') },
  },
  {
    id: 'title-scratch',
    kind: 'title',
    name: tr('cosmetic.scratchKing'),
    unlock: ach('scratch-1000'),
    data: { text: tr('cosmetic.scratchKing') },
  },
  {
    id: 'title-steady',
    kind: 'title',
    name: tr('cosmetic.steadyHand'),
    unlock: ach('acc-95'),
    data: { text: tr('cosmetic.steadyHand') },
  },
  {
    id: 'title-unstoppable',
    kind: 'title',
    name: tr('cosmetic.unstoppable'),
    unlock: ach('combo-1000'),
    data: { text: tr('cosmetic.unstoppable') },
  },
  {
    id: 'title-marathon',
    kind: 'title',
    name: tr('cosmetic.marathoner'),
    unlock: ach('time-5h'),
    data: { text: tr('cosmetic.marathoner') },
  },
  {
    id: 'title-headliner',
    kind: 'title',
    name: tr('cosmetic.headliner'),
    unlock: lvl(25),
    data: { text: tr('cosmetic.headliner') },
  },
  {
    id: 'title-legend',
    kind: 'title',
    name: tr('cosmetic.legend'),
    unlock: ach('perfect-run'),
    data: { text: tr('cosmetic.legend') },
  },
  // Menu transitions
  {
    id: 'tr-zoom',
    kind: 'transition',
    name: tr('cosmetic.depth'),
    unlock: free,
    data: { style: 'zoom' },
  },
  {
    id: 'tr-slide',
    kind: 'transition',
    name: tr('cosmetic.slide'),
    unlock: free,
    data: { style: 'slide' },
  },
  {
    id: 'tr-fade',
    kind: 'transition',
    name: tr('cosmetic.fade'),
    unlock: free,
    data: { style: 'fade' },
  },
];

/** Turntables and venues of the active mods; replaced whenever the mods change. */
let modItems: Cosmetic[] = [];

/** Which mod models the player can choose now (free, listed after the built-in ones). */
export function setModCosmetics(models: readonly ModModel[]): void {
  modItems = models.flatMap((m): Cosmetic[] => {
    if (!isModKey(m.key)) return [];
    const name = `${m.modName}: ${m.name}`;
    if (m.kind === 'deck')
      return [{ id: m.key, kind: 'deck', name, unlock: free, data: { deck: m.key } }];
    if (m.kind === 'venue')
      return [{ id: m.key, kind: 'location', name, unlock: free, data: { location: m.key } }];
    if (m.kind === 'character')
      return [{ id: m.key, kind: 'dj', name, unlock: free, data: { dj: m.key } }];
    if (m.kind === 'pad')
      return [{ id: m.key, kind: 'pads', name, unlock: free, data: { pads: m.key } }];
    if (m.kind === 'note')
      return [{ id: m.key, kind: 'noteSkin', name, unlock: free, data: { shape: m.key } }];
    return [];
  });
}

const allCosmetics = (): readonly Cosmetic[] => [...COSMETICS, ...modItems];

export const cosmeticsOf = <K extends CosmeticKind>(kind: K): CosmeticOf<K>[] =>
  allCosmetics().filter((c): c is CosmeticOf<K> => c.kind === kind);

export const cosmeticById = (id: string): Cosmetic | undefined =>
  allCosmetics().find((c) => c.id === id);

export function isUnlocked(c: Cosmetic, p: PlayerProfile): boolean {
  switch (c.unlock.type) {
    case 'free':
      return true;
    case 'achievement':
      return c.unlock.id in p.achievements;
    case 'level':
      return levelInfo(p.xp).level >= c.unlock.level;
  }
}

/** The equipped item of a kind: the chosen one if it is still unlocked, else the default. */
export function equippedOf<K extends CosmeticKind>(p: PlayerProfile, kind: K): CosmeticOf<K> {
  const all = cosmeticsOf(kind);
  const chosen = all.find((c) => c.id === p.equipped[kind]);
  return chosen && isUnlocked(chosen, p) ? chosen : all[0]!;
}

/** Items that `after` unlocks and `before` did not (shown on the results screen). */
export function newlyUnlocked(before: PlayerProfile, after: PlayerProfile): Cosmetic[] {
  return COSMETICS.filter((c) => !isUnlocked(c, before) && isUnlocked(c, after));
}

/** The next items that a level above this one unlocks; null = none left. */
export function nextLevelReward(level: number): { level: number; items: Cosmetic[] } | null {
  const at = (c: Cosmetic) => (c.unlock.type === 'level' ? c.unlock.level : 0);
  const next = Math.min(...COSMETICS.map(at).filter((l) => l > level));
  return Number.isFinite(next)
    ? { level: next, items: COSMETICS.filter((c) => at(c) === next) }
    : null;
}

/** The player's look in game: scene, track and interface. */
export interface GameLook {
  dj: DjId;
  deck: DeckId;
  location: LocationId;
  pads: PadShape;
  hudSkin: HudSkin;
  venuePalette: readonly number[];
  noteShape: NoteSkinData['shape'];
  sparkColor: HitFxData['color'];
}

/** What the game reads from the equipped cosmetics. */
export function gameLookOf(p: PlayerProfile): GameLook {
  return {
    dj: equippedOf(p, 'dj').data.dj,
    deck: equippedOf(p, 'deck').data.deck,
    location: equippedOf(p, 'location').data.location,
    pads: equippedOf(p, 'pads').data.pads,
    hudSkin: equippedOf(p, 'hudSkin').data.skin,
    venuePalette: equippedOf(p, 'venue').data.palette,
    noteShape: equippedOf(p, 'noteSkin').data.shape,
    sparkColor: equippedOf(p, 'hitFx').data.color,
  };
}

/** `#rrggbb` → 0xrrggbb (for the 3D scenes). */
export const hexColor = (css: string): number => parseInt(css.replace('#', ''), 16) || 0;
