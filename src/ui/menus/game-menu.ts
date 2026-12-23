import { AudioPanel, type AudioPanelModel } from './audio-panel';
import { ControlsPanel, type ControlsModel } from './controls-panel';
import { SaveSlotsPanel, type SlotsModel } from './save-slots-panel';
import { SettingsPanel, type SettingsModel } from './settings-panel';
import { StatsPanel, type StatLine } from './stats-panel';

/** Buttons of the main page; a missing action hides its button. */
export interface GameMenuActions {
  /** Pause menu. */
  resume?(): void;
  openMap?(): void;
  respawn?(): void;
  quitToTitle?(): void;
  /** Title menu. */
  continueGame?(): void;
  newGame?(): void;
  exitGame?(): void;
}

export interface GameMenuParts {
  controls: ControlsModel;
  audio: AudioPanelModel | null;
  settings: SettingsModel | null;
  slots: SlotsModel | null;
  stats: (() => readonly StatLine[]) | null;
}

export type MenuPage = 'main' | 'settings' | 'load' | 'stats';
export type SettingsTab = 'gameplay' | 'graphics' | 'audio' | 'controls';

/**
 * The pause menu and the title menu (same pages, different main buttons): Settings (gameplay,
 * graphics, audio, controls), Load game (the save slots), Stats. The pause / back action goes back
 * a page, then (pause menu) resumes.
 */
export class GameMenu {
  readonly element: HTMLDivElement;
  readonly controls: ControlsPanel;
  readonly audio: AudioPanel | null;
  readonly settings: SettingsPanel | null;
  readonly load: SaveSlotsPanel | null;
  readonly stats: StatsPanel | null;
  private readonly pages = new Map<MenuPage, HTMLDivElement>();
  private readonly tabs = new Map<SettingsTab, { button: HTMLButtonElement; body: HTMLElement }>();
  private readonly continueButton: HTMLButtonElement | null = null;
  private open = false;
  private page: MenuPage = 'main';
  private tab: SettingsTab = 'gameplay';

  constructor(
    parent: HTMLElement,
    readonly variant: 'pause' | 'title',
    private readonly actions: GameMenuActions,
    parts: GameMenuParts,
  ) {
    this.element = document.createElement('div');
    this.element.className = `hc-menu hc-menu-${variant}`;
    this.element.dataset['testid'] = variant === 'pause' ? 'pause-menu' : 'title-menu';
    this.element.hidden = true;
    this.element.setAttribute('role', 'dialog');
    this.element.setAttribute('aria-label', variant === 'pause' ? 'Pause menu' : 'Title menu');

    const panel = document.createElement('div');
    panel.className = 'hc-menu-panel';
    const title = document.createElement(variant === 'title' ? 'h1' : 'h2');
    title.textContent = variant === 'pause' ? 'PAUSED' : 'HARBOR CITY';

    // ---- main ----
    const main = this.newPage('main');
    const a = actions;
    if (variant === 'title') {
      if (a.continueGame) {
        this.continueButton = this.button('Continue', 'title-continue', () => a.continueGame?.());
        main.appendChild(this.continueButton);
      }
      if (a.newGame) main.appendChild(this.button('New game', 'title-new', () => a.newGame?.()));
    } else {
      if (a.resume) main.appendChild(this.button('Resume', 'menu-resume', () => a.resume?.()));
      if (a.openMap) main.appendChild(this.button('Map', 'menu-map', () => a.openMap?.()));
    }
    if (parts.slots)
      main.appendChild(
        this.button('Load game', variant === 'title' ? 'title-load' : 'menu-load', () => this.show('load')),
      );
    main.appendChild(
      this.button('Settings', variant === 'title' ? 'title-settings' : 'menu-settings', () =>
        this.show('settings'),
      ),
    );
    if (parts.stats && variant === 'pause')
      main.appendChild(this.button('Stats', 'menu-stats', () => this.show('stats')));
    if (a.respawn)
      main.appendChild(
        this.button('Respawn', 'menu-respawn', () => {
          a.respawn?.();
          a.resume?.();
        }),
      );
    if (a.quitToTitle) main.appendChild(this.button('Quit to title', 'menu-quit', () => a.quitToTitle?.()));
    if (a.exitGame) main.appendChild(this.button('Exit game', 'title-exit', () => a.exitGame?.()));

    // ---- settings (tabs) ----
    const settings = this.newPage('settings');
    settings.classList.add('hc-menu-page-wide');
    const bar = document.createElement('div');
    bar.className = 'hc-tabs';
    bar.setAttribute('role', 'tablist');
    settings.appendChild(bar);
    this.settings = parts.settings ? new SettingsPanel(parts.settings) : null;
    this.audio = parts.audio ? new AudioPanel(parts.audio) : null;
    this.controls = new ControlsPanel(parts.controls);
    const addTab = (tab: SettingsTab, label: string, testid: string, body: HTMLElement | null): void => {
      if (!body) return;
      const button = this.button(label, testid, () => this.showTab(tab));
      button.classList.add('hc-tab');
      button.setAttribute('role', 'tab');
      bar.appendChild(button);
      body.classList.add('hc-tab-body');
      settings.appendChild(body);
      this.tabs.set(tab, { button, body });
    };
    addTab('gameplay', 'Gameplay', 'menu-settings-gameplay', this.settings?.gameplay ?? null);
    addTab('graphics', 'Graphics', 'menu-settings-graphics', this.settings?.graphics ?? null);
    addTab('audio', 'Audio', 'menu-audio', this.audio?.element ?? null);
    addTab('controls', 'Controls', 'menu-controls', this.controls.element);
    this.tab = this.tabs.has('gameplay') ? 'gameplay' : 'controls';
    settings.appendChild(this.button('Back', 'menu-back', () => this.show('main')));

    // ---- load ----
    this.load = parts.slots ? new SaveSlotsPanel('load', parts.slots) : null;
    const load = this.newPage('load');
    if (this.load) load.appendChild(this.load.element);
    load.appendChild(this.button('Back', 'menu-load-back', () => this.show('main')));

    // ---- stats ----
    this.stats = parts.stats ? new StatsPanel(parts.stats) : null;
    const stats = this.newPage('stats');
    if (this.stats) stats.appendChild(this.stats.element);
    stats.appendChild(this.button('Back', 'menu-stats-back', () => this.show('main')));

    panel.append(title, ...this.pages.values());
    this.element.appendChild(panel);
    parent.appendChild(this.element);
    this.show('main');
  }

  get isOpen(): boolean {
    return this.open;
  }

  get currentPage(): MenuPage {
    return this.page;
  }

  get currentTab(): SettingsTab {
    return this.tab;
  }

  setOpen(open: boolean): void {
    if (open === this.open) return;
    this.open = open;
    this.element.hidden = !open;
    if (open) this.show('main');
    else this.controls.cancelListening();
  }

  /** Title menu: enable Continue (with a label such as "Continue — Slot 2") or disable it. */
  setContinue(label: string | null): void {
    if (!this.continueButton) return;
    this.continueButton.disabled = label === null;
    this.continueButton.textContent = label ?? 'Continue';
  }

  show(page: MenuPage): void {
    this.page = page;
    for (const [name, el] of this.pages) el.hidden = name !== page;
    if (page === 'settings') this.showTab(this.tab);
    else this.controls.cancelListening();
    if (page === 'load') void this.load?.refresh();
    if (page === 'stats') this.stats?.refresh();
    // Focus the first control so keyboard and gamepad navigation start on this page.
    this.pages
      .get(page)
      ?.querySelector<HTMLElement>('button:not([disabled])')
      ?.focus({ preventScroll: true });
  }

  showTab(tab: SettingsTab): void {
    if (!this.tabs.has(tab)) return;
    this.tab = tab;
    for (const [name, t] of this.tabs) {
      t.body.hidden = name !== tab;
      t.button.classList.toggle('hc-tab-active', name === tab);
      t.button.setAttribute('aria-selected', String(name === tab));
    }
    if (tab === 'audio') this.audio?.refresh();
    if (tab === 'controls') this.controls.refresh();
    else this.controls.cancelListening();
    if (tab === 'gameplay' || tab === 'graphics') this.settings?.refresh();
  }

  /** The pause / back action while open: back from a sub-page, else resume (pause menu). */
  handlePauseAction(): void {
    if (!this.open || this.controls.isListening) return;
    if (this.page !== 'main') this.show('main');
    else this.actions.resume?.();
  }

  private newPage(page: MenuPage): HTMLDivElement {
    const el = document.createElement('div');
    el.className = 'hc-menu-page';
    el.dataset['page'] = page;
    this.pages.set(page, el);
    return el;
  }

  private button(label: string, testId: string, onClick: () => void): HTMLButtonElement {
    const button = document.createElement('button');
    button.type = 'button';
    button.className = 'hc-button';
    button.textContent = label;
    button.dataset['testid'] = testId;
    button.addEventListener('click', onClick);
    return button;
  }
}
