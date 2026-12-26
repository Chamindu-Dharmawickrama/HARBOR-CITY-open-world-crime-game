import * as THREE from 'three';
import type { Enemy } from '../ai/combat/enemy';
import type { EnemyDef } from '../ai/combat/enemy-def';
import type { EnemyManager, Squad } from '../ai/combat/enemy-manager';
import type { LaneNetwork } from '../ai/traffic/lane-network';
import type { TrafficView } from '../ai/traffic/traffic-manager';
import type { NpcCharacter } from '../characters/npc/npc-character';
import type { NpcManager } from '../characters/npc/npc-manager';
import type { CharacterAppearance } from '../characters/rig/appearance';
import type { CombatWorld } from '../combat/combat-world';
import { emptyShotRequest, type ShotRequest } from '../combat/gunfire';
import type { CombatTarget } from '../combat/targets';
import type { WeaponDef } from '../combat/weapons/weapon-def';
import type { EventBus, GameEvents } from '../core/events';
import { DEG2RAD } from '../core/math';
import { Rng } from '../core/rng';
import type { FixedContext, FixedSystem, RenderSystem } from '../ecs/scheduler';
import { Group, interactionGroups } from '../physics/collision-groups';
import { createRayHit, type PhysicsWorld } from '../physics/physics-world';
import { createExitSpot, type ExitSpots } from '../vehicles/recovery/exit-spots';
import { isJammed, type VehicleRecovery } from '../vehicles/recovery/vehicle-recovery';
import { RaycastVehicle } from '../vehicles/sim/raycast-vehicle';
import type { VehicleDef } from '../vehicles/vehicle-def';
import { seatDriver } from '../vehicles/seats';
import type { VehicleInstance, VehicleManager } from '../vehicles/vehicle-manager';
import { ArrestMeter, emptyArrestInput } from './arrest';
import type { CrimeDef } from './crime-def';
import { NO_RESPONSE, officersShoot, responseFor, type PoliceResponse } from './dispatch';
import { HELI, HeliFlight, HeliView, type HeliMaterials, type Skyline } from './helicopter';
import { emptyLocation, type LaneRouter } from './lane-router';
import { emptyOrders, patienceWith, PursuitDriver, type PursuitOrders, type Sensed } from './pursuit-driver';
import { carsAcross, emptyPlan, planRoadblock, type BlockPlace, type RoadblockPlan } from './roadblocks';
import type { SpikeStrip, SpikeStrips } from './spike-strips';
import type { WantedState } from './wanted';

/** What the police know about the player each tick (filled by the composition root). */
export interface PolicePlayer {
  alive: boolean;
  /** Feet position (the vehicle's while driving). */
  x: number;
  y: number;
  z: number;
  vx: number;
  vz: number;
  speed: number;
  onFoot: boolean;
  down: boolean;
  crouched: boolean;
  /** Holding a firearm. */
  armed: boolean;
  cuffed: boolean;
  vehicle: VehicleInstance | null;
  target: CombatTarget;
}

export type CarKind = 'cruiser' | 'swat' | 'armored';

export interface UnitSpec {
  readonly vehicle: string;
  readonly crew: readonly string[];
}

export interface PoliceUnits {
  readonly cruiser: UnitSpec;
  readonly swat: UnitSpec;
  readonly armored: UnitSpec;
  readonly foot: readonly string[];
  readonly roadblock: readonly string[];
}

export interface PoliceCaps {
  /** Pursuit vehicles at once (cruisers + SWAT + armoured). */
  cars: number;
  /** Officers on foot at once. */
  officers: number;
  helicopters: number;
  /** Response counts are multiplied by this (Low < 1). */
  scale: number;
}

export interface PoliceDeps {
  vehicles: VehicleManager;
  npcs: NpcManager;
  officers: EnemyManager;
  combat: CombatWorld;
  physics: PhysicsWorld;
  /** Safe places to get out of a car, however it lies. */
  exits: ExitSpots;
  /** Gets jammed cars out. */
  recovery: VehicleRecovery;
  bus: EventBus<GameEvents>;
  net: LaneNetwork;
  router: LaneRouter;
  wanted: WantedState;
  scene: THREE.Scene;
  seed: number;
  table: readonly PoliceResponse[];
  units: PoliceUnits;
  officerDef: (id: string) => EnemyDef | undefined;
  vehicleDef: (id: string) => VehicleDef | undefined;
  /** Look of a seated officer (driver of a unit). */
  appearance: (def: EnemyDef, rng: Rng) => CharacterAppearance;
  sniper: WeaponDef | null;
  evading: CrimeDef;
  skyline: Skyline;
  /** Sidewalk points (officers on foot appear on one). */
  sidewalks: readonly { x: number; y: number; z: number }[];
  player: () => PolicePlayer;
  view: () => TrafficView;
  /** 0 (night) .. 1 (day). */
  light: () => number;
  strips: SpikeStrips;
  heliMaterials: HeliMaterials;
  caps: PoliceCaps;
  /** Radius around the camera with ground colliders (m): pursuit cars stay inside it. */
  ring: number;
  /** The player was cuffed. */
  onArrest: () => void;
  /** Patrol cars of ordinary traffic that can join the pursuit. */
  patrolCars: () => readonly VehicleInstance[];
  /** Takes a traffic patrol car out of traffic (it keeps its driver); false if not possible. */
  takeOver: (v: VehicleInstance) => boolean;
  /** An NPC seated in a unit is an officer (combat side). */
  markOfficer: (npc: NpcCharacter) => void;
}

/** Officers climb out of an overturned car after it has lain still this long (s). */
const CREW_CLIMBS_OUT = 0.8;
/** With nobody awake at the wheel a car rolls out like this (brake); the others wait for the driver this long (s). */
const ROLLS_OUT = 0.25;
const CREW_WAITS = 6;
/** They drive on with this many flat tyres, and leave a jammed car this close to the player (m). */
const CREW_FLATS = 1;
const CREW_WALKS = 90;

type CarState = 'respond' | 'deployed' | 'roadblock';

interface CarUnit {
  kind: CarKind;
  vehicle: VehicleInstance;
  sim: RaycastVehicle;
  driver: PursuitDriver;
  orders: PursuitOrders;
  crew: readonly string[];
  state: CarState;
  seated: NpcCharacter | null;
  sees: boolean;
  losTimer: number;
  readonly search: { x: number; z: number };
  searchTimer: number;
  still: number;
  age: number;
}

interface Heli {
  flight: HeliFlight;
  view: HeliView;
  sees: boolean;
  losTimer: number;
  sniperTimer: number;
  leaving: boolean;
}

interface Roadblock {
  plan: RoadblockPlan;
  cars: VehicleInstance[];
  strip: SpikeStrip | null;
  officers: Enemy[];
  age: number;
}

const GROUND = interactionGroups(0xffff, Group.WORLD);
/** What a new car must not appear inside (not WORLD: that is the ground too; the lane keeps it off buildings). */
const BLOCKERS = interactionGroups(0xffff, Group.VEHICLE | Group.CHARACTER | Group.PROP);
const AHEAD = interactionGroups(0xffff, Group.WORLD | Group.PROP | Group.VEHICLE | Group.CHARACTER);
const WALK_CELL = 24;

function walkKey(x: number, z: number): number {
  return (Math.floor(x / WALK_CELL) + 4096) * 8192 + (Math.floor(z / WALK_CELL) + 4096);
}

/** Distances (m, added to the wanted one) tried for a roadblock site, and what must not be there. */
const ROADBLOCK_TRIES = [0, 12, -12, 24, -24, 36] as const;
const ROADBLOCK_CLEAR = interactionGroups(0xffff, Group.VEHICLE | Group.CHARACTER);

/** Obstacle rays across the bumper (fractions of the half width). */
const SIDES = [0, -0.85, 0.85] as const;

/**
 * HCPD: turns the heat level into units around the player (officers on foot, cruisers, SWAT vans,
 * armoured trucks, roadblocks with spike strips, helicopters), tells the wanted state whether any
 * unit can see the player, gives every car its orders (chase, PIT, box, ram, search the area,
 * stop and deploy its crew), sets the rules of engagement, runs the arrest meter, and clears the
 * units away again once the heat is gone.
 */
export class PoliceManager {
  readonly cars: CarUnit[] = [];
  readonly helis: Heli[] = [];
  readonly roadblocks: Roadblock[] = [];
  readonly arrest = new ArrestMeter();
  readonly totals = {
    cars: 0,
    officers: 0,
    helicopters: 0,
    roadblocks: 0,
    deployments: 0,
    takeOvers: 0,
    sniperShots: 0,
    bursts: 0,
  };
  /** Current response (after scaling). */
  response: PoliceResponse = NO_RESPONSE;
  enabled = true;
  /** New units are sent (off: the ones out there carry on; test fixture). */
  dispatching = true;
  /** Officers may shoot right now (rules of engagement of this tick). */
  lethal = false;
  /** Seconds left in which the player counts as having attacked officers (they shoot). */
  provoked = 0;
  /** Spotlight following the nearest helicopter's beam (always in the scene: no shader recompiles). */
  readonly spotlight: THREE.SpotLight;
  private readonly rng: Rng;
  private squad: Squad | null = null;
  private carTimer = 0;
  private footTimer = 0;
  private heliTimer = 0;
  private blockTimer = 0;
  private radioTimer = 0;
  private evadeTimer = 0;
  private readonly hit = createRayHit();
  private readonly exit = createExitSpot();
  private readonly loc = emptyLocation();
  private readonly plan = emptyPlan();
  private readonly arrestIn = emptyArrestInput();
  private readonly shot: ShotRequest | null;
  private readonly tmp = new THREE.Vector3();
  private readonly playerHeading = { x: 0, z: 1 };
  private readonly burst: number[] = [];
  private readonly spawnCentre = { x: 0, z: 0 };
  /** Sidewalk node indices per 24 m cell. */
  private readonly walkGrid = new Map<number, number[]>();
  /** Responses per level, scaled once (no allocation per tick). */
  private readonly responses: PoliceResponse[];

  constructor(private readonly deps: PoliceDeps) {
    this.rng = new Rng(`${deps.seed}:police`);
    this.responses = deps.table.map((_, level) => responseFor(deps.table, level, deps.caps.scale));
    deps.sidewalks.forEach((n, i) => {
      const k = walkKey(n.x, n.z);
      const cell = this.walkGrid.get(k);
      if (cell) cell.push(i);
      else this.walkGrid.set(k, [i]);
    });
    this.shot = deps.sniper ? emptyShotRequest(deps.sniper) : null;
    this.spotlight = new THREE.SpotLight(0xfff1d8, 0, 220, HELI.beamAngle * 1.25, 0.45, 1.2);
    this.spotlight.castShadow = false;
    deps.scene.add(this.spotlight, this.spotlight.target);
    deps.vehicles.listeners.removed.push((v) => {
      const i = this.cars.findIndex((c) => c.vehicle === v);
      if (i >= 0) this.forgetCar(this.cars[i]);
      for (const b of this.roadblocks) {
        const k = b.cars.indexOf(v);
        if (k >= 0) b.cars.splice(k, 1);
      }
    });
  }

  /** Officers on foot (alive or not) of the police manager. */
  get officers(): readonly Enemy[] {
    return this.deps.officers.enemies;
  }

  createFixedSystem(): FixedSystem {
    return { name: 'police', phase: 'ai', fixedUpdate: (ctx) => this.fixedUpdate(ctx) };
  }

  /** Render: helicopter views and the spotlight. */
  createRenderSystem(): RenderSystem {
    return {
      name: 'policeViews',
      phase: 'animation',
      renderUpdate: (ctx) => {
        const cam = this.deps.view();
        let nearest: Heli | null = null;
        let best = Infinity;
        for (const h of this.helis) {
          h.view.update(h.flight, ctx.alpha, ctx.frameSeconds);
          const d = (h.flight.pos.x - cam.x) ** 2 + (h.flight.pos.z - cam.z) ** 2;
          if (d < best) {
            best = d;
            nearest = h;
          }
        }
        const light = this.deps.light();
        const s = this.spotlight;
        if (nearest) {
          const { root, spot } = nearest.view;
          s.position.set(root.position.x, root.position.y + 0.4, root.position.z);
          s.target.position.copy(spot);
          s.target.updateMatrixWorld();
          s.intensity = (1 - light) * 9000 + 400;
          s.distance = 260;
        } else s.intensity = 0;
        const beam = this.deps.heliMaterials.beam as THREE.MeshBasicMaterial;
        beam.opacity = 0.035 + 0.12 * (1 - light);
      },
    };
  }

  /** The player hurt an officer: they shoot back for a while, whatever the level. */
  provoke(seconds = 25): void {
    this.provoked = Math.max(this.provoked, seconds);
  }

  /** Removes every unit (debug, respawn far away). */
  clear(): void {
    for (const c of [...this.cars]) this.removeCar(c);
    for (const h of [...this.helis]) this.removeHeli(h);
    for (const b of [...this.roadblocks]) this.removeRoadblock(b, true);
    for (const e of [...this.deps.officers.enemies]) this.deps.npcs.remove(e.npc, 'cleared');
    this.arrest.reset();
    this.squad = null;
  }

  private fixedUpdate(ctx: FixedContext): void {
    if (!this.enabled) return;
    const dt = ctx.dt;
    const deps = this.deps;
    const wanted = deps.wanted;
    const player = deps.player();
    const level = wanted.level;
    this.response = level > 0 ? (this.responses[level] ?? NO_RESPONSE) : NO_RESPONSE;
    this.provoked = Math.max(0, this.provoked - dt);
    const view = deps.view();
    this.updateHeading(player);

    // ---- who sees the player ------------------------------------------------------------------
    let seen = false;
    if (level > 0 && player.alive && !player.cuffed) {
      for (const c of this.cars) {
        if (this.carLooks(c, player, dt)) seen = true;
      }
      for (const e of deps.officers.enemies) if (e.fighting && e.awareness.visible) seen = true;
      for (const h of this.helis) if (this.heliLooks(h, player, dt)) seen = true;
      if (seen) wanted.sighting(player.x, player.z);
    }
    const hiding = this.hiding(player);
    wanted.step(dt, { x: player.x, z: player.z, hiding });

    // ---- rules of engagement, radio -----------------------------------------------------------------
    const lethal = officersShoot(this.response.engagement, player.armed, this.provoked > 0, !player.onFoot);
    this.lethal = lethal;
    this.radioTimer -= dt;
    const radio = wanted.seen && this.radioTimer <= 0;
    if (radio) this.radioTimer = 1;
    for (const e of deps.officers.enemies) {
      if (!e.fighting) continue;
      e.setLethal(lethal);
      if (level === 0) {
        if (e.state !== 'idle') e.calmDown();
        continue;
      }
      if (radio && !e.awareness.visible) {
        const q = e.npc.motor.position;
        if ((q.x - player.x) ** 2 + (q.z - player.z) ** 2 < 170 * 170) e.told(player.x, player.y, player.z);
      }
    }

    // ---- escalation: running from the police -------------------------------------------------------
    if (level > 0 && level <= 2 && wanted.seen && !player.onFoot && player.speed > 12) {
      this.evadeTimer += dt;
      if (this.evadeTimer > 24) {
        this.evadeTimer = 0;
        wanted.commit(deps.evading, player.x, player.z, true);
      }
    } else this.evadeTimer = Math.max(0, this.evadeTimer - dt * 0.5);

    // ---- units -------------------------------------------------------------------------------------
    this.stepCars(dt, player, view);
    this.stepHelis(dt, player);
    this.stepRoadblocks(dt, player, view);
    if (level > 0 && player.alive && !player.cuffed && this.dispatching) {
      // Units are sent where the police think the player is.
      const at = this.spawnCentre;
      if (wanted.seen) {
        at.x = player.x;
        at.z = player.z;
      } else {
        at.x = wanted.lastKnown.x;
        at.z = wanted.lastKnown.z;
      }
      this.spawnCars(dt, player, view, at);
      this.spawnFoot(dt, player, at);
      this.spawnHelis(dt, at);
      if (wanted.seen) this.spawnRoadblock(dt, player);
    }
    this.cleanupOfficers(player);

    // ---- spikes ------------------------------------------------------------------------------------
    deps.strips.step(dt);
    if (deps.strips.strips.length > 0) {
      for (const v of deps.vehicles.vehicles) {
        if (!(v.sim instanceof RaycastVehicle) || v.sim.kinematic || v.def.kind === 'boat') continue;
        if (deps.strips.check(v.sim, this.burst) === 0) continue;
        for (const wheel of this.burst) {
          this.totals.bursts++;
          deps.bus.emit('vehicle:tyreBurst', { vehicle: v.id, wheel, byPlayer: v.driver === 'player' });
        }
      }
    }
    const change = wanted.takeChange();
    if (change) deps.bus.emit('wanted:changed', change);

    // ---- CUFFED --------------------------------------------------------------------------------------
    if (level > 0 && player.alive && !player.cuffed) {
      if (this.arrest.step(dt, this.arrestInput(player))) deps.onArrest();
    } else this.arrest.reset();
  }

  // ---- sight --------------------------------------------------------------------------------------

  private carLooks(c: CarUnit, p: PolicePlayer, dt: number): boolean {
    if (!c.seated?.awake || c.state !== 'respond') {
      c.sees = false;
      return false;
    }
    c.losTimer -= dt;
    if (c.losTimer > 0) return c.sees;
    c.losTimer = 0.25 + this.rng.next() * 0.05;
    const t = c.sim.body.translation();
    const range = 38 + 30 * this.deps.light();
    const d2 = (t.x - p.x) ** 2 + (t.z - p.z) ** 2;
    c.sees = d2 < range * range && this.clearTo(t.x, t.y + c.vehicle.def.height + 0.2, t.z, p);
    return c.sees;
  }

  private heliLooks(h: Heli, p: PolicePlayer, dt: number): boolean {
    if (h.leaving) {
      h.sees = false;
      return false;
    }
    h.losTimer -= dt;
    if (h.losTimer > 0) return h.sees;
    h.losTimer = 0.2;
    const f = h.flight;
    const d = Math.hypot(f.pos.x - p.x, f.pos.y - p.y, f.pos.z - p.z);
    const light = this.deps.light();
    const lit = f.inBeam(p.x, p.y + 1, p.z);
    const range = lit ? HELI.sightRange : HELI.nightSight + (HELI.sightRange - HELI.nightSight) * light;
    h.sees = d < range && this.clearTo(f.pos.x, f.pos.y - 1.2, f.pos.z, p);
    return h.sees;
  }

  /** Line of sight from an eye to the player's chest (their own vehicle does not block it). */
  private clearTo(x: number, y: number, z: number, p: PolicePlayer): boolean {
    const chest = p.onFoot ? (p.crouched ? 0.8 : 1.3) : 1.1;
    const exclude = p.vehicle ? p.vehicle.sim.body : (p.target.body ?? undefined);
    return this.deps.combat.hitscan.clear(x, y, z, p.x, p.y + chest, p.z, exclude);
  }

  /** Lying low: crouched and still on foot, or in a vehicle with the engine off. */
  private hiding(p: PolicePlayer): boolean {
    if (!p.alive) return false;
    if (p.onFoot) return p.crouched && p.speed < 0.6;
    const v = p.vehicle;
    return v !== null && !v.sim.engineOn && v.sim.speed < 0.5;
  }

  private updateHeading(p: PolicePlayer): void {
    const v = p.vehicle;
    if (v) {
      const q = v.sim.body.rotation();
      this.playerHeading.x = 2 * (q.x * q.z + q.w * q.y);
      this.playerHeading.z = 1 - 2 * (q.x * q.x + q.y * q.y);
    } else if (p.speed > 0.5) {
      this.playerHeading.x = p.vx / p.speed;
      this.playerHeading.z = p.vz / p.speed;
    }
    const len = Math.hypot(this.playerHeading.x, this.playerHeading.z) || 1;
    this.playerHeading.x /= len;
    this.playerHeading.z /= len;
  }

  // ---- cars ------------------------------------------------------------------------------------------

  private activeCars(kind: CarKind): number {
    let n = 0;
    for (const c of this.cars) if (c.kind === kind && c.state === 'respond') n++;
    return n;
  }

  private stepCars(dt: number, p: PolicePlayer, view: TrafficView): void {
    const wanted = this.deps.wanted;
    const level = wanted.level;
    const r = this.response;
    let chaser = 0;
    for (let i = this.cars.length - 1; i >= 0; i--) {
      const c = this.cars[i];
      const v = c.vehicle;
      c.age += dt;
      // Taken by the player: no longer a unit (its officer gets out and fights).
      if (v.driver === 'player' || v.wrecked) {
        this.releaseCar(c);
        continue;
      }
      const t = c.sim.body.translation();
      const d = Math.hypot(t.x - p.x, t.z - p.z);
      const out = !this.inView(view, t.x, t.z);
      // Too far (outside the collider ring), or the job is done and nobody watches.
      if (
        d > this.deps.ring - 15 ||
        (level === 0 && out && d > 30) ||
        (c.state === 'deployed' && out && d > 140)
      ) {
        this.removeCar(c);
        continue;
      }
      if (c.state !== 'respond' || v.righting) continue;
      v.siren = level > 0;
      const o = c.orders;
      if (v.attitude !== 'wheels') {
        // Rolled over in the chase: the crew climbs out and goes on on foot, or it is replaced unseen.
        if (v.overturned > CREW_CLIMBS_OUT && ((level > 0 && this.deploy(c, p)) || out)) {
          if (c.state === 'respond') this.removeCar(c);
        }
        continue;
      }
      if (c.seated?.awake === false) {
        // Dazed, unconscious or dead at the wheel: it rolls to a stop. If that lasts, the others go on on foot.
        const controls = c.sim.controls;
        controls.throttle = controls.steer = 0;
        controls.brake = ROLLS_OUT;
        const lasts = !c.seated.alive || c.seated.dazed > CREW_WAITS;
        if (lasts && c.sim.speed < 1 && level > 0) this.deploy(c, p);
        continue;
      }
      if (!c.sim.complete || c.sim.flats > CREW_FLATS) {
        // Lost a wheel, or drove over spikes: on foot from here, once it stands.
        o.kind = 'stop';
        c.driver.drive(dt, o);
        if (c.sim.speed < 1 && ((level > 0 && this.deploy(c, p)) || out) && c.state === 'respond')
          this.removeCar(c);
        continue;
      }
      if (level === 0) {
        o.kind = 'stop';
        c.driver.drive(dt, o);
        continue;
      }
      // Jammed, and backing out has not helped: back on the road unseen, or on foot from here.
      if (isJammed(v)) {
        if (this.deps.recovery.helpOut(v)) c.driver.reset();
        else if (d < CREW_WALKS && c.sim.speed < 1 && !out) this.deploy(c, p);
        if (v.righting || c.state !== 'respond') continue;
      }
      // Orders.
      o.maxSpeed = c.kind === 'cruiser' ? 46 : c.kind === 'swat' ? 30 : 27;
      if (wanted.seen) {
        o.kind = 'chase';
        o.x = p.x;
        o.z = p.z;
        o.vx = p.vx;
        o.vz = p.vz;
        o.fx = this.playerHeading.x;
        o.fz = this.playerHeading.z;
        o.inVehicle = !p.onFoot;
        o.length = p.vehicle ? p.vehicle.def.length : 0;
        o.width = p.vehicle ? p.vehicle.def.width : 0;
        o.visible = c.sees || d < 25;
        o.pit = r.pursuit && c.kind === 'cruiser';
        o.boxRole = r.pursuit && c.kind === 'cruiser' ? ((chaser % 3) as 0 | 1 | 2) : 0;
        o.ram = c.kind === 'armored' || (c.kind === 'swat' && level >= 4);
        o.stopDistance = p.onFoot ? 9 : 6.5;
        if (c.kind === 'cruiser') chaser++;
      } else {
        // Search the area around the last known position.
        c.searchTimer -= dt;
        const reached = Math.hypot(t.x - c.search.x, t.z - c.search.z) < 18;
        if (c.searchTimer <= 0 || reached) this.pickSearchPoint(c);
        o.kind = 'goto';
        o.x = c.search.x;
        o.z = c.search.z;
        o.visible = false;
        o.maxSpeed = 17;
      }
      c.driver.drive(dt, o);
      // Close to a player on foot or stopped: stop and get out.
      const playerStill = p.onFoot || (p.vehicle !== null && p.vehicle.sim.speed < 3);
      if (wanted.seen && playerStill && d < 20 && Math.abs(c.sim.telemetry.forwardSpeed) < 1.5) {
        if (this.deploy(c, p)) continue;
      }
      // Stuck far from anything for a long time and unseen: replace it.
      c.still = c.sim.speed < 0.5 ? c.still + dt : 0;
      if (c.still > 25 && out) this.removeCar(c);
    }
  }

  private pickSearchPoint(c: CarUnit): void {
    const w = this.deps.wanted;
    const r = w.searchRadius * Math.sqrt(this.rng.next());
    const a = this.rng.range(0, Math.PI * 2);
    c.search.x = w.lastKnown.x + Math.cos(a) * r;
    c.search.z = w.lastKnown.z + Math.sin(a) * r;
    c.searchTimer = this.rng.range(14, 22);
    c.driver.reset();
  }

  /**
   * The crew gets out next to the car; the car stays as cover with its lights on. A driver who cannot move stays
   * in it.
   */
  private deploy(c: CarUnit, p: PolicePlayer): boolean {
    const room = this.deps.caps.officers - this.liveOfficers();
    if (room <= 0) return false;
    const v = c.vehicle;
    c.state = 'deployed';
    v.aiDriven = false;
    v.siren = true;
    const driverless = c.seated?.awake === false;
    if (!driverless) {
      v.driver = 'none';
      if (c.seated) this.deps.npcs.remove(c.seated, 'crew');
      c.seated = null;
      v.occupant = null;
    }
    const t = c.sim.body.translation();
    const q = c.sim.body.rotation();
    const fx = 2 * (q.x * q.z + q.w * q.y);
    const fz = 1 - 2 * (q.x * q.x + q.y * q.y);
    const len = Math.hypot(fx, fz) || 1;
    const hx = fx / len;
    const hz = fz / len;
    const def = v.def;
    const crew = c.crew.slice(0, room);
    const squad = this.policeSquad();
    crew.forEach((id, i) => {
      if (driverless && i === 0) return;
      const odef = this.deps.officerDef(id);
      if (!odef) return;
      let x: number;
      let z: number;
      if (c.kind === 'cruiser') {
        // Out of both front doors.
        const side = i % 2 === 0 ? 1 : -1;
        x = t.x + hz * side * (def.width / 2 + 0.75) + hx * 0.4;
        z = t.z - hx * side * (def.width / 2 + 0.75) + hz * 0.4;
      } else {
        // Out of the back, spreading out.
        const lateral = (i - (crew.length - 1) / 2) * 1.1;
        x = t.x - hx * (def.length / 2 + 0.9) + hz * lateral;
        z = t.z - hz * (def.length / 2 + 0.9) - hx * lateral;
      }
      let y = this.groundY(x, t.y + 1.5, z);
      if (v.attitude !== 'wheels') {
        const at = this.deps.exits.find(v, null, x, z, this.exit);
        x = at.x;
        y = at.y;
        z = at.z;
      }
      if (y === null) return;
      const e = this.deps.officers.spawn(odef, x, y + 0.05, z, Math.atan2(p.x - x, p.z - z), squad, false);
      e.setLethal(this.lethal);
      e.told(p.x, p.y, p.z);
      this.totals.officers++;
    });
    this.totals.deployments++;
    return true;
  }

  private spawnCars(dt: number, p: PolicePlayer, view: TrafficView, at: { x: number; z: number }): void {
    this.carTimer -= dt;
    if (this.carTimer > 0) return;
    this.carTimer = 1.2;
    const r = this.response;
    let kind: CarKind | null = null;
    if (this.activeCars('armored') < r.armoredTrucks) kind = 'armored';
    else if (this.activeCars('swat') < r.swatVans) kind = 'swat';
    else if (this.activeCars('cruiser') < r.cruisers) kind = 'cruiser';
    if (!kind) return;
    const total = this.activeCars('cruiser') + this.activeCars('swat') + this.activeCars('armored');
    if (total >= this.deps.caps.cars) {
      // Full: a heavier unit the level calls for replaces a cruiser beyond the cruiser quota.
      if (kind === 'cruiser' || this.activeCars('cruiser') <= r.cruisers) return;
      let worst: CarUnit | null = null;
      let worstD = -1;
      for (const c of this.cars) {
        if (c.kind !== 'cruiser' || c.state !== 'respond') continue;
        const t = c.sim.body.translation();
        const d = (t.x - p.x) ** 2 + (t.z - p.z) ** 2 + (this.inView(view, t.x, t.z) ? 0 : 1e9);
        if (d > worstD) {
          worstD = d;
          worst = c;
        }
      }
      if (!worst) return;
      this.removeCar(worst);
    }
    // A patrol car of the traffic nearby joins first.
    if (kind === 'cruiser' && this.deps.wanted.seen && this.joinFromTraffic(p)) return;
    const spec = this.deps.units[kind];
    const def = this.deps.vehicleDef(spec.vehicle);
    if (!def) return;
    const min = 80;
    const max = Math.max(min + 20, Math.min(150, this.deps.ring - 40));
    for (let attempt = 0; attempt < 10; attempt++) {
      const a = this.rng.range(0, Math.PI * 2);
      const d = this.rng.range(min, max);
      const x = at.x + Math.cos(a) * d;
      const z = at.z + Math.sin(a) * d;
      if (attempt < 7 && this.inView(view, x, z)) continue;
      // Inside the ground colliders around the player only.
      if ((x - p.x) ** 2 + (z - p.z) ** 2 > (this.deps.ring - 30) ** 2) continue;
      if (!this.deps.router.locate(x, z, 25, this.loc, 0, 0, false)) continue;
      const net = this.deps.net;
      const s = Math.min(Math.max(this.loc.s, 6), net.length[this.loc.lane] - 6);
      if (s < 6) continue;
      const lp = this.lanePoint(this.loc.lane, s);
      const y = this.groundY(lp.x, lp.y + 3, lp.z);
      if (y === null || Math.abs(y - lp.y) > 2) continue;
      if (this.deps.physics.overlapsSphere(lp.x, y + 1.2, lp.z, def.width / 2 + 1.2, BLOCKERS)) continue;
      const v = this.deps.vehicles.spawn(def, lp.x, y + 0.05, lp.z, Math.atan2(lp.dx, lp.dz), {
        engineOn: true,
        owner: 'free',
        colour: def.colours[0],
      });
      if (!(v.sim instanceof RaycastVehicle)) {
        this.deps.vehicles.remove(v);
        return;
      }
      this.addCar(kind, v, v.sim, spec.crew, null);
      return;
    }
  }

  /** A traffic patrol car near the player turns its siren on and joins. */
  private joinFromTraffic(p: PolicePlayer): boolean {
    let best: VehicleInstance | null = null;
    let bestD = 140 * 140;
    for (const v of this.deps.patrolCars()) {
      if (!v.occupant?.awake || v.wrecked || !(v.sim instanceof RaycastVehicle) || v.sim.kinematic) continue;
      const t = v.sim.body.translation();
      const d = (t.x - p.x) ** 2 + (t.z - p.z) ** 2;
      if (d < bestD) {
        bestD = d;
        best = v;
      }
    }
    if (!best || !(best.sim instanceof RaycastVehicle) || !this.deps.takeOver(best)) return false;
    const seated = best.occupant;
    if (seated) this.deps.markOfficer(seated);
    this.addCar('cruiser', best, best.sim, this.deps.units.cruiser.crew, seated);
    this.totals.takeOvers++;
    return true;
  }

  private addCar(
    kind: CarKind,
    v: VehicleInstance,
    sim: RaycastVehicle,
    crew: readonly string[],
    seated: NpcCharacter | null,
  ): CarUnit {
    v.driver = 'npc';
    v.aiDriven = true;
    v.siren = true;
    v.locked = false;
    v.owner = 'free';
    sim.controls.allowReverse = false;
    const deps = this.deps;
    const driver = new PursuitDriver(sim, deps.router, (x, y, z, dx, dz, half, max, sensed) =>
      this.ahead(sim, x, y, z, dx, dz, half, max, sensed),
    );
    const unit: CarUnit = {
      kind,
      vehicle: v,
      sim,
      driver,
      orders: emptyOrders(),
      crew,
      state: 'respond',
      seated,
      sees: false,
      losTimer: this.rng.next() * 0.25,
      search: { x: deps.wanted.lastKnown.x, z: deps.wanted.lastKnown.z },
      searchTimer: 0,
      still: 0,
      age: 0,
    };
    if (!seated) {
      // The driver you see through the windscreen.
      const odef = deps.officerDef(crew[0] ?? 'patrol');
      if (odef) {
        const t = sim.body.translation();
        const npc = deps.npcs.spawn(
          deps.appearance(odef, new Rng(`${deps.seed}:cop:${v.id}`)),
          t.x,
          t.y + 1,
          t.z,
        );
        seatDriver(v, npc);
        unit.seated = npc;
        deps.markOfficer(npc);
      }
    }
    this.cars.push(unit);
    this.totals.cars++;
    return unit;
  }

  /** Free distance ahead of a police car, ignoring the player's vehicle and the player. */
  private ahead(
    sim: RaycastVehicle,
    x: number,
    y: number,
    z: number,
    dx: number,
    dz: number,
    half: number,
    max: number,
    sensed: Sensed,
  ): number {
    const physics = this.deps.physics;
    const p = this.deps.player();
    const target = p.vehicle?.sim.body ?? null;
    let free = max;
    for (const side of SIDES) {
      const ox = x + dz * half * side;
      const oz = z - dx * half * side;
      if (!physics.castRay(ox, y + 0.75, oz, dx, 0, dz, max, this.hit, AHEAD, sim.body)) continue;
      const c = this.hit.collider;
      const body = c?.parent();
      if (body && target && body.handle === target.handle) continue;
      if (body && p.target.body && body.handle === p.target.body.handle) continue;
      if (this.hit.distance >= free) continue;
      free = this.hit.distance;
      sensed.patience = patienceWith(c, this.deps.vehicles);
    }
    return free;
  }

  private releaseCar(c: CarUnit): void {
    const npc = c.seated;
    this.forgetCar(c);
    // The officer pulled out of a jacked car fights back.
    if (npc && npc.alive && !npc.injury.severe && !npc.seat && this.deps.npcs.npcs.includes(npc)) {
      const def = this.deps.officerDef(c.crew[0] ?? 'patrol');
      if (def) {
        const p = this.deps.player();
        const e = this.deps.officers.adopt(def, npc, this.policeSquad());
        e.setLethal(this.lethal);
        e.told(p.x, p.y, p.z);
      }
    }
  }

  private forgetCar(c: CarUnit): void {
    const i = this.cars.indexOf(c);
    if (i < 0) return;
    this.cars.splice(i, 1);
    const v = c.vehicle;
    v.aiDriven = false;
    if (v.driver === 'npc' && v.occupant !== c.seated) v.driver = 'none';
  }

  private removeCar(c: CarUnit): void {
    this.forgetCar(c);
    const v = c.vehicle;
    if (v.driver === 'player') return;
    if (c.seated && v.occupant === c.seated) {
      this.deps.npcs.remove(c.seated, 'vehicle');
      v.occupant = null;
    }
    if (this.deps.vehicles.vehicles.includes(v)) this.deps.vehicles.remove(v);
  }

  // ---- officers on foot ----------------------------------------------------------------------------

  private liveOfficers(): number {
    let n = 0;
    for (const e of this.deps.officers.enemies) if (e.fighting) n++;
    return n;
  }

  private policeSquad(): Squad {
    const officers = this.deps.officers;
    if (!this.squad || !officers.squads.includes(this.squad)) this.squad = officers.newSquad();
    return this.squad;
  }

  private spawnFoot(dt: number, p: PolicePlayer, at: { x: number; z: number }): void {
    this.footTimer -= dt;
    if (this.footTimer > 0) return;
    this.footTimer = 1.5;
    // Officers on foot answer a player on foot (or barely moving).
    if (!p.onFoot && p.speed > 4) return;
    const r = this.response;
    let foot = 0;
    for (const e of this.deps.officers.enemies) if (e.fighting) foot++;
    if (foot >= Math.min(r.footCops + this.deployedCrew(), this.deps.caps.officers)) return;
    const list = this.deps.sidewalks;
    if (list.length === 0) return;
    for (let attempt = 0; attempt < 24; attempt++) {
      // A random sidewalk node in a random cell of the ring around the spawn centre.
      const a = this.rng.range(0, Math.PI * 2);
      const r = this.rng.range(42, 82);
      const cell = this.walkGrid.get(walkKey(at.x + Math.cos(a) * r, at.z + Math.sin(a) * r));
      if (!cell || cell.length === 0) continue;
      const node = list[cell[this.rng.int(0, cell.length)]];
      const d = Math.hypot(node.x - at.x, node.z - at.z);
      if (d < 40 || d > 85 || Math.hypot(node.x - p.x, node.z - p.z) < 35) continue;
      const y = this.groundY(node.x, node.y + 2, node.z);
      if (y === null) continue;
      if (this.deps.npcs.onlooker?.sees(node.x, y, node.z, 1.8, 0.3)) continue;
      const ids = this.deps.units.foot;
      const def = this.deps.officerDef(ids[this.totals.officers % ids.length] ?? 'patrol');
      if (!def) return;
      const e = this.deps.officers.spawn(
        def,
        node.x,
        y + 0.05,
        node.z,
        Math.atan2(p.x - node.x, p.z - node.z),
        this.policeSquad(),
        false,
      );
      e.setLethal(this.lethal);
      const w = this.deps.wanted;
      if (w.seen) e.told(p.x, p.y, p.z);
      else e.told(w.lastKnown.x, p.y, w.lastKnown.z);
      this.totals.officers++;
      return;
    }
  }

  private deployedCrew(): number {
    let n = 0;
    for (const c of this.cars) if (c.state === 'deployed') n += c.crew.length;
    for (const b of this.roadblocks) n += b.officers.length;
    return n;
  }

  /**
   * Officers leave once they are out of sight: when they are far away, and nearer too when the wanted level is gone or
   * they no longer fight. Where the ground ends they leave in any case.
   */
  private cleanupOfficers(p: PolicePlayer): void {
    const level = this.deps.wanted.level;
    const list = this.deps.officers.enemies;
    for (let i = list.length - 1; i >= 0; i--) {
      const e = list[i];
      const q = e.npc.motor.position;
      const d = Math.hypot(q.x - p.x, q.z - p.z);
      const idle = level === 0 || !e.fighting;
      if (d <= 45 || (d <= 160 && !idle)) continue;
      if (d > Math.max(160, this.deps.ring - 10) || !this.deps.npcs.inSight(e.npc))
        this.deps.npcs.remove(e.npc, 'offDuty');
    }
  }

  // ---- helicopters -----------------------------------------------------------------------------------

  private spawnHelis(dt: number, p: { x: number; z: number }): void {
    this.heliTimer -= dt;
    if (this.heliTimer > 0) return;
    this.heliTimer = 2.5;
    const want = Math.min(this.response.helicopters, this.deps.caps.helicopters);
    let active = 0;
    for (const h of this.helis) if (!h.leaving) active++;
    if (active >= want) return;
    const a = this.rng.range(0, Math.PI * 2);
    const x = p.x + Math.cos(a) * 240;
    const z = p.z + Math.sin(a) * 240;
    const flight = new HeliFlight(x, this.deps.skyline.groundAt(x, z) + 70, z, a + Math.PI);
    const view = new HeliView(this.deps.heliMaterials);
    this.deps.scene.add(view.root, view.cone);
    this.helis.push({ flight, view, sees: false, losTimer: 0, sniperTimer: 4, leaving: false });
    this.totals.helicopters++;
  }

  private stepHelis(dt: number, p: PolicePlayer): void {
    const w = this.deps.wanted;
    const want = Math.min(this.response.helicopters, this.deps.caps.helicopters);
    let kept = 0;
    for (let i = 0; i < this.helis.length; i++) {
      const h = this.helis[i];
      if (!h.leaving && kept >= want) h.leaving = true;
      if (!h.leaving) kept++;
      const f = h.flight;
      if (h.leaving) {
        // Fly off and disappear far away.
        const ax = f.pos.x - p.x;
        const az = f.pos.z - p.z;
        const len = Math.hypot(ax, az) || 1;
        f.step(
          dt,
          this.deps.skyline,
          f.pos.x + (ax / len) * 400,
          f.pos.z + (az / len) * 400,
          false,
          0,
          0,
          0,
          0,
        );
        if (len > 380) {
          this.removeHeli(h);
          i--;
        }
        continue;
      }
      const track = h.sees || w.seen;
      const gx = track ? p.x : w.lastKnown.x;
      const gz = track ? p.z : w.lastKnown.z;
      // The beam follows the player whenever someone has eyes on them (the radio), else it sweeps.
      f.step(dt, this.deps.skyline, gx, gz, track, p.x, p.y + 0.9, p.z, w.searchRadius);
      // The marksman.
      if (i === 0 && this.response.sniper && h.sees && p.alive) {
        h.sniperTimer -= dt;
        if (h.sniperTimer <= 0) {
          h.sniperTimer = this.rng.range(3, 4.6);
          this.sniperShot(f, p);
        }
      }
    }
  }

  private sniperShot(f: HeliFlight, p: PolicePlayer): void {
    const req = this.shot;
    const def = this.deps.sniper;
    if (!req || !def) return;
    const ox = f.pos.x;
    const oy = f.pos.y - 1.4;
    const oz = f.pos.z;
    const ty = p.y + (p.onFoot ? 1.2 : 1);
    let dx = p.x + p.vx * 0.15 - ox;
    let dy = ty - oy;
    let dz = p.z + p.vz * 0.15 - oz;
    const d = Math.hypot(dx, dy, dz) || 1;
    if (d > 170) return;
    dx /= d;
    dy /= d;
    dz /= d;
    req.weapon = def;
    req.shooter = null;
    req.faction = 'police';
    req.ox = ox;
    req.oy = oy;
    req.oz = oz;
    req.dx = dx;
    req.dy = dy;
    req.dz = dz;
    req.spread = (1.1 + Math.min(2, p.speed / 6)) * DEG2RAD;
    req.mx = ox;
    req.my = oy;
    req.mz = oz;
    req.damageScale = 0.4;
    req.tracer = true;
    this.deps.combat.gunfire.fire(req);
    this.totals.sniperShots++;
  }

  private removeHeli(h: Heli): void {
    const i = this.helis.indexOf(h);
    if (i >= 0) this.helis.splice(i, 1);
    h.view.dispose();
  }

  // ---- roadblocks ------------------------------------------------------------------------------------

  private spawnRoadblock(dt: number, p: PolicePlayer): void {
    this.blockTimer -= dt;
    if (this.blockTimer > 0) return;
    this.blockTimer = 4;
    const r = this.response;
    if (this.roadblocks.length >= r.roadblocks || p.onFoot || p.speed < 7 || !p.vehicle) return;
    this.roadblockAhead(p, Math.max(90, Math.min(165, this.deps.ring - 55)), r.spikes);
  }

  /**
   * Sets up a roadblock `distance` metres ahead of the player on their predicted route (with a
   * spike strip before it). Returns false when there is no usable site.
   */
  roadblockAhead(p: PolicePlayer, distance: number, spikes: boolean): boolean {
    const deps = this.deps;
    const h = this.playerHeading;
    this.updateHeading(p);
    if (!deps.router.locate(p.x, p.z, 10, this.loc, h.x, h.z, true)) return false;
    const def = deps.vehicleDef(deps.units.cruiser.vehicle);
    if (!def) return false;
    // The first usable site at about that distance (not in a junction, on streamed ground, clear).
    let groundY: number | null = null;
    let places: BlockPlace[] = [];
    for (const extra of ROADBLOCK_TRIES) {
      if (!planRoadblock(deps.net, this.loc.lane, this.loc.s, distance + extra, this.plan)) continue;
      const y = this.groundY(this.plan.x, this.plan.y + 3, this.plan.z);
      if (y === null) continue;
      places = carsAcross(this.plan.left + this.plan.right, def.length, def.width);
      if (!places.every((place) => this.roomFor(place, y, def))) continue;
      groundY = y;
      break;
    }
    if (groundY === null) return false;
    const plan = this.plan;
    const rx = -plan.dz;
    const rz = plan.dx;
    const width = plan.left + plan.right;
    const block: Roadblock = {
      plan: { ...plan },
      cars: [],
      strip: null,
      officers: [],
      age: 0,
    };
    for (const place of places) {
      const { x, z, yaw } = this.onBlock(place);
      const y = this.groundY(x, groundY + 3, z) ?? groundY;
      const v = deps.vehicles.spawn(def, x, y + 0.05, z, yaw, { engineOn: false, owner: 'free' });
      v.siren = true;
      v.spawnGrace = 3;
      block.cars.push(v);
    }
    // Officers behind the line.
    const squad = this.policeSquad();
    deps.units.roadblock.forEach((id, i) => {
      if (this.liveOfficers() >= deps.caps.officers) return;
      const odef = deps.officerDef(id);
      if (!odef) return;
      const lat = (i === 0 ? -0.25 : 0.25) * width + (plan.right - plan.left) / 2;
      const x = plan.x + rx * lat + plan.dx * 3.2;
      const z = plan.z + rz * lat + plan.dz * 3.2;
      const y = this.groundY(x, groundY + 3, z);
      if (y === null) return;
      const e = deps.officers.spawn(odef, x, y + 0.05, z, Math.atan2(-plan.dx, -plan.dz), squad, false);
      e.setLethal(this.lethal);
      block.officers.push(e);
      this.totals.officers++;
    });
    if (spikes) {
      const back = 16;
      const lat = (plan.approachRight - plan.approachLeft) / 2;
      const sx = plan.x - plan.dx * back + rx * lat;
      const sz = plan.z - plan.dz * back + rz * lat;
      const sy = this.groundY(sx, groundY + 3, sz);
      if (sy !== null)
        block.strip = deps.strips.add(sx, sy, sz, rx, rz, plan.approachLeft + plan.approachRight);
    }
    this.roadblocks.push(block);
    this.totals.roadblocks++;
    return true;
  }

  /** A place of the planned roadblock in the world. */
  private onBlock({ lat, yaw }: BlockPlace): { x: number; z: number; yaw: number } {
    const { x, z, dx, dz, left, right } = this.plan;
    const across = (right - left) / 2 + lat;
    return { x: x - dz * across, z: z + dx * across, yaw: Math.atan2(-dz, dx) + yaw };
  }

  /** Nobody and no vehicle stands where this car of the block would go. */
  private roomFor(place: BlockPlace, y: number, def: VehicleDef): boolean {
    const { x, z, yaw } = this.onBlock(place);
    const turned = { x: 0, y: Math.sin(yaw / 2), z: 0, w: Math.cos(yaw / 2) };
    const half = def.height / 2;
    return !this.deps.physics.overlapsBox(
      x,
      y + 0.2 + half,
      z,
      turned,
      def.width / 2,
      half,
      def.length / 2,
      ROADBLOCK_CLEAR,
    );
  }

  private stepRoadblocks(dt: number, p: PolicePlayer, view: TrafficView): void {
    const level = this.deps.wanted.level;
    for (let k = this.roadblocks.length - 1; k >= 0; k--) {
      const b = this.roadblocks[k];
      b.age += dt;
      for (let i = b.officers.length - 1; i >= 0; i--)
        if (!this.deps.officers.enemies.includes(b.officers[i])) b.officers.splice(i, 1);
      const dx = p.x - b.plan.x;
      const dz = p.z - b.plan.z;
      const d = Math.hypot(dx, dz);
      const passed = dx * b.plan.dx + dz * b.plan.dz > 70;
      const out = !this.inView(view, b.plan.x, b.plan.z);
      if (d > this.deps.ring - 10 || (out && (passed || (level === 0 && b.age > 8) || b.age > 120)))
        this.removeRoadblock(b, false);
    }
  }

  private removeRoadblock(b: Roadblock, all: boolean): void {
    const i = this.roadblocks.indexOf(b);
    if (i >= 0) this.roadblocks.splice(i, 1);
    for (const v of b.cars) {
      if (v.driver === 'player' || !this.deps.vehicles.vehicles.includes(v)) continue;
      this.deps.vehicles.remove(v);
    }
    if (b.strip) this.deps.strips.remove(b.strip);
    if (all) for (const e of b.officers) this.deps.npcs.remove(e.npc, 'cleared');
  }

  // ---- arrest ----------------------------------------------------------------------------------------

  private arrestInput(p: PolicePlayer): ReturnType<typeof emptyArrestInput> {
    const a = this.arrestIn;
    a.onFoot = p.onFoot;
    a.speed = p.onFoot ? p.speed : (p.vehicle?.sim.speed ?? 0);
    a.down = p.down;
    a.disabled = p.vehicle !== null && (p.vehicle.wrecked || p.vehicle.engineHealth <= 0);
    a.officer = Infinity;
    a.door = Infinity;
    a.orders = false;
    let vx = 0;
    let vz = 0;
    let half = 0;
    if (p.vehicle) {
      const t = p.vehicle.sim.body.translation();
      vx = t.x;
      vz = t.z;
      half = p.vehicle.def.width / 2 + 0.3;
    }
    for (const e of this.deps.officers.enemies) {
      if (!e.fighting || e.npc.knockedDown || e.state !== 'combat') continue;
      const q = e.npc.motor.position;
      if (p.onFoot) {
        const d = Math.hypot(q.x - p.x, q.z - p.z);
        if (d < a.officer) {
          a.officer = d;
          a.orders = !e.lethal;
        }
      } else {
        const d = Math.max(0, Math.hypot(q.x - vx, q.z - vz) - half);
        if (d < a.door) {
          a.door = d;
          a.orders = !e.lethal;
        }
      }
    }
    return a;
  }

  // ---- helpers -------------------------------------------------------------------------------------

  private inView(view: TrafficView, x: number, z: number): boolean {
    const dx = x - view.x;
    const dz = z - view.z;
    const d = Math.hypot(dx, dz);
    if (d < 1) return true;
    return (dx * view.fx + dz * view.fz) / d > view.cosHalfFov;
  }

  private groundY(x: number, fromY: number, z: number): number | null {
    if (!this.deps.physics.castRay(x, fromY, z, 0, -1, 0, 8, this.hit, GROUND)) return null;
    return this.hit.ny > 0.6 ? this.hit.y : null;
  }

  private lanePoint(lane: number, s: number): { x: number; y: number; z: number; dx: number; dz: number } {
    const out = { x: 0, y: 0, z: 0, dx: 0, dz: 1 };
    this.deps.net.sample(lane, s, out);
    return out;
  }

  /** Probe / overlay summary. */
  describe(): Record<string, unknown> {
    const p = this.deps.player();
    const w = this.deps.wanted;
    const count = (kind: CarKind, state: CarState | null = null): number =>
      this.cars.filter((c) => c.kind === kind && (state === null || c.state === state)).length;
    const live = this.deps.officers.enemies.filter((e) => e.fighting);
    const heli = this.helis.find((h) => !h.leaving) ?? null;
    return {
      level: w.level,
      heat: Math.round(w.heat),
      seen: w.seen,
      sinceSeen: Number.isFinite(w.sinceSeen) ? Number(w.sinceSeen.toFixed(2)) : null,
      lastKnown: { x: w.lastKnown.x, z: w.lastKnown.z },
      searchRadius: w.searchRadius,
      evade: Number(w.evade.toFixed(2)),
      stepTime: w.stepTime,
      evading: w.evading,
      hiding: w.hiding,
      response: { ...this.response },
      units: {
        cruisers: count('cruiser'),
        cruisersResponding: count('cruiser', 'respond'),
        swat: count('swat'),
        armored: count('armored'),
        deployed: this.cars.filter((c) => c.state === 'deployed').length,
        officers: live.length,
        swatOfficers: live.filter((e) => e.def.id === 'swat').length,
        soldiers: live.filter((e) => e.def.id === 'soldier').length,
        helicopters: this.helis.filter((h) => !h.leaving).length,
        roadblocks: this.roadblocks.length,
        strips: this.deps.strips.strips.length,
      },
      lethal: live.some((e) => e.lethal),
      arresting: live.filter((e) => e.tactic === 'arrest').length,
      arrest: Number(this.arrest.progress.toFixed(3)),
      pits: this.cars.reduce((n, c) => n + c.driver.pits, 0),
      totals: { ...this.totals, bursts: this.deps.strips.totalBursts },
      heli: heli
        ? {
            x: heli.flight.pos.x,
            y: heli.flight.pos.y,
            z: heli.flight.pos.z,
            sees: heli.sees,
            tracking: heli.flight.tracking,
            beamError: heli.flight.beamError(p.x, p.y + 0.9, p.z),
            beamToPlayer: Math.hypot(heli.flight.beam.x - p.x, heli.flight.beam.z - p.z),
          }
        : null,
      cars: this.cars.map((c) => {
        const t = c.sim.body.translation();
        return {
          id: c.vehicle.id,
          kind: c.kind,
          state: c.state,
          drive: c.driver.state,
          order: c.orders.kind,
          sees: c.sees,
          d: Math.hypot(t.x - p.x, t.z - p.z),
          speed: c.sim.speed,
          finite: Number.isFinite(t.x + t.y + t.z),
        };
      }),
      roadblockSites: this.roadblocks.map((b) => ({
        x: b.plan.x,
        z: b.plan.z,
        cars: b.cars.length,
        strip: b.strip ? { x: b.strip.x, z: b.strip.z, bursts: b.strip.bursts } : null,
      })),
    };
  }

  /** Where the beam of the first helicopter is (tests). */
  heliBeam(out: THREE.Vector3): boolean {
    const h = this.helis.find((x) => !x.leaving);
    if (!h) return false;
    out.copy(h.flight.beam);
    return true;
  }

  /** Scratch vector for callers. */
  get scratch(): THREE.Vector3 {
    return this.tmp;
  }
}
