import {
  GRAPHICS_LIMITS,
  GRAPHICS_PRESETS,
  type GameplaySettings,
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

const GAMEPLAY_ROWS: readonly { key: keyof GameplaySettings; label: string; help: string }[] = [
  { key: 'manualGearbox', label: 'Manual gearbox', help: 'Shift up and down yourself' },
  { key: 'lockOn', label: 'Gamepad lock-on', help: 'Aiming locks on to the nearest threat' },
  { key: 'aimAssist', label: 'Mouse aim assist', help: 'Slows the crosshair over targets' },
  { key: 'minimapRotates', label: 'Minimap turns with the camera', help: 'Off: north is always up' },
  { key: 'subtitles', label: 'Subtitles', help: 'Mission dialogue and radio lines' },
  { key: 'hints', label: 'Tutorial hints', help: 'Key hints at the top of the screen' },
];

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

/** Gameplay options (checkboxes) and graphics (screen mode, preset, resolution, view distance). */
export class SettingsPanel {
  readonly gameplay: HTMLDivElement;
  readonly graphics: HTMLDivElement;
  private readonly checks = new Map<keyof GameplaySettings, HTMLInputElement>();
  private readonly screen: HTMLSelectElement;
  private readonly preset: HTMLSelectElement;
  private readonly presetNote: HTMLParagraphElement;
  private readonly resolution: HTMLInputElement;
  private readonly resolutionValue: HTMLSpanElement;
  private readonly distance: HTMLInputElement;
  private readonly distanceValue: HTMLSpanElement;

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

    this.graphics = document.createElement('div');
    this.graphics.className = 'hc-options';
    this.graphics.dataset['testid'] = 'graphics-panel';
    const screenRow = document.createElement('label');
    screenRow.className = 'hc-option hc-option-wide';
    const screenText = document.createElement('span');
    screenText.textContent = 'Screen';
    this.screen = document.createElement('select');
    this.screen.dataset['testid'] = 'option-screen';
    for (const mode of SCREEN_MODES) {
      const option = document.createElement('option');
      option.value = mode;
      option.textContent = SCREEN_LABELS[mode];
      this.screen.appendChild(option);
    }
    this.screen.addEventListener('change', () => {
      const screenMode = this.screen.value as ScreenMode;
      this.model.setGraphics({ ...this.model.getGraphics(), screenMode });
    });
    screenRow.append(screenText, this.screen);
    const presetRow = document.createElement('label');
    presetRow.className = 'hc-option hc-option-wide';
    const presetText = document.createElement('span');
    presetText.textContent = 'Quality preset';
    this.preset = document.createElement('select');
    this.preset.dataset['testid'] = 'option-preset';
    for (const name of GRAPHICS_PRESETS) {
      const option = document.createElement('option');
      option.value = name;
      option.textContent = PRESET_LABELS[name];
      this.preset.appendChild(option);
    }
    this.preset.addEventListener('change', () => {
      const preset = this.preset.value as GraphicsPreset;
      this.model.setGraphics({ ...this.model.getGraphics(), preset });
      this.refresh();
    });
    presetRow.append(presetText, this.preset);
    this.presetNote = document.createElement('p');
    this.presetNote.className = 'hc-option-note';

    const slider = (
      label: string,
      limits: { min: number; max: number; step: number },
      testid: string,
      apply: (value: number) => void,
    ): [HTMLLabelElement, HTMLInputElement, HTMLSpanElement] => {
      const row = document.createElement('label');
      row.className = 'hc-slider';
      const text = document.createElement('span');
      text.textContent = label;
      const input = document.createElement('input');
      input.type = 'range';
      input.min = String(Math.round(limits.min * 100));
      input.max = String(Math.round(limits.max * 100));
      input.step = String(Math.round(limits.step * 100));
      input.dataset['testid'] = testid;
      const value = document.createElement('span');
      value.className = 'hc-audio-value';
      input.addEventListener('input', () => {
        value.textContent = `${input.value}%`;
        apply(Number(input.value) / 100);
      });
      row.append(text, input, value);
      return [row, input, value];
    };
    const [resolutionRow, resolution, resolutionValue] = slider(
      'Resolution scale',
      GRAPHICS_LIMITS.resolutionScale,
      'option-resolution',
      (v) => this.model.setGraphics({ ...this.model.getGraphics(), resolutionScale: v }),
    );
    const [distanceRow, distance, distanceValue] = slider(
      'View distance',
      GRAPHICS_LIMITS.viewDistance,
      'option-distance',
      (v) => this.model.setGraphics({ ...this.model.getGraphics(), viewDistance: v }),
    );
    this.resolution = resolution;
    this.resolutionValue = resolutionValue;
    this.distance = distance;
    this.distanceValue = distanceValue;
    this.graphics.append(screenRow, presetRow, this.presetNote, resolutionRow, distanceRow);
    this.refresh();
  }

  refresh(): void {
    const g = this.model.getGameplay();
    for (const [key, input] of this.checks) input.checked = g[key];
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
    this.resolution.value = String(Math.round(gfx.resolutionScale * 100));
    this.resolutionValue.textContent = percent(gfx.resolutionScale);
    this.distance.value = String(Math.round(gfx.viewDistance * 100));
    this.distanceValue.textContent = percent(gfx.viewDistance);
  }
}
