/**
 * Career (M12): player profile and statistics, maps played with the attempts compared,
 * achievements, customization.
 */
import { useEffect, useMemo, useState } from 'preact/hooks';
import { CATEGORIES } from '../../core/convert/params';
import {
  ACHIEVEMENTS,
  GROUP_LABEL,
  progressOf,
  RARITY_LABEL,
  type AchievementGroup,
  type Rarity,
} from '../../core/progress/achievements';
import { equippedOf } from '../../core/progress/cosmetics';
import {
  averageAccuracy,
  cleanName,
  levelInfo,
  longestStreak,
  NAME_MAX,
  streak,
  type PlayerProfile,
} from '../../core/progress/player';
import { gradeLetter, type Attempt, type RecordBook } from '../../core/progress/records';
import { achievementContext, updatePlayer, usePlayer } from '../../progress/playerStore';
import { currentRecords, loadRecords, subscribeRecords } from '../../progress/recordStore';
import { useLibrary } from '../select/libraryStore';
import { CATEGORY_LABEL, PROFILE_LABEL } from '../select/labels';
import { AchievementBadge } from './AchievementBadge';
import { Avatar } from './Avatar';
import { CustomizeTab } from './CustomizeTab';
import type { CustomizeView } from './customizeFocus';

export type ProgressTab = 'profile' | 'maps' | 'achievements' | 'customize';

const TABS: { id: ProgressTab; label: string }[] = [
  { id: 'profile', label: '1 Profilo' },
  { id: 'maps', label: '2 Mappe giocate' },
  { id: 'achievements', label: '3 Achievement' },
  { id: 'customize', label: '4 Personalizza' },
];

export function useRecords(): RecordBook {
  const [book, setBook] = useState(currentRecords());
  useEffect(() => {
    const off = subscribeRecords(setBook);
    void loadRecords().then(() => setBook(currentRecords()));
    return off;
  }, []);
  return book;
}

export function ProgressScreen({
  initialTab = 'profile',
  onView,
}: {
  initialTab?: ProgressTab;
  /** Customization: what to show beside the panel. */
  onView?: (view: CustomizeView | null) => void;
}) {
  const [tab, setTab] = useState<ProgressTab>(initialTab);
  const player = usePlayer();

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const target = e.target as HTMLElement | null;
      if (target?.tagName === 'INPUT') return;
      const i = Number(e.key) - 1;
      if (i >= 0 && i < TABS.length) setTab(TABS[i]!.id);
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, []);

  return (
    <div class="progress-screen" data-nav-root>
      <nav class="tabs">
        {TABS.map((t) => (
          <button key={t.id} class={tab === t.id ? 'active' : ''} onClick={() => setTab(t.id)}>
            {t.label}
          </button>
        ))}
        <span class="status">
          Lv {levelInfo(player.xp).level} · {Object.keys(player.achievements).length}/
          {ACHIEVEMENTS.length} achievement
        </span>
      </nav>
      {tab === 'profile' && <ProfileTab player={player} />}
      {tab === 'maps' && <MapsTab />}
      {tab === 'achievements' && <AchievementsTab player={player} />}
      {tab === 'customize' && <CustomizeTab player={player} {...(onView ? { onView } : {})} />}
    </div>
  );
}

// --- profile ---------------------------------------------------------------------------

export function PlayerCard({ player, editable }: { player: PlayerProfile; editable?: boolean }) {
  const lv = levelInfo(player.xp);
  const title = equippedOf(player, 'title').data.text;
  const [editing, setEditing] = useState(false);
  const [name, setName] = useState(player.name);
  const save = () => {
    setEditing(false);
    const clean = cleanName(name);
    setName(clean);
    if (clean !== player.name) void updatePlayer((p) => ({ ...p, name: clean }));
  };
  return (
    <div class="player-card">
      <Avatar data={equippedOf(player, 'avatar').data} size={88} />
      <div class="player-id">
        {editing ? (
          <input
            class="player-name-input"
            value={name}
            maxLength={NAME_MAX}
            autoFocus
            onInput={(e) => setName((e.target as HTMLInputElement).value)}
            onBlur={save}
            onKeyDown={(e) => {
              e.stopPropagation();
              if (e.key === 'Enter') save();
              if (e.key === 'Escape') {
                e.preventDefault();
                setName(player.name);
                setEditing(false);
              }
            }}
          />
        ) : (
          <h2 class="player-name">
            {player.name}
            {editable && (
              <button class="link small" onClick={() => setEditing(true)} title="Cambia nome">
                ✎
              </button>
            )}
          </h2>
        )}
        <div class="player-title">{title}</div>
        <div class="player-level">
          <span class="lv-badge">Lv {lv.level}</span>
          <span class="lv-track">
            <i style={{ width: `${(lv.into / lv.need) * 100}%` }} />
          </span>
          <small class="muted">
            {lv.into.toLocaleString('it-IT')} / {lv.need.toLocaleString('it-IT')} XP
          </small>
        </div>
      </div>
    </div>
  );
}

const fmtTime = (ms: number) => {
  const m = Math.floor(ms / 60000);
  return m >= 60 ? `${Math.floor(m / 60)} h ${m % 60} min` : `${m} min`;
};

function ProfileTab({ player }: { player: PlayerProfile }) {
  const lib = useLibrary();
  useRecords(); // completion follows new records
  const ctx = achievementContext();
  const s = player.stats;
  const today = new Date();
  const facts: [string, string][] = [
    ['Partite', s.plays.toLocaleString('it-IT')],
    ['Mappe completate', ctx.distinctMaps.toLocaleString('it-IT')],
    ['Note colpite', s.notesHit.toLocaleString('it-IT')],
    ['Precisione media', s.plays ? `${(averageAccuracy(s) * 100).toFixed(2)}%` : '—'],
    ['Combo migliore', s.bestCombo.toLocaleString('it-IT')],
    ['Punteggio migliore', s.bestScore.toLocaleString('it-IT')],
    ['Full Combo', s.fullCombos.toLocaleString('it-IT')],
    ['Tutti Perfect', s.perfectRuns.toLocaleString('it-IT')],
    ['Record battuti', s.newBests.toLocaleString('it-IT')],
    ['Scratch colpiti', s.scratchesHit.toLocaleString('it-IT')],
    ['Crossfader', s.fadersHit.toLocaleString('it-IT')],
    ['Euphoria usata', s.euphoriaUses.toLocaleString('it-IT')],
    ['Tempo di gioco', fmtTime(s.playTimeMs)],
    ['Giorni di fila', `${streak(player.days, today)} (record ${longestStreak(player.days)})`],
    ['Mappa più difficile', s.hardestStars ? `${s.hardestStars.toFixed(2)}★` : '—'],
    ['Achievement', `${Object.keys(player.achievements).length}/${ACHIEVEMENTS.length}`],
  ];
  const judged = s.perfect + s.great + s.good + s.miss;
  return (
    <div class="profile-tab">
      <div class="profile-top">
        <PlayerCard player={player} editable />
        <div class="grade-split">
          <small class="muted">Giudizi di sempre</small>
          <div class="split-bar">
            {(['perfect', 'great', 'good', 'miss'] as const).map((k) => (
              <i
                key={k}
                class={`c-${k}`}
                style={{ flexGrow: judged ? s[k] : k === 'perfect' ? 1 : 0 }}
                title={`${k}: ${s[k]}`}
              />
            ))}
          </div>
          <small class="muted">
            Perfect {s.perfect.toLocaleString('it-IT')} · Great {s.great.toLocaleString('it-IT')} ·
            Good {s.good.toLocaleString('it-IT')} · Miss {s.miss.toLocaleString('it-IT')}
          </small>
        </div>
      </div>
      <dl class="stat-grid">
        {facts.map(([k, v]) => (
          <div key={k}>
            <dt>{k}</dt>
            <dd>{v}</dd>
          </div>
        ))}
      </dl>
      <section class="completion">
        <h3>Progressi per categoria</h3>
        {CATEGORIES.map((c) => {
          const { done, total } = ctx.completion[c];
          return (
            <div key={c} class={`completion-row cat-${c}`}>
              <span class="completion-label">{CATEGORY_LABEL[c]}</span>
              <span class="completion-track">
                <i style={{ width: `${total ? (done / total) * 100 : 0}%` }} />
              </span>
              <small>
                {done.toLocaleString('it-IT')} / {total.toLocaleString('it-IT')}
                {!ctx.libraryReady && lib.stats.running ? ' (analisi in corso…)' : ''}
              </small>
            </div>
          );
        })}
      </section>
      <section class="recent">
        <h3>Ultime partite</h3>
        {player.recent.length === 0 ? (
          <p class="muted small">Nessuna partita ancora: finisci un brano e la trovi qui.</p>
        ) : (
          <table class="recent-table">
            <tbody>
              {[...player.recent]
                .reverse()
                .slice(0, 12)
                .map((r) => (
                  <tr key={r.date}>
                    <td class={`grade grade-${r.grade}`}>{r.grade}</td>
                    <td class="recent-song">
                      <b>{r.title}</b>
                      <small class="muted">
                        {' '}
                        {r.artist} · [{r.version}] · {PROFILE_LABEL[r.profile]} ·{' '}
                        {r.stars.toFixed(2)}★
                      </small>
                    </td>
                    <td>{r.score.toLocaleString('it-IT')}</td>
                    <td>{(r.accuracy * 100).toFixed(2)}%</td>
                    <td>{r.fullCombo ? <span class="chip fc">FC</span> : `×${r.maxCombo}`}</td>
                    <td class="muted small">{new Date(r.date).toLocaleDateString('it-IT')}</td>
                  </tr>
                ))}
            </tbody>
          </table>
        )}
      </section>
    </div>
  );
}

// --- maps played -------------------------------------------------------------------------

type MapSort = 'recent' | 'plays' | 'score' | 'accuracy';

function MapsTab() {
  const book = useRecords();
  const lib = useLibrary();
  const [sort, setSort] = useState<MapSort>('recent');
  const [open, setOpen] = useState<string | null>(null);
  const player = usePlayer();
  const items = useMemo(() => new Map(lib.items.map((i) => [i.id, i])), [lib.items]);
  /** Titles from the play log, for maps no longer in the library. */
  const logged = useMemo(() => new Map(player.recent.map((r) => [r.diffId, r])), [player.recent]);
  const rows = useMemo(() => {
    const list = Object.entries(book.charts).map(([key, rec]) => {
      const cut = key.lastIndexOf(':');
      const diffId = key.slice(0, cut);
      const profile = key.slice(cut + 1) as keyof typeof PROFILE_LABEL;
      const last = rec.recent[rec.recent.length - 1]?.date ?? rec.best.date;
      return { key, diffId, profile, rec, last, item: items.get(diffId) };
    });
    const by: Record<MapSort, (a: (typeof list)[0], b: (typeof list)[0]) => number> = {
      recent: (a, b) => b.last.localeCompare(a.last),
      plays: (a, b) => b.rec.plays - a.rec.plays,
      score: (a, b) => b.rec.best.score - a.rec.best.score,
      accuracy: (a, b) => b.rec.best.accuracy - a.rec.best.accuracy,
    };
    return list.sort(by[sort]);
  }, [book, items, sort]);

  if (rows.length === 0)
    return (
      <p class="muted">Nessuna mappa giocata: i tuoi record e i tentativi compariranno qui.</p>
    );
  return (
    <div class="maps-tab">
      <div class="maps-sort small">
        Ordina per{' '}
        {(
          [
            ['recent', 'più recenti'],
            ['plays', 'partite'],
            ['score', 'punteggio'],
            ['accuracy', 'precisione'],
          ] as const
        ).map(([id, label]) => (
          <button
            key={id}
            class={`chip-btn ${sort === id ? 'active' : ''}`}
            onClick={() => setSort(id)}
          >
            {label}
          </button>
        ))}
        <span class="muted"> · {rows.length} grafici</span>
      </div>
      <ul class="map-list">
        {rows.map((r) => (
          <li key={r.key} class={open === r.key ? 'open' : ''}>
            <button class="map-row" onClick={() => setOpen(open === r.key ? null : r.key)}>
              <span class={`grade grade-${r.rec.best.grade}`}>{r.rec.best.grade}</span>
              <span class="map-title">
                <b>
                  {r.item
                    ? r.item.titleUnicode || r.item.title
                    : (logged.get(r.diffId)?.title ?? 'Mappa non più in libreria')}
                </b>
                <small class="muted">
                  {r.item
                    ? `${r.item.artistUnicode || r.item.artist} · [${r.item.version}]`
                    : logged.has(r.diffId)
                      ? `${logged.get(r.diffId)!.artist} · [${logged.get(r.diffId)!.version}] · non più in libreria`
                      : r.diffId}{' '}
                  · {PROFILE_LABEL[r.profile]}
                </small>
              </span>
              <span class="map-best">
                {r.rec.best.score.toLocaleString('it-IT')}
                <small class="muted">{(r.rec.best.accuracy * 100).toFixed(2)}%</small>
              </span>
              <span class="map-plays small">
                {r.rec.plays} {r.rec.plays === 1 ? 'partita' : 'partite'}
                {r.rec.fullCombos > 0 && <span class="chip fc">FC ×{r.rec.fullCombos}</span>}
              </span>
            </button>
            {open === r.key && <AttemptsCompare attempts={r.rec.recent} best={r.rec.best} />}
          </li>
        ))}
      </ul>
    </div>
  );
}

/** The last attempts side by side: score bars (best marked), accuracy, combo, misses. */
function AttemptsCompare({ attempts, best }: { attempts: Attempt[]; best: Attempt }) {
  const list = attempts.length > 0 ? attempts : [best];
  const top = Math.max(...list.map((a) => a.score), best.score, 1);
  const first = list[0]!;
  const last = list[list.length - 1]!;
  const trend = last.accuracy - first.accuracy;
  return (
    <div class="attempts">
      <div class="attempt-bars">
        {list.map((a, i) => (
          <div
            key={a.date + i}
            class={`attempt ${a.date === best.date ? 'best' : ''}`}
            title={`${new Date(a.date).toLocaleString('it-IT')}\n${a.score.toLocaleString('it-IT')} · ${(a.accuracy * 100).toFixed(2)}% · combo ${a.maxCombo} · miss ${a.miss}`}
          >
            <i
              style={{ height: `${(a.score / top) * 100}%` }}
              class={`grade-bg-${gradeLetter(a.accuracy)}`}
            />
            <small>{(a.accuracy * 100).toFixed(1)}%</small>
          </div>
        ))}
      </div>
      <table class="attempt-table small">
        <thead>
          <tr>
            <th>Data</th>
            <th>Punteggio</th>
            <th>Precisione</th>
            <th>Combo</th>
            <th>P / G / Gd / M</th>
          </tr>
        </thead>
        <tbody>
          {[...list].reverse().map((a, i) => (
            <tr key={a.date + i} class={a.date === best.date ? 'best' : ''}>
              <td>
                {new Date(a.date).toLocaleString('it-IT', {
                  dateStyle: 'short',
                  timeStyle: 'short',
                })}
              </td>
              <td>
                {a.score.toLocaleString('it-IT')} {a.date === best.date && '★'}
              </td>
              <td>
                {(a.accuracy * 100).toFixed(2)}%{' '}
                <span class={`grade grade-${a.grade}`}>{a.grade}</span>
              </td>
              <td>
                {a.maxCombo}
                {a.fullCombo && <span class="chip fc">FC</span>}
              </td>
              <td>
                {a.perfect} / {a.great} / {a.good} / {a.miss}
              </td>
            </tr>
          ))}
        </tbody>
      </table>
      {list.length > 1 && (
        <p class="muted small">
          Dal primo all’ultimo dei {list.length} tentativi mostrati: precisione{' '}
          {trend >= 0 ? '+' : ''}
          {(trend * 100).toFixed(2)} punti.
        </p>
      )}
    </div>
  );
}

// --- achievements ------------------------------------------------------------------------

type AchFilter = 'all' | 'unlocked' | 'locked';
const RARITIES: Rarity[] = ['common', 'rare', 'epic', 'legendary'];

function AchievementsTab({ player }: { player: PlayerProfile }) {
  const [filter, setFilter] = useState<AchFilter>('all');
  useRecords();
  const ctx = achievementContext();
  const groups = Object.keys(GROUP_LABEL) as AchievementGroup[];
  const count = Object.keys(player.achievements).length;
  return (
    <div class="ach-tab">
      <div class="ach-summary">
        <div class="ach-total">
          <b>{count}</b>
          <span class="muted">/ {ACHIEVEMENTS.length} sbloccati</span>
          <span class="ach-total-track">
            <i style={{ width: `${(count / ACHIEVEMENTS.length) * 100}%` }} />
          </span>
        </div>
        <div class="ach-rarities small">
          {RARITIES.map((r) => {
            const all = ACHIEVEMENTS.filter((a) => a.rarity === r);
            const got = all.filter((a) => a.id in player.achievements).length;
            return (
              <span key={r} class={`rarity-chip rarity-${r}`}>
                {RARITY_LABEL[r]} {got}/{all.length}
              </span>
            );
          })}
        </div>
        <div class="maps-sort small">
          {(
            [
              ['all', 'Tutti'],
              ['unlocked', 'Sbloccati'],
              ['locked', 'Da sbloccare'],
            ] as const
          ).map(([id, label]) => (
            <button
              key={id}
              class={`chip-btn ${filter === id ? 'active' : ''}`}
              onClick={() => setFilter(id)}
            >
              {label}
            </button>
          ))}
        </div>
      </div>
      {groups.map((g) => {
        const list = ACHIEVEMENTS.filter((a) => a.group === g).filter((a) => {
          const got = a.id in player.achievements;
          return filter === 'all' || (filter === 'unlocked' ? got : !got);
        });
        if (list.length === 0) return null;
        return (
          <section key={g} class="ach-group">
            <h3>{GROUP_LABEL[g]}</h3>
            <div class="ach-grid">
              {list.map((a) => (
                <AchievementBadge
                  key={a.id}
                  achievement={a}
                  unlocked={a.id in player.achievements}
                  date={player.achievements[a.id]}
                  progress={progressOf(a, ctx)}
                />
              ))}
            </div>
          </section>
        );
      })}
    </div>
  );
}
