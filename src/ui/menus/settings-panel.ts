import {
  CRASH_INJURIES,
  type CrashInjuries,
  GAMEPLAY_LIMITS,
  GRAPHICS_LIMITS,
  GRAPHICS_PRESETS,
  type GameplaySettings,
  type GameplaySwitch,
  type GraphicsPreset,
  type GraphicsSettings,
  SCREEN_MODES,
  type ScreenMode,
} from '../../save/settings-store';

/** What the gameplay and graphics pages edit; the game applies and persists the changes. */
export interface SettingsModel {
  getGameplay(): GameplaySettings;
  setGameplay(settings: GameplaySettings): void;
  getGraphics(): GraphicsSettings;
  setGraphics(settings: GraphicsSettings): void;
  /** The preset in use now (a different stored one applies at the next start). */
  activePreset(): string;
  /** A URL `?preset=` pins the preset for this session. */
  presetPinned(): boolean;
}

const GAMEPLAY_ROWS: readonly { key: GameplaySwitch; label: string; help: string }[] = [
  { key: 'manualGearbox', label: 'Manual gearbox', help: 'Shift up and down yourself' },
  { key: 'lockOn', label: 'Gamepad lock-on', help: 'Aiming locks on to the nearest threat' },
  { key: 'aimAssist', label: 'Mouse aim assist', help: 'Slows the crosshair over targets' },
  { key: 'minimapRotates', label: 'Minimap turns with the camera', help: 'Off: north is always up' },
  { key: 'subtitles', label: 'Subtitles', help: 'Mission dialogue and radio lines' },
  { key: 'hints', label: 'Tutorial hints', help: 'Key hints at the top of the screen' },
  { key: 'vibration', label: 'Controller vibration', help: 'Crashes, blasts, wounds and your own shots' },
  {
    key: 'cameraTilt',
    label: 'View leans with the vehicle',
    help: 'From the bonnet and the seat; off: always level',
  },
];

const INJURY_LABELS: Readonly<Record<CrashInjuries, string>> = {
  off: 'Off',
  mild: 'Mild',
  real: 'Realistic',
};

const PRESET_LABELS: Readonly<Record<GraphicsPreset, string>> = {
  low: 'Low',
  medium: 'Medium',
  high: 'High',
};

const SCREEN_LABELS: Readonly<Record<ScreenMode, string>> = {
  fullscreen: 'Full screen',
  window: 'Window',
};

function percent(value: number): string {
  return `${Math.round(value * 100)}%`;
}

function degrees(value: number): string {
  return `${Math.round(value)}°`;
}

/** A slider with its value as text beside it. */
class SliderRow {
  readonly element = document.createElement('label');
  private readonly input = document.createElement('input');
  private readonly value = document.createElement('span');

  constructor(
    label: string,
    private readonly limits: { readonly min: number; readonly max: number; readonly step: number },
    testid: string,
    private readonly text: (value: number) => string,
    apply: (value: number) => void,
  ) {
    this.element.className = 'hc-slider';
    const name = document.createElement('span');
    name.textContent = label;
    // The page counts in steps: whole numbers, so that nothing is lost by rounding.
    const { input, value } = this;
    input.type = 'range';
    input.min = String(Math.round(limits.min / limits.step));
    input.max = String(Math.round(limits.max / limits.step));
    input.step = '1';
    input.dataset['testid'] = testid;
    value.className = 'hc-audio-value';
    input.addEventListener('input', () => {
      const v = Number(input.value) / Math.round(1 / limits.step);
      value.textContent = text(v);
      apply(v);
    });
    this.element.append(name, input, value);
  }

  show(value: number): void {
    this.input.value = String(Math.round(value / this.limits.step));
    this.value.textContent = this.text(value);
  }
}

/** A row with a list to pick one of `values` from. */
function choice<T extends string>(
  label: string,
  testid: string,
  values: readonly T[],
  names: Readonly<Record<T, string>>,
  apply: (value: T) => void,
): [HTMLLabelElement, HTMLSelectElement] {
  const row = document.createElement('label');
  row.className = 'hc-option hc-option-wide';
  const text = document.createElement('span');
  text.textContent = label;
  const select = document.createElement('select');
  select.dataset['testid'] = testid;
  for (const value of values) {
    const option = document.createElement('option');
    option.value = value;
    option.textContent = names[value];
    select.appendChild(option);
  }
  select.addEventListener('change', () => apply(select.value as T));
  row.append(text, select);
  return [row, select];
}

/** Gameplay options (checkboxes, injuries in crashes, camera) and graphics (screen mode, preset, resolution, view distance). */
export class SettingsPanel {
  readonly gameplay: HTMLDivElement;
  readonly graphics: HTMLDivElement;
  private readonly checks = new Map<GameplaySwitch, HTMLInputElement>();
  private readonly injuries: HTMLSelectElement;
  private readonly screen: HTMLSelectElement;
  private readonly preset: HTMLSelectElement;
  private readonly presetNote: HTMLParagraphElement;
  private readonly resolution: SliderRow;
  private readonly distance: SliderRow;
  private readonly shake: SliderRow;
  private readonly view: SliderRow;

  constructor(private readonly model: SettingsModel) {
    this.gameplay = document.createElement('div');
    this.gameplay.className = 'hc-options';
    this.gameplay.dataset['testid'] = 'gameplay-panel';
    for (const row of GAMEPLAY_ROWS) {
      const label = document.createElement('label');
      label.className = 'hc-option';
      const input = document.createElement('input');
      input.type = 'checkbox';
      input.dataset['testid'] = `option-${row.key}`;
      const text = document.createElement('span');
      text.textContent = row.label;
      const help = document.createElement('small');
      help.textContent = row.help;
      label.append(input, text, help);
      input.addEventListener('change', () => {
        this.model.setGameplay({ ...this.model.getGameplay(), [row.key]: input.checked });
      });
      this.checks.set(row.key, input);
      this.gameplay.appendChild(label);
    }

    const [injuryRow, injuries] = choice(
      'Injuries in crashes',
      'option-crashInjuries',
      CRASH_INJURIES,
      INJURY_LABELS,
      (crashInjuries) => this.model.setGameplay({ ...this.model.getGameplay(), crashInjuries }),
    );
    this.injuries = injuries;
    const injuryNote = document.createElement('p');
    injuryNote.className = 'hc-option-note';
    injuryNote.textContent = 'What a crash does to you at the wheel. Realistic: a wall at full speed kills.';
    const gameplay = (change: Partial<GameplaySettings>): void =>
      this.model.setGameplay({ ...this.model.getGameplay(), ...change });
    const { cameraShake, fieldOfView } = GAMEPLAY_LIMITS;
    this.shake = new SliderRow('Camera shake', cameraShake, 'option-cameraShake', percent, (v) =>
      gameplay({ cameraShake: v }),
    );
    this.view = new SliderRow('Field of view', fieldOfView, 'option-fieldOfView', degrees, (v) =>
      gameplay({ fieldOfView: v }),
    );
    this.gameplay.append(injuryRow, injuryNote, this.shake.element, this.view.element);

    this.graphics = document.createElement('div');
    this.graphics.className = 'hc-options';
    this.graphics.dataset['testid'] = 'graphics-panel';
    const [screenRow, screen] = choice('Screen', 'option-screen', SCREEN_MODES, SCREEN_LABELS, (screenMode) =>
      this.model.setGraphics({ ...this.model.getGraphics(), screenMode }),
    );
    this.screen = screen;
    const [presetRow, preset] = choice(
      'Quality preset',
      'option-preset',
      GRAPHICS_PRESETS,
      PRESET_LABELS,
      (value) => {
        this.model.setGraphics({ ...this.model.getGraphics(), preset: value });
        this.refresh();
      },
    );
    this.preset = preset;
    this.presetNote = document.createElement('p');
    this.presetNote.className = 'hc-option-note';

    const graphics = (change: Partial<GraphicsSettings>): void =>
      this.model.setGraphics({ ...this.model.getGraphics(), ...change });
    const { resolutionScale: resolution, viewDistance: distance } = GRAPHICS_LIMITS;
    this.resolution = new SliderRow('Resolution scale', resolution, 'option-resolution', percent, (v) =>
      graphics({ resolutionScale: v }),
    );
    this.distance = new SliderRow('View distance', distance, 'option-distance', percent, (v) =>
      graphics({ viewDistance: v }),
    );
    this.graphics.append(
      screenRow,
      presetRow,
      this.presetNote,
      this.resolution.element,
      this.distance.element,
    );
    this.refresh();
  }

  refresh(): void {
    const g = this.model.getGameplay();
    for (const [key, input] of this.checks) input.checked = g[key];
    this.injuries.value = g.crashInjuries;
    this.shake.show(g.cameraShake);
    this.view.show(g.fieldOfView);
    const gfx = this.model.getGraphics();
    this.screen.value = gfx.screenMode;
    this.preset.value = gfx.preset;
    const active = this.model.activePreset();
    const pinned = this.model.presetPinned();
    this.preset.disabled = pinned;
    this.presetNote.textContent = pinned
      ? `Set by the page address for this session (${active}).`
      : gfx.preset !== active
        ? `Running ${active}: ${PRESET_LABELS[gfx.preset]} applies the next time the game starts.`
        : 'Low suits integrated graphics; High needs a dedicated GPU.';
    this.resolution.show(gfx.resolutionScale);
    this.distance.show(gfx.viewDistance);
  }
}
