/**
 * A small spinner with a word in the bottom-right corner: "Saving…" while a save is written,
 * "Loading area…" while the world streams in around the player. DOM writes only on change.
 */
export class ActivityIndicator {
  readonly element: HTMLDivElement;
  private readonly text: HTMLSpanElement;
  private shown = '';
  private saveTime = 0;

  constructor(parent: HTMLElement) {
    this.element = document.createElement('div');
    this.element.className = 'hc-activity';
    this.element.dataset['testid'] = 'activity';
    this.element.hidden = true;
    const spinner = document.createElement('span');
    spinner.className = 'hc-spinner';
    this.text = document.createElement('span');
    this.element.append(spinner, this.text);
    parent.appendChild(this.element);
  }

  get label(): string {
    return this.shown;
  }

  /** Shows "Saving…" for at least `seconds`. */
  saving(seconds = 1.2): void {
    this.saveTime = Math.max(this.saveTime, seconds);
  }

  update(streaming: boolean, dt: number): void {
    this.saveTime = Math.max(0, this.saveTime - dt);
    const label = this.saveTime > 0 ? 'Saving…' : streaming ? 'Loading area…' : '';
    if (label === this.shown) return;
    this.shown = label;
    this.element.hidden = label === '';
    this.text.textContent = label;
  }
}
