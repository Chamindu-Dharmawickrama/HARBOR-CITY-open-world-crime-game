import { describe, expect, it } from 'vitest';
import { DEFAULT_BINDINGS, rebind } from '../core/input/bindings';
import {
  AUDIO_CHANNELS,
  CONTROL_LIMITS,
  DEFAULT_AUDIO_VOLUMES,
  defaultGameplaySettings,
  defaultGraphicsSettings,
  defaultSettings,
  GAMEPLAY_LIMITS,
  GRAPHICS_LIMITS,
  migrateSettings,
  SETTINGS_KEY,
  SETTINGS_VERSION,
  SettingsStore,
  type KeyValueStorage,
} from './settings-store';

class MemoryStorage implements KeyValueStorage {
  readonly data = new Map<string, string>();
  getItem(key: string): string | null {
    return this.data.get(key) ?? null;
  }
  setItem(key: string, value: string): void {
    this.data.set(key, value);
  }
  removeItem(key: string): void {
    this.data.delete(key);
  }
}

describe('SettingsStore', () => {
  it('returns defaults when nothing is stored', () => {
    expect(new SettingsStore(new MemoryStorage()).load()).toEqual(defaultSettings());
    expect(new SettingsStore(null).load()).toEqual(defaultSettings());
  });

  it('round-trips bindings and control settings with a version tag', () => {
    const storage = new MemoryStorage();
    const store = new SettingsStore(storage);
    const settings = defaultSettings();
    settings.bindings = rebind(DEFAULT_BINDINGS, 'jump', 0, { kind: 'key', code: 'KeyF', scale: 1 });
    settings.controls = { mouseSensitivity: 0.003, invertY: true, padLookSpeed: 4.5 };
    expect(store.save(settings)).toBe(true);
    const raw = JSON.parse(storage.data.get(SETTINGS_KEY) ?? '{}') as { version: number };
    expect(raw.version).toBe(SETTINGS_VERSION);
    const loaded = store.load();
    expect(loaded.bindings.jump[0]).toEqual({ kind: 'key', code: 'KeyF', scale: 1 });
    expect(loaded.controls).toEqual(settings.controls);
  });

  it('survives corrupt JSON, unknown versions and storage that throws', () => {
    const storage = new MemoryStorage();
    storage.setItem(SETTINGS_KEY, '{not json');
    expect(new SettingsStore(storage).load()).toEqual(defaultSettings());
    storage.setItem(
      SETTINGS_KEY,
      JSON.stringify({ version: SETTINGS_VERSION + 1, controls: { invertY: true } }),
    );
    expect(new SettingsStore(storage).load().controls.invertY).toBe(false);
    const throwing: KeyValueStorage = {
      getItem: () => {
        throw new Error('blocked');
      },
      setItem: () => {
        throw new Error('blocked');
      },
      removeItem: () => {
        throw new Error('blocked');
      },
    };
    const store = new SettingsStore(throwing);
    expect(store.load()).toEqual(defaultSettings());
    expect(store.save(defaultSettings())).toBe(false);
    expect(() => store.clear()).not.toThrow();
  });

  it('clamps out-of-range values and ignores wrong types', () => {
    const s = migrateSettings({
      version: 1,
      controls: { mouseSensitivity: 99, padLookSpeed: -3, invertY: 'yes' },
      bindings: {
        jump: [
          { kind: 'key', code: '', scale: 1 },
          { kind: 'key', code: 'KeyJ', scale: 1 },
        ],
      },
    });
    expect(s.controls.mouseSensitivity).toBe(CONTROL_LIMITS.mouseSensitivity.max);
    expect(s.controls.padLookSpeed).toBe(CONTROL_LIMITS.padLookSpeed.min);
    expect(s.controls.invertY).toBe(false);
    expect(s.bindings.jump).toEqual([{ kind: 'key', code: 'KeyJ', scale: 1 }]);
    // Actions missing from stored data (added in later versions) get their defaults.
    expect(s.bindings.walk).toEqual(DEFAULT_BINDINGS.walk);
  });

  it('treats unversioned legacy data as defaults', () => {
    expect(migrateSettings({ controls: { invertY: true } })).toEqual(defaultSettings());
  });

  it('migrates v1 settings to v2: bindings and controls kept, audio at the default mix, radio keys bound', () => {
    const v1 = {
      version: 1,
      controls: { mouseSensitivity: 0.003, invertY: true, padLookSpeed: 4 },
      bindings: { jump: [{ kind: 'key', code: 'KeyJ', scale: 1 }] },
    };
    const s = migrateSettings(v1);
    expect(s.version).toBe(SETTINGS_VERSION);
    expect(s.controls).toEqual({ mouseSensitivity: 0.003, invertY: true, padLookSpeed: 4 });
    expect(s.bindings.jump).toEqual([{ kind: 'key', code: 'KeyJ', scale: 1 }]);
    expect(s.audio.volumes).toEqual(DEFAULT_AUDIO_VOLUMES);
    for (const channel of AUDIO_CHANNELS) expect(s.audio.muted[channel]).toBe(false);
    expect(s.bindings.radioNext).toEqual(DEFAULT_BINDINGS.radioNext);
    expect(s.bindings.radioPrev).toEqual(DEFAULT_BINDINGS.radioPrev);
  });

  it('round-trips audio volumes and mutes, clamping bad values', () => {
    const storage = new MemoryStorage();
    const store = new SettingsStore(storage);
    const settings = defaultSettings();
    settings.audio.volumes.radio = 0.25;
    settings.audio.volumes.master = 0.5;
    settings.audio.muted.ambience = true;
    store.save(settings);
    const loaded = store.load();
    expect(loaded.audio.volumes.radio).toBe(0.25);
    expect(loaded.audio.volumes.master).toBe(0.5);
    expect(loaded.audio.muted.ambience).toBe(true);
    expect(loaded.audio.muted.sfx).toBe(false);
    const bad = migrateSettings({
      version: 2,
      audio: { volumes: { sfx: 7, voice: -1, ui: 'loud' }, muted: { radio: 'yes', voice: true } },
    });
    expect(bad.audio.volumes.sfx).toBe(1);
    expect(bad.audio.volumes.voice).toBe(0);
    expect(bad.audio.volumes.ui).toBe(DEFAULT_AUDIO_VOLUMES.ui);
    expect(bad.audio.muted.radio).toBe(false);
    expect(bad.audio.muted.voice).toBe(true);
  });

  it('migrates v2 settings to v3: audio and controls kept, graphics and gameplay at defaults', () => {
    const s = migrateSettings({
      version: 2,
      controls: { mouseSensitivity: 0.004, invertY: true, padLookSpeed: 3 },
      audio: { volumes: { radio: 0.3 }, muted: { ui: true } },
    });
    expect(s.version).toBe(SETTINGS_VERSION);
    expect(s.controls.invertY).toBe(true);
    expect(s.audio.volumes.radio).toBe(0.3);
    expect(s.audio.muted.ui).toBe(true);
    expect(s.graphics).toEqual(defaultGraphicsSettings());
    expect(s.gameplay).toEqual(defaultGameplaySettings());
  });

  it('migrates v5 settings to v6: injuries in crashes start mild, and only known levels are read', () => {
    const v5 = migrateSettings({ version: 5, gameplay: { manualGearbox: true, hints: false } });
    expect(v5.gameplay).toEqual({ ...defaultGameplaySettings(), manualGearbox: true, hints: false });
    expect(v5.gameplay.crashInjuries).toBe('mild');
    const read = (crashInjuries: unknown): string =>
      migrateSettings({ version: SETTINGS_VERSION, gameplay: { crashInjuries } }).gameplay.crashInjuries;
    expect([read('off'), read('real'), read('deadly'), read(true)]).toEqual(['off', 'real', 'mild', 'mild']);
  });

  it('migrates v6 settings to v7: the camera and vibration start at their defaults, and stay in range', () => {
    const v6 = migrateSettings({ version: 6, gameplay: { crashInjuries: 'real', lockOn: false } });
    expect(v6.gameplay).toEqual({ ...defaultGameplaySettings(), crashInjuries: 'real', lockOn: false });
    const read = (gameplay: object): object =>
      migrateSettings({ version: SETTINGS_VERSION, gameplay }).gameplay;
    const chosen = { cameraShake: 0, fieldOfView: 80, cameraTilt: false, vibration: false };
    expect(read(chosen)).toMatchObject(chosen);
    expect(read({ cameraShake: 7, fieldOfView: 10, cameraTilt: 'no' })).toMatchObject({
      cameraShake: GAMEPLAY_LIMITS.cameraShake.max,
      fieldOfView: GAMEPLAY_LIMITS.fieldOfView.min,
      cameraTilt: true,
    });
    expect(read({ cameraShake: null, fieldOfView: '90' })).toEqual(defaultGameplaySettings());
  });

  it('migrates v3 settings to v4: the music channel starts at the old radio level and mute', () => {
    const turnedDown = migrateSettings({
      version: 3,
      audio: { volumes: { radio: 0.2, sfx: 0.7 }, muted: { radio: true } },
    });
    expect(turnedDown.version).toBe(SETTINGS_VERSION);
    expect(turnedDown.audio.volumes.music).toBe(0.2);
    expect(turnedDown.audio.muted.music).toBe(true);
    expect(turnedDown.audio.volumes.radio).toBe(0.2);
    expect(turnedDown.audio.volumes.sfx).toBe(0.7);
    const untouched = migrateSettings({ version: 3, audio: { volumes: {}, muted: {} } });
    expect(untouched.audio.volumes.music).toBe(DEFAULT_AUDIO_VOLUMES.radio);
    expect(untouched.audio.muted.music).toBe(false);
  });

  it('keeps the music volume apart from every other channel', () => {
    const storage = new MemoryStorage();
    const store = new SettingsStore(storage);
    const settings = defaultSettings();
    settings.audio.volumes.music = 0.15;
    settings.audio.muted.music = true;
    store.save(settings);
    const loaded = store.load();
    expect(loaded.audio.volumes.music).toBe(0.15);
    expect(loaded.audio.muted.music).toBe(true);
    for (const channel of AUDIO_CHANNELS) {
      if (channel === 'music') continue;
      expect(loaded.audio.volumes[channel]).toBe(DEFAULT_AUDIO_VOLUMES[channel]);
      expect(loaded.audio.muted[channel]).toBe(false);
    }
    expect(
      migrateSettings({ version: 4, audio: { volumes: { music: 0, radio: 0.9 }, muted: {} } }).audio.volumes,
    ).toMatchObject({ music: 0, radio: 0.9 });
  });

  it('round-trips graphics and gameplay settings, clamping bad values', () => {
    const storage = new MemoryStorage();
    const store = new SettingsStore(storage);
    const settings = defaultSettings();
    settings.graphics = {
      screenMode: 'window',
      preset: 'low',
      resolutionScale: 0.75,
      viewDistance: 1.2,
    };
    settings.gameplay = { ...settings.gameplay, manualGearbox: true, minimapRotates: false, hints: false };
    store.save(settings);
    const loaded = store.load();
    expect(loaded.graphics).toEqual(settings.graphics);
    expect(loaded.gameplay).toEqual(settings.gameplay);
    const bad = migrateSettings({
      version: 3,
      graphics: { preset: 'ultra', resolutionScale: 0.1, viewDistance: 9 },
      gameplay: { manualGearbox: 'yes', lockOn: false, subtitles: 0 },
    });
    expect(bad.graphics.preset).toBe('medium');
    expect(bad.graphics.resolutionScale).toBe(GRAPHICS_LIMITS.resolutionScale.min);
    expect(bad.graphics.viewDistance).toBe(GRAPHICS_LIMITS.viewDistance.max);
    expect(bad.gameplay.manualGearbox).toBe(false);
    expect(bad.gameplay.lockOn).toBe(false);
    expect(bad.gameplay.subtitles).toBe(true);
  });

  it('opens full screen until the player picks a window (v4 settings included)', () => {
    expect(defaultSettings().graphics.screenMode).toBe('fullscreen');
    const v4 = migrateSettings({ version: 4, graphics: { preset: 'low' } });
    expect(v4.graphics).toMatchObject({ screenMode: 'fullscreen', preset: 'low' });
    const bad = migrateSettings({ version: 5, graphics: { screenMode: 'huge' } });
    expect(bad.graphics.screenMode).toBe('fullscreen');
  });
});
