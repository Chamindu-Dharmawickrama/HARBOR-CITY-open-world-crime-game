import { IndexedDbBackend } from '../save/indexed-db-backend';
import { MemorySaveBackend, type SaveBackend } from '../save/save-backend';
import type { SaveGame, SaveSlot } from '../save/save-game';
import { SaveStore, type SlotInfo } from '../save/save-store';
import type { SlotsModel } from '../ui/menus/save-slots-panel';
import type { Engine } from './engine';

/** How long opening the save database may take before saves fall back to memory (ms). */
const OPEN_TIMEOUT = 3000;

async function openBackend(): Promise<SaveBackend> {
  if (typeof indexedDB === 'undefined') return new MemorySaveBackend();
  let timer = 0;
  const timeout = new Promise<null>((resolve) => {
    timer = window.setTimeout(() => resolve(null), OPEN_TIMEOUT);
  });
  try {
    const backend = await Promise.race([IndexedDbBackend.open(), timeout]);
    if (backend) return backend;
    console.warn('[saves] IndexedDB did not open in time: saves last until the page closes');
  } catch (error) {
    console.warn('[saves] IndexedDB unavailable: saves last until the page closes', error);
  } finally {
    window.clearTimeout(timer);
  }
  return new MemorySaveBackend();
}

/**
 * Saving and loading for the city scene: the store (IndexedDB, memory as a fallback) plus the
 * two hooks the scene installs — `capture` builds a save from the live game, `apply` puts one
 * back. A save from another city seed reloads the page into that city and loads it there.
 */
export class SaveService {
  capture: (() => SaveGame) | null = null;
  apply: ((game: SaveGame, slot: SaveSlot) => void) | null = null;
  /** Saving is refused while this returns a reason (a mission is on, the player is down…). */
  blocked: () => string = () => '';
  saves = 0;
  loads = 0;
  lastSlot: SaveSlot | null = null;
  lastStatus = '';
  private writing = false;

  private constructor(
    private readonly engine: Engine,
    readonly store: SaveStore,
    /** Saves will not survive a reload. */
    readonly volatile: boolean,
  ) {}

  static async open(engine: Engine): Promise<SaveService> {
    const backend = await openBackend();
    return new SaveService(engine, new SaveStore(backend), backend.kind === 'memory');
  }

  get busy(): boolean {
    return this.writing;
  }

  list(): Promise<SlotInfo[]> {
    return this.store.list();
  }

  /** Writes the live game to a slot; resolves to a status line. */
  async save(slot: SaveSlot, auto = false): Promise<string> {
    const why = this.blocked();
    if (why) return this.status(why);
    if (!this.capture) return this.status('Saving is not available here.');
    if (this.writing) return this.status('Still saving…');
    this.writing = true;
    try {
      const ok = await this.store.save(slot, this.capture());
      if (!ok) return this.status('The save could not be written.');
      this.saves++;
      this.lastSlot = slot;
      this.engine.bus.emitNow('game:saved', { slot, auto });
      return this.status(auto ? 'Autosaved.' : 'Game saved.');
    } finally {
      this.writing = false;
    }
  }

  /** Loads a slot into the game (or reloads the page into the save's city). */
  async load(slot: SaveSlot): Promise<string> {
    if (!this.apply) return this.status('Loading is not available here.');
    const game = await this.store.load(slot);
    if (!game) return this.status('That save cannot be loaded.');
    if (game.seed !== this.engine.params.seed) {
      const url = new URL(window.location.href);
      url.searchParams.set('seed', String(game.seed));
      url.searchParams.set('load', slot);
      // Replaced, not added to the history: a tab with earlier pages may not close itself (exitGame).
      window.location.replace(url.toString());
      return this.status('Travelling to that city…');
    }
    this.apply(game, slot);
    this.loads++;
    this.lastSlot = slot;
    this.engine.bus.emitNow('game:loaded', { slot });
    return this.status('Game loaded.');
  }

  /** The slot list for a menu (`after` runs once a choice succeeded). */
  slotsModel(mode: 'save' | 'load', missionTotal: number, after?: (slot: SaveSlot) => void): SlotsModel {
    return {
      list: () => this.list(),
      choose: async (slot) => {
        const before = mode === 'save' ? this.saves : this.loads;
        const status = mode === 'save' ? await this.save(slot) : await this.load(slot);
        if ((mode === 'save' ? this.saves : this.loads) > before) after?.(slot);
        return status;
      },
      missionTotal,
      seed: this.engine.params.seed,
      volatile: this.volatile,
    };
  }

  private status(text: string): string {
    this.lastStatus = text;
    return text;
  }
}
