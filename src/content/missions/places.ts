import type { PlaceDef } from '../../missions/mission-def';

/**
 * Story places. Each snaps to the nearest spot of its kind around `near` in the generated city
 * (seed-independent intent, seed-specific spot); `from` keeps related places together. The
 * content test resolves them on the default seed and checks the drives between them.
 * 'spawn' (the free-roam start on the Meridian waterfront) is given by the game.
 */
export const MISSION_PLACES: readonly PlaceDef[] = [
  // ---- Meridian -----------------------------------------------------------------------------------
  {
    id: 'ferryLanding',
    name: 'the ferry landing',
    district: 'meridian',
    kind: 'sidewalk',
    near: { x: 555, z: 453 },
    from: { place: 'spawn', min: 16, max: 60 },
  },
  {
    id: 'm1Meet',
    name: 'the corner',
    district: 'meridian',
    kind: 'sidewalk',
    near: { x: 556, z: 485 },
    from: { place: 'ferryLanding', min: 25, max: 50, clear: true },
  },
  {
    id: 'm1Car',
    name: 'the kerb',
    district: 'meridian',
    kind: 'curb',
    near: { x: 548, z: 478 },
    from: { place: 'm1Meet', min: 8, max: 40 },
  },
  { id: 'precinctLane', name: 'the precinct', district: 'meridian', kind: 'lane', near: { x: 470, z: 300 } },

  // ---- Gantry Point -------------------------------------------------------------------------------
  { id: 'marlaYard', name: "Marla's yard", district: 'gantry', kind: 'lane', near: { x: -470, z: 640 } },
  {
    id: 'marlaSpot',
    name: "Marla's yard",
    district: 'gantry',
    kind: 'sidewalk',
    near: { x: -478, z: 628 },
    from: { place: 'marlaYard', min: 4, max: 18 },
  },
  {
    id: 'yardStart',
    name: "Marla's yard",
    district: 'gantry',
    kind: 'sidewalk',
    near: { x: -490, z: 628 },
    from: { place: 'marlaSpot', min: 6, max: 20 },
  },
  {
    id: 'yardBay',
    name: "Marla's yard",
    district: 'gantry',
    kind: 'curb',
    near: { x: -470, z: 615 },
    from: { place: 'yardStart', min: 12, max: 40 },
  },
  {
    id: 'dinerCurb',
    name: 'the Copperpot diner',
    district: 'gantry',
    kind: 'curb',
    near: { x: -835, z: 520 },
  },
  {
    id: 'containerYard',
    name: 'the container yard',
    district: 'gantry',
    kind: 'lane',
    near: { x: -1170, z: 560 },
  },
  {
    id: 'truckBay',
    name: 'the container yard',
    district: 'gantry',
    kind: 'curb',
    near: { x: -1172, z: 540 },
    from: { place: 'containerYard', min: 6, max: 40 },
  },
  {
    id: 'truckFollow',
    name: 'the container yard',
    district: 'gantry',
    kind: 'curb',
    near: { x: -1172, z: 560 },
    from: { place: 'truckBay', min: 10, max: 30 },
  },
  { id: 'ambushPoint', name: 'Pier Road', district: 'gantry', kind: 'lane', near: { x: -835, z: 390 } },
  {
    id: 'ambushRear',
    name: 'Pier Road',
    district: 'gantry',
    kind: 'lane',
    near: { x: -821, z: 360 },
    from: { place: 'ambushPoint', min: 20, max: 40, side: 'behind' },
  },
  { id: 'warehouse', name: "Marla's warehouse", district: 'gantry', kind: 'lane', near: { x: -670, z: 220 } },
];
