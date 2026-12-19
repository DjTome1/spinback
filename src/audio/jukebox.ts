/**
 * Menu jukebox: whole songs from the library, one after the other (random), with
 * previous / play-pause / next and a history to go back to. Drives the preview player in
 * `full` mode; anything else that takes the player over (a selection preview, a game) simply
 * replaces it.
 */
import type { DiffItem } from '../core/library/songs';
import { pickRandom } from '../core/library/songs';
import { getPreview, type PreviewTrack } from './preview';

const HISTORY = 50;
/** ⏮ past this point restarts the song instead of going back. */
const RESTART_AFTER_S = 3;

export const trackOf = (d: DiffItem): PreviewTrack => ({
  id: d.id,
  audioFilename: d.audioFilename,
  previewTime: d.previewTime,
  title: d.titleUnicode || d.title,
  artist: d.artistUnicode || d.artist,
});

class Jukebox {
  private history: PreviewTrack[] = [];
  private pos = -1;
  private source: () => readonly DiffItem[] = () => [];

  /** Where new songs are drawn from (the playable difficulties). */
  setSource(fn: () => readonly DiffItem[]) {
    this.source = fn;
  }

  /** True while the preview player is playing (or paused on) a jukebox song. */
  owns(): boolean {
    const p = getPreview();
    return p.mode === 'full' && !!p.track && p.track === this.history[this.pos];
  }

  private start(track: PreviewTrack, from: 'preview' | 'start') {
    void getPreview().play(track, { mode: 'full', from, onEnded: () => this.next() });
  }

  /** Next song: forward in the history, else a new random one (`fromPreview`: start at the
   * map's preview point, as the first song of the menu does). */
  next(fromPreview = false) {
    if (this.pos < this.history.length - 1) {
      this.pos++;
      this.start(this.history[this.pos]!, 'start');
      return;
    }
    const d = pickRandom(this.source(), 'all');
    if (!d) return;
    this.history.push(trackOf(d));
    if (this.history.length > HISTORY) this.history.shift();
    this.pos = this.history.length - 1;
    this.start(this.history[this.pos]!, fromPreview ? 'preview' : 'start');
  }

  /** Back to the start of the song, or to the previous one when near its start. */
  prev() {
    const p = getPreview();
    if (this.owns() && p.position() > RESTART_AFTER_S) {
      p.seek(0);
      return;
    }
    if (this.pos > 0) {
      this.pos--;
      this.start(this.history[this.pos]!, 'start');
    } else if (this.owns()) p.seek(0);
  }

  toggle() {
    const p = getPreview();
    if (p.state === 'playing') p.pause();
    else if (p.state === 'paused') p.resume();
    else if (p.state !== 'loading') this.next(true);
  }
}

let jukebox: Jukebox | null = null;

export function getJukebox(): Jukebox {
  jukebox ??= new Jukebox();
  return jukebox;
}
