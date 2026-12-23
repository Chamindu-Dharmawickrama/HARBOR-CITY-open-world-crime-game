import * as THREE from 'three';
import { beforeAll, describe, expect, it } from 'vitest';
import type { EnemyManager } from '../ai/combat/enemy-manager';
import { buildClipLibrary } from '../characters/anim/clip-library';
import { NpcManager } from '../characters/npc/npc-character';
import { PlayerCharacter } from '../characters/player/player-character';
import type { PlayerCameraSystem, PlayerPresentation } from '../characters/player/player-systems';
import { randomAppearance } from '../characters/rig/appearance';
import { createCharacterMaterial } from '../characters/rig/character-mesh';
import { ANIMATION_CLIPS, PROCEDURAL_MOTION } from '../content/animations';
import { ALL_VEHICLES } from '../content/vehicles';
import { upOf } from '../core/attitude';
import { EventBus, type GameEvents } from '../core/events';
import type { InputSystem } from '../core/input/input-system';
import { Rng } from '../core/rng';
import { World } from '../ecs/world';
import { PhysicsWorld } from '../physics/physics-world';
import { loadRapier, type Rapier } from '../physics/rapier';
import type { LaneRouter } from '../police/lane-router';
import { createVehicleMaterials } from '../vehicles/body/vehicle-materials';
import type { VehicleDamage } from '../vehicles/damage/vehicle-damage';
import type { ParkedVehicles } from '../vehicles/parked/parked-vehicles';
import { PlayerVehicleController } from '../vehicles/player/player-vehicle-controller';
import { ExitSpots } from '../vehicles/recovery/exit-spots';
import { lieDown, type Lie } from '../vehicles/recovery/recovery-harness';
import { RECOVERY, VehicleRecovery } from '../vehicles/recovery/vehicle-recovery';
import { VehicleManager, type VehicleInstance } from '../vehicles/vehicle-manager';
import type { ActorDef, MissionDef, StepDef } from './mission-def';
import { MissionRunner } from './mission-runner';
import { MissionStage } from './mission-stage';
import type { MissionPlace } from './mission-world';

const DT = 1 / 60;
let rapier: Rapier;
beforeAll(async () => {
  rapier = await loadRapier();
});

const place = (id: string, x: number, z: number): MissionPlace => ({ id, name: id, x, y: 0, z, yaw: 0 });
const PLACES = [
  place('start', -4, 0),
  place('kerb', 0, 0),
  place('door', -3, 1),
  place('ahead', 0, 40),
  place('yard', 0, 90),
];

function carActor(extra: Partial<Extract<ActorDef, { kind: 'vehicle' }>> = {}): ActorDef {
  return {
    kind: 'vehicle',
    id: 'car',
    at: 'kerb',
    model: 'meridian',
    label: 'the car',
    marker: 'vehicle',
    ...extra,
  };
}
const dez: ActorDef = {
  kind: 'person',
  id: 'dez',
  at: 'door',
  character: 'dez',
  label: 'Dez',
  marker: 'friend',
};

/** The real player, vehicles, people, stage and mission rules on a flat yard; only the devices are faked. */
function game(steps: StepDef[]) {
  const physics = new PhysicsWorld(rapier);
  physics.createFixedBox({ halfExtents: [400, 1, 400], position: [0, -1, 0] });
  physics.world.step();
  const water = { waterLevel: -20, isWater: () => false };
  const world = new World(4096);
  const scene = new THREE.Scene();
  const bus = new EventBus<GameEvents>();
  const vehicles = new VehicleManager(physics, world, scene, createVehicleMaterials(), water);
  const npcs = new NpcManager(
    physics,
    water,
    world,
    scene,
    buildClipLibrary(ANIMATION_CLIPS, PROCEDURAL_MOTION),
    createCharacterMaterial(),
  );
  const recovery = new VehicleRecovery(physics, vehicles, water, bus);
  const exits = new ExitSpots(physics, water);

  const tapped = new Set<string>();
  const held = new Map<string, number>();
  const input = {
    activeDevice: 'keyboardMouse',
    pressed: (a: string) => tapped.has(a),
    down: () => false,
    axis: (a: string) => held.get(a) ?? 0,
    consume: (a: string) => tapped.delete(a),
  } as unknown as InputSystem;
  const player = new PlayerCharacter(physics, water, input, bus, { yaw: 0, pitch: 0 }, -4, 0.1, 0, () => ({
    x: 0,
    y: 0,
    z: 0,
    yaw: 0,
  }));
  const played: string[] = [];
  const presentation = {
    seat: null,
    animator: { playAction: (clip: string) => played.push(clip), punch: () => undefined },
  } as unknown as PlayerPresentation;
  const camera = { enabled: true, snapBehind: () => undefined } as unknown as PlayerCameraSystem;
  const driving = new PlayerVehicleController(
    player,
    presentation,
    camera,
    vehicles,
    recovery,
    exits,
    input,
    bus,
    new THREE.PerspectiveCamera(),
    { ignore: null } as never,
  );
  const stage = new MissionStage({
    vehicles,
    npcs,
    enemies: { newSquad: () => null } as unknown as EnemyManager,
    damage: {} as VehicleDamage,
    parked: { reserve: () => undefined, release: () => undefined } as unknown as ParkedVehicles,
    physics,
    recovery,
    exits,
    router: null as unknown as LaneRouter,
    bus,
    player,
    driving,
    ring: 300,
    centre: () => player.motor.position,
    vehicleDef: (id) => ALL_VEHICLES.find((d) => d.id === id),
    enemyDef: () => undefined,
    appearance: (_c, seed) => randomAppearance(new Rng(seed)),
    heat: () => 0,
    raiseHeat: () => undefined,
    clearHeat: () => undefined,
    give: () => undefined,
    pay: () => undefined,
    help: () => undefined,
    placePlayer: (x, y, z, yaw) => player.placeAt(x, y, z, yaw),
    setClock: () => undefined,
    notify: () => undefined,
    isPlayer: () => false,
    inView: () => false,
    presentation: presentation,
    waterLevel: -20,
    scene,
  });
  stage.setPlaces(PLACES);
  const runner = new MissionRunner(stage, bus);
  const def: MissionDef = {
    id: 'test',
    title: 'Test',
    order: 1,
    giver: 'dez',
    district: 'meridian',
    start: 'start',
    requires: [],
    reward: 100,
    steps,
  };
  const systems = [npcs.createFixedSystem(), recovery.createFixedSystem(), vehicles.createFixedSystem()];
  let tick = 0;
  /** Runs until `done` holds or the time is up; true if it held. */
  const run = (seconds: number, done?: () => boolean): boolean => {
    for (let i = 0; i < Math.round(seconds / DT); i++) {
      tick++;
      const ctx = { dt: DT, tick, time: tick * DT };
      driving.fixedUpdate(ctx);
      player.step(DT);
      stage.fixedUpdate(DT);
      runner.tick(DT);
      for (const s of systems) s.fixedUpdate(ctx);
      physics.step();
      for (const v of vehicles.vehicles) {
        const t = v.sim.body.translation();
        const q = v.sim.body.rotation();
        v.view.setTransform(t.x, t.y, t.z, q.x, q.y, q.z, q.w);
        v.view.root.updateMatrixWorld(true);
      }
      bus.flush();
      tapped.clear();
      if (done?.()) return true;
    }
    return done === undefined;
  };
  const actorCar = (): VehicleInstance => {
    const v = vehicles.vehicles.find((x) => x.owner === 'mission' || x.def.id === 'meridian');
    if (!v) throw new Error('no car');
    return v;
  };
  return {
    runner,
    stage,
    player,
    driving,
    vehicles,
    recovery,
    npcs,
    physics,
    played,
    run,
    start: () => runner.start(def),
    tap: (action: string) => tapped.add(action),
    hold: (axis: string, value: number) => held.set(axis, value),
    car: actorCar,
    flip: (lie: Lie) => {
      const v = actorCar();
      const t = v.sim.body.translation();
      lieDown(v, lie, t.x, t.z, 0, 0);
    },
    dez: () => {
      const n = npcs.npcs[0];
      if (!n) throw new Error('no Dez');
      return n;
    },
  };
}

type Game = ReturnType<typeof game>;

const RIDE: StepDef[] = [
  {
    kind: 'enter',
    id: 'in',
    text: 'Get in the car',
    vehicle: 'car',
    start: [
      { kind: 'spawn', actor: carActor() },
      { kind: 'spawn', actor: dez },
      { kind: 'board', actor: 'dez', vehicle: 'car' },
    ],
  },
  { kind: 'until', id: 'both', text: 'Wait for Dez', when: { kind: 'aboard', actor: 'dez' } },
  { kind: 'deliver', id: 'drive', text: 'Drive to the yard', vehicle: 'car', place: 'yard', radius: 12 },
];

/** Under way with Dez aboard, some way down the road. */
function onTheRoad(): Game {
  const g = game(RIDE);
  g.start();
  expect(g.run(10, () => g.vehicles.vehicles.length > 0 && g.npcs.npcs.length > 0)).toBe(true);
  g.driving.enterImmediately(g.car());
  expect(
    g.run(15, () => g.runner.index === 2),
    'Dez gets in',
  ).toBe(true);
  g.hold('throttle', 1);
  g.run(2.5);
  g.hold('throttle', 0);
  expect(g.dez().seat).not.toBeNull();
  return g;
}

/** Drives the rest of the way; the mission passes. */
function finish(g: Game): void {
  g.hold('throttle', 0.7);
  const there = g.run(30, () => g.car().sim.body.translation().z > 78);
  g.hold('throttle', 0);
  g.hold('brake', 1);
  g.run(2, () => g.runner.state === 'passed' || g.car().sim.speed < 1);
  g.hold('brake', 0);
  g.run(1);
  expect(there, `at the yard (${JSON.stringify(g.car().sim.body.translation())})`).toBe(true);
  expect(g.runner.state).toBe('passed');
}

const LYING: Lie[] = ['roof', 'left', 'right', 'nose', 'tail'];

describe('a mission car on its roof (or side, nose, tail): the mission can always go on', () => {
  it.each(LYING)('%s: a key at the wheel puts it back, everybody stays in, and the drive goes on', (lie) => {
    const g = onTheRoad();
    g.flip(lie);
    if (g.run(4, () => g.car().overturned > RECOVERY.readyAfter)) {
      expect(g.runner.objective.text).toBe('Get the car back onto its wheels');
      g.tap('recover');
      expect(g.run(3, () => g.car().righting === null && g.car().attitude === 'wheels')).toBe(true);
    }
    g.run(0.5);
    expect(upOf(g.car().sim.body.rotation())).toBeGreaterThan(0.97);
    expect(g.driving.phase).toBe('driving');
    expect(g.dez().seat, 'Dez is still in his seat').not.toBeNull();
    expect(g.runner.objective.text).toBe('Drive to the yard');
    finish(g);
  });

  it('a player who does nothing is not stuck: it rolls back by itself', () => {
    const g = onTheRoad();
    g.flip('roof');
    expect(g.run(RECOVERY.autoAfter + 4, () => g.car().attitude === 'wheels' && !g.car().righting)).toBe(
      true,
    );
    finish(g);
  });

  it.each(LYING)(
    '%s: the player gets out, Dez climbs out too, they turn it over and both get back in',
    (lie) => {
      const g = onTheRoad();
      g.flip(lie);
      g.run(2.5);
      const over = g.car().attitude !== 'wheels';
      g.tap('interact');
      expect(
        g.run(2, () => g.driving.phase === 'foot'),
        'the player is out',
      ).toBe(true);
      g.run(0.5);
      const p = g.player.motor.position;
      expect(g.player.seated).toBe(false);
      expect(p.y, 'on the ground, not under or above it').toBeGreaterThan(-0.1);
      expect(p.y).toBeLessThan(0.4);
      expect(g.player.vitals.health).toBe(g.player.vitals.maxHealth);
      if (over) {
        expect(
          g.run(3, () => g.dez().seat === null),
          'Dez climbs out',
        ).toBe(true);
        g.run(0.5);
        const d = g.dez().motor.position;
        expect(d.y).toBeGreaterThan(-0.1);
        expect(d.y).toBeLessThan(0.4);
        expect(g.dez().alive).toBe(true);
        expect(g.dez().health).toBe(g.dez().maxHealth);
        const c = g.car().sim.body.translation();
        expect(Math.hypot(d.x - c.x, d.z - c.z), 'beside the car').toBeLessThan(6);
        expect(Math.hypot(d.x - p.x, d.z - p.z), 'not inside the player').toBeGreaterThan(0.5);
        expect(g.runner.state).toBe('running');
        expect(g.runner.objective.text).toBe('Get the car back onto its wheels');
      }
      // Walk up, heave it over, get in: one key.
      g.tap('interact');
      expect(
        g.run(14, () => g.driving.phase === 'driving'),
        `back at the wheel (${g.driving.phase})`,
      ).toBe(true);
      if (over) expect(g.played).toContain('heave');
      expect(upOf(g.car().sim.body.rotation())).toBeGreaterThan(0.97);
      expect(
        g.run(12, () => g.dez().seat !== null),
        'Dez gets back in',
      ).toBe(true);
      g.run(0.1);
      expect(g.runner.objective.text).toBe('Drive to the yard');
      finish(g);
    },
  );

  it('driving off without the passenger does not finish the drive; coming back for them does', () => {
    const g = onTheRoad();
    g.flip('roof');
    g.run(1.5);
    g.tap('interact');
    g.run(3, () => g.dez().seat === null && g.driving.phase === 'foot');
    // Dez is far down the road when the car stands again.
    g.recovery.right(g.car());
    g.run(3, () => g.car().righting === null);
    g.dez().placeAt(120, 0.05, 0, 0, g.npcs.transformStore);
    g.driving.enterImmediately(g.car());
    g.run(0.1);
    expect(g.runner.objective.text).toBe('Go back for Dez');
    expect(g.runner.objective.target?.x ?? 0).toBeGreaterThan(100);
    expect(
      g.run(15, () => g.dez().seat !== null),
      'he gets in in the end, whatever is in his way',
    ).toBe(true);
    finish(g);
  });

  it('an escorted driver turns the car over and drives on', () => {
    const g = game([
      {
        kind: 'escort',
        id: 'escort',
        text: 'Protect the car',
        vehicle: 'car',
        place: 'yard',
        radius: 14,
        maxDistance: 300,
        start: [
          { kind: 'spawn', actor: carActor({ driver: 'dez' }) },
          { kind: 'drive', vehicle: 'car', to: 'yard', speed: 12, style: 'calm' },
        ],
      },
    ]);
    g.start();
    g.run(6, () => g.vehicles.vehicles.length > 0);
    g.run(2);
    for (const lie of ['roof', 'left'] as const) {
      g.flip(lie);
      g.run(1);
      expect(
        g.run(8, () => g.car().attitude === 'wheels' && !g.car().righting),
        lie,
      ).toBe(true);
      expect(g.car().driver).toBe('npc');
      g.run(1.5);
    }
    expect(
      g.run(40, () => g.runner.state !== 'running'),
      'it arrives',
    ).toBe(true);
    expect(g.runner.state).toBe('passed');
  });

  it('a driver on the run gives up: the chase is won, and the car can be turned over and taken', () => {
    const g = game([
      {
        kind: 'chase',
        id: 'chase',
        text: 'Stop the car',
        vehicle: 'car',
        disableAt: 0.2,
        escape: { distance: 400, seconds: 5, text: 'Gone.' },
        start: [
          { kind: 'spawn', actor: carActor({ driver: 'dez' }) },
          { kind: 'drive', vehicle: 'car', to: 'yard', speed: 14, style: 'flee' },
        ],
      },
      { kind: 'enter', id: 'take', text: 'Take the car', vehicle: 'car' },
    ]);
    g.start();
    g.run(6, () => g.vehicles.vehicles.length > 0);
    g.run(2);
    g.flip('roof');
    expect(
      g.run(10, () => g.runner.index === 1),
      'the chase is over',
    ).toBe(true);
    g.run(0.2);
    const driver = g.npcs.npcs[0].motor.position;
    expect(driver.y).toBeGreaterThan(-0.1);
    expect(driver.y).toBeLessThan(0.6);
    expect(g.runner.objective.text).toBe('Get the car back onto its wheels');
    const c = g.car().sim.body.translation();
    g.player.motor.teleport(c.x - 3, 0.05, c.z);
    g.run(0.3);
    g.tap('interact');
    expect(g.run(14, () => g.runner.state === 'passed')).toBe(true);
  });

  it('people get out of a burning wreck even if the player stays in it', () => {
    const g = onTheRoad();
    g.flip('roof');
    g.run(1.5);
    g.car().onFire = true;
    expect(
      g.run(2, () => g.dez().seat === null),
      'Dez gets out',
    ).toBe(true);
    g.run(6);
    const c = g.car().sim.body.translation();
    const d = g.dez().motor.position;
    expect(Math.hypot(d.x - c.x, d.z - c.z), 'and away from the fire').toBeGreaterThan(9);
    g.tap('interact');
    g.run(1.5);
    expect(g.driving.phase).toBe('foot');
  });
});
