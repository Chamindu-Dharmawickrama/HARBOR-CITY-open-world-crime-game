/** One volume channel shown in the panel. */
export interface AudioChannelRow {
  readonly id: string;
  readonly label: string;
}

/** What the audio panel edits; the game applies it to the mixer and persists it. */
export interface AudioPanelModel {
  readonly channels: readonly AudioChannelRow[];
  get(channel: string): { volume: number; muted: boolean };
  set(channel: string, volume: number, muted: boolean): void;
  reset(): void;
  /** Plays a short sample through the channel (so the player hears the level). */
  preview(channel: string): void;
}

interface Row {
  readonly id: string;
  readonly slider: HTMLInputElement;
  readonly value: HTMLSpanElement;
  readonly mute: HTMLInputElement;
}

/**
 * Volume per channel (master and each audio bus) with a mute toggle. Changes apply at once; the
 * full options menu comes with M10.
 */
export class AudioPanel {
  readonly element: HTMLDivElement;
  private readonly rows: Row[] = [];

  constructor(private readonly model: AudioPanelModel) {
    this.element = document.createElement('div');
    this.element.className = 'hc-audio';
    this.element.dataset['testid'] = 'audio-panel';
    for (const channel of model.channels) this.rows.push(this.row(channel));
    const reset = document.createElement('button');
    reset.type = 'button';
    reset.className = 'hc-button hc-button-small';
    reset.textContent = 'Reset audio';
    reset.dataset['testid'] = 'audio-reset';
    reset.addEventListener('click', () => {
      this.model.reset();
      this.refresh();
    });
    this.element.appendChild(reset);
    this.refresh();
  }

  refresh(): void {
    for (const row of this.rows) {
      const { volume, muted } = this.model.get(row.id);
      row.slider.value = String(Math.round(volume * 100));
      row.value.textContent = `${Math.round(volume * 100)}%`;
      row.mute.checked = muted;
    }
  }

  private row(channel: AudioChannelRow): Row {
    const line = document.createElement('div');
    line.className = 'hc-audio-row';
    const label = document.createElement('label');
    label.className = 'hc-slider';
    const text = document.createElement('span');
    text.className = 'hc-audio-label';
    text.textContent = channel.label;
    const slider = document.createElement('input');
    slider.type = 'range';
    slider.min = '0';
    slider.max = '100';
    slider.step = '1';
    slider.dataset['testid'] = `audio-volume-${channel.id}`;
    slider.setAttribute('aria-label', `${channel.label} volume`);
    const value = document.createElement('span');
    value.className = 'hc-audio-value';
    label.append(text, slider, value);
    const muteLabel = document.createElement('label');
    muteLabel.className = 'hc-check';
    const mute = document.createElement('input');
    mute.type = 'checkbox';
    mute.dataset['testid'] = `audio-mute-${channel.id}`;
    muteLabel.append(mute, document.createTextNode(' Mute'));
    line.append(label, muteLabel);
    this.element.appendChild(line);
    const apply = (): void => {
      const volume = Number(slider.value) / 100;
      value.textContent = `${slider.value}%`;
      this.model.set(channel.id, volume, mute.checked);
    };
    slider.addEventListener('input', apply);
    slider.addEventListener('change', () => this.model.preview(channel.id));
    mute.addEventListener('change', apply);
    return { id: channel.id, slider, value, mute };
  }
}
