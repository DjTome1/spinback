/**
 * Cosmetics (M12): everything the player can choose for the look of the game, some free,
 * some unlocked by an achievement or a level. A new item is one entry in `COSMETICS`; the
 * screens and the game read the equipped one through `equippedOf`.
 */
import { levelInfo, type PlayerProfile } from './player';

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
export type DjId = 'classic' | 'robot' | 'cat' | 'explorer' | 'astronaut';
export type DeckId = 'night' | 'wood' | 'candy' | 'neon' | 'gold';
export type LocationId = 'club' | 'forest' | 'desert' | 'rooftop';
export type PadShape = 'ring' | 'arcade' | 'square' | 'hex';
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
export type NoteSkinData = { shape: 'disc' | 'gem' | 'ring' };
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
  { kind: 'dj', label: 'Personaggio', hint: 'Chi sta alla console, nel menu e in partita' },
  { kind: 'deck', label: 'Giradischi', hint: 'La console e il disco sotto i pulsanti della pista' },
  { kind: 'location', label: 'Location', hint: 'Dove si suona, nel menu e in partita' },
  { kind: 'pads', label: 'Pulsanti', hint: 'I tre pulsanti sulla linea di colpo' },
  { kind: 'hudSkin', label: 'Interfaccia di gioco', hint: 'Punteggio, combo e barre in partita' },
  { kind: 'avatar', label: 'Avatar', hint: 'Il simbolo del tuo profilo' },
  { kind: 'title', label: 'Titolo', hint: 'Compare sotto il tuo nome' },
  { kind: 'theme', label: 'Tema del menu', hint: 'I colori dei menu e delle luci al neon' },
  { kind: 'venue', label: 'Luci dello show', hint: 'I colori di fari e lampadine della location' },
  { kind: 'noteSkin', label: 'Forma delle note', hint: 'Come sono fatte le note sulla pista' },
  { kind: 'hitFx', label: 'Scintille', hint: 'Il colore delle scintille quando colpisci' },
  { kind: 'transition', label: 'Transizioni', hint: 'Come entrano le schermate del menu' },
];

export const COSMETICS: readonly Cosmetic[] = [
  // Characters
  { id: 'dj-classic', kind: 'dj', name: 'Felpa e cuffie', unlock: free, data: { dj: 'classic' } },
  { id: 'dj-robot', kind: 'dj', name: 'Robot', unlock: free, data: { dj: 'robot' } },
  { id: 'dj-cat', kind: 'dj', name: 'Gatto', unlock: lvl(4), data: { dj: 'cat' } },
  {
    id: 'dj-explorer',
    kind: 'dj',
    name: 'Esploratore',
    unlock: ach('tutorial'),
    data: { dj: 'explorer' },
  },
  {
    id: 'dj-astronaut',
    kind: 'dj',
    name: 'Astronauta',
    unlock: lvl(12),
    data: { dj: 'astronaut' },
  },
  // Turntables
  { id: 'deck-night', kind: 'deck', name: 'Notte', unlock: free, data: { deck: 'night' } },
  { id: 'deck-wood', kind: 'deck', name: 'Legno', unlock: free, data: { deck: 'wood' } },
  { id: 'deck-candy', kind: 'deck', name: 'Caramella', unlock: lvl(3), data: { deck: 'candy' } },
  {
    id: 'deck-neon',
    kind: 'deck',
    name: 'Neon',
    unlock: ach('scratch-1000'),
    data: { deck: 'neon' },
  },
  { id: 'deck-gold', kind: 'deck', name: 'Oro', unlock: ach('fc-10'), data: { deck: 'gold' } },
  // Locations
  { id: 'loc-club', kind: 'location', name: 'Club', unlock: free, data: { location: 'club' } },
  {
    id: 'loc-forest',
    kind: 'location',
    name: 'Campo nel bosco',
    unlock: free,
    data: { location: 'forest' },
  },
  {
    id: 'loc-desert',
    kind: 'location',
    name: 'Oasi nel deserto',
    unlock: lvl(4),
    data: { location: 'desert' },
  },
  {
    id: 'loc-rooftop',
    kind: 'location',
    name: 'Terrazza in città',
    unlock: lvl(7),
    data: { location: 'rooftop' },
  },
  // Pads
  { id: 'pads-ring', kind: 'pads', name: 'Anelli', unlock: free, data: { pads: 'ring' } },
  { id: 'pads-arcade', kind: 'pads', name: 'Sala giochi', unlock: free, data: { pads: 'arcade' } },
  {
    id: 'pads-square',
    kind: 'pads',
    name: 'Pad quadrati',
    unlock: lvl(5),
    data: { pads: 'square' },
  },
  {
    id: 'pads-hex',
    kind: 'pads',
    name: 'Esagoni',
    unlock: ach('combo-500'),
    data: { pads: 'hex' },
  },
  // In-game interface
  { id: 'hud-neon', kind: 'hudSkin', name: 'Neon', unlock: free, data: { skin: 'neon' } },
  { id: 'hud-toy', kind: 'hudSkin', name: 'Giocattolo', unlock: free, data: { skin: 'toy' } },
  { id: 'hud-minimal', kind: 'hudSkin', name: 'Minimale', unlock: free, data: { skin: 'minimal' } },
  { id: 'hud-lcd', kind: 'hudSkin', name: 'Display LCD', unlock: lvl(6), data: { skin: 'lcd' } },
  // Themes
  {
    id: 'theme-neon',
    kind: 'theme',
    name: 'Neon',
    unlock: free,
    data: { accent: '#ff3da6', accent2: '#3de1ff', accent3: '#8a5cff' },
  },
  {
    id: 'theme-mono',
    kind: 'theme',
    name: 'Bianco e nero',
    unlock: free,
    data: { accent: '#f2f2f2', accent2: '#9aa4b8', accent3: '#5b6275' },
  },
  {
    id: 'theme-sunset',
    kind: 'theme',
    name: 'Tramonto',
    unlock: lvl(5),
    data: { accent: '#ff7a3d', accent2: '#ffd34a', accent3: '#c2417a' },
  },
  {
    id: 'theme-aqua',
    kind: 'theme',
    name: 'Laguna',
    unlock: ach('fc-1'),
    data: { accent: '#2ee6c5', accent2: '#3d9bff', accent3: '#1f5fd1' },
  },
  {
    id: 'theme-gold',
    kind: 'theme',
    name: 'Oro',
    unlock: ach('combo-1000'),
    data: { accent: '#ffc93d', accent2: '#fff1b8', accent3: '#b8860b' },
  },
  // Venue lights
  {
    id: 'venue-club',
    kind: 'venue',
    name: 'Club',
    unlock: free,
    data: { palette: [0xff3da6, 0x3de1ff, 0x8a5cff, 0xffd34a] },
  },
  {
    id: 'venue-sunset',
    kind: 'venue',
    name: 'Tramonto',
    unlock: lvl(3),
    data: { palette: [0xff7a3d, 0xffd34a, 0xff3d6e, 0xc2417a] },
  },
  {
    id: 'venue-ice',
    kind: 'venue',
    name: 'Ghiaccio',
    unlock: ach('notes-10k'),
    data: { palette: [0x9ff7ff, 0x3d9bff, 0xffffff, 0x6f7dff] },
  },
  {
    id: 'venue-forest',
    kind: 'venue',
    name: 'Bosco',
    unlock: lvl(10),
    data: { palette: [0x39ff8f, 0xb6ff3d, 0x2ee6c5, 0xffd34a] },
  },
  {
    id: 'venue-gold',
    kind: 'venue',
    name: 'Oro',
    unlock: ach('fc-10'),
    data: { palette: [0xffc93d, 0xfff1b8, 0xff9a3d, 0xffe066] },
  },
  // Note shapes
  { id: 'note-disc', kind: 'noteSkin', name: 'Disco', unlock: free, data: { shape: 'disc' } },
  { id: 'note-gem', kind: 'noteSkin', name: 'Gemma', unlock: lvl(8), data: { shape: 'gem' } },
  {
    id: 'note-ring',
    kind: 'noteSkin',
    name: 'Anello',
    unlock: ach('combo-500'),
    data: { shape: 'ring' },
  },
  // Sparks
  {
    id: 'fx-lane',
    kind: 'hitFx',
    name: 'Colore della corsia',
    unlock: free,
    data: { color: 'lane' },
  },
  { id: 'fx-white', kind: 'hitFx', name: 'Bianche', unlock: free, data: { color: 'white' } },
  { id: 'fx-gold', kind: 'hitFx', name: 'Oro', unlock: ach('acc-98'), data: { color: 'gold' } },
  {
    id: 'fx-rainbow',
    kind: 'hitFx',
    name: 'Arcobaleno',
    unlock: lvl(15),
    data: { color: 'rainbow' },
  },
  // Avatars
  {
    id: 'av-note',
    kind: 'avatar',
    name: 'Nota',
    unlock: free,
    data: { glyph: '♪', from: '#ff3da6', to: '#8a5cff' },
  },
  {
    id: 'av-disc',
    kind: 'avatar',
    name: 'Vinile',
    unlock: free,
    data: { glyph: '◉', from: '#3de1ff', to: '#3d5bff' },
  },
  {
    id: 'av-star',
    kind: 'avatar',
    name: 'Stella',
    unlock: free,
    data: { glyph: '✦', from: '#ffd34a', to: '#ff7a3d' },
  },
  {
    id: 'av-wave',
    kind: 'avatar',
    name: 'Onda',
    unlock: free,
    data: { glyph: '≋', from: '#39ff8f', to: '#2e9bff' },
  },
  {
    id: 'av-bolt',
    kind: 'avatar',
    name: 'Fulmine',
    unlock: ach('plays-50'),
    data: { glyph: 'ϟ', from: '#fff04a', to: '#ff3d6e' },
  },
  {
    id: 'av-moon',
    kind: 'avatar',
    name: 'Luna',
    unlock: ach('night'),
    data: { glyph: '☾', from: '#6f7dff', to: '#1c1452' },
  },
  {
    id: 'av-crown',
    kind: 'avatar',
    name: 'Corona',
    unlock: ach('perfect-run'),
    data: { glyph: '♛', from: '#ffc93d', to: '#b8860b' },
  },
  {
    id: 'av-diamond',
    kind: 'avatar',
    name: 'Diamante',
    unlock: lvl(20),
    data: { glyph: '◆', from: '#9ff7ff', to: '#3d9bff' },
  },
  // Titles
  {
    id: 'title-rookie',
    kind: 'title',
    name: 'Principiante',
    unlock: free,
    data: { text: 'Principiante' },
  },
  {
    id: 'title-student',
    kind: 'title',
    name: 'Allievo diligente',
    unlock: ach('tutorial'),
    data: { text: 'Allievo diligente' },
  },
  {
    id: 'title-resident',
    kind: 'title',
    name: 'DJ resident',
    unlock: ach('plays-10'),
    data: { text: 'DJ resident' },
  },
  {
    id: 'title-scratch',
    kind: 'title',
    name: 'Re dello scratch',
    unlock: ach('scratch-1000'),
    data: { text: 'Re dello scratch' },
  },
  {
    id: 'title-steady',
    kind: 'title',
    name: 'Mano ferma',
    unlock: ach('acc-95'),
    data: { text: 'Mano ferma' },
  },
  {
    id: 'title-unstoppable',
    kind: 'title',
    name: 'Inarrestabile',
    unlock: ach('combo-1000'),
    data: { text: 'Inarrestabile' },
  },
  {
    id: 'title-marathon',
    kind: 'title',
    name: 'Maratoneta',
    unlock: ach('time-5h'),
    data: { text: 'Maratoneta' },
  },
  {
    id: 'title-headliner',
    kind: 'title',
    name: 'Headliner',
    unlock: lvl(25),
    data: { text: 'Headliner' },
  },
  {
    id: 'title-legend',
    kind: 'title',
    name: 'Leggenda',
    unlock: ach('perfect-run'),
    data: { text: 'Leggenda' },
  },
  // Menu transitions
  {
    id: 'tr-zoom',
    kind: 'transition',
    name: 'Profondità',
    unlock: free,
    data: { style: 'zoom' },
  },
  {
    id: 'tr-slide',
    kind: 'transition',
    name: 'Scorrimento',
    unlock: free,
    data: { style: 'slide' },
  },
  { id: 'tr-fade', kind: 'transition', name: 'Dissolvenza', unlock: free, data: { style: 'fade' } },
];

export const cosmeticsOf = <K extends CosmeticKind>(kind: K): CosmeticOf<K>[] =>
  COSMETICS.filter((c): c is CosmeticOf<K> => c.kind === kind);

export const cosmeticById = (id: string): Cosmetic | undefined =>
  COSMETICS.find((c) => c.id === id);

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
