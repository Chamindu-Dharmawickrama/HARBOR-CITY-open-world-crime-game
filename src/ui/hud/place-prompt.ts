/** "F  Ironside Arms" by a shop door, a safehouse or a garage bay. */
export class PlacePrompt {
  readonly element: HTMLDivElement;
  private text = '';

  constructor(parent: HTMLElement) {
    this.element = document.createElement('div');
    this.element.className = 'hc-place-prompt';
    this.element.dataset['testid'] = 'place-prompt';
    this.element.hidden = true;
    parent.appendChild(this.element);
  }

  get current(): string {
    return this.text;
  }

  set(text: string): void {
    if (text === this.text) return;
    this.text = text;
    this.element.textContent = text;
    this.element.hidden = text === '';
  }
}
