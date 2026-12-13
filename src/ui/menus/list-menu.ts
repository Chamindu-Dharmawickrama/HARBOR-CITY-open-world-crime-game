/** One row of a list menu (a shop item, a stored car). */
export interface ListRow {
  readonly id: string;
  readonly title: string;
  readonly detail: string;
  /** Right-hand value (a price, "Owned"). */
  readonly value: string;
  /** Button label ("Buy", "Wear", "Take out"); '' for no button. */
  readonly action: string;
  readonly enabled: boolean;
}

/** What a list menu shows and does; rows are re-read after every choice. */
export interface ListMenuModel {
  readonly title: string;
  readonly testid: string;
  /** A line under the title (cash in hand). */
  subtitle(): string;
  rows(): readonly ListRow[];
  /** Does the row's action; returns a status line. */
  choose(id: string): string;
}

/**
 * A titled list with an action button per row (shops, the garage) and a Leave button. The
 * game pauses while it is open; keyboard and gamepad navigate it like the other menus.
 */
export class ListMenu {
  readonly element: HTMLDivElement;
  private readonly heading: HTMLHeadingElement;
  private readonly sub: HTMLParagraphElement;
  private readonly list: HTMLDivElement;
  private readonly status: HTMLParagraphElement;
  private model: ListMenuModel | null = null;
  private open = false;

  constructor(
    parent: HTMLElement,
    private readonly onClose: () => void,
  ) {
    this.element = document.createElement('div');
    this.element.className = 'hc-menu hc-list-menu';
    this.element.hidden = true;
    this.element.setAttribute('role', 'dialog');
    const panel = document.createElement('div');
    panel.className = 'hc-menu-panel hc-list-panel';
    this.heading = document.createElement('h2');
    this.sub = document.createElement('p');
    this.sub.className = 'hc-list-sub';
    this.list = document.createElement('div');
    this.list.className = 'hc-list';
    this.status = document.createElement('p');
    this.status.className = 'hc-slots-status';
    this.status.setAttribute('role', 'status');
    const leave = document.createElement('button');
    leave.type = 'button';
    leave.className = 'hc-button';
    leave.textContent = 'Leave';
    leave.dataset['testid'] = 'list-leave';
    leave.addEventListener('click', () => this.onClose());
    panel.append(this.heading, this.sub, this.list, this.status, leave);
    this.element.appendChild(panel);
    parent.appendChild(this.element);
  }

  get isOpen(): boolean {
    return this.open;
  }

  get statusText(): string {
    return this.status.textContent ?? '';
  }

  get current(): ListMenuModel | null {
    return this.open ? this.model : null;
  }

  show(model: ListMenuModel): void {
    this.model = model;
    this.open = true;
    this.element.hidden = false;
    this.element.dataset['testid'] = model.testid;
    this.heading.textContent = model.title;
    this.status.textContent = '';
    this.refresh();
    this.list.querySelector<HTMLButtonElement>('button:not([disabled])')?.focus({ preventScroll: true });
  }

  hide(): void {
    this.open = false;
    this.element.hidden = true;
  }

  refresh(): void {
    const model = this.model;
    if (!model) return;
    this.sub.textContent = model.subtitle();
    const focused =
      document.activeElement instanceof HTMLElement ? document.activeElement.dataset['row'] : undefined;
    this.list.replaceChildren();
    for (const row of model.rows()) {
      const line = document.createElement('div');
      line.className = 'hc-list-row';
      const text = document.createElement('div');
      text.className = 'hc-list-text';
      const title = document.createElement('b');
      title.textContent = row.title;
      const detail = document.createElement('small');
      detail.textContent = row.detail;
      text.append(title, detail);
      const value = document.createElement('span');
      value.className = 'hc-list-value';
      value.textContent = row.value;
      line.append(text, value);
      if (row.action) {
        const button = document.createElement('button');
        button.type = 'button';
        button.className = 'hc-button hc-button-small';
        button.textContent = row.action;
        button.disabled = !row.enabled;
        button.dataset['testid'] = `row-${row.id}`;
        button.dataset['row'] = row.id;
        button.addEventListener('click', () => {
          this.status.textContent = model.choose(row.id);
          this.refresh();
        });
        line.appendChild(button);
      }
      this.list.appendChild(line);
    }
    if (focused)
      this.list.querySelector<HTMLButtonElement>(`[data-row="${focused}"]`)?.focus({ preventScroll: true });
  }
}
