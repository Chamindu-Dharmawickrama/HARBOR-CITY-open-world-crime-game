import {
  SAVE_VERSION,
  type SavedPlayer,
  type SavedProgress,
  type SavedVehicle,
  type SavedWeapon,
  type SaveGame,
} from './save-game';

type Raw = Record<string, unknown>;

/** Upgrades the data of one version to the next (pure; may assume the version it is written for). */
export type SaveMigration = (data: Raw) => Raw;

/**
 * v1 → v2. v1 (the first format) kept the passed missions at the top level and had no outfits,
 * garages, statistics, play time or location. v2 groups story and side progress under
 * `progress`, and starts the new parts empty: the default outfit (''), empty garages, no stats.
 */
function v1ToV2(data: Raw): Raw {
  const { missions, ...rest } = data;
  const player = isRecord(data['player']) ? data['player'] : {};
  return {
    ...rest,
    version: 2,
    playTime: 0,
    location: '',
    player: { ...player, outfit: '', outfits: [] },
    progress: { missions: missions ?? [], stashes: [], activities: {} },
    garages: {},
    stats: {},
  };
}

/** `SAVE_MIGRATIONS[n]` upgrades version n + 1 to n + 2, in order. */
export const SAVE_MIGRATIONS: readonly SaveMigration[] = [v1ToV2];

export type SaveReadResult =
  | { readonly ok: true; readonly game: SaveGame; readonly migratedFrom: number }
  | { readonly ok: false; readonly reason: 'empty' | 'corrupt' | 'newer' };

/**
 * Reads stored save data of any known version: migrates it step by step to the current version
 * and validates it. Unreadable data is 'corrupt'; data from a newer build is 'newer' (kept, not
 * misread).
 */
export function readSave(data: unknown): SaveReadResult {
  if (data === undefined || data === null) return { ok: false, reason: 'empty' };
  if (!isRecord(data)) return { ok: false, reason: 'corrupt' };
  const version = data['version'];
  if (typeof version !== 'number' || !Number.isInteger(version) || version < 1)
    return { ok: false, reason: 'corrupt' };
  if (version > SAVE_VERSION) return { ok: false, reason: 'newer' };
  let current: Raw = data;
  for (let v = version; v < SAVE_VERSION; v++) {
    const step = SAVE_MIGRATIONS[v - 1];
    if (!step) return { ok: false, reason: 'corrupt' };
    current = step(current);
  }
  const game = validate(current);
  return game ? { ok: true, game, migratedFrom: version } : { ok: false, reason: 'corrupt' };
}

function isRecord(value: unknown): value is Raw {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function finite(value: unknown): value is number {
  return typeof value === 'number' && Number.isFinite(value);
}

function num(value: unknown, fallback: number, min = -Infinity, max = Infinity): number {
  return finite(value) ? Math.min(max, Math.max(min, value)) : fallback;
}

function str(value: unknown, fallback = ''): string {
  return typeof value === 'string' ? value : fallback;
}

function strings(value: unknown): string[] {
  return Array.isArray(value) ? [...new Set(value.filter((v): v is string => typeof v === 'string'))] : [];
}

function counters(value: unknown, min = 0): Record<string, number> {
  const out: Record<string, number> = {};
  if (!isRecord(value)) return out;
  for (const [k, v] of Object.entries(value)) if (finite(v)) out[k] = Math.max(min, v);
  return out;
}

function weapons(value: unknown): SavedWeapon[] {
  if (!Array.isArray(value)) return [];
  const out: SavedWeapon[] = [];
  for (const w of value) {
    if (!isRecord(w) || typeof w['id'] !== 'string') continue;
    if (out.some((o) => o.id === w['id'])) continue;
    out.push({ id: w['id'], mag: Math.round(num(w['mag'], 0, 0, 1000)) });
  }
  return out;
}

function garages(value: unknown): Record<string, SavedVehicle[]> {
  const out: Record<string, SavedVehicle[]> = {};
  if (!isRecord(value)) return out;
  for (const [id, list] of Object.entries(value)) {
    if (!Array.isArray(list)) continue;
    out[id] = list
      .filter((c): c is Raw => isRecord(c) && typeof c['model'] === 'string')
      .map((c) => ({ model: c['model'] as string, colour: Math.round(num(c['colour'], 0, 0, 0xffffff)) }));
  }
  return out;
}

function activities(value: unknown): Record<string, Record<string, number>> {
  const out: Record<string, Record<string, number>> = {};
  if (!isRecord(value)) return out;
  for (const [id, record] of Object.entries(value)) out[id] = counters(record, -Infinity);
  return out;
}

/** Current-version data → a typed, sanitised save, or null if a required part is missing. */
function validate(data: Raw): SaveGame | null {
  const p = data['player'];
  const w = data['world'];
  if (!isRecord(p) || !isRecord(w)) return null;
  if (!finite(p['x']) || !finite(p['y']) || !finite(p['z'])) return null;
  const progress = isRecord(data['progress']) ? data['progress'] : {};
  const player: SavedPlayer = {
    x: p['x'],
    y: p['y'],
    z: p['z'],
    yaw: num(p['yaw'], 0),
    health: num(p['health'], 100, 1, 10_000),
    armor: num(p['armor'], 0, 0, 10_000),
    money: Math.round(num(p['money'], 0, 0, 1e9)),
    outfit: str(p['outfit']),
    outfits: strings(p['outfits']),
    weapons: weapons(p['weapons']),
    ammo: counters(p['ammo']),
    equipped: str(p['equipped']),
  };
  const saved: SavedProgress = {
    missions: strings(progress['missions']),
    stashes: Array.isArray(progress['stashes'])
      ? progress['stashes'].map((v) => (finite(v) ? v >>> 0 : 0))
      : [],
    activities: activities(progress['activities']),
  };
  return {
    version: SAVE_VERSION,
    savedAt: num(data['savedAt'], 0, 0),
    seed: Math.round(num(data['seed'], 0)),
    playTime: num(data['playTime'], 0, 0),
    location: str(data['location']),
    player,
    world: { hours: ((num(w['hours'], 10) % 24) + 24) % 24, weather: str(w['weather'], 'clear') },
    progress: saved,
    garages: garages(data['garages']),
    stats: counters(data['stats']),
  };
}
