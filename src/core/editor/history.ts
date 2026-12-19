/**
 * Unlimited undo/redo. Each edit is recorded as a labelled step with the state before and
 * after it (charts are immutable and share their untouched lists, so a step is cheap).
 */
export interface HistoryStep<T> {
  label: string;
  before: T;
  after: T;
}

export class History<T> {
  private readonly undoSteps: HistoryStep<T>[] = [];
  private readonly redoSteps: HistoryStep<T>[] = [];

  constructor(private state: T) {}

  get current(): T {
    return this.state;
  }

  /** Records an edit; a new edit clears the redo list. */
  push(label: string, next: T) {
    if (next === this.state) return;
    this.undoSteps.push({ label, before: this.state, after: next });
    this.redoSteps.length = 0;
    this.state = next;
  }

  undo(): HistoryStep<T> | null {
    const step = this.undoSteps.pop();
    if (!step) return null;
    this.redoSteps.push(step);
    this.state = step.before;
    return step;
  }

  redo(): HistoryStep<T> | null {
    const step = this.redoSteps.pop();
    if (!step) return null;
    this.undoSteps.push(step);
    this.state = step.after;
    return step;
  }

  get undoLabel(): string | null {
    return this.undoSteps[this.undoSteps.length - 1]?.label ?? null;
  }

  get redoLabel(): string | null {
    return this.redoSteps[this.redoSteps.length - 1]?.label ?? null;
  }

  get size(): number {
    return this.undoSteps.length;
  }
}
