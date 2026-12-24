import type { SaveBackend } from './save-backend';
import {
  SAVE_SLOTS,
  SAVE_VERSION,
  summarize,
  type SaveGame,
  type SaveSlot,
  type SaveSummary,
} from './save-game';
import { readSave } from './save-migrations';

/** One slot in the load / save lists. */
export interface SlotInfo {
  readonly slot: SaveSlot;
  readonly state: 'empty' | 'ok' | 'corrupt' | 'newer';
  readonly summary: SaveSummary | null;
}

const keyOf = (slot: SaveSlot): string => `save:${slot}`;

/**
 * The save slots over a backend: list with summaries, load (migrating old versions), save,
 * delete. A broken slot is reported as 'corrupt' (and can be overwritten), never thrown.
 */
export class SaveStore {
  constructor(readonly backend: SaveBackend) {}

  async list(): Promise<SlotInfo[]> {
    const out: SlotInfo[] = [];
    for (const slot of SAVE_SLOTS) out.push(await this.info(slot));
    return out;
  }

  async info(slot: SaveSlot): Promise<SlotInfo> {
    const result = readSave(await this.raw(slot));
    if (result.ok) return { slot, state: 'ok', summary: summarize(slot, result.game) };
    return { slot, state: result.reason, summary: null };
  }

  /** The slot's game (migrated to the current version), or null if empty or unreadable. */
  async load(slot: SaveSlot): Promise<SaveGame | null> {
    const result = readSave(await this.raw(slot));
    return result.ok ? result.game : null;
  }

  /** The most recent readable save (for "Continue"), or null. */
  async latest(): Promise<SlotInfo | null> {
    let best: SlotInfo | null = null;
    for (const info of await this.list()) {
      if (info.state !== 'ok' || !info.summary) continue;
      if (!best?.summary || info.summary.savedAt > best.summary.savedAt) best = info;
    }
    return best;
  }

  /**
   * Writes the game to the slot; false if the backend refused (quota, private mode) or if the game could
   * not be read back (a broken state must not replace a good save).
   */
  async save(slot: SaveSlot, game: SaveGame): Promise<boolean> {
    const record = { ...game, version: SAVE_VERSION };
    if (!readSave(record).ok) {
      console.warn('[save] not written: the game is in a state that could not be loaded again');
      return false;
    }
    try {
      await this.backend.put(keyOf(slot), record);
      return true;
    } catch (error) {
      console.warn('[save] write failed:', error);
      return false;
    }
  }

  async remove(slot: SaveSlot): Promise<void> {
    try {
      await this.backend.delete(keyOf(slot));
    } catch (error) {
      console.warn('[save] delete failed:', error);
    }
  }

  private async raw(slot: SaveSlot): Promise<unknown> {
    try {
      return await this.backend.get(keyOf(slot));
    } catch (error) {
      console.warn('[save] read failed:', error);
      return { corrupt: true };
    }
  }
}
