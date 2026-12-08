import type { EnemyDef } from '../ai/combat/enemy-def';
import type { Enemy } from '../ai/combat/enemy';
import type { EnemyManager, Squad } from '../ai/combat/enemy-manager';
import type { NpcCharacter, NpcManager } from '../characters/npc/npc-character';
import type { PlayerCharacter } from '../characters/player/player-character';
import type { CharacterAppearance } from '../characters/rig/appearance';
import type { EventBus, GameEvents } from '../core/events';
import { Group, interactionGroups } from '../physics/collision-groups';
import { createRayHit, type PhysicsWorld } from '../physics/physics-world';
import type { LaneRouter } from '../police/lane-router';
import { emptyOrders, PursuitDriver, type PursuitOrders } from '../police/pursuit-driver';
import type { VehicleDamage } from '../vehicles/damage/vehicle-damage';
import type { ParkedVehicles } from '../vehicles/parked/parked-vehicles';
import type { PlayerVehicleController } from '../vehicles/player/player-vehicle-controller';
import { RaycastVehicle } from '../vehicles/sim/raycast-vehicle';
import { parkedControls } from '../vehicles/sim/vehicle-controls';
import type { VehicleDef } from '../vehicles/vehicle-def';
import type { VehicleInstance, VehicleManager } from '../vehicles/vehicle-manager';
import type { ActorDef } from './mission-def';
import type { ActorStatus, DriveOrder, MissionPlace, MissionPlayer, MissionWorld } from './mission-world';

export const STAGE = {
  /** Actors appear once their spot is this far inside the collider ring (m). */
  spawnInside: 30,
  /** AI-driven and parked mission vehicles hold still (kinematic) this close to the ring edge (m). */
  freezeInside: 12,
  thawInside: 24,
  /** People beyond this close to the ring edge go back to waiting (m). */
  dormantInside: 8,
  /** An AI driver has arrived within this distance of its goal (m). */
  arrive: 7,
  /** Story characters turn to face the player within this distance (m). */
  faceDistance: 10,
  /** Pickups are collected on foot within this distance (m). */
  pickupRadius: 1.6,
  /** Ramming a fleeing car: extra engine damage per hit (fraction of durability), cooldown (s). */
  ramDamage: 0.06,
  ramForce: 8,
  ramCooldown: 0.6,
  ramDistance: 8,
  /** Seconds a vehicle actor waits for its own spot before trying beside it. */
  carWait: 1.5,
  /** Parking spots kept free around a vehicle actor's spot (m). */
  reserveRadius: 7,
} as const;

const GROUND = interactionGroups(0xffff, Group.WORLD);
const CAR_BLOCKERS = interactionGroups(0xffff, Group.VEHICLE | Group.CHARACTER | Group.PROP);
const BODY_BLOCKERS = interactionGroups(0xffff, Group.WORLD | Group.VEHICLE | Group.PROP | Group.CHARACTER);
const AHEAD = interactionGroups(0xffff, Group.WORLD | Group.PROP | Group.VEHICLE | Group.CHARACTER);
const SIDES = [-1, 0, 1] as const;
/** Shifts (m) along a vehicle actor's facing tried when its spot is taken. */
const CAR_SHIFTS = [0, 6, -6, 12, -12] as const;

/** What the stage needs from the rest of the game (the composition root supplies it). */
export interface StageHost {
  readonly vehicles: VehicleManager;
  readonly npcs: NpcManager;
  readonly enemies: EnemyManager;
  readonly damage: VehicleDamage;
  readonly parked: ParkedVehicles;
  readonly physics: PhysicsWorld;
  readonly router: LaneRouter;
  readonly bus: EventBus<GameEvents>;
  readonly player: PlayerCharacter;
  readonly driving: PlayerVehicleController;
  /** Radius of the ground-collider ring around the streaming centre (m). */
  readonly ring: number;
  /** Streaming centre (the camera). */
  centre(): { x: number; z: number };
  vehicleDef(id: string): VehicleDef | undefined;
  enemyDef(id: string): EnemyDef | undefined;
  /** Look of a story character ('random': a stranger), from a seed string. */
  appearance(character: string, seed: string): CharacterAppearance;
  heat(): number;
  raiseHeat(level: number): void;
  clearHeat(): void;
  give(weapon: string, ammo: number): void;
  pay(amount: number): void;
  help(text: string, seconds: number): void;
  /** Teleports the player on foot (waits for streamed ground). */
  placePlayer(x: number, y: number, z: number, yaw: number): void;
}

interface Actor {
  readonly def: ActorDef;
  readonly status: ActorStatus;
  /** Where it appears (place + offset). */
  readonly x: number;
  readonly y: number;
  readonly z: number;
  readonly yaw: number;
  vehicle: VehicleInstance | null;
  /** The person, the enemy's body, or the vehicle's driver. */
  npc: NpcCharacter | null;
  enemy: Enemy | null;
  driver: PursuitDriver | null;
  order: DriveOrder | null;
  readonly orders: PursuitOrders;
  arrived: boolean;
  bailing: boolean;
  frozen: boolean;
  ramCooldown: number;
  /** Last forward sensor reading: free metres, the body it hit (-1: none) and its groups (probes). */
  free: number;
  blockerBody: number;
  blockerGroups: number;
  /** Seconds spent waiting for a clear spot. */
  waited: number;
}

/**
 * The missions' `MissionWorld` in the running game: actors become real vehicles (with NPC drivers
 * that follow drive orders on the lane network), story characters, fighters and pickups. Actors
 * wait for streamed ground and a free spot before they appear; people too close to the edge of
 * the collider ring go back to waiting, vehicles there are held still. Ramming a fleeing car
 * damages its engine faster (chases end in a reasonable time).
 */
export class MissionStage implements MissionWorld {
  private readonly actors = new Map<string, Actor>();
  private readonly byVehicle = new Map<number, Actor>();
  private readonly places = new Map<string, MissionPlace>();
  private readonly me: MissionPlayer = {
    x: 0,
    y: 0,
    z: 0,
    alive: true,
    cuffed: false,
    inVehicle: false,
    vehicle: null,
    speed: 0,
  };
  private readonly hit = createRayHit();
  private readonly spot = { x: 0, y: 0, z: 0 };
  private squad: Squad | null = null;
  /** Seat the player in this vehicle actor once it exists (retry into a car). */
  private seatIn: string | null = null;
  /** Spawned this attempt (seed strings for looks). */
  private serial = 0;

  constructor(private readonly host: StageHost) {
    host.vehicles.listeners.removed.push((v) => {
      const a = this.byVehicle.get(v.id);
      if (!a) return;
      this.byVehicle.delete(v.id);
      a.vehicle = null;
      a.status.present = false;
      a.status.gone = true;
    });
    host.npcs.listeners.removed.push((npc) => {
      for (const a of this.actors.values()) {
        if (a.npc !== npc) continue;
        a.npc = null;
        a.enemy = null;
        if (a.def.kind === 'person' || a.def.kind === 'enemy') {
          a.status.present = false;
          a.status.gone = true;
        }
      }
    });
    host.bus.on('vehicle:impact', ({ vehicle, force }) => this.rammed(vehicle, force));
  }

  setPlaces(places: Iterable<MissionPlace>): void {
    this.places.clear();
    for (const p of places) this.places.set(p.id, p);
  }

  /** Every actor and what it is doing (probes). */
  describe(): Record<string, unknown>[] {
    return [...this.actors.entries()].map(([id, a]) => ({
      id,
      kind: a.def.kind,
      present: a.status.present,
      gone: a.status.gone,
      x: Math.round(a.status.x),
      z: Math.round(a.status.z),
      alive: a.status.alive,
      health: Number(a.status.health.toFixed(2)),
      driver: a.status.driver,
      speed: Number(a.status.speed.toFixed(1)),
      drive: a.driver?.state ?? null,
      free: Number(a.free.toFixed(1)),
      blocker: this.blockerName(a),
      order: a.order?.to.id ?? null,
      arrived: a.arrived,
      frozen: a.frozen,
    }));
  }

  /** The mission vehicle actor id of a vehicle (null: not a mission vehicle). */
  actorOf(v: VehicleInstance): string | null {
    return this.byVehicle.get(v.id)?.def.id ?? null;
  }

  vehicleOf(id: string): VehicleInstance | null {
    return this.actors.get(id)?.vehicle ?? null;
  }

  npcOf(id: string): NpcCharacter | null {
    return this.actors.get(id)?.npc ?? null;
  }

  /** Actors in the world (markers). */
  forEachPresent(fn: (id: string, def: ActorDef, status: ActorStatus) => void): void {
    for (const [id, a] of this.actors) if (a.status.present) fn(id, a.def, a.status);
  }

  // ---- MissionWorld ------------------------------------------------------------------------------

  player(): MissionPlayer {
    const { player, driving } = this.host;
    const me = this.me;
    const v = player.seated ? driving.vehicle : null;
    if (v) {
      const t = v.sim.body.translation();
      me.x = t.x;
      me.y = t.y;
      me.z = t.z;
      me.speed = v.sim.speed;
    } else {
      const p = player.motor.position;
      me.x = p.x;
      me.y = p.y;
      me.z = p.z;
      me.speed = player.motor.speed;
    }
    me.alive = player.alive;
    me.cuffed = player.cuffed;
    me.inVehicle = v !== null && driving.driving;
    me.vehicle = me.inVehicle && v ? this.actorOf(v) : null;
    return me;
  }

  heat(): number {
    return this.host.heat();
  }

  place(id: string): MissionPlace | undefined {
    return this.places.get(id);
  }

  actor(id: string): ActorStatus | null {
    return this.actors.get(id)?.status ?? null;
  }

  spawn(def: ActorDef, place: MissionPlace): void {
    this.remove(def.id);
    const [right, forward] = def.offset ?? [0, 0];
    const s = Math.sin(place.yaw);
    const c = Math.cos(place.yaw);
    // Forward (sin yaw, cos yaw); right of it (−cos yaw, sin yaw).
    const x = place.x + forward * s - right * c;
    const z = place.z + forward * c + right * s;
    const a: Actor = {
      def,
      status: {
        kind: def.kind,
        present: false,
        gone: false,
        x,
        y: place.y,
        z,
        alive: true,
        health: def.kind === 'vehicle' ? (def.health ?? 1) : 1,
        speed: 0,
        driver: def.kind === 'vehicle' && def.driver !== undefined ? 'npc' : 'none',
        driverAlive: def.kind === 'vehicle' && def.driver !== undefined,
        surrendered: false,
        fled: false,
        collected: false,
      },
      x,
      y: place.y,
      z,
      yaw: place.yaw + (def.facing ?? 0),
      vehicle: null,
      npc: null,
      enemy: null,
      driver: null,
      order: null,
      orders: emptyOrders(),
      arrived: false,
      bailing: false,
      frozen: false,
      ramCooldown: 0,
      free: 0,
      blockerBody: -1,
      blockerGroups: 0,
      waited: 0,
    };
    this.actors.set(def.id, a);
    if (def.kind === 'vehicle') this.host.parked.reserve(`mission:${def.id}`, x, z, STAGE.reserveRadius);
    // Pickups are only a point and a marker.
    if (def.kind === 'pickup') a.status.present = true;
  }

  remove(id: string): void {
    const a = this.actors.get(id);
    if (!a) return;
    this.actors.delete(id);
    this.host.parked.release(`mission:${id}`);
    if (this.seatIn === id) this.seatIn = null;
    const { npcs, vehicles, driving } = this.host;
    const v = a.vehicle;
    if (v) {
      this.byVehicle.delete(v.id);
      if (v.driver === 'player') driving.forceExit();
      if (v.occupant && v.occupant !== a.npc) {
        npcs.remove(v.occupant);
        v.occupant = null;
      }
      if (vehicles.vehicles.includes(v)) vehicles.remove(v);
    }
    const npc = a.npc;
    if (npc && npcs.npcs.includes(npc)) npcs.remove(npc);
    a.status.present = false;
    a.status.gone = true;
  }

  drive(vehicle: string, order: DriveOrder): void {
    const a = this.actors.get(vehicle);
    if (!a || a.def.kind !== 'vehicle') return;
    a.order = order;
    a.arrived = false;
    a.driver?.reset();
  }

  stop(vehicle: string): void {
    const a = this.actors.get(vehicle);
    if (!a) return;
    a.order = null;
    a.driver?.reset();
  }

  bail(vehicle: string): void {
    const a = this.actors.get(vehicle);
    if (!a) return;
    a.order = null;
    a.bailing = true;
  }

  attack(ids: readonly string[]): void {
    const p = this.player();
    for (const id of ids) this.actors.get(id)?.enemy?.told(p.x, p.y, p.z);
  }

  give(weapon: string, ammo: number): void {
    this.host.give(weapon, ammo);
  }

  help(text: string, seconds: number): void {
    this.host.help(text, seconds);
  }

  raiseHeat(level: number): void {
    this.host.raiseHeat(level);
  }

  placePlayer(place: MissionPlace, vehicle: string | null): void {
    const { player, driving } = this.host;
    if (driving.busy) driving.forceExit();
    this.seatIn = vehicle;
    player.vitals.health = player.vitals.maxHealth;
    // Someone of the mission stands (or will appear) right there: the player stands beside them.
    let x = place.x;
    let z = place.z;
    for (const a of this.actors.values()) {
      if (a.def.kind !== 'person' && a.def.kind !== 'enemy') continue;
      if ((a.x - x) ** 2 + (a.z - z) ** 2 > 1.5 * 1.5) continue;
      // Two metres to the right of the place's facing (along the sidewalk for sidewalk places).
      x = place.x - Math.cos(place.yaw) * 2;
      z = place.z + Math.sin(place.yaw) * 2;
      break;
    }
    this.host.placePlayer(x, place.y, z, place.yaw);
  }

  clearHeat(): void {
    this.host.clearHeat();
  }

  pay(amount: number): void {
    this.host.pay(amount);
  }

  halt(): void {
    for (const a of this.actors.values()) {
      a.order = null;
      a.bailing = false;
    }
  }

  clear(): void {
    for (const id of [...this.actors.keys()]) this.remove(id);
    this.seatIn = null;
    this.squad = null;
  }

  release(): void {
    const p = this.player();
    for (const [id, a] of [...this.actors]) {
      this.host.parked.release(`mission:${id}`);
      const v = a.vehicle;
      if (v) {
        if (a.frozen && v.sim instanceof RaycastVehicle) this.thaw(a, v.sim);
        v.owner = 'free';
        v.persistent = false;
        v.aiDriven = false;
        if (v.driver === 'npc' && v.sim instanceof RaycastVehicle) parkedControls(v.sim.controls);
        this.byVehicle.delete(v.id);
      }
      const npc = a.npc;
      if (a.def.kind === 'person' && npc) npc.pinned = false;
      // Fighters that never got close stay out of the world; the rest are the combat AI's.
      if (a.enemy && a.enemy.alive && Math.hypot(a.status.x - p.x, a.status.z - p.z) > 40 && npc)
        this.host.npcs.remove(npc);
      this.actors.delete(id);
    }
    this.seatIn = null;
    this.squad = null;
  }

  // ---- per tick ----------------------------------------------------------------------------------

  /** One fixed step: spawns, drivers, freezing, statuses (before the runner reads them). */
  fixedUpdate(dt: number): void {
    const c = this.host.centre();
    const p = this.player();
    for (const a of this.actors.values()) {
      if (a.status.gone) continue;
      if (!a.status.present) {
        this.trySpawn(a, c, dt);
        continue;
      }
      switch (a.def.kind) {
        case 'vehicle':
          this.stepVehicle(a, dt, c, p);
          break;
        case 'person':
          this.stepPerson(a, dt, c, p);
          break;
        case 'enemy':
          this.stepEnemy(a, c);
          break;
        case 'pickup':
          if (!a.status.collected && !p.inVehicle && p.alive) {
            const d = Math.hypot(p.x - a.x, p.z - a.z);
            if (d < STAGE.pickupRadius && Math.abs(p.y - a.y) < 2) a.status.collected = true;
          }
          break;
      }
    }
    // A retry into a vehicle: seat the player once it exists.
    const seat = this.seatIn ? this.actors.get(this.seatIn) : undefined;
    if (seat?.vehicle && !this.host.player.placing && this.host.player.alive) {
      this.seatIn = null;
      this.host.driving.enterImmediately(seat.vehicle);
    }
  }

  private trySpawn(a: Actor, c: { x: number; z: number }, dt: number): void {
    const host = this.host;
    if ((a.x - c.x) ** 2 + (a.z - c.z) ** 2 > (host.ring - STAGE.spawnInside) ** 2) return;
    const y = this.groundY(a.x, a.y + 4, a.z);
    if (y === null) return;
    const def = a.def;
    switch (def.kind) {
      case 'vehicle': {
        const vdef = host.vehicleDef(def.model);
        if (!vdef) return;
        // Someone on the spot (a passing car, the player): after a moment try along the kerb.
        const spot = this.carSpot(a, y, vdef.width / 2 + 0.6);
        if (!spot) {
          a.waited += dt;
          return;
        }
        const v = host.vehicles.spawn(vdef, spot.x, spot.y + 0.05, spot.z, a.yaw, {
          colour: def.colour ?? vdef.colours[0],
          locked: def.locked ?? false,
          engineOn: def.engineOn ?? false,
          owner: 'mission',
        });
        v.persistent = true;
        v.engineHealth = vdef.durability * (def.health ?? 1);
        if (v.sim instanceof RaycastVehicle) parkedControls(v.sim.controls);
        a.vehicle = v;
        this.byVehicle.set(v.id, a);
        if (def.driver !== undefined) {
          const npc = host.npcs.spawn(
            host.appearance(def.driver, `${def.id}:${this.serial++}`),
            spot.x,
            spot.y + 1,
            spot.z,
          );
          npc.sit(
            {
              anchor: v.view.mesh,
              seat: v.view.model.seat.clone(),
              door: (
                v.view.model.doors.find((d) => d.front && d.side > 0)?.stand ?? v.view.model.seat
              ).clone(),
              blend: 1,
              clip: 'sitDrive',
              steer: 0,
              hidden: false,
            },
            v.id,
          );
          v.occupant = npc;
          v.driver = 'npc';
          a.npc = npc;
        }
        break;
      }
      case 'person': {
        const at = this.freeSpot(a.x, y, a.z);
        const npc = host.npcs.spawn(host.appearance(def.character, def.id), at.x, y + 0.1, at.z);
        npc.motor.yaw = a.yaw;
        npc.pinned = true;
        a.npc = npc;
        break;
      }
      case 'enemy': {
        const edef = host.enemyDef(def.enemy);
        if (!edef) return;
        const at = this.freeSpot(a.x, y, a.z);
        this.squad ??= host.enemies.newSquad();
        const e = host.enemies.spawn(edef, at.x, y + 0.1, at.z, a.yaw, this.squad, false);
        a.enemy = e;
        a.npc = e.npc;
        break;
      }
      case 'pickup':
        break;
    }
    a.status.present = true;
    a.status.y = y;
  }

  private stepVehicle(a: Actor, dt: number, c: { x: number; z: number }, p: MissionPlayer): void {
    const v = a.vehicle;
    const s = a.status;
    if (!v) return;
    const t = v.sim.body.translation();
    s.x = t.x;
    s.y = t.y;
    s.z = t.z;
    s.speed = v.sim.speed;
    s.alive = !v.wrecked;
    s.health = Math.max(0, v.engineHealth / v.def.durability);
    s.driver = v.driver;
    s.driverAlive = v.driver === 'npc' && v.occupant !== null && v.occupant.alive;
    a.ramCooldown = Math.max(0, a.ramCooldown - dt);
    const sim = v.sim;
    if (!(sim instanceof RaycastVehicle)) return;
    // Near the edge of the collider ring nothing may move (no ground under it farther out).
    const d = Math.hypot(t.x - c.x, t.z - c.z);
    if (v.driver !== 'player') {
      if (!a.frozen && d > this.host.ring - STAGE.freezeInside) {
        a.frozen = true;
        sim.setKinematic(true);
      } else if (a.frozen && d < this.host.ring - STAGE.thawInside) this.thaw(a, sim);
    } else if (a.frozen) this.thaw(a, sim);
    if (a.frozen) return;
    // The player took it, it burns out, or its driver is gone: the order ends.
    const npc = v.occupant;
    const driverOk = v.driver === 'npc' && npc !== null && npc.alive;
    if (!driverOk || v.wrecked) {
      a.order = null;
      a.bailing = false;
      v.aiDriven = false;
      return;
    }
    if (a.bailing) {
      v.aiDriven = false;
      parkedControls(sim.controls);
      if (sim.speed < 1.5) this.ejectDriver(a, v, p);
      return;
    }
    const order = a.order;
    if (!order || v.held) {
      v.aiDriven = order !== null;
      parkedControls(sim.controls);
      return;
    }
    v.aiDriven = true;
    if (!a.driver) {
      a.driver = new PursuitDriver(sim, this.host.router, (x, y, z, dx, dz, half, max) =>
        this.ahead(a, sim, x, y, z, dx, dz, half, max),
      );
    }
    const o = a.orders;
    const gx = order.to.x;
    const gz = order.to.z;
    if (!a.arrived && Math.hypot(t.x - gx, t.z - gz) < STAGE.arrive) a.arrived = true;
    o.kind = a.arrived ? 'stop' : 'goto';
    o.x = gx;
    o.z = gz;
    o.maxSpeed = order.speed;
    o.visible = false;
    a.driver.drive(dt, o);
  }

  private stepPerson(a: Actor, dt: number, c: { x: number; z: number }, p: MissionPlayer): void {
    const npc = a.npc;
    const s = a.status;
    if (!npc) return;
    const q = npc.motor.position;
    s.x = q.x;
    s.y = q.y;
    s.z = q.z;
    s.alive = npc.alive;
    s.health = npc.health / Math.max(1, npc.maxHealth);
    s.speed = npc.motor.speed;
    if (this.dormant(a, c)) return;
    // Story characters turn toward the player who comes to talk.
    if (npc.state === 'idle' && npc.alive && !p.inVehicle) {
      const dx = p.x - q.x;
      const dz = p.z - q.z;
      if (dx * dx + dz * dz < STAGE.faceDistance ** 2) {
        const want = Math.atan2(dx, dz);
        let diff = want - npc.motor.yaw;
        diff = Math.atan2(Math.sin(diff), Math.cos(diff));
        npc.motor.yaw += Math.sign(diff) * Math.min(Math.abs(diff), 4 * dt);
      }
    }
  }

  private stepEnemy(a: Actor, c: { x: number; z: number }): void {
    const e = a.enemy;
    const s = a.status;
    if (!e) return;
    const q = e.npc.motor.position;
    s.x = q.x;
    s.y = q.y;
    s.z = q.z;
    s.alive = e.alive;
    s.health = e.npc.health / Math.max(1, e.npc.maxHealth);
    s.surrendered = e.state === 'surrendered';
    s.fled = e.tactic === 'retreat';
    s.speed = e.npc.motor.speed;
    // Untouched fighters far from the player wait offstage (they keep their post).
    if (e.state === 'idle' && e.alive) this.dormant(a, c);
  }

  /** People near the ring edge leave the world and wait to appear again (true if they left). */
  private dormant(a: Actor, c: { x: number; z: number }): boolean {
    const npc = a.npc;
    if (!npc) return false;
    const q = npc.motor.position;
    if ((q.x - c.x) ** 2 + (q.z - c.z) ** 2 < (this.host.ring - STAGE.dormantInside) ** 2) return false;
    a.npc = null;
    a.enemy = null;
    this.host.npcs.remove(npc);
    // The removal listener marked it gone: it is only waiting.
    a.status.gone = false;
    a.status.present = false;
    a.status.x = a.x;
    a.status.y = a.y;
    a.status.z = a.z;
    return true;
  }

  private thaw(a: Actor, sim: RaycastVehicle): void {
    a.frozen = false;
    const t = sim.body.translation();
    const q = sim.body.rotation();
    sim.resume(t.x, t.y, t.z, 2 * Math.atan2(q.y, q.w), 0, 0);
  }

  private ejectDriver(a: Actor, v: VehicleInstance, p: MissionPlayer): void {
    const npc = v.occupant;
    a.bailing = false;
    if (!npc) return;
    const t = v.sim.body.translation();
    const q = v.sim.body.rotation();
    const yaw = 2 * Math.atan2(q.y, q.w);
    const door = v.view.model.doors.find((d) => d.front && d.side > 0);
    const side = (door?.stand.x ?? v.def.width / 2 + 0.6) + 0.5;
    npc.ejectAndFlee(
      t.x + Math.cos(yaw) * side,
      t.y + 0.1,
      t.z - Math.sin(yaw) * side,
      yaw + Math.PI / 2,
      p.x,
      p.z,
    );
    // On foot the driver is an ordinary person again (the crowd takes them in later).
    npc.pinned = false;
    v.occupant = null;
    v.driver = 'none';
    v.aiDriven = false;
    if (a.npc === npc) a.npc = null;
  }

  /** Extra engine damage when the player's car rams a fleeing mission car. */
  private rammed(vehicle: number, force: number): void {
    const a = this.byVehicle.get(vehicle);
    const v = a?.vehicle;
    if (!a || !v || a.order?.style !== 'flee' || a.ramCooldown > 0 || force < STAGE.ramForce || v.wrecked)
      return;
    const mine = this.host.player.seated ? this.host.driving.vehicle : null;
    if (!mine || mine === v) return;
    const t = v.sim.body.translation();
    const m = mine.sim.body.translation();
    if ((t.x - m.x) ** 2 + (t.z - m.z) ** 2 > STAGE.ramDistance ** 2) return;
    a.ramCooldown = STAGE.ramCooldown;
    this.host.damage.damage(v, v.def.durability * STAGE.ramDamage);
  }

  /** Free distance ahead of a mission car (a fleeing one ignores the player's car). */
  private ahead(
    a: Actor,
    sim: RaycastVehicle,
    x: number,
    y: number,
    z: number,
    dx: number,
    dz: number,
    half: number,
    max: number,
  ): number {
    const physics = this.host.physics;
    const mine = this.host.player.seated ? this.host.driving.vehicle : null;
    const ignore = a.order?.style === 'flee' && mine ? mine.sim.body.handle : -1;
    let free = max;
    for (const side of SIDES) {
      const ox = x + dz * half * side;
      const oz = z - dx * half * side;
      if (!physics.castRay(ox, y + 0.75, oz, dx, 0, dz, max, this.hit, AHEAD, sim.body)) continue;
      const body = this.hit.collider?.parent();
      if (body && body.handle === ignore) continue;
      if (this.hit.distance < free) {
        free = this.hit.distance;
        a.blockerBody = body ? body.handle : -1;
        a.blockerGroups = this.hit.collider?.collisionGroups() ?? 0;
      }
    }
    a.free = free;
    if (free >= max) {
      a.blockerBody = -1;
      a.blockerGroups = 0;
    }
    return free;
  }

  /** What the forward sensor of a mission vehicle last hit, for probes. */
  private blockerName(a: Actor): string {
    if (a.blockerBody < 0 && a.blockerGroups === 0) return '';
    const v = a.blockerBody >= 0 ? this.host.vehicles.byBody(a.blockerBody) : undefined;
    return v ? `${v.def.id}#${v.id}:${v.owner}` : `groups ${a.blockerGroups}`;
  }

  private groundY(x: number, fromY: number, z: number): number | null {
    if (!this.host.physics.castRay(x, fromY, z, 0, -1, 0, 12, this.hit, GROUND)) return null;
    return this.hit.ny > 0.6 ? this.hit.y : null;
  }

  /**
   * Where a vehicle actor can appear: its own spot if nothing is on it, else (after waiting a
   * moment) a free spot up to 12 m ahead or behind along its facing. Null: wait.
   */
  private carSpot(a: Actor, y: number, radius: number): { x: number; y: number; z: number } | null {
    const physics = this.host.physics;
    const out = this.spot;
    for (const shift of CAR_SHIFTS) {
      if (shift !== 0 && a.waited < STAGE.carWait) break;
      const x = a.x + Math.sin(a.yaw) * shift;
      const z = a.z + Math.cos(a.yaw) * shift;
      const gy = shift === 0 ? y : this.groundY(x, y + 4, z);
      if (gy === null || Math.abs(gy - y) > 1.5) continue;
      if (physics.overlapsSphere(x, gy + 1.2, z, radius, CAR_BLOCKERS)) continue;
      out.x = x;
      out.y = gy;
      out.z = z;
      return out;
    }
    return null;
  }

  /** A spot for a person at or near (x, z) that is not inside a wall, prop or car. */
  private freeSpot(x: number, y: number, z: number): { x: number; z: number } {
    const physics = this.host.physics;
    if (!physics.overlapsSphere(x, y + 1, z, 0.35, BODY_BLOCKERS)) return { x, z };
    for (const r of [1.2, 2.4]) {
      for (let k = 0; k < 8; k++) {
        const ang = (k / 8) * Math.PI * 2;
        const px = x + Math.cos(ang) * r;
        const pz = z + Math.sin(ang) * r;
        if (!physics.overlapsSphere(px, y + 1, pz, 0.35, BODY_BLOCKERS)) return { x: px, z: pz };
      }
    }
    return { x, z };
  }
}
