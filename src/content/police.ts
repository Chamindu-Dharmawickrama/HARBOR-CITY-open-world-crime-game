import type { EnemyDef } from '../ai/combat/enemy-def';
import type { PoliceResponse } from '../police/dispatch';
import type { ServiceDef } from '../police/services';

/**
 * Harbor City Police Department (HCPD): officers, units per heat level, stations, hospitals,
 * Fresh Coat shops and the money side of getting caught. Gameplay tuning.
 */
const uniform = { top: 0x1c2c4f, bottom: 0x161b26 };

export const POLICE_OFFICERS: readonly EnemyDef[] = [
  {
    id: 'patrol',
    name: 'Patrol officer',
    health: 100,
    armor: 20,
    weapon: 'pistol',
    grenades: 0,
    accuracy: 3.2,
    reaction: 0.6,
    damageScale: 0.45,
    morale: 0.8,
    surrenders: false,
    aggressive: false,
    melee: false,
    range: 15,
    ...uniform,
  },
  {
    id: 'sergeant',
    name: 'Sergeant',
    health: 110,
    armor: 40,
    weapon: 'shotgun',
    grenades: 0,
    accuracy: 2.8,
    reaction: 0.6,
    damageScale: 0.45,
    morale: 0.85,
    surrenders: false,
    aggressive: true,
    melee: false,
    range: 9,
    ...uniform,
  },
  {
    id: 'swat',
    name: 'SWAT officer',
    health: 110,
    armor: 70,
    weapon: 'smg',
    grenades: 0,
    accuracy: 2.6,
    reaction: 0.45,
    damageScale: 0.4,
    morale: 0.95,
    surrenders: false,
    aggressive: false,
    melee: false,
    range: 14,
    top: 0x1d1f24,
    bottom: 0x1d1f24,
  },
  {
    id: 'soldier',
    name: 'Guard soldier',
    health: 120,
    armor: 100,
    weapon: 'rifle',
    grenades: 1,
    accuracy: 2.2,
    reaction: 0.45,
    damageScale: 0.42,
    morale: 1,
    surrenders: false,
    aggressive: false,
    melee: false,
    range: 24,
    top: 0x3b4630,
    bottom: 0x2f3826,
  },
];

/** Who rides in what: crew types per unit vehicle. */
export const POLICE_UNITS = {
  cruiser: { vehicle: 'interceptor', crew: ['patrol', 'sergeant'] },
  swat: { vehicle: 'bulwark', crew: ['swat', 'swat', 'swat', 'swat'] },
  armored: { vehicle: 'vaultline', crew: ['soldier', 'soldier', 'soldier'] },
  /** Officers sent on foot. */
  foot: ['patrol', 'patrol', 'sergeant'],
  /** Officers at roadblocks, by level (3+). */
  roadblock: ['patrol', 'sergeant'],
} as const;

/** Response per heat level (index = level). */
export const POLICE_RESPONSE: readonly PoliceResponse[] = [
  {
    footCops: 0,
    cruisers: 0,
    pursuit: false,
    roadblocks: 0,
    spikes: false,
    swatVans: 0,
    helicopters: 0,
    sniper: false,
    armoredTrucks: 0,
    engagement: 'arrest',
  },
  // 1: patrol officers on foot and in cruisers.
  {
    footCops: 2,
    cruisers: 1,
    pursuit: false,
    roadblocks: 0,
    spikes: false,
    swatVans: 0,
    helicopters: 0,
    sniper: false,
    armoredTrucks: 0,
    engagement: 'arrest',
  },
  // 2: pursuit cruisers that PIT and box.
  {
    footCops: 2,
    cruisers: 2,
    pursuit: true,
    roadblocks: 0,
    spikes: false,
    swatVans: 0,
    helicopters: 0,
    sniper: false,
    armoredTrucks: 0,
    engagement: 'armed',
  },
  // 3: roadblocks and spike strips on the predicted route.
  {
    footCops: 3,
    cruisers: 3,
    pursuit: true,
    roadblocks: 1,
    spikes: true,
    swatVans: 0,
    helicopters: 0,
    sniper: false,
    armoredTrucks: 0,
    engagement: 'lethal',
  },
  // 4: SWAT vans and a helicopter with a searchlight.
  {
    footCops: 3,
    cruisers: 3,
    pursuit: true,
    roadblocks: 1,
    spikes: true,
    swatVans: 1,
    helicopters: 1,
    sniper: false,
    armoredTrucks: 0,
    engagement: 'lethal',
  },
  // 5: more air units, a helicopter marksman.
  {
    footCops: 3,
    cruisers: 3,
    pursuit: true,
    roadblocks: 1,
    spikes: true,
    swatVans: 1,
    helicopters: 2,
    sniper: true,
    armoredTrucks: 0,
    engagement: 'lethal',
  },
  // 6: armoured trucks with soldiers.
  {
    footCops: 3,
    cruisers: 2,
    pursuit: true,
    roadblocks: 1,
    spikes: true,
    swatVans: 1,
    helicopters: 2,
    sniper: true,
    armoredTrucks: 2,
    engagement: 'lethal',
  },
];

/** Police stations (CUFFED respawn), hospitals (FLATLINED respawn) and Fresh Coat shops. */
export const SERVICES: readonly ServiceDef[] = [
  { kind: 'station', name: 'HCPD Meridian Precinct', district: 'meridian', near: { x: 470, z: 300 } },
  { kind: 'station', name: 'HCPD Gantry Point Station', district: 'gantry', near: { x: -690, z: 470 } },
  { kind: 'station', name: 'HCPD Linden Heights Station', district: 'linden', near: { x: -40, z: -640 } },
  { kind: 'hospital', name: 'Saint Brigid Medical Center', district: 'meridian', near: { x: 640, z: 470 } },
  { kind: 'hospital', name: 'Harborside General', district: 'gantry', near: { x: -800, z: 320 } },
  { kind: 'hospital', name: 'Linden Valley Clinic', district: 'linden', near: { x: -170, z: -760 } },
  { kind: 'freshCoat', name: 'Fresh Coat Meridian', district: 'meridian', near: { x: 610, z: 330 } },
  { kind: 'freshCoat', name: 'Fresh Coat Gantry Point', district: 'gantry', near: { x: -760, z: 440 } },
  { kind: 'freshCoat', name: 'Fresh Coat Linden Heights', district: 'linden', near: { x: -60, z: -760 } },
];

/** Money: starting cash until the M10 economy, fines, bills and the respray fee. */
export const POLICE_ECONOMY = {
  startingCash: 1000,
  /** CUFFED: per heat level at the arrest (at least one level's worth). */
  finePerLevel: 150,
  /** FLATLINED. */
  medicalBill: 250,
  freshCoatFee: 200,
} as const;
