import './language'; // first: the texts of every other module depend on it
import { render } from 'preact';
import { App } from './ui/App';
import { ErrorBoundary } from './ui/ErrorBoundary';
import './ui/styles.css';
import './ui/menu.css';
import './ui/game.css';
import './ui/hud-skins.css';
import './ui/tutorial.css';
import './ui/calibration.css';
import './ui/progress.css';
import './ui/duel.css';
import './ui/setlist.css';
import './ui/nav.css';
import './ui/mods.css';

const root = document.getElementById('app');
if (root)
  render(
    <ErrorBoundary>
      <App />
    </ErrorBoundary>,
    root,
  );
