/**
 * Converter CLI (M2, scratch M5). Read-only: never writes next to the maps.
 *
 *   npm run convert -- "<folder | .osu | .osz>" [more paths] [options]
 *
 * Options:
 *   --profile=auto|easy|medium|hard|expert|all   profile (default auto; all = all four)
 *   --explain        lists the notes removed (thinning) and dropped (DP), with the reason
 *   --summary        no line per difficulty, only the totals and the maps with problems
 *   --scratches      lists the scratch segments (times, lane, strokes, score, reasons, sound
 *                    anchor); uses the audio analysis saved by the app if there is one
 *                    (%APPDATA%/Spinback/cache/analysis), otherwise only the note patterns
 *   --fader          lists the crossfader events (move/spike, positions, reasons)
 *   --limit=N        stops after N difficulties
 *   --out=file.json  saves totals and problems as JSON
 *   --lang=it|en     language of the output (default: the system one)
 */
import './language';
import { tr } from '../src/core/i18n';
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

/** Something went wrong in a conversion (not just an odd map): the exit code is 1. */
let failed = false;
const failure = (text: string) => {
  failed = true;
  return text;
};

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
        else throw new Error(tr('cli.unknownProfile', { value }));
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
      case 'lang':
        break; // read by ./language
      default:
        throw new Error(tr('cli.unknownOption', { option: a }));
    }
  }
  if (opts.paths.length === 0) throw new Error(tr('cli.usageNpmRunConvertFolderOsu'));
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
    tr('cli.scratchesSegmentsStrokes', {
      segments: g.scratchSegments.length,
      strokes: g.scratches.length,
      coverage: (100 * g.scratchCoverage).toFixed(1),
      replaced: g.scratchReplaced,
      analysis: g.usedAnalysis
        ? tr('cli.withAudioAnalysis')
        : tr('cli.patternsOnlyNoAudioAnalysisIn'),
    }),
  ];
  for (const s of g.scratchInfo) {
    const lane = s.lane === 0 ? tr('cli.green') : tr('cli.blue');
    out.push(
      tr('cli.strokesScore', {
        id: s.id.padEnd(4),
        start: mmss(s.start),
        end: mmss(s.end),
        beats: s.beats,
        beatWord: s.beats === 1 ? tr('cli.beat') : tr('cli.beats'),
        lane,
        hits: s.hits,
        score: s.score.toFixed(2),
        reasons: s.reasons.join(', '),
      }),
      tr('cli.soundForMs', {
        mmss: mmss(s.anchorMs),
        lengthMs: s.lengthMs,
        anchorWhy: s.anchorWhy,
      }),
    );
  }
  return out;
}

function faderLines(g: GeneratedChart): string[] {
  const moves = g.fader.filter((e) => e.kind === 'move').length;
  const out = [
    tr('cli.crossfaderMovesSpikesEuphoria', {
      moves,
      spikes: g.fader.length - moves,
      phrases: g.euphoria.length,
      zones: g.effects.length,
    }),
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
    tr('cli.notes', { notesBefore: r.notesBefore, notesAfter: r.notesAfter }),
    `NPS ${f1(r.npsBefore.avg)}/${f1(r.npsBefore.peak)}→${f1(r.npsAfter.avg)}/${f1(r.npsAfter.peak)}`,
    tr('cli.lanes', { lanes }),
    tr('cli.jacksCreated', { jacksCreated: r.jacksCreated }),
    tr('cli.chords', { chordsBefore: r.chordsBefore, chordsAfter: r.chordsAfter }),
    tr('cli.holdsShortToTaps', {
      holdsBefore: r.holdsBefore,
      holdsAfter: r.holdsAfter,
      holdsShortened: r.holdsShortened,
      holdsToTaps: r.holdsToTaps,
    }),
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
        problems.push({ label: src.label, reasons: [tr('cli.reading', { error: src.error })] });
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
          problems.push({
            label: src.label,
            profile,
            reasons: [failure(tr('cli.error', { stack: (e as Error).stack }))],
          });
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
        if (errors.length)
          reasons.push(failure(tr('cli.invariants', { errors: errors.slice(0, 3).join('; ') })));
        let gen: GeneratedChart | null = null;
        try {
          gen = generateChart(map, res, analysis);
        } catch (e) {
          reasons.push(failure(tr('cli.errorScratch', { stack: (e as Error).stack })));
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
            reasons.push(
              failure(
                tr('cli.invariantsScratch', {
                  scratchErrors: scratchErrors.slice(0, 3).join('; '),
                }),
              ),
            );
          const faderErrors = validateFader(gen.fader, res.params, gen.scratchSegments);
          if (faderErrors.length)
            reasons.push(
              failure(
                tr('cli.invariantsFader', { faderErrors: faderErrors.slice(0, 3).join('; ') }),
              ),
            );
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
            reasons.push(
              failure(
                tr('cli.invariantsExtras', { extrasErrors: extrasErrors.slice(0, 3).join('; ') }),
              ),
            );
          euphoriaPhrases += gen.euphoria.length;
          effectZones += gen.effects.length;
        }
        if (ms > SLOW_MS) reasons.push(tr('cli.slowMs', { ms: ms.toFixed(0) }));
        const wanted = r.notesBefore - r.thinned - r.chordReduced;
        if (wanted > 0 && r.droppedByReducer / wanted > HIGH_DROP_SHARE)
          reasons.push(
            tr('cli.droppedByTheDpNotes', {
              pct: pct(r.droppedByReducer, wanted),
              droppedByReducer: r.droppedByReducer,
            }),
          );
        if (r.notesBefore > 0 && r.notesAfter === 0)
          reasons.push(tr('cli.emptyNoNotesAfterTheConversion'));
        if (map.notes.length === 0) reasons.push(tr('cli.emptyMapWithoutNotes'));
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
  console.log(tr('cli.summary'));
  console.log(tr('cli.sumDifficulties', { difficulties, duplicates, nonMania }));
  console.log(tr('cli.sumConversions', { conversions, profiles: JSON.stringify(profileCount) }));
  console.log(
    tr('cli.sumTime', {
      total: elapsed.toFixed(1),
      mean: (totalMs / (conversions || 1)).toFixed(1),
      max: maxMs.toFixed(0),
      map: maxMsLabel,
    }),
  );
  console.log(
    tr('cli.sumScratches', {
      segments: scratchSegments,
      strokes: scratchStrokes,
      analysed: scratchWithAnalysis,
      conversions,
    }),
  );
  console.log(tr('cli.sumFader', { moves: faderMoves, spikes: faderSpikes }));
  console.log(tr('cli.sumExtras', { phrases: euphoriaPhrases, zones: effectZones }));
  for (const [profile, sp] of Object.entries(sums)) {
    const lanes = sp.lanes.map((c) => pct(c, sp.after)).join('/');
    console.log(
      tr('cli.sumProfile', {
        profile: profile.padEnd(6),
        before: sp.before,
        after: sp.after,
        thinned: pct(sp.thinned, sp.before),
        chords: pct(sp.chord, sp.before),
        dropped: pct(sp.dropped, sp.before),
        lanes,
        taps: sp.holdsToTaps,
        jacks: sp.jacks,
        jackShare: pct(sp.jacks, sp.after),
      }),
    );
  }
  const byKind = new Map<string, number>();
  for (const p of problems)
    for (const r of p.reasons) {
      const kind = r.split(':')[0]!;
      byKind.set(kind, (byKind.get(kind) ?? 0) + 1);
    }
  console.log(
    tr('cli.sumProblems', {
      count: problems.length,
      kinds: JSON.stringify(Object.fromEntries(byKind)),
    }),
  );
  for (const p of problems.slice(0, 40))
    console.log(`  - ${p.label}${p.profile ? ` [${p.profile}]` : ''}: ${p.reasons.join(' | ')}`);
  if (problems.length > 40) console.log(tr('cli.sumMore', { count: problems.length - 40 }));
  if (opts.out) {
    writeFileSync(
      opts.out,
      JSON.stringify(
        { difficulties, duplicates, nonMania, conversions, profileCount, sums, problems },
        null,
        2,
      ),
    );
    console.log(tr('cli.saved', { path: opts.out }));
  }
  process.exitCode = failed ? 1 : 0;
}

main();
