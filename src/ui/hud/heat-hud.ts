/** What the heat HUD shows (written each frame by the composition root; DOM changes only on change). */
export interface HeatHudState {
  level: number;
  /** The police can see the player (badges solid) or are searching (badges blink). */
  seen: boolean;
  /** 0..1 toward the next level drop while lying low. */
  evade: number;
  money: number;
  /** 0..1 cuffing progress (hidden at 0). */
  arrest: number;
  /** Civilian calls in progress. */
  calls: number;
  /** Time of day, 'HH:MM'. */
  clock: string;
}

const MAX_LEVEL = 6;

/**
 * Heat badges (top right, under the weapon readout), the clock, cash, the cuffing bar and short police
 * messages ("A witness is calling HCPD", "Fresh Coat: heat cleared").
 */
export class HeatHud {
  readonly element: HTMLDivElement;
  private readonly badges: HTMLSpanElement[] = [];
  private readonly money: HTMLDivElement;
  private readonly clock: HTMLDivElement;
  private readonly evade: HTMLDivElement;
  private readonly evadeFill: HTMLDivElement;
  private readonly arrest: HTMLDivElement;
  private readonly arrestFill: HTMLDivElement;
  private readonly calls: HTMLDivElement;
  private readonly toast: HTMLDivElement;
  private toastTime = 0;
  private readonly last = { level: -1, seen: true, money: -1, evade: -1, arrest: -1, calls: -1, clock: '' };

  constructor(parent: HTMLElement) {
    this.element = document.createElement('div');
    this.element.className = 'hc-heat';
    this.element.dataset['testid'] = 'heat-hud';
    const row = document.createElement('div');
    row.className = 'hc-heat-badges';
    for (let i = 0; i < MAX_LEVEL; i++) {
      const b = document.createElement('span');
      b.className = 'hc-badge';
      row.appendChild(b);
      this.badges.push(b);
    }
    this.evade = document.createElement('div');
    this.evade.className = 'hc-heat-evade';
    this.evadeFill = document.createElement('div');
    this.evadeFill.className = 'hc-heat-evade-fill';
    this.evade.appendChild(this.evadeFill);
    this.money = document.createElement('div');
    this.money.className = 'hc-money';
    this.money.dataset['testid'] = 'hud-money';
    this.clock = document.createElement('div');
    this.clock.className = 'hc-clock';
    this.clock.dataset['testid'] = 'hud-clock';
    this.calls = document.createElement('div');
    this.calls.className = 'hc-heat-calls';
    this.element.append(row, this.evade, this.clock, this.money, this.calls);
    parent.appendChild(this.element);

    this.arrest = document.createElement('div');
    this.arrest.className = 'hc-cuffing';
    this.arrest.hidden = true;
    const label = document.createElement('span');
    label.textContent = 'CUFFING — MOVE!';
    const track = document.createElement('div');
    track.className = 'hc-progress-track';
    this.arrestFill = document.createElement('div');
    this.arrestFill.className = 'hc-progress-fill';
    track.appendChild(this.arrestFill);
    this.arrest.append(label, track);
    parent.appendChild(this.arrest);

    this.toast = document.createElement('div');
    this.toast.className = 'hc-police-toast';
    this.toast.hidden = true;
    parent.appendChild(this.toast);
  }

  /** A short message under the badges for a few seconds. */
  message(text: string, seconds = 3.5): void {
    this.toast.textContent = text;
    this.toast.hidden = false;
    this.toastTime = seconds;
  }

  get messageText(): string {
    return this.toast.hidden ? '' : (this.toast.textContent ?? '');
  }

  update(s: HeatHudState, frameSeconds: number): void {
    const l = this.last;
    if (s.level !== l.level || s.seen !== l.seen) {
      for (let i = 0; i < MAX_LEVEL; i++) {
        const b = this.badges[i];
        b.classList.toggle('hc-badge-on', i < s.level);
        b.classList.toggle('hc-badge-search', i < s.level && !s.seen);
      }
      this.element.classList.toggle('hc-heat-active', s.level > 0);
      l.level = s.level;
      l.seen = s.seen;
    }
    const evade = s.level > 0 && !s.seen ? Math.round(s.evade * 50) / 50 : 0;
    if (evade !== l.evade) {
      this.evade.hidden = evade <= 0;
      this.evadeFill.style.width = `${(evade * 100).toFixed(0)}%`;
      l.evade = evade;
    }
    if (s.clock !== l.clock) {
      this.clock.textContent = s.clock;
      l.clock = s.clock;
    }
    if (s.money !== l.money) {
      this.money.textContent = `$${s.money.toLocaleString('en-US')}`;
      l.money = s.money;
    }
    const arrest = Math.round(s.arrest * 50) / 50;
    if (arrest !== l.arrest) {
      this.arrest.hidden = arrest <= 0;
      this.arrestFill.style.width = `${(arrest * 100).toFixed(0)}%`;
      l.arrest = arrest;
    }
    if (s.calls !== l.calls) {
      this.calls.hidden = s.calls <= 0;
      this.calls.textContent =
        s.calls === 1 ? 'A witness is calling HCPD' : `${s.calls} witnesses are calling HCPD`;
      l.calls = s.calls;
    }
    if (this.toastTime > 0) {
      this.toastTime -= frameSeconds;
      if (this.toastTime <= 0) this.toast.hidden = true;
    }
  }
}
