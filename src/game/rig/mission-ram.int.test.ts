import { beforeAll, describe, expect } from 'vitest';
import type { EnemyManager } from '../../ai/combat/enemy-manager';
import type { PlayerCharacter } from '../../characters/player/player-character';
import { randomAppearance } from '../../characters/rig/appearance';
import { Rng } from '../../core/rng';
import { given, knownBug } from '../../core/testing/known-bug';
import type { StepDef } from '../../missions/mission-def';
import { MissionRunner } from '../../missions/mission-runner';
import { MissionStage } from '../../missions/mission-stage';
import type { MissionPlace } from '../../missions/mission-world';
import { loadRapier, type Rapier } from '../../physics/rapier';
import type { LaneRouter } from '../../police/lane-router';
import type { VehicleDamage } from '../../vehicles/damage/vehicle-damage';
import type { ParkedVehicles } from '../../vehicles/parked/parked-vehicles';
import type { PlayerVehicleController } from '../../vehicles/player/player-vehicle-controller';
import { CollisionRig, vehicleModel } from './collision-rig';
import { KMH } from './scenarios';

let rapier: Rapier;
beforeAll(async () => {
  rapier = await loadRapier();
});

const place = (id: string, z: number): MissionPlace => ({ id, name: id, x: 0, y: 0, z, yaw: 0 });
const CHASE: StepDef = {
  kind: 'chase',
  id: 'suspect',
  text: 'Stop the suspect',
  vehicle: 'suspect',
  disableAt: 0.1,
  escape: { distance: 300, seconds: 20, text: 'Gone.' },
  start: [
    {
      kind: 'spawn',
      actor: {
        kind: 'vehicle',
        id: 'suspect',
        at: 'kerb',
        model: 'meridian',
        label: 'the suspect',
        marker: 'target',
        driver: 'random',
        engineOn: true,
      },
    },
    { kind: 'drive', vehicle: 'suspect', to: 'away', speed: 12, style: 'flee' },
  ],
};

/**
 * The player's car follows a car that flees in a mission and touches it once, `faster` m/s quicker than
 * it. Returns how often the mission counted that as a ram.
 */
function ramsAt(faster: number): number {
  const rig = new CollisionRig(rapier);
  const { manager, npcs, recovery, exits } = rig.vehicles;
  const mine = rig.roll('meridian', { x: 0, z: -40 }, 0);
  let rams = 0;
  const stage = new MissionStage({
    vehicles: manager,
    npcs,
    enemies: { newSquad: () => null } as unknown as EnemyManager,
    // Only the extra damage for a ram comes through the stage; ordinary crash damage does not.
    damage: { damage: () => rams++ } as unknown as VehicleDamage,
    parked: { reserve: () => undefined, release: () => undefined } as unknown as ParkedVehicles,
    physics: rig.engine.physics,
    recovery,
    exits,
    router: null as unknown as LaneRouter,
    bus: rig.engine.bus,
    player: { seated: true, motor: { position: mine.sim.body.translation() } } as unknown as PlayerCharacter,
    driving: { vehicle: mine } as unknown as PlayerVehicleController,
    ring: 300,
    centre: () => ({ x: 0, z: 0 }),
    vehicleDef: vehicleModel,
    enemyDef: () => undefined,
    appearance: (_character, seed) => randomAppearance(new Rng(seed)),
    heat: () => 0,
    raiseHeat: () => undefined,
    clearHeat: () => undefined,
    give: () => undefined,
    pay: () => undefined,
    help: () => undefined,
    placePlayer: () => undefined,
    setClock: () => undefined,
    notify: () => undefined,
    isPlayer: () => false,
    inView: () => false,
    presentation: { animator: null as never },
    waterLevel: -20,
    scene: rig.engine.gfx.scene,
  });
  stage.setPlaces([place('start', -4), place('kerb', 0), place('away', 600)]);
  const runner = new MissionRunner(stage, rig.engine.bus);
  rig.engine.scheduler.addFixed({
    name: 'missions',
    phase: 'gameplay',
    fixedUpdate: ({ dt }) => {
      stage.fixedUpdate(dt);
      runner.tick(dt);
    },
  });
  runner.start({
    id: 'ram',
    title: 'Ram',
    order: 1,
    giver: 'dez',
    district: 'meridian',
    start: 'start',
    requires: [],
    reward: 0,
    steps: [CHASE],
  });
  const suspect = (): (typeof manager.vehicles)[number] | undefined =>
    manager.vehicles.find((v) => v !== mine);
  given(
    rig.runUntil(8, () => (suspect()?.sim.body.linvel().z ?? 0) > 8),
    'the suspect drives off',
  );
  const target = suspect();
  given(target !== undefined, 'there is a suspect');
  const { length } = vehicleModel('meridian');
  const { body } = mine.sim;
  const at = target.sim.body.translation();
  body.setTranslation({ x: at.x, y: at.y, z: at.z - length - 0.4 }, true);
  let touched = false;
  rig.run(1.5, () => {
    if (touched) return;
    const v = target.sim.body.linvel();
    touched = rig.eventsOf('vehicle:impact').length > 0;
    if (!touched) body.setLinvel({ x: v.x, y: v.y, z: v.z + faster }, true);
  });
  given(touched, 'the cars touch');
  return rams;
}

describe('REG-M01: a ram is a hard hit', () => {
  knownBug('a touch at 5 km/h does not count, a hit at 40 km/h does', () => {
    given(ramsAt(40 * KMH) >= 1, 'a hard hit counts');
    expect(ramsAt(5 * KMH)).toBe(0);
  });
});
