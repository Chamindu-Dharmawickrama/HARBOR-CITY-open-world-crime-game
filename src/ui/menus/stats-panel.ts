/** One line of the stats page. */
export interface StatLine {
  readonly label: string;
  readonly value: string;
}

/** The Stats page: a two-column list, refreshed when shown. */
export class StatsPanel {
  readonly element: HTMLDivElement;
  private readonly table: HTMLTableElement;

  constructor(private readonly lines: () => readonly StatLine[]) {
    this.element = document.createElement('div');
    this.element.className = 'hc-stats';
    this.element.dataset['testid'] = 'stats-panel';
    this.table = document.createElement('table');
    this.element.appendChild(this.table);
  }

  refresh(): void {
    this.table.replaceChildren();
    for (const line of this.lines()) {
      const tr = document.createElement('tr');
      const th = document.createElement('th');
      th.textContent = line.label;
      const td = document.createElement('td');
      td.textContent = line.value;
      tr.append(th, td);
      this.table.appendChild(tr);
    }
  }
}
