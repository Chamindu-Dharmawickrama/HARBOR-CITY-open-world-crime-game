import type { PickupKind } from '../economy/pickups';
import type { OutfitDef } from '../economy/outfits';
import type { SafehouseDef } from '../economy/places';
import type { ShopDef, ShopItem } from '../economy/shop';

/**
 * The money side of Harbor City: what you start with, shops (Ironside Arms, Threadline), prices,
 * outfits, safehouses with garages, pickups in the streets and what people drop. Gameplay tuning.
 */
export const ECONOMY = {
  /** Cash in hand at the start of a new game. */
  startingCash: 500,
  /** Heals the player when they save at a safehouse. */
  safehouseHeals: true,
  /** Seconds between autosaves at mission checkpoints (passes always save). */
  autosaveSpacing: 20,
} as const;

export const SHOPS: readonly ShopDef[] = [
  {
    id: 'arms-meridian',
    kind: 'arms',
    name: 'Ironside Arms',
    district: 'meridian',
    near: { x: 520, z: 360 },
  },
  { id: 'arms-gantry', kind: 'arms', name: 'Ironside Arms', district: 'gantry', near: { x: -720, z: 560 } },
  { id: 'arms-linden', kind: 'arms', name: 'Ironside Arms', district: 'linden', near: { x: 60, z: -700 } },
  {
    id: 'threads-meridian',
    kind: 'clothes',
    name: 'Threadline',
    district: 'meridian',
    near: { x: 650, z: 400 },
  },
  {
    id: 'threads-linden',
    kind: 'clothes',
    name: 'Threadline',
    district: 'linden',
    near: { x: -250, z: -680 },
  },
];

/** Ironside Arms (every branch sells the same). Weapons come with rounds; ammo is sold in packs. */
export const ARMS_ITEMS: readonly ShopItem[] = [
  { kind: 'armor', id: 'armor', price: 250, amount: 100 },
  { kind: 'weapon', id: 'w-bat', weapon: 'bat', price: 100, rounds: 0 },
  { kind: 'weapon', id: 'w-pistol', weapon: 'pistol', price: 400, rounds: 36 },
  { kind: 'ammo', id: 'a-pistol', weapon: 'pistol', price: 60, rounds: 24 },
  {
    kind: 'weapon',
    id: 'w-shotgun',
    weapon: 'shotgun',
    price: 900,
    rounds: 18,
    unlock: 'fresh-off-the-ferry',
  },
  { kind: 'ammo', id: 'a-shotgun', weapon: 'shotgun', price: 90, rounds: 12, unlock: 'fresh-off-the-ferry' },
  { kind: 'weapon', id: 'w-smg', weapon: 'smg', price: 1200, rounds: 90, unlock: 'tailgate' },
  { kind: 'ammo', id: 'a-smg', weapon: 'smg', price: 150, rounds: 60, unlock: 'tailgate' },
  { kind: 'weapon', id: 'w-molotov', weapon: 'molotov', price: 200, rounds: 3, unlock: 'tailgate' },
  { kind: 'weapon', id: 'w-grenade', weapon: 'grenade', price: 300, rounds: 3, unlock: 'precious-cargo' },
  { kind: 'ammo', id: 'a-grenade', weapon: 'grenade', price: 100, rounds: 1, unlock: 'precious-cargo' },
  { kind: 'weapon', id: 'w-rifle', weapon: 'rifle', price: 2500, rounds: 90, unlock: 'precious-cargo' },
  { kind: 'ammo', id: 'a-rifle', weapon: 'rifle', price: 240, rounds: 60, unlock: 'precious-cargo' },
  { kind: 'weapon', id: 'w-sniper', weapon: 'sniper', price: 4000, rounds: 10, unlock: 'precious-cargo' },
  { kind: 'ammo', id: 'a-sniper', weapon: 'sniper', price: 200, rounds: 10, unlock: 'precious-cargo' },
];

/** Threadline outfits. '' is the jacket and jeans the player arrives in (owned from the start). */
export const OUTFITS: readonly OutfitDef[] = [
  {
    id: '',
    name: 'Ferry jacket',
    price: 0,
    top: 0x2b3442,
    topStyle: 'jacket',
    bottom: 0x3d4a5e,
    bottomStyle: 'trousers',
    shoes: 0x141414,
  },
  {
    id: 'dockhand',
    name: 'Dockhand',
    price: 150,
    top: 0xc48a2c,
    topStyle: 'tee',
    bottom: 0x2e3b2c,
    bottomStyle: 'trousers',
    shoes: 0x4a3122,
    hairStyle: 'cap',
  },
  {
    id: 'boardwalk',
    name: 'Boardwalk',
    price: 120,
    top: 0x1f6f78,
    topStyle: 'tee',
    bottom: 0x6f6c66,
    bottomStyle: 'shorts',
    shoes: 0xe6e6e6,
  },
  {
    id: 'night-out',
    name: 'Night out',
    price: 400,
    top: 0xe8e2d0,
    topStyle: 'longsleeve',
    bottom: 0x1d1f24,
    bottomStyle: 'trousers',
    shoes: 0xe6e6e6,
  },
  {
    id: 'trackside',
    name: 'Trackside',
    price: 250,
    top: 0x8c2d2d,
    topStyle: 'jacket',
    bottom: 0x23262e,
    bottomStyle: 'trousers',
    shoes: 0xe6e6e6,
    hairStyle: 'cap',
  },
  {
    id: 'leather',
    name: 'Black leather',
    price: 650,
    top: 0x141414,
    topStyle: 'jacket',
    bottom: 0x1d2a45,
    bottomStyle: 'trousers',
    shoes: 0x6b1f1f,
  },
  {
    id: 'executive',
    name: 'Tower executive',
    price: 900,
    top: 0x1d2a45,
    topStyle: 'jacket',
    bottom: 0x3a3a3f,
    bottomStyle: 'trousers',
    shoes: 0x141414,
  },
];

export const SAFEHOUSES: readonly SafehouseDef[] = [
  { id: 'meridian', name: 'Meridian safehouse', district: 'meridian', near: { x: 610, z: 405 } },
  { id: 'gantry', name: 'Gantry Point safehouse', district: 'gantry', near: { x: -600, z: 520 } },
  { id: 'linden', name: 'Linden Heights safehouse', district: 'linden', near: { x: -120, z: -620 } },
];

/** Placed pickups: snapped to the sidewalk nearest `near`; they come back `respawn` s after use. */
export interface PickupPlacement {
  readonly kind: PickupKind;
  readonly near: { readonly x: number; readonly z: number };
  readonly amount: number;
  readonly weapon?: string;
  readonly respawn: number;
}

export const PICKUP_PLACEMENTS: readonly PickupPlacement[] = [
  // Health outside each hospital, armour outside each station.
  { kind: 'health', near: { x: 650, z: 480 }, amount: 50, respawn: 60 },
  { kind: 'health', near: { x: -790, z: 330 }, amount: 50, respawn: 60 },
  { kind: 'health', near: { x: -160, z: -750 }, amount: 50, respawn: 60 },
  { kind: 'armor', near: { x: 480, z: 290 }, amount: 50, respawn: 120 },
  { kind: 'armor', near: { x: -700, z: 480 }, amount: 50, respawn: 120 },
  { kind: 'armor', near: { x: -50, z: -650 }, amount: 50, respawn: 120 },
  // Weapons left around the city.
  { kind: 'weapon', weapon: 'bat', near: { x: -900, z: 600 }, amount: 0, respawn: 180 },
  { kind: 'weapon', weapon: 'pistol', near: { x: 700, z: 300 }, amount: 24, respawn: 180 },
  { kind: 'weapon', weapon: 'shotgun', near: { x: -1000, z: 300 }, amount: 12, respawn: 240 },
  { kind: 'weapon', weapon: 'smg', near: { x: -300, z: -800 }, amount: 60, respawn: 240 },
  { kind: 'weapon', weapon: 'molotov', near: { x: 360, z: 560 }, amount: 2, respawn: 240 },
  // Health and armour along the way.
  { kind: 'health', near: { x: 420, z: 520 }, amount: 25, respawn: 90 },
  { kind: 'health', near: { x: -500, z: 300 }, amount: 25, respawn: 90 },
  { kind: 'armor', near: { x: 300, z: -560 }, amount: 25, respawn: 150 },
];

/** What people leave behind when they are taken down. */
export const DROPS = {
  /** Civilians: cash in a range, with this chance. */
  civilianCash: { chance: 0.75, min: 5, max: 60 },
  /** Gang fighters: their weapon (with this many magazines) and cash. */
  fighterMagazines: 2,
  fighterCash: { chance: 0.9, min: 20, max: 150 },
  /** Officers drop their weapon and no cash. */
  officerMagazines: 1,
} as const;
