import type { EnemyDef } from '../ai/combat/enemy-def';

/**
 * Hostile fighters (the Tidebreakers gang and hired guns). Gameplay tuning; see
 * ai/combat/enemy-def.ts for units.
 */
const gang = { top: 0x1f6f78, bottom: 0x23262e };

export const ENEMIES: readonly EnemyDef[] = [
  {
    id: 'brawler',
    name: 'Brawler',
    health: 110,
    armor: 0,
    weapon: 'bat',
    grenades: 0,
    accuracy: 0,
    reaction: 0.35,
    damageScale: 0.7,
    morale: 0.75,
    surrenders: true,
    aggressive: true,
    melee: true,
    range: 1.4,
    ...gang,
  },
  {
    id: 'gunman',
    name: 'Gunman',
    health: 100,
    armor: 0,
    weapon: 'pistol',
    grenades: 0,
    accuracy: 3.4,
    reaction: 0.55,
    damageScale: 0.55,
    morale: 0.6,
    surrenders: true,
    aggressive: false,
    melee: false,
    range: 16,
    ...gang,
  },
  {
    id: 'rifleman',
    name: 'Rifleman',
    health: 100,
    armor: 40,
    weapon: 'rifle',
    grenades: 1,
    accuracy: 2.4,
    reaction: 0.5,
    damageScale: 0.45,
    morale: 0.75,
    surrenders: false,
    aggressive: false,
    melee: false,
    range: 24,
    top: 0x2e3b2c,
    bottom: 0x23262e,
  },
  {
    id: 'runner',
    name: 'Runner',
    health: 90,
    armor: 0,
    weapon: 'smg',
    grenades: 1,
    accuracy: 4,
    reaction: 0.45,
    damageScale: 0.45,
    morale: 0.65,
    surrenders: true,
    aggressive: false,
    melee: false,
    range: 13,
    ...gang,
  },
  {
    id: 'enforcer',
    name: 'Enforcer',
    health: 140,
    armor: 60,
    weapon: 'shotgun',
    grenades: 0,
    accuracy: 2.8,
    reaction: 0.6,
    damageScale: 0.5,
    morale: 0.85,
    surrenders: false,
    aggressive: true,
    melee: false,
    range: 8,
    top: 0x3a3a3f,
    bottom: 0x1d2a45,
  },
];

/** A passer-by who fights back with bare fists when punched (keeps their own clothes). */
export const SCRAPPER: EnemyDef = {
  id: 'scrapper',
  name: 'Scrapper',
  health: 100,
  armor: 0,
  weapon: 'fists',
  grenades: 0,
  accuracy: 0,
  reaction: 0.3,
  damageScale: 0.6,
  morale: 0.75,
  surrenders: false,
  aggressive: true,
  melee: true,
  range: 1.1,
  ...gang,
};

/** Crowd archetypes that may fight back, and how likely. */
export const FIGHT_BACK: Readonly<Record<string, number>> = {
  dockWorker: 0.6,
  nightCrowd: 0.5,
  commuter: 0.15,
  shopper: 0.1,
  jogger: 0.05,
};

export function enemyById(id: string): EnemyDef | undefined {
  return ENEMIES.find((e) => e.id === id);
}

/** Default squad for the test arena and the `enemies` command. */
export const ARENA_SQUAD: readonly string[] = ['rifleman', 'gunman', 'runner', 'gunman'];
