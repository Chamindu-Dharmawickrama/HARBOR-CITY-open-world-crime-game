import type { StashReward } from '../economy/stashes';
import type { PlaceDef } from '../missions/mission-def';
import type { MayhemDef } from '../missions/activities/mayhem';
import type { TrackDef } from '../missions/activities/race';

/**
 * Side activities. Fare Game (taxi), Rush Delivery (courier) and Night Watch (vigilante) are
 * generated around the player when the job key is pressed in a cab, a courier van or a police
 * car; street races and Mayhem challenges start at their markers; the Export Board takes cars at
 * the dock crane; Stashes are hidden around the city (placed per seed).
 */

/** Street races: laid along the roads per seed from these points (content test checks lengths). */
export const RACE_TRACKS: readonly TrackDef[] = [
  {
    id: 'meridian-circuit',
    name: 'Meridian Circuit',
    district: 'meridian',
    start: { x: 760, z: 380 },
    via: [
      { x: 660, z: 560 },
      { x: 460, z: 560 },
      { x: 460, z: 200 },
      { x: 660, z: 200 },
    ],
    loop: true,
    laps: 2,
    racers: ['vireo', 'brakker', 'sprint'],
  },
  {
    id: 'dockside-dash',
    name: 'Dockside Dash',
    district: 'gantry',
    start: { x: -300, z: 300 },
    via: [
      { x: -500, z: 250 },
      { x: -700, z: 300 },
      { x: -900, z: 200 },
      { x: -1000, z: 600 },
    ],
    loop: false,
    laps: 1,
    racers: ['brakker', 'meridian', 'vireo'],
  },
  {
    id: 'linden-hills',
    name: 'Linden Hills Run',
    district: 'linden',
    start: { x: 100, z: -500 },
    via: [
      { x: 300, z: -600 },
      { x: 400, z: -800 },
      { x: 200, z: -1000 },
      { x: -100, z: -900 },
    ],
    loop: false,
    laps: 1,
    racers: ['sprint', 'brakker', 'brisa'],
  },
];

/** Mayhem challenges (crews on sidewalks, gang cars parked in the street). */
export const MAYHEM_SPOTS: readonly MayhemDef[] = [
  {
    id: 'harbor-crew',
    name: 'Harbor Street Crew',
    district: 'meridian',
    near: { x: 800, z: 250 },
    kind: 'crew',
    count: 8,
    time: 120,
  },
  {
    id: 'meridian-wrecks',
    name: 'Uptown Wrecks',
    district: 'meridian',
    near: { x: 457, z: 632 },
    kind: 'cars',
    count: 5,
    time: 90,
  },
  {
    id: 'gantry-crew',
    name: 'Dock Rats',
    district: 'gantry',
    near: { x: -900, z: 460 },
    kind: 'crew',
    count: 8,
    time: 120,
  },
  {
    id: 'gantry-wrecks',
    name: 'Container Wrecks',
    district: 'gantry',
    near: { x: -611, z: 307 },
    kind: 'cars',
    count: 5,
    time: 90,
  },
  {
    id: 'linden-crew',
    name: 'Cul-de-sac Crew',
    district: 'linden',
    near: { x: 247, z: -667 },
    kind: 'crew',
    count: 6,
    time: 100,
  },
  {
    id: 'linden-wrecks',
    name: 'Driveway Wrecks',
    district: 'linden',
    near: { x: -144, z: -895 },
    kind: 'cars',
    count: 4,
    time: 80,
  },
];

/** Where the Export Board takes delivered cars. */
export const EXPORT_CRANE: PlaceDef = {
  id: 'exportCrane',
  name: 'the export crane',
  district: 'gantry',
  kind: 'lane',
  near: { x: -340, z: 760 },
};

/** Cars the export crane takes and their base value ($). */
export const EXPORT_VALUES: readonly { readonly model: string; readonly value: number }[] = [
  { model: 'brisa', value: 600 },
  { model: 'meridian', value: 800 },
  { model: 'cab', value: 700 },
  { model: 'vireo', value: 2600 },
  { model: 'brakker', value: 1900 },
  { model: 'haul', value: 1100 },
  { model: 'courier', value: 900 },
  { model: 'sprint', value: 1300 },
];

/** Weapons waiting at every safehouse once this many Stashes are found. */
export const STASH_REWARDS: readonly StashReward[] = [
  { count: 10, weapon: 'pistol', ammo: 60 },
  { count: 20, weapon: 'smg', ammo: 180 },
  { count: 30, weapon: 'shotgun', ammo: 40 },
  { count: 40, weapon: 'rifle', ammo: 150 },
  { count: 50, weapon: 'grenade', ammo: 8 },
];
