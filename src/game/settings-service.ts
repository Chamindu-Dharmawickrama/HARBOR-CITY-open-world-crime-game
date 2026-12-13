import {
  browserStorage,
  defaultAudioSettings,
  defaultSettings,
  SettingsStore,
  type AudioSettings,
  type GameSettings,
} from '../save/settings-store';

/**
 * The one owner of the player's settings: loaded once, changed through `update`, saved and
 * announced to listeners (input, audio) on every change.
 */
export class SettingsService {
  private settings: GameSettings;
  private readonly listeners: ((settings: GameSettings) => void)[] = [];

  constructor(private readonly store: SettingsStore = new SettingsStore(browserStorage())) {
    this.settings = store.load();
  }

  get current(): GameSettings {
    return this.settings;
  }

  /** What is persisted (probe; re-read from storage). */
  persisted(): GameSettings {
    return this.store.load();
  }

  onChange(listener: (settings: GameSettings) => void): void {
    this.listeners.push(listener);
    listener(this.settings);
  }

  update(change: (settings: GameSettings) => GameSettings): void {
    this.settings = change(this.settings);
    this.store.save(this.settings);
    for (const listener of this.listeners) listener(this.settings);
  }

  /** Controls and bindings back to defaults (audio, graphics and gameplay options are kept). */
  resetControls(): void {
    const { audio, graphics, gameplay } = this.settings;
    this.update(() => ({ ...defaultSettings(), audio, graphics, gameplay }));
  }

  resetAudio(): void {
    this.update((s) => ({ ...s, audio: defaultAudioSettings() }));
  }

  setAudio(audio: AudioSettings): void {
    this.update((s) => ({ ...s, audio }));
  }
}
