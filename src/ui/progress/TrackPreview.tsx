/**
 * The real track and interface playing by themselves beside the customization panel: pads,
 * notes, sparks, lights and HUD style are seen as they will be in the next game.
 */
import { tr } from '../../core/i18n';
import { useEffect, useRef } from 'preact/hooks';
import { getAudioEngine } from '../../audio/engine';
import { multiplierProgress } from '../../core/game/highwayMath';
import { NoteState, type PlayNote } from '../../core/game/judge';
import type { HudSettings } from '../../core/game/hudSettings';
import { gameLookOf } from '../../core/progress/cosmetics';
import { Highway } from '../../game/highway';
import { GameHud } from '../../game/hud';
import { usePlayer } from '../../progress/playerStore';

const BEAT_MS = 520;
const LOOP_BEATS = 32;
const LOOP_MS = BEAT_MS * LOOP_BEATS;
/** The notes of one loop: `[beat, lane, length in beats]`. */
const PATTERN: readonly [number, number, number?][] = [
  [0, 0],
  [1, 1],
  [2, 2],
  [2.5, 1],
  [3, 0],
  [4, 2, 2],
  [5, 0],
  [6.5, 1],
  [7, 0],
  [7, 2],
  [8, 1, 3],
  [9, 0],
  [10, 2],
  [11.5, 0],
  [12, 1],
  [13, 2],
  [13.5, 1],
  [14, 0, 1.5],
];
const NOTES: PlayNote[] = [0, 16].flatMap((from) =>
  PATTERN.map(([beat, lane, len]) => ({
    time: (from + beat) * BEAT_MS,
    lane,
    ...(len ? { endTime: (from + beat + len) * BEAT_MS } : {}),
  })),
);

export function TrackPreview({ hud }: { hud: HudSettings }) {
  const look = gameLookOf(usePlayer());
  const host = useRef<HTMLDivElement>(null);

  useEffect(() => {
    let gone = false;
    let close: () => void = () => undefined;
    const settings: HudSettings = {
      ...hud,
      scale: 0.72,
      show: { ...hud.show, score: true, combo: true, multiplier: true, hints: false, fps: false },
    };
    void Highway.create(host.current!, { hud: settings, look, music: getAudioEngine() })
      .then((hw) => {
        if (gone) return hw.destroy();
        const info = {
          title: tr('career.preview'),
          artist: tr('career.yourTrack'),
          version: tr('career.test'),
          tags: [],
        };
        const panel = new GameHud(host.current!, settings, info, look.hudSkin);
        close = () => {
          panel.destroy();
          hw.destroy();
        };
        hw.setTiming([{ time: 0, beatLength: BEAT_MS, meter: 4, kiai: false }]);
        hw.setFader([
          { time: 4 * BEAT_MS, kind: 'move', to: 'R' },
          { time: 12 * BEAT_MS, kind: 'move', to: 'C' },
          { time: 18 * BEAT_MS, kind: 'move', to: 'L' },
          { time: 26 * BEAT_MS, kind: 'move', to: 'C' },
        ]);
        let start = performance.now() + 1200;
        let next = 0;
        let score = 0;
        hw.setNotes(NOTES);
        hw.onTick(() => {
          let now = performance.now() - start;
          if (now > LOOP_MS) {
            start += LOOP_MS;
            now -= LOOP_MS;
            next = 0;
            hw.setNotes(NOTES);
          }
          while (next < NOTES.length && NOTES[next]!.time <= now) {
            const grade = next % 5 === 3 ? 'great' : 'perfect';
            hw.laneHit(NOTES[next]!.lane, grade);
            panel.judgement(grade);
            next++;
            score += 100 * multiplierProgress(next).step;
          }
          const pressed = [0, 1, 2].map((l) =>
            NOTES.some((n) => n.lane === l && now >= n.time && now < (n.endTime ?? n.time + 90)),
          );
          const beat = now / BEAT_MS;
          const zone = beat >= 4 && beat < 12 ? 'R' : beat >= 18 && beat < 26 ? 'L' : 'C';
          hw.setFaderPosition(null, zone, false);
          panel.setAnchor(hw.anchor);
          const stateOf = (i: number) => {
            const n = NOTES[i]!;
            if (n.time > now) return NoteState.Pending;
            return n.endTime !== undefined && n.endTime > now ? NoteState.Holding : NoteState.Done;
          };
          const multiplier = multiplierProgress(next).step;
          const meter = 0.25 + (0.5 * Math.max(0, now)) / LOOP_MS;
          hw.frame(now, stateOf, pressed, { multiplier, euphoriaRemaining: 0 });
          panel.update({
            score,
            combo: next,
            multiplier,
            accuracy: 0.9873,
            progress: Math.max(0, now / LOOP_MS),
            euphoria: { meter, level: meter, running: false },
            fps: hw.fps,
            speed: hw.speed,
          });
        });
      })
      .catch((e: unknown) => console.error('Track preview unavailable', e));
    return () => {
      gone = true;
      close();
    };
  }, [JSON.stringify(look), JSON.stringify(hud)]);

  return <div class="track-preview game-screen" ref={host} aria-hidden="true" />;
}
