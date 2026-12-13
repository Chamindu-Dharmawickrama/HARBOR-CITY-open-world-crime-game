import { SaveSlotsPanel, type SlotsModel } from './save-slots-panel';

export interface SafehouseActions {
  /** Opens the garage list (replacing this screen). */
  garage(): void;
  leave(): void;
}

/** A safehouse door: save the game (three slots) or open the garage. */
export class SafehouseMenu {
  readonly element: HTMLDivElement;
  readonly slots: SaveSlotsPanel;
  private readonly heading: HTMLHeadingElement;
  private readonly main: HTMLDivElement;
  private readonly savePage: HTMLDivElement;
  private readonly garageButton: HTMLButtonElement;
  private open = false;
  private page: 'main' | 'save' = 'main';

  constructor(
    parent: HTMLElement,
    slots: SlotsModel,
    private readonly actions: SafehouseActions,
  ) {
    this.element = document.createElement('div');
    this.element.className = 'hc-menu';
    this.element.dataset['testid'] = 'safehouse-menu';
    this.element.hidden = true;
    this.element.setAttribute('role', 'dialog');
    const panel = document.createElement('div');
    panel.className = 'hc-menu-panel';
    this.heading = document.createElement('h2');
    const button = (label: string, testid: string, onClick: () => void): HTMLButtonElement => {
      const b = document.createElement('button');
      b.type = 'button';
      b.className = 'hc-button';
      b.textContent = label;
      b.dataset['testid'] = testid;
      b.addEventListener('click', onClick);
      return b;
    };
    this.main = document.createElement('div');
    this.main.className = 'hc-menu-page';
    this.garageButton = button('Garage', 'safehouse-garage', () => this.actions.garage());
    this.main.append(
      button('Save game', 'safehouse-save', () => this.show('save')),
      this.garageButton,
      button('Leave', 'safehouse-leave', () => this.actions.leave()),
    );
    this.slots = new SaveSlotsPanel('save', slots);
    this.savePage = document.createElement('div');
    this.savePage.className = 'hc-menu-page';
    this.savePage.append(
      this.slots.element,
      button('Back', 'safehouse-back', () => this.show('main')),
    );
    panel.append(this.heading, this.main, this.savePage);
    this.element.appendChild(panel);
    parent.appendChild(this.element);
    this.show('main');
  }

  get isOpen(): boolean {
    return this.open;
  }

  get currentPage(): 'main' | 'save' {
    return this.page;
  }

  showAt(name: string, garageLabel: string | null): void {
    this.heading.textContent = name.toUpperCase();
    this.garageButton.hidden = garageLabel === null;
    this.garageButton.textContent = garageLabel ?? 'Garage';
    this.open = true;
    this.element.hidden = false;
    this.show('main');
  }

  hide(): void {
    this.open = false;
    this.element.hidden = true;
  }

  /** Back: from the slots to the main page, else leave. */
  back(): void {
    if (this.page === 'save') this.show('main');
    else this.actions.leave();
  }

  show(page: 'main' | 'save'): void {
    this.page = page;
    this.main.hidden = page !== 'main';
    this.savePage.hidden = page !== 'save';
    if (page === 'save') void this.slots.refresh();
    (page === 'main' ? this.main : this.savePage)
      .querySelector<HTMLButtonElement>('button:not([disabled])')
      ?.focus({ preventScroll: true });
  }
}
