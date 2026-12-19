/**
 * The interactive tutorial (M11): lessons, the small charts of their exercises and the goal
 * each exercise asks for. Pure data and logic; the screen plays the charts with the normal
 * game session (with a synthesised beat), optionally as a demonstration that plays itself.
 */
import type {
  ChartNote,
  ChartScratch,
  FaderEvent,
  Lane,
  ScratchSegment,
  TimingEntry,
} from '../chart/types';
import type { Profile } from '../convert/params';
import { EUPHORIA_RULES } from '../game/euphoria';
import type { JudgeEvent, JudgeWindows } from '../game/judge';
import { SCORE_RULES } from '../game/score';

export const TUTORIAL_BPM = 100;
const BEAT = 60000 / TUTORIAL_BPM;
/** Exercises start after one bar of drums. */
const START_BEAT = 4;

export interface TutorialChart {
  notes: ChartNote[];
  scratches: ChartScratch[];
  scratchSegments: ScratchSegment[];
  fader: FaderEvent[];
  euphoria: { start: number; end: number }[];
  timing: TimingEntry[];
  profile: Profile;
  bpm: number;
  /** Length of the backing beat. */
  bars: number;
}

export type Goal =
  /** Hit at least `count` notes on every lane. */
  | { kind: 'lanes'; count: number }
  /** Hit `count` notes; `good: false` = only Perfect and Great count. */
  | { kind: 'hits'; count: number; good: boolean }
  | { kind: 'combo'; count: number }
  | { kind: 'holds'; count: number }
  | { kind: 'chords'; count: number }
  | { kind: 'scratches'; count: number }
  | { kind: 'fader'; count: number }
  | { kind: 'euphoria' }
  /** Judged at the end: accuracy at least `min` (0..1). */
  | { kind: 'accuracy'; min: number };

export interface LessonContext {
  /** Keyboard keys of the three lanes, as shown to the player ("S / J"). */
  laneKeys: [string, string, string];
  windows: JudgeWindows;
  timingLabel: string;
}

export interface Lesson {
  id: string;
  title: string;
  /** Paragraphs; `**bold**` is highlighted by the screen. */
  body: (c: LessonContext) => string[];
  /** A demonstration the game plays by itself: of the exercise (`true`) or of its own chart. */
  demo?: true | (() => TutorialChart);
  /** Labels on the HUD during the demonstration (interface lesson). */
  callouts?: boolean;
  practice?: {
    chart: () => TutorialChart;
    goal: Goal;
    /** Shown above the track during the exercise. */
    tip: string;
  };
}

// --- chart building ---------------------------------------------------------------------

class ChartBuilder {
  private readonly c: TutorialChart;
  private ids = 0;
  constructor(bars: number, profile: Profile = 'medium') {
    this.c = {
      notes: [],
      scratches: [],
      scratchSegments: [],
      fader: [],
      euphoria: [],
      timing: [{ time: 0, beatLength: BEAT, meter: 4, kiai: false }],
      profile,
      bpm: TUTORIAL_BPM,
      bars,
    };
  }
  private id(p: string) {
    return `${p}${this.ids++}`;
  }
  /** Beats are counted from the first exercise beat (after the drum bar). */
  static t(beat: number) {
    return Math.round((START_BEAT + beat) * BEAT);
  }
  note(beat: number, lane: Lane, holdBeats?: number) {
    const time = ChartBuilder.t(beat);
    this.c.notes.push({
      id: this.id('n'),
      time,
      lane,
      ...(holdBeats ? { endTime: ChartBuilder.t(beat + holdBeats) } : {}),
    });
    return this;
  }
  /** A scratch segment on `lane` with one stroke per entry of `dirs`, every `step` beats. */
  scratch(beat: number, lane: 0 | 2, dirs: ChartScratch['dir'][], step = 1) {
    const segmentId = this.id('s');
    this.c.scratchSegments.push({
      id: segmentId,
      start: ChartBuilder.t(beat - 0.5),
      end: ChartBuilder.t(beat + (dirs.length - 1) * step + 0.5),
      sample: { source: 'builtin', name: 'ahh' },
    });
    dirs.forEach((dir, i) =>
      this.c.scratches.push({
        id: this.id('k'),
        time: ChartBuilder.t(beat + i * step),
        lane,
        dir,
        segmentId,
      }),
    );
    return this;
  }
  fader(beat: number, to: FaderEvent['to'], spikeBackTo?: FaderEvent['to']) {
    const time = ChartBuilder.t(beat);
    this.c.fader.push({
      id: this.id('f'),
      time,
      kind: spikeBackTo ? 'spike' : 'move',
      to,
      ...(spikeBackTo ? { returnTo: spikeBackTo, returnTime: ChartBuilder.t(beat + 0.5) } : {}),
    });
    return this;
  }
  euphoria(fromBeat: number, toBeat: number) {
    this.c.euphoria.push({ start: ChartBuilder.t(fromBeat - 0.25), end: ChartBuilder.t(toBeat) });
    return this;
  }
  build(): TutorialChart {
    this.c.notes.sort((a, b) => a.time - b.time || a.lane - b.lane);
    return this.c;
  }
}

/** Lanes that walk 0 1 2 1 0 1 2 …, for simple single-note lines. */
const walk = (i: number): Lane => cycle([0, 1, 2, 1], i);
/** `lanes[i]`, wrapping around. */
const cycle = (lanes: readonly Lane[], i: number): Lane => lanes[i % lanes.length]!;

function interfaceDemo(): TutorialChart {
  const b = new ChartBuilder(12);
  for (let i = 0; i < 16; i++) b.note(i, walk(i));
  b.euphoria(16, 24);
  for (let i = 16; i < 24; i++) b.note(i, (i % 3) as Lane);
  b.note(24, 0, 2).note(26, 2, 2);
  b.scratch(29, 0, ['up', 'down', 'up', 'down']);
  b.fader(34, 'R').fader(38, 'C');
  return b.build();
}

function lanesChart(): TutorialChart {
  const b = new ChartBuilder(12);
  const order: Lane[] = [0, 0, 0, 1, 1, 1, 2, 2, 2, 0, 1, 2, 0, 1, 2, 1, 0, 2];
  order.forEach((lane, i) => b.note(i * 2, lane));
  return b.build();
}

function notesChart(): TutorialChart {
  const b = new ChartBuilder(9);
  for (let i = 0; i < 28; i++) b.note(i, walk(i));
  return b.build();
}

function timingChart(): TutorialChart {
  const b = new ChartBuilder(10);
  for (let i = 0; i < 32; i++) b.note(i, cycle([1, 1, 0, 2], i));
  return b.build();
}

function comboChart(): TutorialChart {
  const b = new ChartBuilder(12);
  // Beats, then some half beats once the hands are warm.
  for (let i = 0; i < 24; i++) b.note(i, walk(i));
  for (let i = 0; i < 32; i++) b.note(24 + i / 2, cycle([0, 1, 2, 1, 2, 1, 0, 1], i));
  return b.build();
}

function holdsChart(): TutorialChart {
  const b = new ChartBuilder(12);
  const lanes: Lane[] = [0, 2, 1, 0, 2, 1, 1, 0];
  lanes.forEach((lane, i) => {
    b.note(i * 4, lane, 2);
    b.note(i * 4 + 3, lane === 1 ? 0 : 1);
  });
  return b.build();
}

function chordsChart(): TutorialChart {
  const b = new ChartBuilder(11);
  const pairs: [Lane, Lane][] = [
    [0, 1],
    [1, 2],
    [0, 2],
    [0, 1],
    [1, 2],
    [0, 2],
    [0, 1],
    [1, 2],
    [0, 2],
    [0, 1],
  ];
  pairs.forEach(([a, c], i) => {
    b.note(i * 3, a).note(i * 3, c);
    b.note(i * 3 + 1.5, i % 2 ? 0 : 2);
  });
  return b.build();
}

function scratchChart(): TutorialChart {
  const b = new ChartBuilder(12);
  b.note(0, 1).note(1, 1).note(2, 1).note(3, 1);
  b.scratch(4, 0, ['up', 'up', 'up', 'up']);
  b.note(8, 1).note(9, 2).note(10, 1).note(11, 2);
  b.scratch(12, 0, ['down', 'down', 'down', 'down']);
  b.note(16, 1).note(17, 0).note(18, 1).note(19, 0);
  b.scratch(20, 2, ['up', 'down', 'up', 'down', 'up', 'down']);
  b.note(26, 1).note(27, 1);
  b.scratch(28, 0, ['any', 'any', 'any', 'any'], 0.5);
  b.note(32, 1).note(33, 2);
  return b.build();
}

function faderChart(): TutorialChart {
  const b = new ChartBuilder(12);
  for (let i = 0; i < 40; i += 2) b.note(i, 1);
  b.fader(4, 'L').fader(10, 'C').fader(16, 'R').fader(22, 'C').fader(28, 'L').fader(31, 'R');
  b.fader(36, 'C');
  return b.build();
}

function euphoriaChart(): TutorialChart {
  const b = new ChartBuilder(15);
  // Two phrases of white notes (half a bar of euphoria), then a stretch to use it.
  b.euphoria(0, 8);
  for (let i = 0; i < 8; i++) b.note(i, walk(i));
  for (let i = 8; i < 12; i++) b.note(i, 1);
  b.euphoria(12, 20);
  for (let i = 12; i < 20; i++) b.note(i, walk(i + 1));
  for (let i = 20; i < 48; i++) b.note(i, walk(i));
  return b.build();
}

function finalChart(): TutorialChart {
  const b = new ChartBuilder(18);
  for (let i = 0; i < 8; i++) b.note(i, walk(i));
  b.note(8, 0).note(8, 2).note(10, 1).note(11, 1).note(12, 0, 2).note(14, 2).note(15, 1);
  b.scratch(16, 2, ['up', 'down', 'up', 'down']);
  b.note(20, 1).note(21, 0).note(22, 1).note(23, 2);
  b.fader(24, 'L');
  b.euphoria(24, 32);
  for (let i = 24; i < 32; i++) b.note(i, cycle([0, 1, 0, 1, 2, 1, 2, 1], i - 24));
  b.fader(32, 'C');
  b.note(32, 0).note(32, 1).note(34, 1).note(34, 2).note(36, 2, 3);
  b.scratch(40, 0, ['down', 'up', 'down', 'up']);
  for (let i = 44; i < 60; i++) b.note(i, walk(i));
  b.fader(52, 'R', 'C');
  b.note(60, 0).note(60, 2);
  return b.build();
}

// --- lessons -----------------------------------------------------------------------------

export const LESSONS: readonly Lesson[] = [
  {
    id: 'welcome',
    title: 'Benvenuto',
    body: (c) => [
      'Spinback trasforma le tue mappe osu!mania in brani da suonare col **giradischi**: tre corsie di note, scratch sul piatto, il crossfader e la manopola degli effetti.',
      `Ti servono i tre tasti colorati del giradischi: **verde**, **rosso** e **blu**. Senza giradischi va bene anche la tastiera: ${c.laneKeys[0]} (verde), ${c.laneKeys[1]} (rosso), ${c.laneKeys[2]} (blu).`,
      'Il tutorial dura pochi minuti: ogni lezione spiega una cosa e poi te la fa provare. Puoi saltare le lezioni e rifarle quando vuoi dal menu principale.',
    ],
  },
  {
    id: 'interface',
    title: 'L’interfaccia',
    body: () => [
      'Ecco una partita che si gioca da sola. Le note scendono lungo la pista verso la **linea di colpo**, in basso, dove stanno i tre pulsanti.',
      'In alto a destra ci sono **punteggio** e **precisione**. Accanto alla pista, a destra, il **moltiplicatore** con la sua barra e la **combo**; a sinistra la barra **Euphoria** e il giudizio di ogni colpo.',
      'In alto a sinistra: titolo del brano e avanzamento. Esc mette in pausa.',
      'Premi «Guarda la dimostrazione» e osserva le etichette sullo schermo.',
    ],
    demo: interfaceDemo,
    callouts: true,
  },
  {
    id: 'lanes',
    title: 'Le corsie',
    body: (c) => [
      'La pista ha tre corsie: **verde** a sinistra, **rossa** al centro, **blu** a destra, come i tasti del giradischi.',
      `Ogni nota dice quale tasto premere: quello del suo colore. Da tastiera: ${c.laneKeys.join(', ')}.`,
      'Prova: premi il tasto giusto quando una nota tocca il suo pulsante. Colpisci almeno 2 note per corsia.',
    ],
    practice: {
      chart: lanesChart,
      goal: { kind: 'lanes', count: 2 },
      tip: 'Premi il tasto del colore della nota quando tocca il pulsante',
    },
  },
  {
    id: 'notes',
    title: 'Le note',
    body: () => [
      'Le note arrivano a tempo con la musica: una per battito, all’inizio. Non serve tenere premuto: un colpo secco quando la nota è sul pulsante.',
      'Se la premi presto o tardi conta lo stesso, ma vale meno; se la lasci passare è un **Miss** e la canzone si ovatta per un attimo.',
      'Guarda prima la dimostrazione, poi prova: colpisci 16 note.',
    ],
    demo: true,
    practice: {
      chart: notesChart,
      goal: { kind: 'hits', count: 16, good: true },
      tip: 'Un colpo per nota, sul battito',
    },
  },
  {
    id: 'timing',
    title: 'Colpire a tempo',
    body: (c) => [
      `Ogni colpo riceve un giudizio secondo quanto sei vicino al momento giusto (precisione «${c.timingLabel}»):`,
      `**Perfect** entro ±${c.windows.perfect} ms · **Great** entro ±${c.windows.great} ms · **Good** entro ±${c.windows.good} ms · oltre è **Miss**.`,
      'Sotto il giudizio vedi se eri in anticipo («presto») o in ritardo («tardi»). Se sei sempre in ritardo o in anticipo, rifai la calibrazione dal menu.',
      'Prova: ottieni 12 Perfect o Great.',
    ],
    practice: {
      chart: timingChart,
      goal: { kind: 'hits', count: 12, good: false },
      tip: 'Ascolta la cassa: le note cadono sui battiti',
    },
  },
  {
    id: 'combo',
    title: 'Combo e moltiplicatore',
    body: () => [
      'Ogni nota colpita di fila aumenta la **combo**; un Miss la azzera.',
      `Ogni ${SCORE_RULES.comboPerStep} note di combo il **moltiplicatore** sale di uno, fino a ×${SCORE_RULES.maxMultiplier}: la barretta accanto lo riempie piano piano. Un errore lo riporta a ×1.`,
      'Prova: arriva a una combo di 20 (moltiplicatore ×3). Verso la fine le note diventano più fitte.',
    ],
    practice: {
      chart: comboChart,
      goal: { kind: 'combo', count: 20 },
      tip: 'Niente errori: la combo riparte da zero',
    },
  },
  {
    id: 'holds',
    title: 'Punteggio e note lunghe',
    body: () => [
      `Una nota vale ${SCORE_RULES.points.perfect} punti se Perfect, ${SCORE_RULES.points.great} se Great, ${SCORE_RULES.points.good} se Good, moltiplicati per il moltiplicatore.`,
      `Le **note lunghe** hanno una scia: premi all’inizio e tieni premuto fino alla fine della scia. Valgono ${SCORE_RULES.holdPoints} punti più ${SCORE_RULES.holdPointsPerSecond} al secondo di durata. Se lasci un attimo prima, la riprendi senza perderla.`,
      'Prova: completa 5 note lunghe.',
    ],
    demo: true,
    practice: {
      chart: holdsChart,
      goal: { kind: 'holds', count: 5 },
      tip: 'Tieni premuto finché la scia non finisce',
    },
  },
  {
    id: 'chords',
    title: 'Accordi',
    body: () => [
      'A volte arrivano due note insieme, sulla stessa riga: è un **accordo**. Premi i due tasti nello stesso momento.',
      'Prova: suona 6 accordi interi.',
    ],
    practice: {
      chart: chordsChart,
      goal: { kind: 'chords', count: 6 },
      tip: 'Due tasti insieme',
    },
  },
  {
    id: 'scratch',
    title: 'Scratch',
    body: () => [
      'Quando la corsia verde o blu si riempie di frecce è un tratto di **scratch**: le frecce grandi bianche sono i colpi da fare sul piatto.',
      'Freccia verso l’alto = gira il piatto **in avanti** (in su), verso il basso = **indietro**. La doppia freccia ▲▼ è libera: basta muovere il piatto. Da tastiera: ↑ e ↓.',
      'A difficoltà Hard ed Expert va tenuto premuto anche il tasto della corsia (verde o blu) mentre giri.',
      'Prova: fai 12 scratch.',
    ],
    demo: true,
    practice: {
      chart: scratchChart,
      goal: { kind: 'scratches', count: 12 },
      tip: 'Freccia su = in avanti, freccia giù = indietro (↑/↓ da tastiera)',
    },
  },
  {
    id: 'fader',
    title: 'Crossfader',
    body: () => [
      'Le corsie ti dicono dove tenere il **crossfader**: quando la **verde** esce a sinistra porta la levetta a sinistra, quando la **blu** esce a destra portala a destra, quando sono tutte vicine tienila al centro. I pulsanti si muovono insieme alla levetta: tienili sulle corsie.',
      'Restare nella zona giusta dà punti in più; nella zona sbagliata la canzone si ovatta. Da tastiera: tieni ← o → (nessuno dei due = centro).',
      'Prova: segui 4 spostamenti.',
    ],
    demo: true,
    practice: {
      chart: faderChart,
      goal: { kind: 'fader', count: 4 },
      tip: 'Verde fuori = sinistra, blu fuori = destra, tutte vicine = centro',
    },
  },
  {
    id: 'euphoria',
    title: 'Euphoria',
    body: () => [
      'Le note **bianche** sono una frase Euphoria, segnata anche dai bordi azzurri della pista. Se la suoni tutta senza errori la barra Euphoria si carica di un quarto; al primo errore le note tornano colorate e la frase è persa.',
      `Con almeno metà barra premi il tasto **Euphoria** del giradischi (o Spazio): il moltiplicatore raddoppia per ${EUPHORIA_RULES.beatsFull / 2} battiti con mezza barra, ${EUPHORIA_RULES.beatsFull} con la barra piena.`,
      'Prova: carica due frasi e attiva Euphoria.',
    ],
    practice: {
      chart: euphoriaChart,
      goal: { kind: 'euphoria' },
      tip: 'Suona le note bianche senza errori, poi premi Euphoria (Spazio)',
    },
  },
  {
    id: 'final',
    title: 'Esercizio finale',
    body: () => [
      'Un pezzo breve con tutto quello che hai visto: note, accordi, una nota lunga, scratch, crossfader ed Euphoria.',
      'Per superarlo serve almeno il **70 %** di precisione. La manopola degli effetti (Q/E da tastiera) compare solo in alcune mappe Hard ed Expert: quando vedi l’onda viola, girala.',
    ],
    practice: {
      chart: finalChart,
      goal: { kind: 'accuracy', min: 0.7 },
      tip: 'Almeno il 70 % di precisione',
    },
  },
  {
    id: 'done',
    title: 'Fatto!',
    body: () => [
      'Hai finito il tutorial. Ora scegli un brano dalla tua libreria con **Gioca**, oppure lascia scegliere al caso con **Partita rapida**.',
      'Se le note ti sembrano sempre in ritardo o in anticipo, passa dalla **Calibrazione**. Le opzioni della pista (velocità, visuale, colori, HUD) sono nelle **Impostazioni**.',
    ],
  },
];

/** The chart of a lesson's demonstration, if it has one. */
export function demoChart(l: Lesson): TutorialChart | null {
  if (!l.demo) return null;
  if (l.demo === true) return l.practice?.chart() ?? null;
  return l.demo();
}

// --- goals -------------------------------------------------------------------------------

export interface GoalProgress {
  value: number;
  target: number;
  done: boolean;
  label: string;
}

export function goalLabel(g: Goal): string {
  switch (g.kind) {
    case 'lanes':
      return `Colpisci ${g.count} note per corsia`;
    case 'hits':
      return g.good ? `Colpisci ${g.count} note` : `Ottieni ${g.count} Perfect o Great`;
    case 'combo':
      return `Arriva a una combo di ${g.count}`;
    case 'holds':
      return `Completa ${g.count} note lunghe`;
    case 'chords':
      return `Suona ${g.count} accordi`;
    case 'scratches':
      return `Fai ${g.count} scratch`;
    case 'fader':
      return `Segui ${g.count} spostamenti del crossfader`;
    case 'euphoria':
      return 'Carica e attiva Euphoria';
    case 'accuracy':
      return `Finisci con almeno il ${Math.round(g.min * 100)} % di precisione`;
  }
}

/** Follows an exercise and tells when its goal is reached. */
export class GoalTracker {
  private readonly laneHits = [0, 0, 0];
  private hits = 0;
  private combo = 0;
  private bestCombo = 0;
  private holds = 0;
  private scratches = 0;
  private faders = 0;
  private euphoria = false;
  private accuracy: number | null = null;
  private readonly chordOf: number[];
  private readonly chordLeft = new Map<number, number>();
  private chords = 0;

  constructor(
    readonly goal: Goal,
    notes: readonly ChartNote[],
  ) {
    // Rows of two or more notes at the same time are chords.
    const byTime = new Map<number, number[]>();
    notes.forEach((n, i) => byTime.set(n.time, [...(byTime.get(n.time) ?? []), i]));
    this.chordOf = notes.map(() => -1);
    for (const group of byTime.values()) {
      if (group.length < 2) continue;
      for (const i of group) this.chordOf[i] = group[0]!;
      this.chordLeft.set(group[0]!, group.length);
    }
  }

  onEvent(e: JudgeEvent, comboAfter: number) {
    this.combo = comboAfter;
    this.bestCombo = Math.max(this.bestCombo, comboAfter);
    if (e.kind === 'hit') {
      if (e.scratch) this.scratches++;
      else if (e.fader) this.faders++;
      else {
        const counts = this.goal.kind !== 'hits' || this.goal.good || e.grade !== 'good';
        if (counts) this.hits++;
        if (e.lane >= 0 && e.lane < 3) this.laneHits[e.lane]!++;
        const chord = this.chordOf[e.note] ?? -1;
        if (chord >= 0) {
          const left = (this.chordLeft.get(chord) ?? 0) - 1;
          this.chordLeft.set(chord, left);
          if (left === 0) this.chords++;
        }
      }
    } else if (e.kind === 'holdDone') this.holds++;
    else if (e.kind === 'miss' && !e.scratch && !e.fader) {
      // A missed note spoils its chord.
      const chord = this.chordOf[e.note] ?? -1;
      if (chord >= 0) this.chordLeft.set(chord, Infinity);
    }
  }

  onEuphoria() {
    this.euphoria = true;
  }

  /** End of the exercise (only the accuracy goal waits for it). */
  finish(accuracy: number) {
    this.accuracy = accuracy;
  }

  progress(): GoalProgress {
    const g = this.goal;
    const label = goalLabel(g);
    const of = (value: number, target: number) => ({
      value: Math.min(value, target),
      target,
      done: value >= target,
      label,
    });
    switch (g.kind) {
      case 'lanes':
        return of(
          this.laneHits.reduce((s, h) => s + Math.min(h, g.count), 0),
          g.count * 3,
        );
      case 'hits':
        return of(this.hits, g.count);
      case 'combo':
        return of(this.bestCombo, g.count);
      case 'holds':
        return of(this.holds, g.count);
      case 'chords':
        return of(this.chords, g.count);
      case 'scratches':
        return of(this.scratches, g.count);
      case 'fader':
        return of(this.faders, g.count);
      case 'euphoria':
        return of(this.euphoria ? 1 : 0, 1);
      case 'accuracy': {
        const pct = Math.round((this.accuracy ?? 0) * 100);
        return {
          value: pct,
          target: Math.round(g.min * 100),
          done: this.accuracy !== null && this.accuracy >= g.min - 1e-9,
          label,
        };
      }
    }
  }

  /** Current combo, for the overlay. */
  get currentCombo(): number {
    return this.combo;
  }
}
