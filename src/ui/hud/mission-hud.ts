/** What the mission HUD shows (written each frame by the composition root; DOM changes only on change). */
export interface MissionHudState {
  /** Current objective ('' hides the panel). */
  objective: string;
  /** A warning under the objective ('' none) and its countdown (0: none). */
  warning: string;
  warningTime: number;
  /** Seconds left in a timed objective (null: untimed). */
  timer: number | null;
  /** Prompt over the bottom of the screen ('' none): start markers, retry. */
  prompt: string;
  /** The subtitle line on screen. */
  speaker: string;
  speakerColour: string;
  line: string;
  /** Waypoint on screen (CSS px) or on the edge pointing at it (`angle`, rad, 0 = up). */
  waypoint: { visible: boolean; x: number; y: number; onScreen: boolean; angle: number; distance: number };
}

export function emptyMissionHudState(): MissionHudState {
  return {
    objective: '',
    warning: '',
    warningTime: 0,
    timer: null,
    prompt: '',
    speaker: '',
    speakerColour: '#ffffff',
    line: '',
    waypoint: { visible: false, x: 0, y: 0, onScreen: true, angle: 0, distance: 0 },
  };
}

export type BannerTone = 'start' | 'passed' | 'failed';

function clock(seconds: number): string {
  const s = Math.max(0, Math.ceil(seconds));
  return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`;
}

/**
 * Mission HUD: the objective (left), its warning and timer, subtitles (bottom), the waypoint
 * diamond with its distance (an arrow on the screen edge when it is off screen), title cards
 * ("MISSION PASSED"), prompts and tutorial hints (top).
 */
export class MissionHud {
  private readonly objective: HTMLDivElement;
  private readonly objectiveText: HTMLDivElement;
  private readonly warning: HTMLDivElement;
  private readonly timer: HTMLDivElement;
  private readonly subtitle: HTMLDivElement;
  private readonly speaker: HTMLSpanElement;
  private readonly line: HTMLSpanElement;
  private readonly prompt: HTMLDivElement;
  private readonly waypoint: HTMLDivElement;
  private readonly waypointLabel: HTMLSpanElement;
  private readonly banner: HTMLDivElement;
  private readonly bannerTitle: HTMLHeadingElement;
  private readonly bannerSub: HTMLParagraphElement;
  private readonly hint: HTMLDivElement;
  private bannerTime = 0;
  private hintTime = 0;
  private readonly last = {
    objective: '\u0000',
    warning: '\u0000',
    timer: '\u0000',
    prompt: '\u0000',
    speaker: '\u0000',
    line: '\u0000',
    distance: -1,
  };

  constructor(parent: HTMLElement) {
    const div = (className: string, testid?: string): HTMLDivElement => {
      const d = document.createElement('div');
      d.className = className;
      if (testid) d.dataset['testid'] = testid;
      return d;
    };
    this.objective = div('hc-objective', 'mission-objective');
    this.objectiveText = div('hc-objective-text');
    this.warning = div('hc-objective-warning');
    this.timer = div('hc-objective-timer');
    this.objective.append(this.objectiveText, this.warning, this.timer);
    this.objective.hidden = true;

    this.subtitle = div('hc-subtitle', 'mission-subtitle');
    this.speaker = document.createElement('span');
    this.speaker.className = 'hc-subtitle-speaker';
    this.line = document.createElement('span');
    this.subtitle.append(this.speaker, this.line);
    this.subtitle.hidden = true;

    this.prompt = div('hc-mission-prompt', 'mission-prompt');
    this.prompt.hidden = true;

    this.waypoint = div('hc-waypoint', 'mission-waypoint');
    const diamond = div('hc-waypoint-diamond');
    this.waypointLabel = document.createElement('span');
    this.waypointLabel.className = 'hc-waypoint-label';
    this.waypoint.append(diamond, this.waypointLabel);
    this.waypoint.hidden = true;

    this.banner = div('hc-banner', 'mission-banner');
    this.bannerTitle = document.createElement('h2');
    this.bannerSub = document.createElement('p');
    this.banner.append(this.bannerTitle, this.bannerSub);
    this.banner.hidden = true;

    this.hint = div('hc-mission-hint', 'mission-hint');
    this.hint.hidden = true;

    parent.append(this.objective, this.subtitle, this.prompt, this.waypoint, this.banner, this.hint);
  }

  /** Text of the title card on screen ('' none). */
  get bannerText(): string {
    return this.banner.hidden
      ? ''
      : `${this.bannerTitle.textContent ?? ''} ${this.bannerSub.textContent ?? ''}`.trim();
  }

  get hintText(): string {
    return this.hint.hidden ? '' : (this.hint.textContent ?? '');
  }

  /** A title card ("MISSION PASSED" + a line) for a few seconds. */
  showBanner(title: string, sub: string, tone: BannerTone, seconds: number): void {
    this.bannerTitle.textContent = title;
    this.bannerSub.textContent = sub;
    this.banner.dataset['tone'] = tone;
    this.banner.hidden = false;
    this.bannerTime = seconds;
  }

  /** A tutorial hint box for a few seconds. */
  showHint(text: string, seconds: number): void {
    this.hint.textContent = text;
    this.hint.hidden = false;
    this.hintTime = seconds;
  }

  clearHint(): void {
    this.hint.hidden = true;
    this.hintTime = 0;
  }

  update(s: MissionHudState, dt: number): void {
    const last = this.last;
    if (this.bannerTime > 0) {
      this.bannerTime -= dt;
      if (this.bannerTime <= 0) this.banner.hidden = true;
    }
    if (this.hintTime > 0) {
      this.hintTime -= dt;
      if (this.hintTime <= 0) this.hint.hidden = true;
    }
    if (s.objective !== last.objective) {
      last.objective = s.objective;
      this.objectiveText.textContent = s.objective;
      this.objective.hidden = s.objective === '';
    }
    const warning = s.warning
      ? s.warningTime > 0
        ? `${s.warning} · ${s.warningTime.toFixed(0)}`
        : s.warning
      : '';
    if (warning !== last.warning) {
      last.warning = warning;
      this.warning.textContent = warning;
      this.warning.hidden = warning === '';
    }
    const timer = s.timer === null ? '' : clock(s.timer);
    if (timer !== last.timer) {
      last.timer = timer;
      this.timer.textContent = timer;
      this.timer.hidden = timer === '';
    }
    if (s.prompt !== last.prompt) {
      last.prompt = s.prompt;
      this.prompt.textContent = s.prompt;
      this.prompt.hidden = s.prompt === '';
    }
    if (s.speaker !== last.speaker || s.line !== last.line) {
      last.speaker = s.speaker;
      last.line = s.line;
      this.speaker.textContent = s.speaker ? `${s.speaker}: ` : '';
      this.speaker.style.color = s.speakerColour;
      this.line.textContent = s.line;
      this.subtitle.hidden = s.line === '';
    }
    const w = s.waypoint;
    this.waypoint.hidden = !w.visible;
    if (w.visible) {
      this.waypoint.style.transform = `translate(${w.x.toFixed(1)}px, ${w.y.toFixed(1)}px)`;
      this.waypoint.dataset['edge'] = w.onScreen ? '0' : '1';
      this.waypoint.style.setProperty('--hc-angle', `${w.angle.toFixed(3)}rad`);
      const d = Math.round(w.distance);
      if (d !== last.distance) {
        last.distance = d;
        this.waypointLabel.textContent = d >= 1000 ? `${(d / 1000).toFixed(1)} km` : `${d} m`;
      }
    }
  }
}
