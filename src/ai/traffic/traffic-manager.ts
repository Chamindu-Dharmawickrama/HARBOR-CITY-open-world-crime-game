import type { NpcManager } from '../../characters/npc/npc-manager';
import type { CharacterAppearance } from '../../characters/rig/appearance';
import { Arrival, ARRIVAL_PACE } from '../../core/arrival';
import type { EventBus, GameEvents } from '../../core/events';
import { Rng } from '../../core/rng';
import type { FixedContext, FixedSystem } from '../../ecs/scheduler';
import { Group, interactionGroups } from '../../physics/collision-groups';
import { createRayHit, type PhysicsWorld } from '../../physics/physics-world';
import { createExitSpot, type ExitSpots } from '../../vehicles/recovery/exit-spots';
import { isJammed, RECOVERY } from '../../vehicles/recovery/vehicle-recovery';
import { RaycastVehicle } from '../../vehicles/sim/raycast-vehicle';
import type { VehicleDef } from '../../vehicles/vehicle-def';
import { seatDriver } from '../../vehicles/seats';
import type { VehicleInstance, VehicleManager } from '../../vehicles/vehicle-manager';
import type { DistrictId } from '../../world/gen/types';
import { BackOut } from './back-out';
import type { IdmParams } from './idm';
import { createLanePoint, type LaneNetwork, Turn } from './lane-network';
import { ObstacleField } from './obstacles';
import { bodyForward, drivePhysicsCar } from './physics-driver';
import { type DriverProfile, type TrafficCar, TrafficSim } from './traffic-sim';

/** Which models drive where (content data). */
export interface TrafficRules {
  /** Model id weights per district (lanes outside districts — bridges, tunnel — use 'meridian'). */
  models: Readonly<Record<DistrictId, Readonly<Record<string, number>>>>;
  /** Models only seen on major roads (buses, trucks). */
  majorRoadOnly: readonly string[];
}

export interface TrafficOptions {
  /** Hard cap on traffic vehicles (quality preset). */
  maxCars: number;
  /** New cars appear between these distances from the camera, preferably out of view (m). */
  spawnMin: number;
  spawnMax: number;
  /** Cars farther than this are removed (m). */
  despawn: number;
  /** Full physics within this radius of the camera (kinematic lane following beyond) (m). */
  physicsRadius: number;
  /** Drivers are visible (and can be pulled out) within this radius (m). */
  driverRadius: number;
}

/** Where the camera is and where it looks (spawning out of view). */
export interface TrafficView {
  x: number;
  y: number;
  z: number;
  /** Unit view direction in XZ, and the cosine of the half field of view (with margin). */
  fx: number;
  fz: number;
  cosHalfFov: number;
}

export interface TrafficDeps {
  net: LaneNetwork;
  vehicles: VehicleManager;
  npcs: NpcManager;
  physics: PhysicsWorld;
  /** Safe places to get out of a car, however it lies. */
  exits: ExitSpots;
  bus: EventBus<GameEvents>;
  catalogue: readonly VehicleDef[];
  rules: TrafficRules;
  /** Look of the driver of a car of this model. */
  appearance: (rng: Rng, def: VehicleDef) => CharacterAppearance;
  seed: number;
  view: () => TrafficView;
  /** Desired number of cars right now (density for the hour and district, already capped). */
  target: () => number;
  /** Grip of the roads in this weather, 1 when they are dry. */
  grip: () => number;
  /** Adds everything traffic must not drive into this tick (people, the player, stray vehicles). */
  fillObstacles: (field: ObstacleField, traffic: ReadonlySet<VehicleInstance>) => void;
}

type Mode = 'kinematic' | 'physics';

interface Entry {
  car: TrafficCar;
  vehicle: VehicleInstance;
  sim: RaycastVehicle;
  mode: Mode;
  /** Seconds left standing still after a knock (hazards on). */
  shaken: number;
  /** The driver leaves the car for good, as soon as they can. */
  quits: boolean;
  /** Seconds left driving away from gunfire. */
  fleeing: number;
  honkTimer: number;
  /** Lateral distance from the plan last tick (physics). */
  deviation: number;
  /** Backing away from something it was pushed against (physics). */
  out: BackOut;
}

export interface TrafficCounters {
  spawned: number;
  despawned: number;
  /** Removed because they were stuck, out of view. */
  gridlockRemovals: number;
  /** Handed over to the player or abandoned after a crash / gunfire. */
  released: number;
  promotions: number;
  demotions: number;
  honks: number;
}

const GROUND = interactionGroups(0xffff, Group.WORLD);
const BLOCKERS = interactionGroups(0xffff, Group.VEHICLE | Group.CHARACTER | Group.RAGDOLL);
const BEHIND = interactionGroups(0xffff, Group.WORLD | Group.PROP | Group.VEHICLE | Group.CHARACTER);
/** Backing up they look this far behind them (m), at this height, with a ray near either side of the car. */
const LOOK_BACK = { reach: 6, height: 0.75, sides: [-0.45, 0.45] } as const;
/** Farther away than this (m) drivers are animated only in every fourth picture. */
const DETAILED_DRIVER = 30;
/** A hit that changes a car's speed by this much shakes its driver (m/s). */
const KNOCK = 0.5;
/** A car that plans to speed up by this much (m/s²) means to drive on. */
const WANTS_ON = 0.3;
const heading = { x: 0, z: 1 };
/** After a daze they need this long before they do anything (s). */
const COMES_ROUND = 1.5;

/**
 * City traffic: keeps a density-driven number of AI cars around the camera, driven by the
 * traffic model (TrafficSim). Cars near the camera are full raycast-vehicle physics steered by
 * the physics driver; farther cars follow their lanes kinematically and are promoted to physics
 * when they come close (once the ground collider under them has streamed in). Drivers are real
 * NPCs (carjackable) near the camera. Cars react to knocks (stop, hazards, abandon when badly
 * damaged), gunfire (drive off, bail out when it is close) and sirens (pull over), honk at
 * vehicles blocking them, and stuck cars are cleared out of view.
 */
export class TrafficManager {
  readonly sim: TrafficSim;
  readonly obstacles = new ObstacleField(768);
  readonly entries: Entry[] = [];
  readonly counters: TrafficCounters = {
    spawned: 0,
    despawned: 0,
    gridlockRemovals: 0,
    released: 0,
    promotions: 0,
    demotions: 0,
    honks: 0,
  };
  enabled = true;
  private readonly byVehicle = new Map<VehicleInstance, Entry>();
  private readonly trafficSet = new Set<VehicleInstance>();
  private readonly rng: Rng;
  private readonly point = createLanePoint();
  private readonly back = createLanePoint();
  private readonly front = createLanePoint();
  private readonly hit = createRayHit();
  private readonly exit = createExitSpot();
  private readonly found: number[] = [];
  private spawnTimer = 0;
  private lodTimer = 0;
  private driverTimer = 0;
  /** The first seconds in a place fill the streets anywhere around the camera (then only out of view). */
  private readonly arrival = new Arrival(8);
  private dt = 1 / 60;

  constructor(
    private readonly deps: TrafficDeps,
    readonly options: TrafficOptions,
  ) {
    this.sim = new TrafficSim(deps.net, deps.seed, this.obstacles);
    this.rng = new Rng(`${deps.seed}:traffic`);
    deps.vehicles.listeners.removed.push((v) => {
      const e = this.byVehicle.get(v);
      if (e) this.forget(e);
    });
    deps.bus.on('vehicle:impact', ({ vehicle, dv }) => this.onImpact(vehicle, dv));
    // Knocked out: once they come round they have had enough.
    deps.bus.on('occupant:hurt', ({ vehicle, result }) => {
      const e = this.entries.find((c) => c.vehicle.id === vehicle);
      if (e && result === 'out') e.quits = true;
    });
    deps.bus.on('combat:shot', ({ x, z }) => this.onShot(x, z));
    deps.bus.on('vehicle:exploded', ({ x, z }) => this.onShot(x, z));
  }

  get count(): number {
    return this.entries.length;
  }

  get physicsCount(): number {
    let n = 0;
    for (const e of this.entries) if (e.mode === 'physics') n++;
    return n;
  }

  createSystem(): FixedSystem {
    return {
      name: 'traffic',
      phase: 'ai',
      fixedUpdate: (ctx) => this.fixedUpdate(ctx),
    };
  }

  /** Removes every traffic car (debug / tests). */
  clear(): void {
    for (const e of [...this.entries]) this.despawn(e);
  }

  private fixedUpdate(ctx: FixedContext): void {
    const dt = ctx.dt;
    this.dt = dt;
    if (!this.enabled) {
      if (this.entries.length > 0) this.clear();
      return;
    }
    const view = this.deps.view();
    // In the steps between those of the crowd: a car and a person in one step would be two costs in one frame.
    if (this.arrival.update(view.x, view.z, dt)) this.spawnTimer = ARRIVAL_PACE;
    // 1) Measure physics cars, apply holds and reactions.
    for (let i = this.entries.length - 1; i >= 0; i--) {
      const e = this.entries[i];
      const v = e.vehicle;
      // Taken by the player, or wrecked: no longer traffic. (Far cars have no seated NPC; their
      // driver appears when the camera comes close.)
      if (v.driver !== 'npc' || v.wrecked) {
        this.release(e, false);
        continue;
      }
      if (e.mode === 'physics') {
        const t = e.sim.body.translation();
        e.deviation = this.sim.track(e.car, t.x, t.z, e.sim.telemetry.forwardSpeed, dt);
        // Knocked far off its lane, or (once it stands or lies still) out of order or on its side or roof:
        // the driver gives up.
        const lame = this.outOfOrder(e) && e.sim.speed < 1;
        if (v.attitude === 'wheels' ? e.deviation > 7 || lame : v.overturned > RECOVERY.climbOutAfter)
          e.quits = true;
        // Jammed for good: gone if nobody sees it, else left where it is.
        if (isJammed(v)) {
          if (!this.isSeen(v)) {
            this.despawn(e);
            this.counters.gridlockRemovals++;
            continue;
          }
          e.quits = true;
        }
      }
      const driver = v.occupant;
      if (driver && !driver.alive) {
        // Killed at the wheel: it rolls to a stop.
        this.release(e, false);
        continue;
      }
      const dazed = driver?.awake === false;
      if (e.quits && !dazed) {
        this.release(e, true);
        continue;
      }
      if (dazed) e.shaken = Math.max(e.shaken, COMES_ROUND);
      if (e.shaken > 0) e.shaken -= dt;
      if (e.fleeing > 0) {
        e.fleeing -= dt;
        if (e.fleeing <= 0) e.car.urgency = 1;
      }
      e.car.hold = v.held || e.shaken > 0 || v.attitude !== 'wheels' || this.outOfOrder(e);
      v.hazard = e.shaken > 0 || (e.sim.flats > 0 && e.fleeing <= 0);
    }
    this.sirens();
    // 2) Plan.
    this.obstacles.clear();
    this.deps.fillObstacles(this.obstacles, this.trafficSet);
    this.sim.grip = this.deps.grip();
    this.sim.step(dt, ctx.time);
    // 3) Act.
    for (const e of this.entries) {
      const car = e.car;
      if (e.mode === 'physics') this.drive(e, dt);
      else this.moveKinematic(e, dt);
      e.vehicle.indicator = this.indicatorFor(car);
      if (car.blockedByObstacle > 2.5 && car.obstacleIsVehicle) {
        e.honkTimer -= dt;
        if (e.honkTimer <= 0) {
          e.honkTimer = 4 + this.rng.range(0, 3);
          this.counters.honks++;
          this.deps.bus.emit('vehicle:horn', { vehicle: e.vehicle.id, siren: false });
        }
      } else e.honkTimer = Math.min(e.honkTimer, 0.5);
    }
    // 4) Bookkeeping at lower rates.
    this.lodTimer -= dt;
    if (this.lodTimer <= 0) {
      this.lodTimer = 0.25;
      this.updateLod(view);
    }
    this.spawnTimer -= dt;
    if (this.spawnTimer <= 0) {
      this.spawnTimer = this.arrival.active ? ARRIVAL_PACE : 0.5;
      this.despawnFar(view);
      this.spawnNear(view);
    }
    this.driverTimer -= dt;
    if (this.driverTimer <= 0) {
      this.driverTimer = 0.5;
      this.updateDrivers(view);
    }
  }

  // ---- motion ---------------------------------------------------------------------------------

  /** The pedals and the wheel of a car with real physics: along its lane, or away from what holds it. */
  private drive(e: Entry, dt: number): void {
    const { car, sim, out } = e;
    const c = sim.controls;
    const speed = sim.telemetry.forwardSpeed;
    if (out.active && !car.hold && out.step(dt, speed, this.roomBehind(sim))) {
      c.throttle = 0;
      c.brake = 1;
      c.steer = out.steer;
      c.handbrake = false;
      c.allowReverse = c.wantsOn = true;
      return;
    }
    drivePhysicsCar(this.sim, car, sim);
    c.wantsOn = !car.hold && car.accel > WANTS_ON;
    const { x, z } = sim.body.translation();
    if (out.watch(dt, x, z, speed, c.wantsOn)) out.start(x, z, Math.sign(c.steer) || 1);
  }

  /** Free metres behind a car. */
  private roomBehind({ body, def }: RaycastVehicle): number {
    const { reach, height, sides } = LOOK_BACK;
    const { x, y, z } = body.translation();
    bodyForward(body.rotation(), heading);
    const rear = def.wheelbase / 2 + def.rearOverhang;
    let room: number = reach;
    for (const side of sides) {
      const rx = x - heading.x * rear - heading.z * side * def.width;
      const rz = z - heading.z * rear + heading.x * side * def.width;
      const { physics } = this.deps;
      if (physics.castRay(rx, y + height, rz, -heading.x, 0, -heading.z, room, this.hit, BEHIND, body))
        room = this.hit.distance;
    }
    return room;
  }

  private isSeen({ sim, def }: VehicleInstance): boolean {
    const { x, y, z } = sim.body.translation();
    return this.deps.npcs.onlooker?.sees(x, y, z, def.height, def.length / 2) ?? false;
  }

  private moveKinematic(e: Entry, dt: number): void {
    const car = e.car;
    const def = e.vehicle.def;
    this.sim.pose(car, this.point);
    const half = def.wheelbase / 2;
    this.sim.lookahead(car, -half, this.back);
    this.sim.lookahead(car, half, this.front);
    const dx = this.front.x - this.back.x;
    const dz = this.front.z - this.back.z;
    const run = Math.sqrt(dx * dx + dz * dz) || 1;
    const yaw = Math.atan2(dx, dz);
    const pitch = Math.atan2(this.front.y - this.back.y, run);
    // Front wheels follow the path a little further ahead.
    this.sim.lookahead(car, half + 3, this.front);
    const ax = this.front.x - this.point.x;
    const az = this.front.z - this.point.z;
    const left = ax * Math.cos(yaw) - az * Math.sin(yaw);
    const steer = Math.atan2(2 * def.wheelbase * left, ax * ax + az * az + 1);
    e.sim.driveKinematic(this.point.x, this.point.y, this.point.z, yaw, pitch, car.v, steer, dt);
    // Brake lights.
    e.sim.controls.brake = car.accel < -0.6 ? 0.6 : 0;
    e.sim.controls.throttle = car.accel > 0.2 ? 0.4 : 0;
  }

  private indicatorFor(car: TrafficCar): number {
    if (car.indicator !== 0) return car.indicator;
    if (car.gate >= 0 && car.stopDistance < 35) {
      const turn = this.deps.net.turn[car.gate];
      if (turn === Turn.left || turn === Turn.uturn) return -1;
      if (turn === Turn.right) return 1;
    }
    return car.pullOver > 0 ? 1 : 0;
  }

  // ---- level of detail ------------------------------------------------------------------------

  private updateLod(view: TrafficView): void {
    const r = this.options.physicsRadius;
    for (const e of this.entries) {
      const t = e.sim.body.translation();
      const d2 = (t.x - view.x) ** 2 + (t.z - view.z) ** 2;
      if (e.mode === 'kinematic' && d2 < r * r) this.promote(e);
      else if (e.mode === 'physics' && d2 > (r + 25) ** 2 && !e.vehicle.held && e.deviation < 1.5)
        this.demote(e);
    }
  }

  /** Kinematic → physics, once the ground collider under the car exists. */
  private promote(e: Entry): boolean {
    this.sim.pose(e.car, this.point);
    const { x, y, z } = this.point;
    if (!this.deps.physics.castRay(x, y + 2.5, z, 0, -1, 0, 6, this.hit, GROUND)) return false;
    const half = e.vehicle.def.wheelbase / 2;
    this.sim.lookahead(e.car, -half, this.back);
    this.sim.lookahead(e.car, half, this.front);
    const yaw = Math.atan2(this.front.x - this.back.x, this.front.z - this.back.z);
    const run = Math.hypot(this.front.x - this.back.x, this.front.z - this.back.z) || 1;
    const pitch = Math.atan2(this.front.y - this.back.y, run);
    e.sim.resume(x, this.hit.y + 0.03, z, yaw, pitch, e.car.v);
    e.mode = 'physics';
    e.car.physics = true;
    e.deviation = 0;
    this.counters.promotions++;
    return true;
  }

  /** Physics → kinematic (far away): snaps onto the lane at the tracked position. */
  private demote(e: Entry): void {
    e.sim.setKinematic(true);
    e.mode = 'kinematic';
    e.car.physics = false;
    e.car.lat = 0;
    this.counters.demotions++;
  }

  // ---- population -----------------------------------------------------------------------------

  private despawnFar(view: TrafficView): void {
    const o = this.options;
    const target = Math.min(o.maxCars, this.deps.target());
    for (let i = this.entries.length - 1; i >= 0; i--) {
      const e = this.entries[i];
      if (e.vehicle.held) continue;
      const t = e.sim.body.translation();
      const dx = t.x - view.x;
      const dz = t.z - view.z;
      const d = Math.sqrt(dx * dx + dz * dz);
      const visible = this.inView(view, dx, dz, d);
      let remove = d > o.despawn;
      // Thin out (lower density, smaller cap) where nobody sees it.
      if (!remove && !visible && d > o.spawnMin && this.entries.length > target + 1) remove = true;
      // Gridlock detector: stuck cars disappear once out of sight.
      if (!remove && e.car.stuck && !visible && d > 40) {
        remove = true;
        this.counters.gridlockRemovals++;
      }
      if (remove) this.despawn(e);
    }
  }

  private spawnNear(view: TrafficView): void {
    const o = this.options;
    const target = Math.min(o.maxCars, this.deps.target());
    if (this.entries.length >= target) return;
    const net = this.deps.net;
    const arriving = this.arrival.active;
    let spawned = 0;
    const [attempts, most] = arriving ? [6, 1] : [12, 2];
    for (let attempt = 0; attempt < attempts && spawned < most && this.entries.length < target; attempt++) {
      const angle = this.rng.range(0, Math.PI * 2);
      const min = arriving ? 25 : o.spawnMin;
      const radius = this.rng.range(min, o.spawnMax);
      const px = view.x + Math.sin(angle) * radius;
      const pz = view.z + Math.cos(angle) * radius;
      if (!arriving && this.inView(view, px - view.x, pz - view.z, radius) && radius < o.spawnMax * 0.85)
        continue;
      net.lanesNear(px, pz, 20, this.found);
      if (this.found.length === 0) continue;
      const lane = this.found[this.rng.int(0, this.found.length)];
      if (net.connector[lane] || net.length[lane] < 25) continue;
      const def = this.pickModel(lane);
      if (!def) continue;
      const proj = net.project(lane, px, pz, { s: 0, lat: 0, dist: 0 });
      const stop = net.stopS[lane] >= 0 ? net.stopS[lane] : net.length[lane];
      const s = Math.max(def.length, Math.min(proj.s, stop - def.length - 4));
      if (s <= def.length || !this.sim.isClear(lane, s, def.length, 10)) continue;
      if (this.spawn(def, lane, s, view)) spawned++;
    }
  }

  private pickModel(lane: number): VehicleDef | null {
    const net = this.deps.net;
    const table = this.deps.rules.models[net.district[lane] ?? 'meridian'];
    let total = 0;
    for (const id in table) total += table[id];
    let r = this.rng.range(0, total);
    let pick = '';
    for (const id in table) {
      r -= table[id];
      if (r <= 0) {
        pick = id;
        break;
      }
    }
    if (this.deps.rules.majorRoadOnly.includes(pick) && net.rank[lane] < 2) return null;
    const def = this.deps.catalogue.find((d) => d.id === pick && d.kind === 'car');
    return def && this.sim.hasRoom(lane, def.length) ? def : null;
  }

  private spawn(def: VehicleDef, lane: number, s: number, view: TrafficView): boolean {
    const net = this.deps.net;
    const p = net.sample(lane, s, this.point);
    // Never inside another vehicle or a person (parked cars, the player's car, people crossing).
    for (const along of [-def.length / 3, 0, def.length / 3]) {
      if (
        this.deps.physics.overlapsSphere(
          p.x + p.dx * along,
          p.y + 1,
          p.z + p.dz * along,
          def.width / 2 + 0.4,
          BLOCKERS,
        )
      )
        return false;
    }
    const yaw = Math.atan2(p.dx, p.dz);
    const speed = Math.min(
      net.speed[lane] * this.rng.range(0.55, 0.85),
      this.sim.safeSpeed(lane, s, def.length),
    );
    const v = this.deps.vehicles.spawn(def, p.x, p.y + 0.03, p.z, yaw, {
      colour: def.colours[this.rng.int(0, def.colours.length)],
      engineOn: true,
      owner: 'traffic',
    });
    if (!(v.sim instanceof RaycastVehicle)) {
      this.deps.vehicles.remove(v);
      return false;
    }
    v.driver = 'npc';
    v.aiDriven = true;
    v.sim.controls.allowReverse = false;
    const car = this.sim.addCar(lane, s, speed, def.length, def.width, this.profile());
    const e: Entry = {
      car,
      vehicle: v,
      sim: v.sim,
      mode: 'kinematic',
      shaken: 0,
      quits: false,
      fleeing: 0,
      honkTimer: 0,
      deviation: 0,
      out: new BackOut(),
    };
    v.sim.setKinematic(true);
    this.entries.push(e);
    this.byVehicle.set(v, e);
    this.trafficSet.add(v);
    this.counters.spawned++;
    const d2 = (p.x - view.x) ** 2 + (p.z - view.z) ** 2;
    if (d2 < this.options.physicsRadius ** 2) this.promote(e);
    if (e.mode === 'kinematic') this.moveKinematic(e, this.dt);
    if (d2 < this.options.driverRadius ** 2) this.seatDriver(e);
    return true;
  }

  private profile(): DriverProfile {
    const r = this.rng;
    // A few drivers are noticeably calmer or pushier than average.
    const temper = r.range(-1, 1);
    const idm: IdmParams = {
      a: 1.5 + 0.5 * temper + r.range(0, 0.4),
      b: 2.6 + 0.4 * temper,
      T: 1.5 - 0.3 * temper,
      s0: 2.2 + r.range(0, 0.8),
      delta: 4,
    };
    return { speedFactor: 0.92 + 0.12 * temper, idm, gap: 3.8 - 0.8 * temper };
  }

  private despawn(e: Entry): void {
    const v = e.vehicle;
    if (v.occupant) {
      this.deps.npcs.remove(v.occupant, 'vehicle');
      v.occupant = null;
    }
    this.forget(e);
    this.deps.vehicles.remove(v);
    this.counters.despawned++;
  }

  /** Stops tracking a vehicle as traffic (it stays in the world). */
  private forget(e: Entry): void {
    const i = this.entries.indexOf(e);
    if (i < 0) return;
    this.entries.splice(i, 1);
    this.byVehicle.delete(e.vehicle);
    this.trafficSet.delete(e.vehicle);
    this.sim.removeCar(e.car);
    e.vehicle.aiDriven = false;
    e.vehicle.indicator = 0;
    // Its controls now belong to whoever takes it: held while driverless (no reverse), the
    // player's pedals (arcade reverse on) once they drive it.
  }

  /**
   * Hands a traffic car (with its driver, seated if near) to another controller — a patrol car
   * joining a police pursuit. It keeps driving where it is. False if it is not traffic.
   */
  handOver(vehicle: VehicleInstance): boolean {
    const e = this.byVehicle.get(vehicle);
    if (!e) return false;
    if (e.mode === 'kinematic' && !this.promote(e)) return false;
    if (!vehicle.occupant) this.seatDriver(e);
    if (vehicle.occupant) vehicle.occupant.animStride = 1;
    this.forget(e);
    vehicle.owner = 'free';
    vehicle.hazard = false;
    this.counters.released++;
    return true;
  }

  /**
   * The car is no longer traffic: taken by the player, or abandoned after a crash or gunfire
   * (`abandon`: the driver gets out and runs). It stays where it is as an ordinary vehicle.
   */
  private release(e: Entry, abandon: boolean): void {
    const v = e.vehicle;
    if (e.mode === 'kinematic') {
      // Hand over to physics where it stands (or just stop if there is no ground collider yet).
      if (!this.promote(e)) e.sim.setKinematic(false);
    }
    this.forget(e);
    v.owner = 'free';
    v.hazard = abandon;
    if (abandon && v.occupant && v.driver === 'npc') {
      const t = v.sim.body.translation();
      const at = this.deps.exits.fromWheel(v, this.exit);
      v.occupant.ejectAndFlee(at.x, at.y + 0.05, at.z, at.yaw, t.x, t.z);
      v.occupant = null;
      v.driver = 'none';
    } else if (v.driver === 'npc' && !v.occupant) v.driver = 'none';
    this.counters.released++;
  }

  private updateDrivers(view: TrafficView): void {
    const inner = this.options.driverRadius;
    const outer = inner + 20;
    let seated = 0;
    for (const e of this.entries) {
      const t = e.sim.body.translation();
      const d2 = (t.x - view.x) ** 2 + (t.z - view.z) ** 2;
      const v = e.vehicle;
      if (!v.occupant && d2 < inner * inner && seated < 3) {
        this.seatDriver(e);
        seated++;
      } else if (v.occupant && d2 > outer * outer && !v.held) {
        this.deps.npcs.remove(v.occupant, 'vehicle');
        v.occupant = null;
      }
      if (v.occupant) v.occupant.animStride = d2 < DETAILED_DRIVER ** 2 ? 1 : 4;
    }
  }

  private seatDriver(e: Entry): void {
    const v = e.vehicle;
    if (v.occupant) return;
    const t = v.sim.body.translation();
    const rng = new Rng(`${this.deps.seed}:traffic-driver:${v.id}`);
    const npc = this.deps.npcs.spawn(this.deps.appearance(rng, v.def), t.x, t.y + 1, t.z);
    npc.handTo('traffic');
    seatDriver(v, npc);
  }

  private inView(view: TrafficView, dx: number, dz: number, d: number): boolean {
    if (d < 1) return true;
    return (dx * view.fx + dz * view.fz) / d > view.cosHalfFov;
  }

  // ---- reactions ------------------------------------------------------------------------------

  /** Nobody drives on without a wheel or fuel, and with a flat tyre only as long as they run from something. */
  private outOfOrder({ sim, vehicle, fleeing }: Entry): boolean {
    return !sim.complete || vehicle.harm.fuel <= 0 || (sim.flats > 0 && fleeing <= 0);
  }

  private onImpact(vehicleId: number, dv: number): void {
    for (const e of this.entries) {
      if (e.vehicle.id !== vehicleId) continue;
      if (dv < KNOCK) return;
      const v = e.vehicle;
      // Badly damaged or burning: the driver bails out. Otherwise stop for a moment, hazards on.
      if (v.onFire || v.engineHealth < v.def.durability * 0.35) e.quits = true;
      else e.shaken = Math.max(e.shaken, 2.5 + Math.min(3, dv * 1.5));
      return;
    }
  }

  /** Gunfire or an explosion at (x, z): nearby drivers speed away; very close and slow ones bail out. */
  private onShot(x: number, z: number): void {
    for (let i = this.entries.length - 1; i >= 0; i--) {
      const e = this.entries[i];
      const t = e.sim.body.translation();
      const d2 = (t.x - x) ** 2 + (t.z - z) ** 2;
      if (d2 > 50 * 50) continue;
      if (d2 < 14 * 14 && e.car.v < 3 && e.mode === 'physics') {
        e.quits = true;
        continue;
      }
      e.fleeing = 12;
      e.car.urgency = 1.35;
    }
  }

  /** Vehicles with their siren on clear the road: traffic ahead of them pulls over. */
  private sirens(): void {
    for (const s of this.deps.vehicles.vehicles) {
      if (!s.siren || s.owner === 'traffic' || s.sim.speed < 3) continue;
      const st = s.sim.body.translation();
      const sq = s.sim.body.rotation();
      const sx = 2 * (sq.x * sq.z + sq.w * sq.y);
      const sz = 1 - 2 * (sq.x * sq.x + sq.y * sq.y);
      for (const e of this.entries) {
        const t = e.sim.body.translation();
        const dx = t.x - st.x;
        const dz = t.z - st.z;
        const d2 = dx * dx + dz * dz;
        if (d2 > 55 * 55 || d2 < 1) continue;
        const ahead = (dx * sx + dz * sz) / Math.sqrt(d2);
        const q = e.sim.body.rotation();
        const fx = 2 * (q.x * q.z + q.w * q.y);
        const fz = 1 - 2 * (q.x * q.x + q.y * q.y);
        // In front of the siren and heading the same way.
        if (ahead > 0.6 && fx * sx + fz * sz > 0.5) e.car.pullOver = Math.max(e.car.pullOver, 2);
      }
    }
  }

  /** Nearest traffic cars to (x, z) for probes. */
  describe(x: number, z: number, count: number): Record<string, unknown>[] {
    return this.entries
      .map((e) => {
        const t = e.sim.body.translation();
        return { e, d: Math.hypot(t.x - x, t.z - z), t };
      })
      .sort((a, b) => a.d - b.d)
      .slice(0, count)
      .map(({ e, d, t }) => ({
        id: e.vehicle.id,
        model: e.vehicle.def.id,
        mode: e.mode,
        d: Math.round(d),
        x: t.x,
        z: t.z,
        lane: e.car.lane,
        speed: Number(e.car.v.toFixed(2)),
        reason: e.car.reason,
        light: e.car.light,
        driver: e.vehicle.occupant !== null,
      }));
  }
}
