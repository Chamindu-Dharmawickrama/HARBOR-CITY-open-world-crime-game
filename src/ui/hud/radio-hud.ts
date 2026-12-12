/**
 * Radio HUD: a toast with the station name (and the song on air) when tuning or when a new song
 * starts, and the DJ / ad lines as subtitles. Timers run on frame time; the DOM is touched only
 * when something changes.
 */
export class RadioHud {
  readonly toast: HTMLDivElement;
  readonly line: HTMLDivElement;
  private readonly title: HTMLSpanElement;
  private readonly detail: HTMLElement;
  private readonly speaker: HTMLElement;
  private readonly text: HTMLSpanElement;
  private toastLeft = 0;
  private lineLeft = 0;
  /** Last texts shown (probe). */
  lastStation = '';
  lastLine = '';

  constructor(parent: HTMLElement) {
    this.toast = document.createElement('div');
    this.toast.className = 'hc-radio-toast';
    this.toast.dataset['testid'] = 'radio-station';
    this.toast.hidden = true;
    this.title = document.createElement('span');
    this.detail = document.createElement('small');
    this.toast.append(this.title, this.detail);
    this.line = document.createElement('div');
    this.line.className = 'hc-radio-line';
    this.line.dataset['testid'] = 'radio-line';
    this.line.hidden = true;
    this.speaker = document.createElement('b');
    this.text = document.createElement('span');
    this.line.append(this.speaker, this.text);
    parent.append(this.toast, this.line);
  }

  /** Shows the station (and optional "song by artist") for a few seconds. */
  showStation(name: string, detail: string, seconds = 3.5): void {
    this.title.textContent = name;
    this.detail.textContent = detail;
    this.detail.hidden = detail === '';
    this.toast.hidden = false;
    this.toastLeft = seconds;
    this.lastStation = name;
  }

  showLine(speaker: string, text: string, seconds: number): void {
    this.speaker.textContent = `${speaker}: `;
    this.text.textContent = text;
    this.line.hidden = false;
    this.lineLeft = seconds;
    this.lastLine = text;
  }

  hideLine(): void {
    this.lineLeft = 0;
    this.line.hidden = true;
  }

  hideAll(): void {
    this.toastLeft = 0;
    this.toast.hidden = true;
    this.hideLine();
  }

  update(frameSeconds: number): void {
    if (this.toastLeft > 0) {
      this.toastLeft -= frameSeconds;
      if (this.toastLeft <= 0) this.toast.hidden = true;
    }
    if (this.lineLeft > 0) {
      this.lineLeft -= frameSeconds;
      if (this.lineLeft <= 0) this.line.hidden = true;
    }
  }
}
