/** What the cutscene layer shows (written each frame; DOM changes only on change). */
export interface CutsceneState {
  /** A cutscene is on: black bars, the rest of the HUD hidden. */
  on: boolean;
  /** Black over the picture, 0..1. */
  black: number;
  /** Looking out of a car trunk. */
  mask: '' | 'trunk';
  /** "Space" — the key to hold to skip ('' while the scene cannot be skipped), and the hold so far 0..1. */
  skipKey: string;
  skip: number;
  choice: {
    readonly question: string;
    readonly options: readonly { readonly key: string; readonly label: string; readonly detail: string }[];
  } | null;
}

export function emptyCutsceneState(): CutsceneState {
  return { on: false, black: 0, mask: '', skipKey: '', skip: 0, choice: null };
}

const div = (className: string, testid?: string): HTMLDivElement => {
  const d = document.createElement('div');
  d.className = className;
  if (testid) d.dataset['testid'] = testid;
  return d;
};

/**
 * The cutscene layer: letterbox bars, the fade to black, the picture mask, the "hold to skip" hint
 * and the two cards of a story choice. The root gets `hc-cutscene` while a scene runs: the style
 * sheet hides the rest of the HUD (subtitles and title cards stay).
 */
export class CutsceneOverlay {
  private readonly bars = div('hc-letterbox', 'letterbox');
  private readonly fade = div('hc-cut-fade', 'cut-fade');
  private readonly mask = div('hc-cut-mask');
  private readonly skip = div('hc-cut-skip', 'cut-skip');
  private readonly skipText = document.createElement('span');
  private readonly skipFill = div('hc-cut-skip-fill');
  private readonly choice = div('hc-choice', 'mission-choice');
  private readonly last = { on: false, black: -1, mask: '', skipKey: '\u0000', skip: -1 };
  private shown: CutsceneState['choice'] = null;

  constructor(private readonly root: HTMLElement) {
    this.bars.append(div('hc-letterbox-bar'), div('hc-letterbox-bar'));
    const track = div('hc-cut-skip-track');
    track.append(this.skipFill);
    this.skip.append(this.skipText, track);
    this.mask.hidden = true;
    this.fade.hidden = true;
    this.skip.hidden = true;
    this.choice.hidden = true;
    root.append(this.mask, this.fade, this.bars, this.skip, this.choice);
  }

  update(s: CutsceneState): void {
    const last = this.last;
    if (s.on !== last.on) {
      last.on = s.on;
      this.root.classList.toggle('hc-cutscene', s.on);
    }
    const black = Math.round(s.black * 100) / 100;
    if (black !== last.black) {
      last.black = black;
      this.fade.hidden = black <= 0;
      this.fade.style.opacity = String(black);
    }
    if (s.mask !== last.mask) {
      last.mask = s.mask;
      this.mask.hidden = s.mask === '';
      this.mask.dataset['mask'] = s.mask;
    }
    if (s.skipKey !== last.skipKey) {
      last.skipKey = s.skipKey;
      this.skip.hidden = s.skipKey === '';
      this.skipText.textContent = `Hold ${s.skipKey} to skip`;
    }
    const skip = Math.round(s.skip * 50) / 50;
    if (skip !== last.skip) {
      last.skip = skip;
      this.skipFill.style.transform = `scaleX(${skip})`;
    }
    if (s.choice !== this.shown) this.showChoice(s.choice);
  }

  private showChoice(c: CutsceneState['choice']): void {
    this.shown = c;
    this.root.classList.toggle('hc-choosing', c !== null);
    this.choice.hidden = c === null;
    this.choice.replaceChildren();
    if (!c) return;
    const question = div('hc-choice-question');
    question.textContent = c.question;
    const cards = div('hc-choice-cards');
    for (const o of c.options) {
      const card = div('hc-choice-card', 'mission-choice-card');
      const key = document.createElement('kbd');
      key.textContent = o.key;
      const text = div('hc-choice-text');
      const label = document.createElement('strong');
      label.textContent = o.label;
      const detail = document.createElement('span');
      detail.textContent = o.detail;
      text.append(label, detail);
      card.append(key, text);
      cards.append(card);
    }
    this.choice.append(question, cards);
  }
}
