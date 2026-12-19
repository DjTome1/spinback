/** First start: offers the tutorial once over the main menu (M11). */
import { useAutoFocus } from '../menuNav';

export function TutorialPrompt(props: { onStart: () => void; onLater: () => void }) {
  const first = useAutoFocus<HTMLButtonElement>();
  return (
    <div
      class="tut-prompt"
      data-nav-root
      onKeyDown={(e) => {
        if (e.key === 'Escape') {
          e.preventDefault();
          props.onLater();
        }
      }}
    >
      <div class="tut-prompt-box screen-glass">
        <small class="kicker">Benvenuto in Spinback</small>
        <h2>È la prima volta?</h2>
        <p>
          Il tutorial ti insegna a giocare in pochi minuti: corsie, note, combo, scratch, crossfader
          ed Euphoria, con un esercizio pratico per ogni cosa.
        </p>
        <div class="tut-actions">
          <button class="primary" ref={first} onClick={props.onStart}>
            Inizia il tutorial
          </button>
          <button onClick={props.onLater}>Più tardi</button>
        </div>
        <p class="muted small">Lo trovi sempre nel menu principale, alla voce «Tutorial».</p>
      </div>
    </div>
  );
}
