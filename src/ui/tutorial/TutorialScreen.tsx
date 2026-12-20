/**
 * Interactive tutorial (M11): one card per lesson, with a demonstration that plays itself
 * and an exercise on the real highway (normal game session, synthesised beat). The goal of
 * the exercise is followed live; reaching it completes the lesson.
 */
import { tr } from '../../core/i18n';
import { rich } from '../rich';
import { useEffect, useRef, useState } from 'preact/hooks';
import { beatLoopBuffer } from '../../audio/beatLoop';
import { getPreview } from '../../audio/preview';
import { TIMING_LABEL, TIMING_WINDOWS, type Grade } from '../../core/game/judge';
import type { GameSettings } from '../../core/game/settings';
import {
  demoChart,
  goalLabel,
  GoalTracker,
  LESSONS,
  type GoalProgress,
  type Lesson,
  type LessonContext,
  type TutorialChart,
} from '../../core/tutorial/lessons';
import { gameLookOf } from '../../core/progress/cosmetics';
import { GameSession } from '../../game/session';
import { currentPlayer } from '../../progress/playerStore';
import { useAutoFocus, useSuspendMenuNav } from '../menuNav';
import { keyLabel } from '../keyLabel';

interface Props {
  settings: GameSettings;
  onSettings: (patch: Partial<GameSettings>) => void;
  onExit: () => void;
  /** An exercise or demonstration fills the screen (the menu scene can rest). */
  onPlayingChange: (playing: boolean) => void;
}

type Mode = 'demo' | 'practice';

interface Counts {
  grades: Record<Grade, number>;
  maxCombo: number;
}

type Phase =
  | { kind: 'lesson'; note?: string }
  | { kind: 'playing'; mode: Mode; run: number }
  | { kind: 'outcome'; success: boolean; counts: Counts; accuracy: number | null };

/** Goal reached: the exercise goes on this long before the outcome card. */
const SUCCESS_LINGER_MS = 1400;

const emptyCounts = (): Counts => ({
  grades: { perfect: 0, great: 0, good: 0, miss: 0 },
  maxCombo: 0,
});

/** Labels on the interface (drawn by tutorial.css), as CSS strings. */
const CALLOUTS = {
  '--callout-score': JSON.stringify(tr('tutorial.calloutScore')),
  '--callout-multiplier': JSON.stringify(tr('tutorial.calloutMultiplier')),
  '--callout-euphoria': JSON.stringify(tr('tutorial.calloutEuphoria')),
  '--callout-song': JSON.stringify(tr('tutorial.calloutSong')),
  '--callout-hitline': JSON.stringify(tr('tutorial.calloutHitLine')),
};

/** `**bold**` → <b>. */
function bold(text: string) {
  return text
    .split(/(\*\*[^*]+\*\*)/)
    .map((part, i) =>
      part.startsWith('**') && part.endsWith('**') ? <b key={i}>{part.slice(2, -2)}</b> : part,
    );
}

export function TutorialScreen({ settings, onSettings, onExit, onPlayingChange }: Props) {
  const firstOpen = useRef(
    Math.max(
      0,
      LESSONS.findIndex((l) => !settings.tutorialLessons.includes(l.id)),
    ),
  );
  const [index, setIndex] = useState(settings.tutorialDone ? 0 : firstOpen.current);
  const [phase, setPhase] = useState<Phase>({ kind: 'lesson' });
  const [paused, setPaused] = useState(false);
  const [progress, setProgress] = useState<GoalProgress | null>(null);
  const host = useRef<HTMLDivElement>(null);
  const session = useRef<GameSession | null>(null);
  const settingsRef = useRef(settings);
  settingsRef.current = settings;
  const lesson = LESSONS[index]!;
  const playing = phase.kind === 'playing';
  useSuspendMenuNav(playing && !paused);

  useEffect(() => onPlayingChange(playing), [playing]);
  useEffect(() => () => onPlayingChange(false), []);
  useEffect(() => {
    getPreview().stop(0.3);
  }, []);

  const ctx: LessonContext = {
    laneKeys: settings.keys.map((k) => k.map(keyLabel).join(' / ')) as [string, string, string],
    windows: TIMING_WINDOWS[settings.timing],
    timingLabel: TIMING_LABEL[settings.timing],
  };

  const complete = (id: string) => {
    const done = settingsRef.current.tutorialLessons;
    if (!done.includes(id)) onSettings({ tutorialLessons: [...done, id] });
  };

  const go = (i: number) => {
    setIndex(Math.max(0, Math.min(LESSONS.length - 1, i)));
    setPhase({ kind: 'lesson' });
  };

  const next = () => {
    if (!lesson.practice) complete(lesson.id);
    if (index === LESSONS.length - 1) {
      onSettings({ tutorialDone: true, tutorialPrompted: true });
      onExit();
    } else go(index + 1);
  };

  const start = (mode: Mode) => {
    setPaused(false);
    setProgress(null);
    setPhase((p) => ({ kind: 'playing', mode, run: (p.kind === 'playing' ? p.run : 0) + 1 }));
  };

  // One session per run of a demonstration or exercise.
  useEffect(() => {
    if (phase.kind !== 'playing' || !host.current) return;
    const mode = phase.mode;
    const chart: TutorialChart | null =
      mode === 'demo' ? demoChart(lesson) : (lesson.practice?.chart() ?? null);
    if (!chart) return;
    const goal = lesson.practice?.goal;
    const tracker = goal && mode === 'practice' ? new GoalTracker(goal, chart.notes) : null;
    const counts = emptyCounts();
    let cancelled = false;
    let created: GameSession | null = null;
    let lingerTimer = 0;
    let reached = false;
    if (tracker) setProgress(tracker.progress());

    const end = (success: boolean, accuracy: number | null) => {
      if (cancelled) return;
      window.clearTimeout(lingerTimer);
      if (success) complete(lesson.id);
      setPhase({ kind: 'outcome', success, counts, accuracy });
    };

    const s = settingsRef.current;
    GameSession.start(
      host.current,
      {
        buffer: beatLoopBuffer({ bpm: chart.bpm, bars: chart.bars }),
        notes: chart.notes,
        scratches: chart.scratches,
        scratchSegments: chart.scratchSegments,
        fader: chart.fader,
        euphoria: chart.euphoria,
        effects: [],
        timing: chart.timing,
        profile: chart.profile,
        demo: mode === 'demo',
        info: {
          title: lesson.title,
          artist: tr('tutorial.tutorial'),
          version: mode === 'demo' ? tr('tutorial.demo') : tr('tutorial.exercise'),
          tags: [],
        },
      },
      // The tutorial shows everything it explains, whatever the options say.
      { ...s, euphoria: true, effects: false, scratchSource: 'builtin' },
      {
        onPauseChange: setPaused,
        onSpeedChange: (scrollSpeed) => onSettings({ scrollSpeed }),
        onVolumeChange: (volume) => onSettings({ volume }),
        onEvent: (e, combo) => {
          if (e.kind === 'hit' && !e.fader) counts.grades[e.grade]++;
          else if (e.kind === 'miss' && !e.fader) counts.grades.miss++;
          counts.maxCombo = Math.max(counts.maxCombo, combo);
          if (!tracker) return;
          tracker.onEvent(e, combo);
          const p = tracker.progress();
          setProgress(p);
          if (p.done && !reached) {
            reached = true;
            lingerTimer = window.setTimeout(() => end(true, null), SUCCESS_LINGER_MS);
          }
        },
        onEuphoria: () => {
          if (!tracker) return;
          tracker.onEuphoria();
          const p = tracker.progress();
          setProgress(p);
          if (p.done && !reached) {
            reached = true;
            lingerTimer = window.setTimeout(() => end(true, null), SUCCESS_LINGER_MS);
          }
        },
        onFinish: (result) => {
          if (mode === 'demo') {
            if (!cancelled)
              setPhase({
                kind: 'lesson',
                note: lesson.practice ? tr('tutorial.nowItsYourTurnPressTry') : undefined,
              });
            if (!lesson.practice) complete(lesson.id);
            return;
          }
          const accuracy = result.score.accuracy;
          tracker?.finish(accuracy);
          const p = tracker?.progress();
          if (p) setProgress(p);
          end(reached || !!p?.done, accuracy);
        },
      },
      gameLookOf(currentPlayer()),
    )
      .then((created_) => {
        if (cancelled) created_.destroy();
        else {
          created = created_;
          session.current = created_;
        }
      })
      .catch((e) => {
        console.error('tutorial', e);
        if (!cancelled)
          setPhase({ kind: 'lesson', note: tr('tutorial.error', { error: String(e) }) });
      });
    return () => {
      cancelled = true;
      window.clearTimeout(lingerTimer);
      created?.destroy();
      session.current = null;
    };
  }, [phase.kind === 'playing' ? phase.run : -1]);

  const backToLesson = () => setPhase({ kind: 'lesson' });

  return (
    <div
      class={`tutorial ${playing ? 'playing' : ''}`}
      data-nav-root
      data-nav-platter=""
      onKeyDown={(e) => {
        if (e.key === 'Escape' && phase.kind !== 'playing' && !e.defaultPrevented) {
          e.preventDefault();
          if (phase.kind === 'outcome') backToLesson();
          else onExit();
        }
      }}
    >
      {phase.kind !== 'playing' && (
        <div class="tut-layout">
          <LessonList index={index} done={settings.tutorialLessons} onPick={go} />
          {phase.kind === 'lesson' ? (
            <LessonCard
              key={lesson.id}
              lesson={lesson}
              index={index}
              ctx={ctx}
              note={phase.note}
              onDemo={() => start('demo')}
              onPractice={() => start('practice')}
              onNext={next}
              onPrev={index > 0 ? () => go(index - 1) : undefined}
              onExit={onExit}
            />
          ) : (
            <OutcomeCard
              lesson={lesson}
              success={phase.success}
              counts={phase.counts}
              accuracy={phase.accuracy}
              progress={progress}
              last={index === LESSONS.length - 1}
              onNext={next}
              onRetry={() => start('practice')}
              onBack={backToLesson}
            />
          )}
        </div>
      )}
      {playing && (
        <div
          class={`game-screen tut-play ${lesson.callouts ? 'tut-callouts' : ''}`}
          style={lesson.callouts ? CALLOUTS : undefined}
        >
          <div class="game-host" ref={host} />
          {phase.mode === 'practice' && progress && (
            <div class={`tut-goal ${progress.done ? 'done' : ''}`}>
              <small>{progress.done ? tr('tutorial.goalReached') : tr('tutorial.goal')}</small>
              <b>{progress.label}</b>
              {lesson.practice?.goal.kind !== 'accuracy' && (
                <div class="tut-goal-bar">
                  <i style={{ width: `${(progress.value / progress.target) * 100}%` }} />
                  <span>
                    {progress.value} / {progress.target}
                  </span>
                </div>
              )}
              {lesson.practice?.tip && <p>{lesson.practice.tip}</p>}
            </div>
          )}
          {phase.mode === 'demo' && (
            <div class="tut-goal demo">
              <small>{tr('tutorial.demo')}</small>
              <b>{tr('tutorial.watchTheGamePlaysItself')}</b>
              <p>{tr('tutorial.escPauseFromThereYouCan')}</p>
            </div>
          )}
          {paused && (
            <TutorialPause
              onResume={() => session.current?.setPaused(false)}
              onRestart={() => start(phase.mode)}
              onBack={backToLesson}
            />
          )}
        </div>
      )}
    </div>
  );
}

function LessonList(props: { index: number; done: string[]; onPick: (i: number) => void }) {
  return (
    <nav class="tut-list screen-glass">
      <h2 class="screen-title">{rich('tutorial.tutoRial')}</h2>
      <ol>
        {LESSONS.map((l, i) => (
          <li key={l.id}>
            <button
              class={`${i === props.index ? 'active' : ''} ${props.done.includes(l.id) ? 'done' : ''}`}
              onClick={() => props.onPick(i)}
              tabIndex={-1}
            >
              <span class="tut-num">{props.done.includes(l.id) ? '✓' : i + 1}</span>
              {l.title}
            </button>
          </li>
        ))}
      </ol>
    </nav>
  );
}

function LessonCard(props: {
  lesson: Lesson;
  index: number;
  ctx: LessonContext;
  note?: string;
  onDemo: () => void;
  onPractice: () => void;
  onNext: () => void;
  onPrev?: () => void;
  onExit: () => void;
}) {
  const { lesson } = props;
  const first = useAutoFocus<HTMLButtonElement>();
  const hasPractice = !!lesson.practice;
  const last = props.index === LESSONS.length - 1;
  // The first button gets the focus: the most useful next step.
  const primary = hasPractice ? 'practice' : lesson.demo ? 'demo' : 'next';
  return (
    <section class="tut-card screen-glass">
      <small class="kicker">
        {tr('tutorial.lessonOf', { index: props.index + 1, count: LESSONS.length })}
      </small>
      <h2>{lesson.title}</h2>
      <div class="tut-body">
        {lesson.body(props.ctx).map((p, i) => (
          <p key={i}>{bold(p)}</p>
        ))}
      </div>
      {lesson.practice && (
        <p class="tut-goal-line">
          <span>{tr('tutorial.goal')}</span> {goalLabel(lesson.practice.goal)}
        </p>
      )}
      {props.note && <p class="notice small">{props.note}</p>}
      <div class="tut-actions">
        {hasPractice && (
          <button
            class="primary"
            ref={primary === 'practice' ? first : undefined}
            onClick={props.onPractice}
          >
            {tr('tutorial.tryIt')}
          </button>
        )}
        {lesson.demo && (
          <button
            class={hasPractice ? '' : 'primary'}
            ref={primary === 'demo' ? first : undefined}
            onClick={props.onDemo}
          >
            {tr('tutorial.watchTheDemo')}
          </button>
        )}
        <button
          class={primary === 'next' ? 'primary' : ''}
          ref={primary === 'next' ? first : undefined}
          onClick={props.onNext}
        >
          {last
            ? tr('tutorial.finish')
            : hasPractice
              ? tr('tutorial.skipNext')
              : tr('tutorial.next')}
        </button>
        {props.onPrev && <button onClick={props.onPrev}>{tr('tutorial.back')}</button>}
        <button class="link" onClick={props.onExit}>
          {tr('tutorial.leaveTheTutorial')}
        </button>
      </div>
    </section>
  );
}

function OutcomeCard(props: {
  lesson: Lesson;
  success: boolean;
  counts: Counts;
  accuracy: number | null;
  progress: GoalProgress | null;
  last: boolean;
  onNext: () => void;
  onRetry: () => void;
  onBack: () => void;
}) {
  const first = useAutoFocus<HTMLButtonElement>();
  const g = props.counts.grades;
  return (
    <section class={`tut-card screen-glass tut-outcome ${props.success ? 'ok' : 'ko'}`}>
      <small class="kicker">{props.lesson.title}</small>
      <h2>{props.success ? tr('tutorial.wellDone') : tr('tutorial.almost')}</h2>
      <p>
        {props.success
          ? tr('tutorial.goalReachedLessonCompleted')
          : tr('tutorial.goalNotReachedTryAgainTake', {
              progress: props.progress
                ? tr('tutorial.of', { value: props.progress.value, target: props.progress.target })
                : '',
            })}
      </p>
      <ul class="tut-counts">
        <li class="perfect">
          <b>{g.perfect}</b> Perfect
        </li>
        <li class="great">
          <b>{g.great}</b> Great
        </li>
        <li class="good">
          <b>{g.good}</b> Good
        </li>
        <li class="miss">
          <b>{g.miss}</b> Miss
        </li>
        <li>{rich('tutorial.maxCombo', { maxCombo: props.counts.maxCombo })}</li>
        {props.accuracy !== null && (
          <li>{rich('tutorial.accuracy', { accuracy: (props.accuracy * 100).toFixed(1) })}</li>
        )}
      </ul>
      <div class="tut-actions">
        {props.success ? (
          <>
            <button class="primary" ref={first} onClick={props.onNext}>
              {props.last ? tr('tutorial.finish') : tr('tutorial.nextLesson')}
            </button>
            <button onClick={props.onRetry}>{tr('tutorial.repeatTheExercise')}</button>
          </>
        ) : (
          <>
            <button class="primary" ref={first} onClick={props.onRetry}>
              {tr('tutorial.tryAgain')}
            </button>
            <button onClick={props.onBack}>{tr('tutorial.readTheLessonAgain')}</button>
            <button onClick={props.onNext}>{tr('tutorial.skip')}</button>
          </>
        )}
      </div>
    </section>
  );
}

function TutorialPause(props: { onResume: () => void; onRestart: () => void; onBack: () => void }) {
  const first = useAutoFocus<HTMLButtonElement>();
  return (
    <div class="pause-overlay" data-nav-root>
      <div class="pause-menu">
        <h2>{tr('tutorial.pause')}</h2>
        <button class="primary" ref={first} onClick={props.onResume}>
          {rich('tutorial.resumeEscStart')}
        </button>
        <button onClick={props.onRestart}>{tr('tutorial.restart')}</button>
        <button onClick={props.onBack}>{tr('tutorial.backToTheLesson')}</button>
      </div>
    </div>
  );
}
