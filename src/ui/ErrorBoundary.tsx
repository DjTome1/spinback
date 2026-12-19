/** Last line of defence: an error while drawing a screen shows a message, not a blank window. */
import { tr } from '../core/i18n';
import { Component, type ComponentChildren } from 'preact';

interface State {
  error: Error | null;
}

export class ErrorBoundary extends Component<{ children: ComponentChildren }, State> {
  override state: State = { error: null };

  override componentDidCatch(error: Error) {
    console.error('interface error:', error);
    this.setState({ error });
  }

  override render() {
    const { error } = this.state;
    if (!error) return this.props.children;
    return (
      <div class="game-center">
        <h2>{tr('app.somethingWentWrong')}</h2>
        <p class="error">{error.message}</p>
        <p class="muted small">{tr('app.yourSettingsAndSavedChartsHave')}</p>
        <button class="primary" onClick={() => window.location.reload()}>
          {tr('app.reload')}
        </button>
      </div>
    );
  }
}
