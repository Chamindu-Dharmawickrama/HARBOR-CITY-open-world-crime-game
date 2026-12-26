import { cloneBindings, DEFAULT_BINDINGS, parseBindings, type BindingMap } from '../core/input/bindings';
import { DEFAULT_INPUT_SETTINGS } from '../core/input/input-system';

/** Bump when the stored shape changes; add a migration step below. */
export const SETTINGS_VERSION = 7;
export const SETTINGS_KEY = 'harbor-city:settings';

export interface ControlSettings {
  mouseSensitivity: number;
  invertY: boolean;
  padLookSpeed: number;
}

/**
 * Volume channels: the master and one per audio bus (same names as the audio engine's buses).
 * `music` is the background music (the radio's songs), `radio` the radio's DJs and ads.
 */
export const AUDIO_CHANNELS = [
  'master',
  'music',
  'sfx',
  'vehicles',
  'voice',
  'radio',
  'ambience',
  'ui',
] as const;
export type AudioChannel = (typeof AUDIO_CHANNELS)[number];

export interface AudioSettings {
  /** 0..1 per channel. */
  volumes: Record<AudioChannel, number>;
  muted: Record<AudioChannel, boolean>;
}

/** Default mix (v1 settings migrate to this). */
export const DEFAULT_AUDIO_VOLUMES: Readonly<Record<AudioChannel, number>> = {
  master: 0.8,
  music: 0.65,
  sfx: 1,
  vehicles: 0.9,
  voice: 1,
  radio: 0.65,
  ambience: 0.8,
  ui: 0.7,
};

/** Graphics presets (same names as the renderer's quality presets). */
export const GRAPHICS_PRESETS = ['low', 'medium', 'high'] as const;
export type GraphicsPreset = (typeof GRAPHICS_PRESETS)[number];

/** How the game fills the display: the whole screen, or the browser window. */
export const SCREEN_MODES = ['fullscreen', 'window'] as const;
export type ScreenMode = (typeof SCREEN_MODES)[number];

/** How badly crashes hurt the player (`vehicles/damage/occupant-injury`). */
export const CRASH_INJURIES = ['off', 'mild', 'real'] as const;
export type CrashInjuries = (typeof CRASH_INJURIES)[number];

export interface GraphicsSettings {
  /** Full screen (from the first click or key press) or window; applies at once. */
  screenMode: ScreenMode;
  /** Quality preset (a URL `?preset=` overrides it; a change applies at the next start). */
  preset: GraphicsPreset;
  /** Multiplier on the preset's render resolution (applies at once). */
  resolutionScale: number;
  /** Multiplier on the preset's draw distance (applies at once). */
  viewDistance: number;
}

export interface GameplaySettings {
  /** Shift gears yourself (gear up / down keys). */
  manualGearbox: boolean;
  /** Gamepad lock-on to the nearest threat while aiming. */
  lockOn: boolean;
  /** Mouse aim friction near targets. */
  aimAssist: boolean;
  /** The minimap turns with the camera (off: north stays up). */
  minimapRotates: boolean;
  /** Mission and radio subtitles. */
  subtitles: boolean;
  /** Tutorial hints at the top of the screen. */
  hints: boolean;
  /** What a crash does to the player in the vehicle. */
  crashInjuries: CrashInjuries;
  /** How far crashes and blasts shake the picture: 0 (not at all) … 1. */
  cameraShake: number;
  /** The views from the bonnet and the seat lean with the vehicle. */
  cameraTilt: boolean;
  /** Up and down, in degrees, on foot and at walking pace. */
  fieldOfView: number;
  /** The controller vibrates. */
  vibration: boolean;
}

/** The gameplay options that are on or off. */
export type GameplaySwitch = {
  [K in keyof GameplaySettings]: GameplaySettings[K] extends boolean ? K : never;
}[keyof GameplaySettings];

export interface GameSettings {
  version: typeof SETTINGS_VERSION;
  bindings: BindingMap;
  controls: ControlSettings;
  audio: AudioSettings;
  graphics: GraphicsSettings;
  gameplay: GameplaySettings;
}

/** Valid ranges (also used by the settings UI sliders). */
export const CONTROL_LIMITS = {
  mouseSensitivity: { min: 0.0004, max: 0.008, step: 0.0001 },
  padLookSpeed: { min: 1, max: 7, step: 0.1 },
} as const;

export const GAMEPLAY_LIMITS = {
  cameraShake: { min: 0, max: 1, step: 0.05 },
  fieldOfView: { min: 50, max: 85, step: 1 },
} as const;

export const GRAPHICS_LIMITS = {
  resolutionScale: { min: 0.5, max: 1, step: 0.05 },
  viewDistance: { min: 0.6, max: 1.25, step: 0.05 },
} as const;

/** The subset of Web Storage the store needs (localStorage, or a fake in tests). */
export interface KeyValueStorage {
  getItem(key: string): string | null;
  setItem(key: string, value: string): void;
  removeItem(key: string): void;
}

export function defaultAudioSettings(): AudioSettings {
  const volumes = { ...DEFAULT_AUDIO_VOLUMES };
  const muted = {} as Record<AudioChannel, boolean>;
  for (const channel of AUDIO_CHANNELS) muted[channel] = false;
  return { volumes, muted };
}

export function defaultGraphicsSettings(): GraphicsSettings {
  return { screenMode: 'fullscreen', preset: 'medium', resolutionScale: 1, viewDistance: 1 };
}

export function defaultGameplaySettings(): GameplaySettings {
  return {
    manualGearbox: false,
    lockOn: true,
    aimAssist: false,
    minimapRotates: true,
    subtitles: true,
    hints: true,
    crashInjuries: 'mild',
    cameraShake: 0.6,
    cameraTilt: true,
    fieldOfView: 62,
    vibration: true,
  };
}

export function defaultSettings(): GameSettings {
  return {
    version: SETTINGS_VERSION,
    bindings: cloneBindings(DEFAULT_BINDINGS),
    controls: {
      mouseSensitivity: DEFAULT_INPUT_SETTINGS.mouseSensitivity,
      invertY: DEFAULT_INPUT_SETTINGS.invertY,
      padLookSpeed: DEFAULT_INPUT_SETTINGS.padLookSpeed,
    },
    audio: defaultAudioSettings(),
    graphics: defaultGraphicsSettings(),
    gameplay: defaultGameplaySettings(),
  };
}

function clampNumber(value: unknown, min: number, max: number, fallback: number): number {
  return typeof value === 'number' && Number.isFinite(value) ? Math.min(max, Math.max(min, value)) : fallback;
}

function readAudio(data: unknown, out: AudioSettings): void {
  if (typeof data !== 'object' || data === null) return;
  const record = data as Record<string, unknown>;
  const volumes = record['volumes'];
  const muted = record['muted'];
  for (const channel of AUDIO_CHANNELS) {
    if (typeof volumes === 'object' && volumes !== null)
      out.volumes[channel] = clampNumber(
        (volumes as Record<string, unknown>)[channel],
        0,
        1,
        out.volumes[channel],
      );
    if (typeof muted === 'object' && muted !== null) {
      const m = (muted as Record<string, unknown>)[channel];
      if (typeof m === 'boolean') out.muted[channel] = m;
    }
  }
}

function readGraphics(data: unknown, out: GraphicsSettings): void {
  if (typeof data !== 'object' || data === null) return;
  const g = data as Record<string, unknown>;
  const screenMode = g['screenMode'];
  if (typeof screenMode === 'string' && (SCREEN_MODES as readonly string[]).includes(screenMode))
    out.screenMode = screenMode as ScreenMode;
  const preset = g['preset'];
  if (typeof preset === 'string' && (GRAPHICS_PRESETS as readonly string[]).includes(preset))
    out.preset = preset as GraphicsPreset;
  const r = GRAPHICS_LIMITS.resolutionScale;
  const v = GRAPHICS_LIMITS.viewDistance;
  out.resolutionScale = clampNumber(g['resolutionScale'], r.min, r.max, out.resolutionScale);
  out.viewDistance = clampNumber(g['viewDistance'], v.min, v.max, out.viewDistance);
}

function readGameplay(data: unknown, out: GameplaySettings): void {
  if (typeof data !== 'object' || data === null) return;
  const g = data as Record<string, unknown>;
  const { crashInjuries, cameraShake, fieldOfView, ...switches } = out;
  for (const key of Object.keys(switches) as GameplaySwitch[]) {
    const value = g[key];
    if (typeof value === 'boolean') out[key] = value;
  }
  out.crashInjuries = CRASH_INJURIES.find((c) => c === g['crashInjuries']) ?? crashInjuries;
  const { cameraShake: s, fieldOfView: f } = GAMEPLAY_LIMITS;
  out.cameraShake = clampNumber(g['cameraShake'], s.min, s.max, cameraShake);
  out.fieldOfView = clampNumber(g['fieldOfView'], f.min, f.max, fieldOfView);
}

/**
 * Validates and normalises parsed JSON of any known version into current settings.
 * v1 → v2: v1 had bindings and controls only; audio starts at the default mix (new actions such
 * as the radio keys get their default bindings from `parseBindings`).
 * v2 → v3: graphics (preset, resolution scale, view distance) and gameplay options start at
 * their defaults.
 * v3 → v4: the radio's songs moved to their own `music` channel; it starts at the old radio
 * level and mute (that slider was mostly music), the radio channel keeps the talk.
 * v4 → v5: the screen mode starts at full screen.
 * v5 → v6: injuries in crashes start at mild.
 * v6 → v7: camera shake, leaning views, field of view and vibration start at their defaults.
 */
export function migrateSettings(data: unknown): GameSettings {
  const result = defaultSettings();
  if (typeof data !== 'object' || data === null) return result;
  const record = data as Record<string, unknown>;
  const version = typeof record['version'] === 'number' ? record['version'] : 0;
  if (version > SETTINGS_VERSION) return result; // written by a newer build: ignore rather than misread
  // v1 is the first stored format; older/unversioned data carries nothing worth keeping.
  if (version < 1) return result;
  if (version >= 2) readAudio(record['audio'], result.audio);
  if (version >= 2 && version < 4) {
    result.audio.volumes.music = result.audio.volumes.radio;
    result.audio.muted.music = result.audio.muted.radio;
  }
  if (version >= 3) {
    readGraphics(record['graphics'], result.graphics);
    readGameplay(record['gameplay'], result.gameplay);
  }
  if (record['bindings'] !== undefined) result.bindings = parseBindings(JSON.stringify(record['bindings']));
  const controls = record['controls'];
  if (typeof controls === 'object' && controls !== null) {
    const c = controls as Record<string, unknown>;
    const d = result.controls;
    d.mouseSensitivity = clampNumber(
      c['mouseSensitivity'],
      CONTROL_LIMITS.mouseSensitivity.min,
      CONTROL_LIMITS.mouseSensitivity.max,
      d.mouseSensitivity,
    );
    d.padLookSpeed = clampNumber(
      c['padLookSpeed'],
      CONTROL_LIMITS.padLookSpeed.min,
      CONTROL_LIMITS.padLookSpeed.max,
      d.padLookSpeed,
    );
    if (typeof c['invertY'] === 'boolean') d.invertY = c['invertY'];
  }
  return result;
}

/** Player settings persisted in localStorage (falls back to in-memory when storage is unavailable). */
export class SettingsStore {
  constructor(
    private readonly storage: KeyValueStorage | null,
    private readonly key = SETTINGS_KEY,
  ) {}

  load(): GameSettings {
    let raw: string | null;
    try {
      raw = this.storage?.getItem(this.key) ?? null;
    } catch {
      raw = null;
    }
    if (raw === null) return defaultSettings();
    try {
      return migrateSettings(JSON.parse(raw));
    } catch {
      return defaultSettings();
    }
  }

  save(settings: GameSettings): boolean {
    try {
      this.storage?.setItem(this.key, JSON.stringify({ ...settings, version: SETTINGS_VERSION }));
      return this.storage !== null;
    } catch {
      return false;
    }
  }

  clear(): void {
    try {
      this.storage?.removeItem(this.key);
    } catch {
      // Storage blocked (private mode): nothing persisted, nothing to clear.
    }
  }
}

/** localStorage if the browser allows it, else null. */
export function browserStorage(): KeyValueStorage | null {
  try {
    const storage = globalThis.localStorage;
    const probe = '__harbor_probe__';
    storage.setItem(probe, '1');
    storage.removeItem(probe);
    return storage;
  } catch {
    return null;
  }
}
