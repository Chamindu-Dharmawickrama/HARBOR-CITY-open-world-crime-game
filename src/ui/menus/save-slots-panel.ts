import { formatPlayTime, type SaveSlot } from '../../save/save-game';
import type { SlotInfo } from '../../save/save-store';

/** What the slot list needs: the slots, and what choosing one does. */
export interface SlotsModel {
  list(): Promise<SlotInfo[]>;
  /** Saves to / loads from the slot; resolves to a status line ('' for none). */
  choose(slot: SaveSlot): Promise<string>;
  /** Story missions in the game (for "2 / 3 missions"). */
  readonly missionTotal: number;
  /** The city seed of this session (saves from another city load after a page reload). */
  readonly seed: number;
  /** Saves will not survive a reload (no IndexedDB): shown as a warning. */
  readonly volatile: boolean;
}

const SLOT_NAMES: Readonly<Record<SaveSlot, string>> = {
  auto: 'Autosave',
  slot1: 'Slot 1',
  slot2: 'Slot 2',
  slot3: 'Slot 3',
};

function when(ms: number): string {
  if (ms <= 0) return '';
  return new Date(ms).toLocaleString('en-GB', {
    day: 'numeric',
    month: 'short',
    hour: '2-digit',
    minute: '2-digit',
  });
}

/**
 * The save slots: the autosave and three manual slots, each with where and when it was made,
 * play time, cash and story progress. In save mode the autosave is read-only and overwriting a
 * slot asks once more; in load mode empty and unreadable slots are disabled.
 */
export class SaveSlotsPanel {
  readonly element: HTMLDivElement;
  private readonly list: HTMLDivElement;
  private readonly status: HTMLParagraphElement;
  private busy = false;
  private confirm: SaveSlot | null = null;
  private slots: SlotInfo[] = [];

  constructor(
    private readonly mode: 'save' | 'load',
    private readonly model: SlotsModel,
  ) {
    this.element = document.createElement('div');
    this.element.className = 'hc-slots';
    this.element.dataset['testid'] = `${mode}-slots`;
    this.list = document.createElement('div');
    this.list.className = 'hc-slots-list';
    this.status = document.createElement('p');
    this.status.className = 'hc-slots-status';
    this.status.setAttribute('role', 'status');
    this.element.append(this.list, this.status);
  }

  /** Re-reads the slots (call when the page is shown). */
  async refresh(status = ''): Promise<void> {
    this.confirm = null;
    this.status.textContent =
      status ||
      (this.model.volatile
        ? 'Saving is unavailable in this browser session: saves last until the page closes.'
        : '');
    try {
      this.slots = await this.model.list();
    } catch {
      this.slots = [];
      this.status.textContent = 'Could not read the saves.';
    }
    this.render();
  }

  get statusText(): string {
    return this.status.textContent ?? '';
  }

  private render(): void {
    this.list.replaceChildren();
    for (const info of this.slots) this.list.appendChild(this.row(info));
  }

  private row(info: SlotInfo): HTMLButtonElement {
    const button = document.createElement('button');
    button.type = 'button';
    button.className = 'hc-slot-row';
    button.dataset['testid'] = `${this.mode}-${info.slot}`;
    const name = document.createElement('b');
    name.textContent = SLOT_NAMES[info.slot];
    const line = document.createElement('span');
    const detail = document.createElement('small');
    const s = info.summary;
    if (info.state === 'ok' && s) {
      line.textContent = `${s.location || 'Harbor City'} · ${when(s.savedAt)}`;
      const other = s.seed !== this.model.seed ? ` · another city (seed ${s.seed})` : '';
      detail.textContent = `${formatPlayTime(s.playTime)} · $${s.money.toLocaleString('en-US')} · ${s.missions} / ${this.model.missionTotal} missions${other}`;
    } else if (info.state === 'empty') {
      line.textContent = 'Empty';
    } else if (info.state === 'newer') {
      line.textContent = 'Saved by a newer version of the game';
    } else {
      line.textContent = 'Unreadable save';
    }
    if (this.confirm === info.slot) {
      line.textContent = `Overwrite ${SLOT_NAMES[info.slot]}? Select again to confirm.`;
      button.classList.add('hc-slot-confirm');
    }
    button.append(name, line, detail);
    const readOnly = this.mode === 'save' && info.slot === 'auto';
    const unloadable = this.mode === 'load' && info.state !== 'ok';
    button.disabled = this.busy || readOnly || unloadable || (this.mode === 'save' && info.state === 'newer');
    button.addEventListener('click', () => void this.choose(info));
    return button;
  }

  private async choose(info: SlotInfo): Promise<void> {
    if (this.busy) return;
    if (this.mode === 'save' && info.state === 'ok' && this.confirm !== info.slot) {
      this.confirm = info.slot;
      this.render();
      this.list.querySelector<HTMLButtonElement>(`[data-testid="save-${info.slot}"]`)?.focus();
      return;
    }
    this.busy = true;
    this.confirm = null;
    this.status.textContent = this.mode === 'save' ? 'Saving…' : 'Loading…';
    this.render();
    let message: string;
    try {
      message = await this.model.choose(info.slot);
    } catch (error) {
      message = `Failed: ${error instanceof Error ? error.message : String(error)}`;
    }
    this.busy = false;
    await this.refresh(message);
  }
}
