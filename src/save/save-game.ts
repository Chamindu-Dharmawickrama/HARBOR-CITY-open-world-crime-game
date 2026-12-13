/**
 * The saved game (IndexedDB, one record per slot). Plain JSON data with a `version`; older
 * versions are upgraded by the ordered migrations in `save-migrations.ts`. The save layer knows
 * nothing about the game: ids (weapons, vehicles, outfits, missions) are checked by the game on load.
 */

/** Bump when the stored shape changes, and add a migration step. */
export const SAVE_VERSION = 2;

/** One autosave (mission checkpoints and passes) and three manual slots (safehouses). */
export const SAVE_SLOTS = ['auto', 'slot1', 'slot2', 'slot3'] as const;
export type SaveSlot = (typeof SAVE_SLOTS)[number];
export const MANUAL_SLOTS: readonly SaveSlot[] = ['slot1', 'slot2', 'slot3'];

export function isSaveSlot(value: string): value is SaveSlot {
  return (SAVE_SLOTS as readonly string[]).includes(value);
}

export interface SavedWeapon {
  readonly id: string;
  /** Rounds in the magazine. */
  readonly mag: number;
}

export interface SavedVehicle {
  readonly model: string;
  readonly colour: number;
}

export interface SavedPlayer {
  readonly x: number;
  readonly y: number;
  readonly z: number;
  readonly yaw: number;
  readonly health: number;
  readonly armor: number;
  readonly money: number;
  /** Outfit worn and outfits owned (Threadline). */
  readonly outfit: string;
  readonly outfits: readonly string[];
  readonly weapons: readonly SavedWeapon[];
  /** Reserve rounds per ammo type. */
  readonly ammo: Readonly<Record<string, number>>;
  readonly equipped: string;
}

export interface SavedProgress {
  /** Story missions passed. */
  readonly missions: readonly string[];
  /** Stashes found: a bitset in 32-bit words (filled by the side content). */
  readonly stashes: readonly number[];
  /** Side-activity records (best times, levels reached) by activity id. */
  readonly activities: Readonly<Record<string, Readonly<Record<string, number>>>>;
}

export interface SaveGame {
  readonly version: typeof SAVE_VERSION;
  /** Wall-clock time of the save (ms since 1970), for the slot list. */
  readonly savedAt: number;
  /** City seed: a save is loaded in the city it was made in. */
  readonly seed: number;
  /** Seconds of play when saved. */
  readonly playTime: number;
  /** Where it was made, shown in the slot list ("Gantry Point safehouse"). */
  readonly location: string;
  readonly player: SavedPlayer;
  readonly world: { readonly hours: number; readonly weather: string };
  readonly progress: SavedProgress;
  /** Cars kept in each safehouse garage (by safehouse id). */
  readonly garages: Readonly<Record<string, readonly SavedVehicle[]>>;
  /** Play statistics (counters and totals by stat id). */
  readonly stats: Readonly<Record<string, number>>;
}

/** What a slot shows in the load / save lists. */
export interface SaveSummary {
  readonly slot: SaveSlot;
  readonly savedAt: number;
  readonly location: string;
  readonly playTime: number;
  readonly money: number;
  readonly missions: number;
  readonly seed: number;
}

export function summarize(slot: SaveSlot, game: SaveGame): SaveSummary {
  return {
    slot,
    savedAt: game.savedAt,
    location: game.location,
    playTime: game.playTime,
    money: game.player.money,
    missions: game.progress.missions.length,
    seed: game.seed,
  };
}

/** "3 h 05 min", "12 min" (play time in the slot list). */
export function formatPlayTime(seconds: number): string {
  const minutes = Math.max(0, Math.floor(seconds / 60));
  const h = Math.floor(minutes / 60);
  const m = minutes % 60;
  return h > 0 ? `${h} h ${String(m).padStart(2, '0')} min` : `${m} min`;
}
