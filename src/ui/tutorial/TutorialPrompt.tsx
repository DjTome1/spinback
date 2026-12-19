/** First start: offers the tutorial once over the main menu (M11). */
import { tr } from '../../core/i18n';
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
        <small class="kicker">{tr('tutorial.welcomeToSpinback')}</small>
        <h2>{tr('tutorial.firstTimeHere')}</h2>
        <p>{tr('tutorial.theTutorialTeachesYouToPlay')}</p>
        <div class="tut-actions">
          <button class="primary" ref={first} onClick={props.onStart}>
            {tr('tutorial.startTheTutorial')}
          </button>
          <button onClick={props.onLater}>{tr('tutorial.later')}</button>
        </div>
        <p class="muted small">{tr('tutorial.youCanAlwaysFindItIn')}</p>
      </div>
    </div>
  );
}
