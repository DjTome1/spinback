import type { StepId } from '../../core/controller/wizard';

export interface StepText {
  title: string;
  instruction: string;
  durationMs: number;
}

const HOLD_MS = 2500;
const MOVE_MS = 3000;

const button = (name: string): StepText => ({
  title: `Tasto ${name}`,
  instruction: `Tieni premuto SOLO il tasto ${name} per tutta la registrazione (puoi iniziare già durante il conto alla rovescia). Non toccare nient'altro.`,
  durationMs: HOLD_MS,
});

const dpad = (dir: string): StepText => ({
  title: `Croce direzionale: ${dir}`,
  instruction: `Tieni premuta la croce direzionale verso ${dir.toUpperCase()} per tutta la registrazione.`,
  durationMs: HOLD_MS,
});

export const STEP_TEXT: Record<StepId, StepText> = {
  baseline: {
    title: 'Riposo',
    instruction:
      'Non toccare NIENTE: piatto fermo, nessun tasto premuto, fader e manopola dove sono. Serve a capire quali byte cambiano da soli (rumore).',
    durationMs: 2500,
  },
  green: button('VERDE'),
  red: button('ROSSO'),
  blue: button('BLU'),
  euphoria: button('EUPHORIA'),
  start: button('START'),
  select: button('SELECT'),
  ps: { ...button('PS (quello rotondo al centro)'), title: 'Tasto PS (facoltativo)' },
  up: dpad('su'),
  down: dpad('giù'),
  left: dpad('sinistra'),
  right: dpad('destra'),
  platterFwd: {
    title: 'Piatto: avanti',
    instruction:
      'Gira il piatto in AVANTI (senso orario, come quando il disco suona), con continuità e a velocità diverse, per tutta la registrazione.',
    durationMs: MOVE_MS,
  },
  platterBwd: {
    title: 'Piatto: indietro',
    instruction:
      'Gira il piatto all’INDIETRO (senso antiorario), con continuità e a velocità diverse, per tutta la registrazione.',
    durationMs: MOVE_MS,
  },
  faderL: {
    title: 'Crossfader: tutto a sinistra',
    instruction: 'Porta il crossfader TUTTO A SINISTRA e lascialo lì, fermo.',
    durationMs: 2000,
  },
  faderC: {
    title: 'Crossfader: centro',
    instruction: 'Porta il crossfader al CENTRO e lascialo lì, fermo.',
    durationMs: 2000,
  },
  faderR: {
    title: 'Crossfader: tutto a destra',
    instruction: 'Porta il crossfader TUTTO A DESTRA e lascialo lì, fermo.',
    durationMs: 2000,
  },
  knobSweep: {
    title: 'Manopola effetti',
    instruction:
      'Gira la manopola effetti LENTAMENTE in senso ORARIO per circa un giro, poi torna indietro in senso antiorario. Se ha un fine corsa, vai da un fondo all’altro.',
    durationMs: 8000,
  },
};

export const PREPARE_MS = 1500;
