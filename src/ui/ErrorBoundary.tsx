/** Last line of defence: an error while drawing a screen shows a message, not a blank window. */
import { Component, type ComponentChildren } from 'preact';

interface State {
  error: Error | null;
}

export class ErrorBoundary extends Component<{ children: ComponentChildren }, State> {
  override state: State = { error: null };

  override componentDidCatch(error: Error) {
    console.error('errore dell’interfaccia:', error);
    this.setState({ error });
  }

  override render() {
    const { error } = this.state;
    if (!error) return this.props.children;
    return (
      <div class="game-center">
        <h2>Qualcosa è andato storto</h2>
        <p class="error">{error.message}</p>
        <p class="muted small">
          Le impostazioni e i chart salvati non sono stati toccati. Ricaricare l’interfaccia riporta
          alla libreria.
        </p>
        <button class="primary" onClick={() => window.location.reload()}>
          Ricarica
        </button>
      </div>
    );
  }
}
