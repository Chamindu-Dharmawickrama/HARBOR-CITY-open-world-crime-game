import { Speedometer, type SpeedometerState } from './speedometer';

/** What the vehicle HUD shows (read-only view filled by the game each frame). */
export interface VehicleHudState extends SpeedometerState {
  /** In a vehicle (speedometer visible). */
  driving: boolean;
  /** 0..1 while hotwiring, else null. */
  hotwire: number | null;
  /** Short prompt (e.g. "F  Enter Arbor Meridian"), or ''. */
  prompt: string;
  /** Fade to black 0..1 while a stranded vehicle is moved back to the road. */
  cover: number;
}

/**
 * Bottom-right analog speedometer (`Speedometer`), a centred hotwire progress bar, an
 * interaction prompt, a vehicle-name toast and the fade while a stranded vehicle is moved. DOM writes only when values change.
 */
export class VehicleHud {
  readonly element: HTMLDivElement;
  readonly speedometer = new Speedometer();
  private readonly hotwire: HTMLDivElement;
  private readonly hotwireFill: HTMLDivElement;
  private readonly prompt: HTMLDivElement;
  private readonly toast: HTMLDivElement;
  private readonly cover: HTMLDivElement;
  private readonly shown = {
    driving: false,
    hotwire: -2,
    prompt: '',
    cover: 0,
  };
  private toastTimer = 0;

  constructor(parent: HTMLElement) {
    this.element = document.createElement('div');
    this.element.className = 'hc-vehicle-hud';
    this.element.dataset['testid'] = 'vehicle-hud';

    const speedo = this.speedometer.element;
    speedo.classList.add('hc-hidden');
    speedo.dataset['testid'] = 'speedometer';

    this.hotwire = document.createElement('div');
    this.hotwire.className = 'hc-progress';
    this.hotwire.hidden = true;
    const label = document.createElement('span');
    label.textContent = 'HOTWIRING';
    const track = document.createElement('div');
    track.className = 'hc-progress-track';
    this.hotwireFill = document.createElement('div');
    this.hotwireFill.className = 'hc-progress-fill';
    track.appendChild(this.hotwireFill);
    this.hotwire.append(label, track);
    this.hotwire.dataset['testid'] = 'hotwire-bar';

    this.prompt = document.createElement('div');
    this.prompt.className = 'hc-prompt';
    this.prompt.hidden = true;
    this.toast = document.createElement('div');
    this.toast.className = 'hc-toast hc-hidden';
    this.toast.dataset['testid'] = 'vehicle-toast';

    this.cover = document.createElement('div');
    this.cover.className = 'hc-vehicle-cover';
    this.cover.hidden = true;

    this.element.append(this.cover, speedo, this.hotwire, this.prompt, this.toast);
    parent.appendChild(this.element);
  }

  /** Shows a few words for some seconds: the name of the vehicle on getting in, what has just gone wrong with it. */
  say(text: string): void {
    this.toast.textContent = text;
    this.toast.classList.remove('hc-hidden');
    this.toastTimer = 2.6;
  }

  update(state: VehicleHudState, dt: number): void {
    const s = this.shown;
    if (state.driving !== s.driving) {
      s.driving = state.driving;
      this.speedometer.element.classList.toggle('hc-hidden', !state.driving);
      if (state.driving) this.speedometer.ignition();
    }
    if (state.driving) this.speedometer.update(state, dt);
    const hotwire = state.hotwire === null ? -1 : Math.round(state.hotwire * 100) / 100;
    if (hotwire !== s.hotwire) {
      s.hotwire = hotwire;
      this.hotwire.hidden = hotwire < 0;
      if (hotwire >= 0) this.hotwireFill.style.width = `${hotwire * 100}%`;
    }
    if (state.prompt !== s.prompt) {
      s.prompt = state.prompt;
      this.prompt.hidden = state.prompt === '';
      this.prompt.textContent = state.prompt;
    }
    const cover = Math.round(state.cover * 50) / 50;
    if (cover !== s.cover) {
      s.cover = cover;
      this.cover.hidden = cover <= 0;
      this.cover.style.opacity = String(cover);
    }
    if (this.toastTimer > 0) {
      this.toastTimer -= dt;
      if (this.toastTimer <= 0) this.toast.classList.add('hc-hidden');
    }
  }
}
