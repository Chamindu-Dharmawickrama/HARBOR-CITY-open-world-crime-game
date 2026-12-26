import type { RigidBody } from '@dimforge/rapier3d-compat';
import * as THREE from 'three';
import { Crowd } from '../../ai/pedestrians/crowd';
import { WalkingLine } from '../../ai/pedestrians/walking-line';
import { SidewalkNav } from '../../ai/pedestrians/sidewalk-nav';
import type { NpcCharacter } from '../../characters/npc/npc-character';
import type { PlayerCharacter } from '../../characters/player/player-character';
import type { CharacterView } from '../../characters/rig/character-view';
import { PLAYER_APPEARANCE, randomAppearance } from '../../characters/rig/appearance';
import { PlayerTarget } from '../../combat/target-adapters';
import { CITY } from '../../content/city';
import { ARCHETYPES } from '../../content/population';
import { PASTIMES } from '../../content/pastimes';
import { REACTION_TABLE } from '../../content/reactions';
import { ALL_VEHICLES } from '../../content/vehicles';
import type { EventBus, GameEvents } from '../../core/events';
import { Rng } from '../../core/rng';
import { daylightAt } from '../../core/time-of-day';
import { GROUPS_SEABED, GROUPS_STATIC_WORLD } from '../../physics/collision-groups';
import { GROUND } from '../../physics/contacts';
import type { Rapier } from '../../physics/rapier';
import { RigidBodyRef } from '../../physics/rigid-body-sync';
import { RenderObject } from '../../rendering/render-sync';
import { RaycastVehicle } from '../../vehicles/sim/raycast-vehicle';
import type { WaterQuery } from '../../vehicles/sim/vehicle-sim';
import type { VehicleDef } from '../../vehicles/vehicle-def';
import { seatDriver } from '../../vehicles/seats';
import type { VehicleInstance } from '../../vehicles/vehicle-manager';
import {
  GroundSurface,
  type CityLayout,
  type GroundSurfaceName,
  type PropSpec,
  type PropType,
} from '../../world/gen/types';
import { SEA_FLOOR } from '../../world/gen/islands';
import { SurfaceIndex } from '../../world/mesh/surface-index';
import { buildPropLibrary } from '../../world/props/prop-library';
import { Breakaway } from '../../vehicles/damage/breakaway';
import type { ParkingSpot } from '../../world/gen/parking';
import { PropManager } from '../../world/props/prop-manager';
import type { Engine } from '../engine';
import { frightenVictims, setupCombatCore, type CombatCore } from '../scenes/combat-setup';
import { createPlayerBody, createWaterTest } from '../scenes/player-setup';
import { setupPopulation, type Population } from '../scenes/population-setup';
import { setupVehicles, type VehicleWorld } from '../scenes/vehicle-setup';
import { GameRoad } from '../road-conditions';
import { createHeadlessEngine, type HeadlessEngine, type HeadlessOptions } from './headless-engine';
import { CityGround, testCity, type TestCity } from './test-city';

/** What everything stands on. Heights are 0 at the origin. */
export type Ground =
  | { kind: 'flat' }
  /** Rises toward +Z by `percent` metres per 100 m (a triangle mesh, like the ground of the city). */
  | { kind: 'slope'; percent: number }
  /** Flat up to `edge` (Z), open water beyond it. */
  | { kind: 'quay'; edge: number }
  /** The generated city; solid within `radius` (160 m) of a point. `solids`, `props` and `crowd` are not used. */
  | { kind: 'city'; x: number; z: number; radius?: number };

/** A fixed box: wall, building, roof, kerb. */
export interface Solid {
  /** Centre. */
  at: readonly [number, number, number];
  half: readonly [number, number, number];
  /** Turn about the vertical axis (rad). */
  yaw?: number;
}

/** A straight sidewalk along Z with people of the crowd on it. */
export interface CrowdLine {
  x: number;
  z0: number;
  z1: number;
  people: number;
}

export interface Spot {
  x: number;
  z: number;
  y?: number;
  yaw?: number;
}

export interface RigOptions extends HeadlessOptions {
  ground?: Ground;
  /** What the ground is made of (the city knows that itself): asphalt. */
  surface?: GroundSurfaceName;
  /** How wet the roads are, 0 (dry) … 1 (soaked). */
  wetness?: number;
  solids?: readonly Solid[];
  props?: readonly { type: PropType; x: number; z: number; rotY?: number }[];
  /** Places at the kerb where the game parks its cars. */
  parking?: readonly ParkingSpot[];
  crowd?: CrowdLine;
  /** Traffic and pedestrians of the city around the camera (needs the ground `city`). */
  population?: boolean;
  player?: Spot;
}

/** One event of the bus, with the fixed step that raised it. */
export type RigEvent = {
  [K in keyof GameEvents]: { readonly step: number; readonly type: K; readonly data: GameEvents[K] };
}[keyof GameEvents];

const WATER_LEVEL = -1.2;
const library = { props: null as ReturnType<typeof buildPropLibrary> | null };

/** The model from the content data. */
export function vehicleModel(id: string): VehicleDef {
  const def = ALL_VEHICLES.find((v) => v.id === id);
  if (!def) throw new Error(`Unknown vehicle "${id}"`);
  return def;
}

/**
 * A small test yard in Node: ground, walls, street furniture, vehicles, people, a crowd and the player,
 * run by the game's own set-ups, systems and loop. Only the page is missing. Tests set something up,
 * let it happen with `run`, and read the outcome (`scenarios.ts` does that for the common cases).
 */
export class CollisionRig {
  readonly events: RigEvent[] = [];
  readonly vehicles: VehicleWorld;
  readonly combat: CombatCore;
  readonly props: PropManager;
  readonly crowd: Crowd | null;
  readonly population: Population | null;
  readonly player: PlayerCharacter | null;
  readonly playerView: CharacterView | null;
  /** The solid parts of the city (ground `city`): more can be added on the way. */
  readonly city: CityGround | null;
  private readonly headless: HeadlessEngine;
  private readonly rng: Rng;

  constructor(rapier: Rapier, options: RigOptions = {}) {
    const ground = options.ground ?? { kind: 'flat' };
    const site = ground.kind === 'city' ? testCity(options.seed) : null;
    this.headless = createHeadlessEngine(rapier, site ? { ...options, seed: site.seed } : options);
    const { engine } = this;
    this.rng = new Rng(`${engine.params.seed}:rig`);
    recordEvents(engine.bus, this.events, () => engine.clock.tick);
    const water = site ? cityWater(site) : buildGround(engine, ground, options.solids ?? []);

    // From here on the order of `setupCityScene`: props, vehicles, player, people and traffic, combat.
    const specs: readonly PropSpec[] =
      site?.model.layout.props ??
      (options.props ?? []).map((p, id) => ({
        id,
        type: p.type,
        variant: 0,
        x: p.x,
        y: heightAt(ground, p.z),
        z: p.z,
        rotY: p.rotY ?? 0,
      }));
    this.props = new PropManager(
      specs,
      (library.props ??= buildPropLibrary()),
      new THREE.MeshStandardMaterial({ name: 'props' }),
      engine.physics,
      engine.world,
      engine.gfx.scene,
    );
    this.city = site && new CityGround(site, engine.physics, this.props);
    if (ground.kind === 'city') this.city?.around(ground.x, ground.z, ground.radius ?? 160);
    else this.props.addColliders(specs.map((p) => p.id));
    engine.scheduler.addFixed(this.props.createSystem());
    const map = site && new SurfaceIndex(site.model.layout, site.model.graph);
    const plain = GroundSurface[options.surface ?? 'asphalt'];
    const road = new GameRoad(
      (x, y, z) => map?.underfoot(x, y, z, site!.model.terrain) ?? plain,
      { wetness: options.wetness ?? 0 },
      engine.physics.contacts,
    );
    this.vehicles = setupVehicles(
      engine,
      water,
      options.parking ?? [],
      () => engine.gfx.camera.position,
      road,
    );
    engine.scheduler.addFixed(new Breakaway(this.vehicles.manager, this.props).createFixedSystem());
    const body = options.player ? this.createPlayer(engine, water, options.player) : null;
    this.player = body?.player ?? null;
    this.playerView = body?.presentation.view ?? null;
    this.crowd = options.crowd ? this.createCrowd(engine, options.crowd, ground, specs) : null;
    this.population =
      site && options.population
        ? setupPopulation(engine, site.model, this.vehicles, this.props, null)
        : null;
    this.combat = setupCombatCore(engine, this.vehicles, water);
    const crowd = this.crowd ?? this.population?.crowd;
    if (crowd) frightenVictims(engine.bus, this.combat.world, crowd);
    if (body) {
      const { player, presentation, entity } = body;
      this.combat.addPlayer(new PlayerTarget(player, presentation, entity, PLAYER_APPEARANCE.body, () => -1));
    }
    // Rays and shape tests see new colliders after one step.
    engine.physics.world.step();
  }

  get engine(): Engine {
    return this.headless.engine;
  }

  /** Fixed steps taken so far. */
  get step(): number {
    return this.engine.clock.tick;
  }

  /** Runs the game for `seconds` of simulated time; `each` is called after every fixed step. */
  run(seconds: number, each?: () => void): void {
    const hooks = this.headless.afterStep;
    if (each) hooks.push(each);
    try {
      this.headless.run(seconds);
    } finally {
      if (each) hooks.splice(hooks.indexOf(each), 1);
    }
  }

  /** Runs until `done` holds, at most `seconds`. Returns whether it did. */
  runUntil(seconds: number, done: () => boolean): boolean {
    const end = this.step + Math.round(seconds * 60);
    while (this.step < end) {
      if (done()) return true;
      this.headless.run(1 / 60);
    }
    return done();
  }

  /** All events of one kind so far, oldest first. */
  eventsOf<K extends keyof GameEvents>(type: K): { step: number; data: GameEvents[K] }[] {
    return this.events.filter((e) => e.type === type) as unknown as { step: number; data: GameEvents[K] }[];
  }

  /** A vehicle at rest, empty and with its handbrake on. */
  park(model: string, at: Spot): VehicleInstance {
    const v = this.vehicles.manager.spawn(vehicleModel(model), at.x, (at.y ?? 0) + 0.02, at.z, at.yaw ?? 0);
    v.spawnGrace = 0;
    return v;
  }

  /**
   * A vehicle under way at `speed` m/s along its heading, wheels turning with the road. Nobody steers
   * or brakes; an AI driver is entered so that the manager leaves the controls alone.
   */
  roll(model: string, at: Spot, speed: number): VehicleInstance {
    const yaw = at.yaw ?? 0;
    const v = this.vehicles.manager.spawn(vehicleModel(model), at.x, (at.y ?? 0) + 0.02, at.z, yaw, {
      engineOn: true,
    });
    v.spawnGrace = 0;
    v.aiDriven = true;
    v.driver = 'npc';
    v.sim.body.setLinvel({ x: Math.sin(yaw) * speed, y: 0, z: Math.cos(yaw) * speed }, true);
    if (v.sim instanceof RaycastVehicle)
      for (const wheel of v.sim.wheels) wheel.omega = speed / v.def.wheelRadius;
    const c = v.sim.controls;
    c.throttle = 0;
    c.brake = 0;
    c.steer = 0;
    c.handbrake = false;
    c.allowReverse = false;
    return v;
  }

  /**
   * Someone who moves on their own feet, as officers, fighters, story characters and drivers who got
   * out do. They stand still.
   */
  person(at: Spot): NpcCharacter {
    const { npcs } = this.vehicles;
    const npc = npcs.spawn(randomAppearance(this.rng), at.x, at.y ?? 0, at.z);
    npc.placeAt(at.x, at.y ?? 0, at.z, at.yaw ?? 0, npcs.transformStore);
    npc.pinned = true;
    npc.handTo('script');
    return npc;
  }

  /** Someone of the crowd who stands still and looks along `yaw` (needs `crowd` or `population`). */
  pedestrian(at: Spot): NpcCharacter {
    const crowd = this.crowd ?? this.population?.crowd;
    if (!crowd) throw new Error('This rig has no crowd');
    const npc = this.person(at);
    if (!crowd.adopt(npc, 'commuter')) throw new Error('No sidewalk near this spot');
    const ped = crowd.pedestrianOf(npc);
    if (ped) {
      ped.path.length = 0;
      ped.state = 'dwell';
      ped.timer = Infinity;
    }
    return npc;
  }

  /** Somebody at the wheel of `v`, unhurt. */
  driver(v: VehicleInstance): NpcCharacter {
    const { x, y, z } = v.sim.body.translation();
    const npc = this.vehicles.npcs.spawn(randomAppearance(this.rng), x, y + 1, z);
    seatDriver(v, npc);
    return npc;
  }

  /** Street furniture that was knocked loose. */
  looseProps(): RigidBody[] {
    const { world } = this.engine;
    return world
      .query([RigidBodyRef, RenderObject])
      .entities.map((e) => world.get(e, RigidBodyRef) as RigidBody);
  }

  dispose(): void {
    this.engine.physics.dispose();
  }

  private createPlayer(engine: Engine, water: WaterQuery, at: Spot): ReturnType<typeof createPlayerBody> {
    const spawn = { x: at.x, y: at.y ?? 0, z: at.z, yaw: at.yaw ?? 0 };
    const body = createPlayerBody(engine, water, { yaw: spawn.yaw + Math.PI, pitch: 0 }, spawn, () => spawn);
    body.player.placeAt(spawn.x, spawn.z, spawn.y + 1, spawn.yaw);
    return body;
  }

  private createCrowd(engine: Engine, line: CrowdLine, ground: Ground, props: readonly PropSpec[]): Crowd {
    const { npcs, manager } = this.vehicles;
    const nav = new SidewalkNav(straightSidewalk(line, ground), () => 'meridian');
    const middle = (line.z0 + line.z1) / 2;
    const crowd = new Crowd(
      {
        nav,
        walkingLine: new WalkingLine(props, nav, {
          widthAt: () => 4,
          gone: (id) => this.props.isKnocked(id),
        }),
        npcs,
        vehicles: manager,
        doors: [],
        pastimes: PASTIMES,
        places: [],
        gone: (id) => this.props.isKnocked(id),
        nearby: this.vehicles.nearby,
        stimuli: this.vehicles.stimuli,
        light: () => daylightAt(engine.timeOfDay.hours),
        reactions: REACTION_TABLE,
        physics: engine.physics,
        bus: engine.bus,
        seed: engine.params.seed,
        archetypes: ARCHETYPES,
        pickArchetype: () => 'commuter',
        appearance: randomAppearance,
        walkSignal: () => null,
        view: () => ({ x: line.x, y: 4, z: middle, fx: 0, fz: -1, cosHalfFov: 0.5 }),
        // Whoever a test puts there stays.
        target: () => Math.max(line.people, this.crowd?.count ?? 0),
        player: () => null,
      },
      { maxPeds: Math.max(48, line.people), spawnMin: 0, spawnMax: 400, despawn: 500 },
    );
    engine.scheduler.addFixed(crowd.createSensesSystem());
    engine.scheduler.addFixed(crowd.createSystem());
    return crowd;
  }
}

function recordEvents(bus: EventBus<GameEvents>, into: RigEvent[], step: () => number): void {
  const emit = bus.emit.bind(bus);
  bus.emit = (type, payload) => {
    into.push({ step: step(), type, data: { ...payload } } as RigEvent);
    emit(type, payload);
  };
}

function cityWater({ model }: TestCity): WaterQuery {
  return { waterLevel: CITY.waterLevel, isWater: createWaterTest(model.terrain, model.layout) };
}

/** Height of the ground at `z` (not for the city: its ground is found with a ray). */
export function heightAt(ground: Ground, z: number): number {
  return ground.kind === 'slope' ? (z * ground.percent) / 100 : 0;
}

/** Lines of the ground mesh along one axis: 10 m apart where things happen, wide outside. */
const GROUND_SIZE = 900;
const GROUND_LINES = [
  -GROUND_SIZE,
  -400,
  ...Array.from({ length: 41 }, (_, i) => (i - 20) * 10),
  400,
  GROUND_SIZE,
];

/**
 * Ground as in the city: a triangle mesh. One large box would be simpler, but people sink into it:
 * the character controller works with single precision, which is too coarse for a box of this size.
 */
function buildGround(engine: Engine, ground: Ground, solids: readonly Solid[]): WaterQuery {
  const { physics } = engine;
  const { rapier, world } = physics;
  const rows =
    ground.kind === 'quay' ? [...GROUND_LINES.filter((z) => z < ground.edge), ground.edge] : GROUND_LINES;
  const n = GROUND_LINES.length;
  const vertices: number[] = [];
  for (const z of rows) for (const x of GROUND_LINES) vertices.push(x, heightAt(ground, z), z);
  const indices: number[] = [];
  for (let r = 0; r + 1 < rows.length; r++)
    for (let c = 0; c + 1 < n; c++) {
      const a = r * n + c;
      indices.push(a, a + n, a + 1, a + 1, a + n, a + n + 1);
    }
  const mesh = world.createCollider(
    rapier.ColliderDesc.trimesh(new Float32Array(vertices), new Uint32Array(indices))
      .setCollisionGroups(GROUPS_STATIC_WORLD)
      .setFriction(0.9),
  );
  physics.contacts.register(GROUND, mesh);
  if (ground.kind === 'quay') {
    // The quay wall, and the bed of the harbour.
    physics.createFixedBox({ halfExtents: [100, 6, 0.5], position: [0, -6, ground.edge - 0.5] });
    physics.createFixedBox({
      halfExtents: [GROUND_SIZE, 1, GROUND_SIZE],
      position: [0, SEA_FLOOR - 1, 0],
      groups: GROUPS_SEABED,
    });
  }
  for (const s of solids) {
    const half = (s.yaw ?? 0) / 2;
    physics.createFixedBox({
      halfExtents: s.half,
      position: s.at,
      rotation: [0, Math.sin(half), 0, Math.cos(half)],
    });
  }
  return ground.kind === 'quay'
    ? { waterLevel: WATER_LEVEL, isWater: (_x, z) => z > ground.edge }
    : { waterLevel: SEA_FLOOR * 2, isWater: () => false };
}

/** The part of a city layout the crowd reads, for one straight sidewalk. */
function straightSidewalk({ x, z0, z1 }: CrowdLine, ground: Ground): CityLayout {
  const spacing = 12;
  const count = Math.floor((z1 - z0) / spacing) + 1;
  const sidewalks: CityLayout['sidewalks'] = Array.from({ length: count }, (_, id) => ({
    id,
    x,
    y: heightAt(ground, z0 + id * spacing),
    z: z0 + id * spacing,
    links: [id + 1, id - 1].filter((n) => n >= 0 && n < count),
    crossingJunction: -1,
    corners: [],
  }));
  return { sidewalks, crosswalks: [], buildings: [], blocks: [], lots: [] } as unknown as CityLayout;
}
