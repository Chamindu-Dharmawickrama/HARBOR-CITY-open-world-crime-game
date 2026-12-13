import { StatsPanel, type StatLine } from '../menus/stats-panel';

export interface StoryCompleteText {
  title: string;
  subtitle: string;
  epilogue: string;
  /** What the city still has to do (side jobs, Stashes…). */
  freeRoam: string;
}

/**
 * The end card after the last story mission: the game's name, a short epilogue, the player's
 * stats and one button back into free roam. A hosted screen (the game pauses while it is open).
 */
export class StoryCompleteScreen {
  readonly name = 'storyComplete';
  readonly navigable = true;
  readonly element: HTMLDivElement;
  private readonly stats: StatsPanel;
  private readonly continueButton: HTMLButtonElement;

  constructor(
    parent: HTMLElement,
    text: StoryCompleteText,
    stats: () => readonly StatLine[],
    onContinue: () => void,
  ) {
    this.element = document.createElement('div');
    this.element.className = 'hc-menu hc-menu-title hc-story-complete';
    this.element.dataset['testid'] = 'story-complete';
    this.element.hidden = true;
    const panel = document.createElement('div');
    panel.className = 'hc-menu-panel';
    const title = document.createElement('h1');
    title.textContent = text.title;
    const subtitle = document.createElement('h2');
    subtitle.textContent = text.subtitle;
    const epilogue = document.createElement('p');
    epilogue.className = 'hc-story-epilogue';
    epilogue.textContent = text.epilogue;
    this.stats = new StatsPanel(stats);
    const freeRoam = document.createElement('p');
    freeRoam.className = 'hc-story-epilogue';
    freeRoam.textContent = text.freeRoam;
    this.continueButton = document.createElement('button');
    this.continueButton.type = 'button';
    this.continueButton.className = 'hc-button';
    this.continueButton.textContent = 'Continue in free roam';
    this.continueButton.dataset['testid'] = 'story-continue';
    this.continueButton.addEventListener('click', onContinue);
    const page = document.createElement('div');
    page.className = 'hc-menu-page';
    page.append(epilogue, this.stats.element, freeRoam, this.continueButton);
    panel.append(title, subtitle, page);
    this.element.appendChild(panel);
    parent.appendChild(this.element);
  }

  get visible(): boolean {
    return !this.element.hidden;
  }

  show(): void {
    this.stats.refresh();
    this.element.hidden = false;
    this.continueButton.focus();
  }

  hide(): void {
    this.element.hidden = true;
  }

  /** Back (Esc / B) closes the card like the button. */
  back(): boolean {
    return true;
  }
}
