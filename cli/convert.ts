/**
 * Converter CLI (M2, scratch M5). Read-only: never writes next to the maps.
 *
 *   npm run convert -- "<cartella | .osu | .osz>" [altri percorsi] [opzioni]
 *
 * Opzioni:
 *   --profile=auto|easy|medium|hard|expert|all   profilo (default auto; all = tutti e 4)
 *   --explain        elenca le note tolte (diradamento) e scartate (DP) con il motivo
 *   --summary        niente riga per difficoltà, solo il riepilogo e le mappe problematiche
 *   --scratches      elenca i segmenti di scratch (battute, corsia, colpi, punteggio, motivi,
 *                    ancoraggio del suono); usa l'analisi audio salvata dall'app se c'è
 *                    (%APPDATA%/Spinback/cache/analysis), altrimenti solo i pattern delle note
 *   --fader          elenca gli eventi del crossfader (move/spike, posizioni, motivi)
 *   --limit=N        si ferma dopo N difficoltà
 *   --out=file.json  salva il riepilogo e i problemi in JSON
 */
import { createHash } from 'node:crypto';
import { readdirSync, readFileSync, statSync, writeFileSync } from 'node:fs';
import { basename, dirname, extname, join } from 'node:path';
import { performance } from 'node:perf_hooks';
import { isAnalysis, ANALYSIS_VERSION, type AudioAnalysis } from '../src/core/audio/analysis';
import { convertBeatmap, type ConversionReport } from '../src/core/convert/convert';
import { PROFILES, type Profile } from '../src/core/convert/params';
import { validateChart } from '../src/core/convert/validate';
import { generateChart, type GeneratedChart } from '../src/core/generate/generate';
import { validateFader } from '../src/core/generate/faderGen';
import { validateScratches } from '../src/core/generate/scratchGen';
import { validateExtras } from '../src/core/generate/extrasGen';
import { parseOsu } from '../src/core/osu/parser';
import { ZipFile } from './zipReader';

const SLOW_MS = 200;
const HIGH_DROP_SHARE = 0.1;
const MAX_DEPTH = 4;

interface Options {
  paths: string[];
  profiles: (Profile | 'auto')[];
  explain: boolean;
  summary: boolean;
  scratches: boolean;
  fader: boolean;
  limit: number;
  out?: string;
}

function parseArgs(argv: string[]): Options {
  const opts: Options = {
    paths: [],
    profiles: ['auto'],
    explain: false,
    summary: false,
    scratches: false,
    fader: false,
    limit: Infinity,
  };
  for (const a of argv) {
    const [key, value] = a.startsWith('--')
      ? [a.slice(2).split('=')[0]!, a.split('=')[1]]
      : ['', a];
    switch (key) {
      case '':
        opts.paths.push(value!);
        break;
      case 'profile':
        if (value === 'all') opts.profiles = [...PROFILES];
        else if (value === 'auto' || PROFILES.includes(value as Profile))
          opts.profiles = [value as Profile];
        else throw new Error(`profilo sconosciuto: ${value}`);
        break;
      case 'explain':
        opts.explain = true;
        break;
      case 'summary':
        opts.summary = true;
        break;
      case 'scratches':
        opts.scratches = true;
        break;
      case 'fader':
        opts.fader = true;
        break;
      case 'limit':
        opts.limit = Number(value);
        break;
      case 'out':
        opts.out = value;
        break;
      default:
        throw new Error(`opzione sconosciuta: ${a}`);
    }
  }
  if (opts.paths.length === 0)
    throw new Error('uso: npm run convert -- "<cartella | .osu | .osz>" [opzioni]');
  return opts;
}

interface OsuSource {
  /** Shown to the user: file path, or archive path + entry. */
  label: string;
  read: () => Buffer;
  /** Reads a file next to the .osu (same folder or same archive), null if missing. */
  readSibling: (name: string) => Buffer | null;
}

/** Yields every .osu, including those inside .osz archives. */
function* sources(
  path: string,
  depth = 0,
): Generator<OsuSource | { error: string; label: string }> {
  let st;
  try {
    st = statSync(path);
  } catch (e) {
    yield { label: path, error: String(e) };
    return;
  }
  if (st.isDirectory()) {
    if (depth > MAX_DEPTH) return;
    let names: string[];
    try {
      names = readdirSync(path).sort();
    } catch (e) {
      yield { label: path, error: String(e) };
      return;
    }
    for (const n of names) {
      const ext = extname(n).toLowerCase();
      const child = join(path, n);
      if (ext === '.osu' || ext === '.osz') yield* sources(child, depth + 1);
      else if (!ext || statSafeIsDir(child)) yield* sources(child, depth + 1);
    }
    return;
  }
  const ext = extname(path).toLowerCase();
  if (ext === '.osu')
    yield {
      label: path,
      read: () => readFileSync(path),
      readSibling: (name) => {
        try {
          return readFileSync(join(dirname(path), name));
        } catch {
          return null;
        }
      },
    };
  else if (ext === '.osz') {
    let zip: ZipFile;
    try {
      zip = new ZipFile(path);
    } catch (e) {
      yield { label: path, error: String(e) };
      return;
    }
    try {
      for (const entry of zip.entries) {
        if (extname(entry.name).toLowerCase() !== '.osu') continue;
        yield {
          label: `${path} › ${entry.name}`,
          read: () => zip.extract(entry),
          readSibling: (name) => {
            const want = join(dirname(entry.name), name).replace(/\\/g, '/').toLowerCase();
            const hit = zip.entries.find((e) => e.name.replace(/\\/g, '/').toLowerCase() === want);
            return hit ? zip.extract(hit) : null;
          },
        };
      }
    } finally {
      zip.close();
    }
  }
}

function statSafeIsDir(p: string): boolean {
  try {
    return statSync(p).isDirectory();
  } catch {
    return false;
  }
}

interface Problem {
  label: string;
  profile?: string;
  reasons: string[];
}

/** Analysis saved by the app for this audio file (read-only), null if never played. */
function cachedAnalysis(audio: Buffer | null): AudioAnalysis | null {
  const appData = process.env.APPDATA;
  if (!audio || !appData) return null;
  const md5 = createHash('md5').update(audio).digest('hex');
  const file = join(appData, 'Spinback', 'cache', 'analysis', `${md5}-v${ANALYSIS_VERSION}.json`);
  try {
    const parsed: unknown = JSON.parse(readFileSync(file, 'utf8'));
    return isAnalysis(parsed) ? parsed : null;
  } catch {
    return null;
  }
}

const mmss = (ms: number) => {
  const s = Math.max(0, ms) / 1000;
  return `${Math.floor(s / 60)}:${(s % 60).toFixed(2).padStart(5, '0')}`;
};

function scratchLines(g: GeneratedChart): string[] {
  const out = [
    `    scratch: ${g.scratchSegments.length} segmenti, ${g.scratches.length} colpi, copertura ${(100 * g.scratchCoverage).toFixed(1)}%, note sostituite ${g.scratchReplaced} · ${g.usedAnalysis ? 'con analisi audio' : 'solo pattern (analisi audio non in cache: gioca la mappa una volta nell’app)'}`,
  ];
  for (const s of g.scratchInfo) {
    const lane = s.lane === 0 ? 'verde' : 'blu';
    out.push(
      `    ${s.id.padEnd(4)} ${mmss(s.start)}–${mmss(s.end)} · ${s.beats} battit${s.beats === 1 ? 'o' : 'i'} · ${lane} · ${s.hits} colpi · punteggio ${s.score.toFixed(2)} · ${s.reasons.join(', ')}`,
      `         suono: ${mmss(s.anchorMs)} per ${s.lengthMs} ms — ${s.anchorWhy}`,
    );
  }
  return out;
}

function faderLines(g: GeneratedChart): string[] {
  const moves = g.fader.filter((e) => e.kind === 'move').length;
  const out = [
    `    crossfader: ${moves} move, ${g.fader.length - moves} spike · euphoria: ${g.euphoria.length} frasi · zone effetti: ${g.effects.length}`,
  ];
  for (const f of g.faderInfo)
    out.push(
      `    ${f.id.padEnd(4)} ${mmss(f.time)} · ${f.kind === 'move' ? 'move ' : 'spike'} ${f.from ?? '–'} → ${f.to}${f.kind === 'spike' ? ` → ${f.from}` : ''} · ${f.reasons.join(', ')}`,
    );
  return out;
}

const pct = (n: number, d: number) => (d ? `${((100 * n) / d).toFixed(1)}%` : '-');
const f1 = (n: number) => n.toFixed(1);

function line(label: string, r: ConversionReport, ms: number): string {
  const total = r.notesAfter || 1;
  const lanes = r.laneCounts.map((c) => `${Math.round((100 * c) / total)}`).join('/');
  return [
    `${r.keyCount}K`,
    `${r.profile.padEnd(6)}`,
    `note ${r.notesBefore}→${r.notesAfter}`,
    `NPS ${f1(r.npsBefore.avg)}/${f1(r.npsBefore.peak)}→${f1(r.npsAfter.avg)}/${f1(r.npsAfter.peak)}`,
    `V/R/B ${lanes}%`,
    `jack creati ${r.jacksCreated}`,
    `accordi ${r.chordsBefore}→${r.chordsAfter}`,
    `hold ${r.holdsBefore}→${r.holdsAfter} (corte ${r.holdsShortened}, a tap ${r.holdsToTaps})`,
    `${ms.toFixed(0)} ms`,
    `  ${label}`,
  ].join(' · ');
}

function main() {
  const opts = parseArgs(process.argv.slice(2));
  const seen = new Set<string>();
  const problems: Problem[] = [];
  const profileCount: Record<string, number> = {};
  let difficulties = 0;
  let nonMania = 0;
  let duplicates = 0;
  let conversions = 0;
  let scratchSegments = 0;
  let scratchStrokes = 0;
  let scratchWithAnalysis = 0;
  let faderMoves = 0;
  let faderSpikes = 0;
  let euphoriaPhrases = 0;
  let effectZones = 0;
  let totalMs = 0;
  let maxMs = 0;
  let maxMsLabel = '';
  const newSums = () => ({
    before: 0,
    after: 0,
    thinned: 0,
    chord: 0,
    dropped: 0,
    holdsToTaps: 0,
    jacks: 0,
    lanes: [0, 0, 0],
  });
  const sums: Record<string, ReturnType<typeof newSums>> = {};
  const started = performance.now();

  outer: for (const root of opts.paths) {
    for (const src of sources(root)) {
      if ('error' in src) {
        problems.push({ label: src.label, reasons: [`lettura: ${src.error}`] });
        continue;
      }
      if (difficulties >= opts.limit) break outer;
      let bytes: Buffer;
      let map;
      try {
        bytes = src.read();
        map = parseOsu(bytes.toString('utf8'));
      } catch (e) {
        problems.push({ label: src.label, reasons: [`parse: ${(e as Error).message}`] });
        continue;
      }
      if (map.general.mode !== 3) {
        nonMania++;
        continue;
      }
      const md5 = createHash('md5').update(bytes).digest('hex');
      if (seen.has(md5)) {
        duplicates++;
        continue;
      }
      seen.add(md5);
      difficulties++;
      const originalTimes = new Set(map.notes.map((n) => n.time));
      const analysis =
        opts.scratches || opts.fader
          ? cachedAnalysis(src.readSibling(map.general.audioFilename))
          : null;

      for (const profile of opts.profiles) {
        const reasons: string[] = [];
        const t0 = performance.now();
        let res;
        try {
          res = convertBeatmap(map, { osuMd5: md5, profile }, opts.explain);
        } catch (e) {
          problems.push({ label: src.label, profile, reasons: [`errore: ${(e as Error).stack}`] });
          continue;
        }
        const ms = performance.now() - t0;
        conversions++;
        totalMs += ms;
        if (ms > maxMs) {
          maxMs = ms;
          maxMsLabel = src.label;
        }
        const r = res.report;
        profileCount[r.profile] = (profileCount[r.profile] ?? 0) + 1;
        const sp = (sums[r.profile] ??= newSums());
        sp.before += r.notesBefore;
        sp.after += r.notesAfter;
        sp.thinned += r.thinned;
        sp.chord += r.chordReduced;
        sp.dropped += r.droppedByReducer;
        sp.holdsToTaps += r.holdsToTaps;
        sp.jacks += r.jacksCreated;
        r.laneCounts.forEach((c, l) => (sp.lanes[l]! += c));

        const errors = validateChart({ notes: res.notes, params: res.params, originalTimes });
        if (errors.length) reasons.push(`invarianti: ${errors.slice(0, 3).join('; ')}`);
        let gen: GeneratedChart | null = null;
        try {
          gen = generateChart(map, res, analysis);
        } catch (e) {
          reasons.push(`errore: scratch: ${(e as Error).stack}`);
        }
        if (gen) {
          scratchSegments += gen.scratchSegments.length;
          scratchStrokes += gen.scratches.length;
          if (gen.usedAnalysis) scratchWithAnalysis++;
          const scratchErrors = validateScratches(
            gen.notes,
            gen.scratches,
            gen.scratchSegments,
            res.params.scratchMinIntervalMs,
          );
          if (scratchErrors.length)
            reasons.push(`invarianti: scratch: ${scratchErrors.slice(0, 3).join('; ')}`);
          const faderErrors = validateFader(gen.fader, res.params, gen.scratchSegments);
          if (faderErrors.length)
            reasons.push(`invarianti: fader: ${faderErrors.slice(0, 3).join('; ')}`);
          for (const f of gen.fader) {
            if (f.kind === 'move') faderMoves++;
            else faderSpikes++;
          }
          const extrasErrors = validateExtras(
            gen.euphoria,
            gen.effects,
            gen.notes,
            gen.scratches,
            gen.scratchSegments,
            res.params,
          );
          if (extrasErrors.length)
            reasons.push(`invarianti: extra: ${extrasErrors.slice(0, 3).join('; ')}`);
          euphoriaPhrases += gen.euphoria.length;
          effectZones += gen.effects.length;
        }
        if (ms > SLOW_MS) reasons.push(`lenta: ${ms.toFixed(0)} ms`);
        const wanted = r.notesBefore - r.thinned - r.chordReduced;
        if (wanted > 0 && r.droppedByReducer / wanted > HIGH_DROP_SHARE)
          reasons.push(
            `scartate dal DP: ${pct(r.droppedByReducer, wanted)} (${r.droppedByReducer} note)`,
          );
        if (r.notesBefore > 0 && r.notesAfter === 0)
          reasons.push('vuota: nessuna nota dopo la conversione');
        if (map.notes.length === 0) reasons.push('vuota: mappa senza note');
        if (reasons.length) problems.push({ label: src.label, profile: r.profile, reasons });

        if (!opts.summary) {
          console.log(line(basename(src.label), r, ms));
          if (opts.explain)
            for (const e of r.explain)
              console.log(`    ${e.time.toFixed(0).padStart(8)} ms  ${e.detail}`);
          if (opts.scratches && gen) for (const l of scratchLines(gen)) console.log(l);
          if (opts.fader && gen) for (const l of faderLines(gen)) console.log(l);
        }
      }
    }
  }

  const elapsed = (performance.now() - started) / 1000;
  console.log('\n=== Riepilogo ===');
  console.log(
    `difficoltà mania: ${difficulties} (duplicati saltati ${duplicates}, non mania ${nonMania})`,
  );
  console.log(`conversioni: ${conversions}, profili: ${JSON.stringify(profileCount)}`);
  console.log(
    `tempo: totale ${elapsed.toFixed(1)} s, conversione media ${(totalMs / (conversions || 1)).toFixed(1)} ms, massima ${maxMs.toFixed(0)} ms (${maxMsLabel})`,
  );
  console.log(
    `scratch: ${scratchSegments} segmenti, ${scratchStrokes} colpi${opts.scratches || opts.fader ? `, con analisi audio ${scratchWithAnalysis}/${conversions}` : ''}`,
  );
  console.log(`crossfader: ${faderMoves} move, ${faderSpikes} spike`);
  console.log(`euphoria: ${euphoriaPhrases} frasi · zone effetti: ${effectZones}`);
  for (const [profile, sp] of Object.entries(sums)) {
    const lanes = sp.lanes.map((c) => pct(c, sp.after)).join('/');
    console.log(
      `${profile.padEnd(6)} note ${sp.before} → ${sp.after} (diradate ${pct(sp.thinned, sp.before)}, tolte dagli accordi ${pct(sp.chord, sp.before)}, scartate dal DP ${pct(sp.dropped, sp.before)}) · V/R/B ${lanes} · hold→tap ${sp.holdsToTaps} · jack creati ${sp.jacks} (${pct(sp.jacks, sp.after)})`,
    );
  }
  const byKind = new Map<string, number>();
  for (const p of problems)
    for (const r of p.reasons) {
      const kind = r.split(':')[0]!;
      byKind.set(kind, (byKind.get(kind) ?? 0) + 1);
    }
  console.log(
    `mappe problematiche: ${problems.length} ${JSON.stringify(Object.fromEntries(byKind))}`,
  );
  for (const p of problems.slice(0, 40))
    console.log(`  - ${p.label}${p.profile ? ` [${p.profile}]` : ''}: ${p.reasons.join(' | ')}`);
  if (problems.length > 40) console.log(`  … e altre ${problems.length - 40}`);
  if (opts.out) {
    writeFileSync(
      opts.out,
      JSON.stringify(
        { difficulties, duplicates, nonMania, conversions, profileCount, sums, problems },
        null,
        2,
      ),
    );
    console.log(`salvato ${opts.out}`);
  }
  process.exitCode = problems.some((p) => p.reasons.some((r) => /^(errore|invarianti)/.test(r)))
    ? 1
    : 0;
}

main();
