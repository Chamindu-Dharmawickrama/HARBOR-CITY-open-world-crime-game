/**
 * The systems of the simulation that the collision rig runs, by phase and in order. `rig.int.test.ts`
 * holds the rig to it, `e2e/rig.spec.ts` the running game: if both agree with this list, a crash in
 * the rig goes through the same steps as a crash in the game.
 */
export const SIMULATION_ORDER = {
  input: ['timeOfDay', 'transformSnapshot', 'vehicleSnapshot'],
  ai: ['senses', 'crowd'],
  gameplay: [],
  prePhysics: ['npcs', 'vehicleRecovery', 'vehicles', 'breakaway', 'player', 'peopleAndVehicles'],
  physics: ['physicsStep'],
  postPhysics: [
    'rigidBodySync',
    'propKnock',
    'vehicleDamage',
    'vehicleTraces',
    'vehicleWater',
    'combatWorld',
  ],
  late: [],
} as const;

/** The pictures that are taken of it. */
export const PICTURE_ORDER = {
  interpolate: ['renderObjectSync', 'vehicleViews'],
  animation: ['npcViews', 'playerAnimation', 'handItems'],
} as const;
