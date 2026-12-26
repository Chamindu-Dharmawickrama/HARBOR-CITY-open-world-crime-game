import type { Collider } from '@dimforge/rapier3d-compat';
import * as THREE from 'three';
import type { EnemyDef } from '../ai/combat/enemy-def';
import type { Enemy } from '../ai/combat/enemy';
import type { EnemyManager, Squad } from '../ai/combat/enemy-manager';
import type { ActionClip, Animator } from '../characters/anim/animator';
import type { NpcCharacter } from '../characters/npc/npc-character';
import type { NpcManager } from '../characters/npc/npc-manager';
import { BONE_INDEX } from '../characters/rig/skeleton-def';
import type { PlayerCharacter } from '../characters/player/player-character';
import type { CharacterAppearance } from '../characters/rig/appearance';
import { headingOf } from '../core/attitude';
import type { EventBus, GameEvents } from '../core/events';
import { Group, GROUPS_STATIC_PROP, interactionGroups } from '../physics/collision-groups';
import { createRayHit, type PhysicsWorld } from '../physics/physics-world';
import { createHeliMaterials, HeliFlight, HeliView, type HeliMaterials } from '../police/helicopter';
import type { LaneRouter } from '../police/lane-router';
import {
  emptyOrders,
  patienceWith,
  PursuitDriver,
  type PursuitOrders,
  type Sensed,
} from '../police/pursuit-driver';
import { createLanePoint } from '../ai/traffic/lane-network';
import { bodyForward } from '../ai/traffic/physics-driver';
import { clamp } from '../core/math';
import type { VehicleDamage } from '../vehicles/damage/vehicle-damage';
import type { ParkedVehicles } from '../vehicles/parked/parked-vehicles';
import type { PlayerVehicleController } from '../vehicles/player/player-vehicle-controller';
import { createExitSpot, type ExitSpots } from '../vehicles/recovery/exit-spots';
import type { VehicleRecovery } from '../vehicles/recovery/vehicle-recovery';
import { BoatSim } from '../vehicles/sim/boat-sim';
import { RaycastVehicle } from '../vehicles/sim/raycast-vehicle';
import { parkedControls } from '../vehicles/sim/vehicle-controls';
import type { VehicleDef } from '../vehicles/vehicle-def';
import { toVehicle, toWorld } from '../vehicles/vehicle-frame';
import { passengerRoom, seatDriver } from '../vehicles/seats';
import type { VehicleInstance, VehicleManager } from '../vehicles/vehicle-manager';
import { pilotBoat } from './boat-pilot';
import { SceneryView } from './scenery-view';
import type { ActorDef, SceneryModel, SoundCue } from './mission-def';
import type {
  ActorStatus,
  DriveOrder,
  MissionPlace,
  MissionPlayer,
  MissionWorld,
  WalkOrder,
} from './mission-world';
import { walkAround } from '../vehicles/walk-around';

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
  /**
   * Ramming a fleeing car: extra engine damage per hit (fraction of durability) once the hit changes its
   * speed by this much (m/s; between equal cars about 12 km/h faster than it), cooldown (s).
   */
  ramDamage: 0.06,
  ramSpeed: 1.5,
  ramCooldown: 0.6,
  ramDistance: 8,
  /** Seconds a vehicle actor waits for its own spot before trying beside it. */
  carWait: 1.5,
  /** Parking spots kept free around a vehicle actor's spot (m). */
  reserveRadius: 7,
  /** Passengers: walking speed to the car (m/s), they get in this close to the door (m), and wait while it moves faster than this (m/s). */
  boardSpeed: 3.2,
  boardReach: 1.1,
  boardWaitSpeed: 2,
  /**
   * Overturned cars, seconds after they came to rest: the driver puts it back on its wheels (or gives up,
   * fleeing), and where there is no room it goes back to the road.
   */
  rightAfter: 2.2,
  roadAfter: 6,
  /** … and one that is jammed is put back on the road after trying this long (s), even if the player sees it. */
  helpInSight: 25,
  /** Passengers climb out once nobody is at the wheel, one after another (s). */
  climbOut: 0.5,
  climbGap: 0.45,
  /** They keep this far from a burning car (m). */
  fireDistance: 14,
  /** Back in within this long once the car waits for them, whatever is in their way (s). */
  boardPatience: 9,
  /** Rear seats sit this far behind the front ones (m). */
  rearSeat: 0.95,
  /** A helicopter actor flies in from this far back and high (m) over this many seconds. */
  heliFrom: 140,
  heliHeight: 70,
  heliSeconds: 14,
  /** `walk` actions end this close to the mark (m). */
  markReach: 0.12,
  /** People turn to whom they face at this rate (rad/s). */
  turnRate: 4,
} as const;

/** Cars that hunt the player's (the `pursue` action). */
export const HUNT = {
  /** Seen (chased off the lanes) within this distance (m). */
  sight: 60,
  /** Speed cap by distance: a little slower on the bumper, faster when falling behind. */
  nearShare: 0.85,
  farShare: 1.35,
  farDistance: 70,
  /** Farther away than this (m), or stuck out of reach, for this long (s): back into the chase out of view. */
  lostDistance: 85,
  stuckDistance: 28,
  stuckSpeed: 1.5,
  rejoinAfter: 2.5,
  /** Two cars never come back within this long of each other (s): they would share the spot. */
  rejoinGap: 1.6,
  /** Rejoin spots: distance from the player (m), at least this far behind their heading (dot). */
  rejoinNear: 38,
  rejoinFar: 75,
  /**
   * A chaser bumps, then drops back: after leaning on the player's car this long (s, centres within
   * `leanDistance` m) it follows for `easeTime` s at a share of the player's speed. Without this one
   * car alongside pushed the player over the sea wall, and pinned a stopped one for good.
   */
  leanDistance: 5.2,
  leanTime: 0.7,
  easeTime: 3,
  easeShare: 0.75,
  /** The gap it leaves then (m), room enough to back out of a wall. */
  easeGap: 12,
  pinnedSpeed: 3,
  backTime: 1.4,
  /** A player on foot: pull up this far away (m). */
  footStop: 12,
} as const;

const GROUND = interactionGroups(0xffff, Group.WORLD);
const CAR_BLOCKERS = interactionGroups(0xffff, Group.VEHICLE | Group.CHARACTER | Group.PROP);
const BODY_BLOCKERS = interactionGroups(0xffff, Group.WORLD | Group.VEHICLE | Group.PROP | Group.CHARACTER);
const STEP_BLOCKERS = interactionGroups(0xffff, Group.WORLD | Group.VEHICLE | Group.PROP);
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
  /** Puts overturned vehicles back on their wheels; finds safe places to get out of them. */
  readonly recovery: VehicleRecovery;
  readonly exits: ExitSpots;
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
  setClock(hours: number): void;
  notify(text: string): void;
  /** Is this story character the player's own? */
  isPlayer(character: string): boolean;
  /** Could the player see a car at (x, z) right now? */
  inView(x: number, z: number): boolean;
  /** The player's body on screen (gestures in cutscenes). */
  readonly presentation: { readonly animator: Animator };
  /** Height of the sea (ferries). */
  readonly waterLevel: number;
  /** Where helicopter actors are drawn. */
  readonly scene: THREE.Object3D;
}

interface Actor {
  readonly def: ActorDef;
  readonly status: ActorStatus;
  /** Where it appears (place + offset, or its last mark). */
  x: number;
  y: number;
  z: number;
  yaw: number;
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
  /** Boats: next `via` waypoint of the order. */
  via: number;
  /** People: a ride in a vehicle (null: on foot). */
  ride: Ride | null;
  /** Helicopters. */
  heli: HeliActor | null;
  /** Scenery, with the collider that keeps people out of it (null: none). */
  scenery: SceneryView | null;
  solid: Collider | null;
  /** Vehicles: hunting the player's car, up to this speed (0: not), and how long it has been out of reach (s). */
  hunt: number;
  lost: number;
  /** A hunting car: how long it has leaned on the player's, and how long it still drops back (s). */
  lean: number;
  ease: number;
  /** People: where they are walking (null: standing), and whom they face ('' nobody). */
  walk: WalkOrder | null;
  facing: string;
}

interface Ride {
  /** Vehicle actor id to get into (null: the player's vehicle). */
  target: string | null;
  /** The vehicle they sit in (null: still walking to it). */
  seated: VehicleInstance | null;
  /** They had to climb out of it (it overturned, or burns) and get back in when they can. */
  out: boolean;
  /** Seconds the vehicle has waited for them to get back in. */
  waited: number;
}

interface HeliActor {
  readonly flight: HeliFlight;
  readonly view: HeliView;
  readonly from: THREE.Vector3;
  readonly to: THREE.Vector3;
  t: number;
}

const doorWorld = new THREE.Vector3();
const local = new THREE.Vector3();
const corner = { x: 0, z: 0 };
const forward = { x: 0, z: 1 };
/** Eye height as a share of body height. */
const FACE_SHARE = 0.93;

/** On its side or roof, or on its way back onto its wheels. */
function lyingOver(v: VehicleInstance): boolean {
  return v.attitude !== 'wheels' || v.righting !== null;
}

/** Turns `yaw` toward `want` by at most `step` (rad), the short way round. */
function turnToward(yaw: number, want: number, step: number): number {
  const diff = Math.atan2(Math.sin(want - yaw), Math.cos(want - yaw));
  return yaw + Math.sign(diff) * Math.min(Math.abs(diff), step);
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
    used: false,
    chose: -1,
    overturned: false,
  };
  private readonly exit = createExitSpot();
  private readonly hit = createRayHit();
  private readonly spot = { x: 0, y: 0, z: 0 };
  private squad: Squad | null = null;
  private heliMaterials: HeliMaterials | null = null;
  /** The player pressed interact for a `use` step this tick (the game's input system sets it). */
  used = false;
  /** Option picked on the choice cards this tick (−1: none). */
  chose = -1;
  /** Whom the player turns to (a cutscene; '' nobody). */
  private playerFacing = '';
  private readonly lanes: number[] = [];
  private rejoinCool = 0;
  private readonly lanePoint = createLanePoint();
  /** Seat the player in this vehicle actor once it exists (retry into a car). */
  private seatIn: string | null = null;
  /** Spawned this attempt (seed strings for looks). */
  private serial = 0;

  constructor(private readonly host: StageHost) {
    host.vehicles.listeners.removed.push((v) => {
      // Passengers of a vehicle that goes away step out first.
      for (const r of this.actors.values()) if (r.ride?.seated === v) this.unseat(r);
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
    host.bus.on('vehicle:impact', ({ vehicle, dv }) => this.rammed(vehicle, dv));
  }

  setPlaces(places: Iterable<MissionPlace>): void {
    this.places.clear();
    for (const p of places) this.places.set(p.id, p);
  }

  /** Adds (or replaces) places, e.g. a generated job's. */
  addPlaces(places: Iterable<MissionPlace>): void {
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
      order: a.order?.to.id ?? (a.hunt > 0 ? 'hunt' : null),
      arrived: a.arrived,
      frozen: a.frozen,
      aboard: a.status.aboard,
      overturned: a.status.overturned,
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

  /**
   * Ground distance (m) from (x, z) to the nearest actor in the world playing this story
   * character (Infinity: none; a line from them comes over the phone).
   */
  characterDistance(character: string, x: number, z: number): number {
    let best = Infinity;
    for (const a of this.actors.values()) {
      const d = a.def;
      if (!a.status.present || (d.kind !== 'person' && d.kind !== 'enemy') || d.character !== character)
        continue;
      best = Math.min(best, Math.hypot(a.status.x - x, a.status.z - z));
    }
    return best;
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
    me.used = this.used;
    me.chose = this.chose;
    me.overturned = v !== null && lyingOver(v);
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
        yaw: place.yaw + (def.facing ?? 0),
        alive: true,
        health: def.kind === 'vehicle' ? (def.health ?? 1) : 1,
        speed: 0,
        driver: def.kind === 'vehicle' && def.driver !== undefined ? 'npc' : 'none',
        driverAlive: def.kind === 'vehicle' && def.driver !== undefined,
        overturned: false,
        surrendered: false,
        fled: false,
        collected: false,
        alerted: false,
        aboard: '',
        landed: false,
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
      via: 0,
      ride: null,
      heli: null,
      scenery: null,
      solid: null,
      hunt: 0,
      lost: 0,
      lean: 0,
      ease: 0,
      walk: null,
      facing: 'player',
    };
    this.actors.set(def.id, a);
    if (def.kind === 'vehicle') this.host.parked.reserve(`mission:${def.id}`, x, z, STAGE.reserveRadius);
    // Pickups are only a point and a marker.
    if (def.kind === 'pickup') a.status.present = true;
    if (def.kind === 'heli') this.spawnHeli(a, def.colour);
    // A ferry is there at once (open water); a cart waits for the sidewalk it stands on.
    if (def.kind === 'scenery' && def.model === 'ferry') this.showScenery(a, def.model, this.host.waterLevel);
  }

  remove(id: string): void {
    const a = this.actors.get(id);
    if (!a) return;
    this.actors.delete(id);
    this.host.parked.release(`mission:${id}`);
    if (this.seatIn === id) this.seatIn = null;
    const { npcs, vehicles, driving } = this.host;
    if (a.ride?.seated) this.unseat(a);
    this.disposeScenery(a);
    const v = a.vehicle;
    if (v) {
      for (const r of this.actors.values()) if (r.ride?.seated === v) this.unseat(r);
      this.byVehicle.delete(v.id);
      if (v.driver === 'player') driving.forceExit();
      if (v.occupant && v.occupant !== a.npc) {
        npcs.remove(v.occupant, 'story');
        v.occupant = null;
      }
      if (vehicles.vehicles.includes(v)) vehicles.remove(v);
    }
    const npc = a.npc;
    if (npc && npcs.npcs.includes(npc)) npcs.remove(npc, 'story');
    a.status.present = false;
    a.status.gone = true;
  }

  drive(vehicle: string, order: DriveOrder): void {
    const a = this.actors.get(vehicle);
    if (!a || a.def.kind !== 'vehicle') return;
    a.order = order;
    a.hunt = 0;
    a.arrived = false;
    a.via = 0;
    a.driver?.reset();
  }

  pursue(vehicle: string, speed: number): void {
    const a = this.actors.get(vehicle);
    if (!a || a.def.kind !== 'vehicle') return;
    a.order = null;
    a.hunt = speed;
    a.lost = 0;
    a.driver?.reset();
  }

  walk(actor: string, order: WalkOrder): void {
    const a = this.actors.get(actor);
    if (!a || a.def.kind !== 'person') return;
    a.walk = order;
    if (order.toward) a.facing = order.toward;
  }

  mark(who: string, order: WalkOrder): void {
    if (who === 'player') {
      if (this.host.driving.busy) this.host.driving.forceExit();
      this.seatIn = null;
      this.playerFacing = order.toward;
      const p = this.player();
      this.host.placePlayer(order.x, p.y, order.z, this.yawToward(order.x, order.z, order.toward, 0));
      return;
    }
    const a = this.actors.get(who);
    if (a?.def.kind === 'vehicle') this.park(a, order);
    if (!a || a.def.kind !== 'person') return;
    a.walk = null;
    if (order.toward) a.facing = order.toward;
    // Someone who is not here (too far away until now) appears on the mark.
    a.x = order.x;
    a.z = order.z;
    const npc = a.npc;
    if (!npc) {
      a.ride = null;
      a.status.x = order.x;
      a.status.z = order.z;
      return;
    }
    if (a.ride?.seated) this.unseat(a);
    a.ride = null;
    const y = this.groundY(order.x, npc.motor.position.y + 4, order.z) ?? npc.motor.position.y;
    a.y = y;
    const yaw = this.yawToward(order.x, order.z, a.facing, npc.motor.yaw);
    npc.placeAt(order.x, y, order.z, yaw, this.host.npcs.transformStore);
    npc.state = 'idle';
    npc.driven = false;
    a.status.x = order.x;
    a.status.z = order.z;
  }

  /** Stands a car on its mark, stopped (one that is not here yet appears there). */
  private park(a: Actor, order: WalkOrder): void {
    a.x = a.status.x = order.x;
    a.z = a.status.z = order.z;
    a.yaw = a.status.yaw = order.yaw;
    const v = a.vehicle;
    if (!v) return;
    const y = this.groundY(order.x, a.status.y + 4, order.z);
    if (y === null) return;
    this.host.recovery.cancel(v);
    v.sim.teleport(order.x, y + 0.05, order.z, order.yaw);
    a.status.y = y;
    a.status.speed = 0;
  }

  face(who: string, toward: string): void {
    if (who === 'player') this.playerFacing = toward;
    else {
      const a = this.actors.get(who);
      if (a) a.facing = toward;
    }
  }

  sound(cue: SoundCue, at: string): void {
    const p = at === 'player' ? this.player() : (this.actors.get(at)?.status ?? this.places.get(at));
    if (p) this.host.bus.emit('mission:sound', { cue, x: p.x, y: p.y, z: p.z });
  }

  settled(): boolean {
    if (this.host.player.placing) return false;
    const c = this.host.centre();
    for (const a of this.actors.values()) {
      if (a.status.present || a.status.gone) continue;
      if ((a.x - c.x) ** 2 + (a.z - c.z) ** 2 < (this.host.ring - STAGE.spawnInside) ** 2) return false;
    }
    return true;
  }

  /** A story character moves their hands while speaking (nothing when they are not here on their feet). */
  gesture(character: string, clip: ActionClip, seconds: number): void {
    for (const a of this.actors.values()) {
      const d = a.def;
      if (d.kind !== 'person' || d.character !== character) continue;
      if (a.npc?.alive === true && !a.npc.seat && !a.npc.knockedDown)
        a.npc.animator.playAction(clip, seconds);
      return;
    }
    const { player, presentation } = this.host;
    if (this.host.isPlayer(character) && !player.controlsEnabled && !player.seated)
      presentation.animator.playAction(clip, seconds);
  }

  /** The cutscene is over: the player looks where they like again. */
  freePlayer(): void {
    this.playerFacing = '';
  }

  /** Where someone of a shot is on screen: feet, facing and face height (null: not here). */
  shotPoint(id: string, out: { x: number; y: number; z: number; yaw: number; face: number }): boolean {
    if (id === 'player') {
      const m = this.host.player.motor;
      out.x = m.position.x;
      out.y = m.position.y;
      out.z = m.position.z;
      out.yaw = m.yaw;
      out.face = m.height * FACE_SHARE;
      return true;
    }
    const a = this.actors.get(id);
    if (!a) {
      const p = this.places.get(id);
      if (!p) return false;
      out.x = p.x;
      out.y = p.y;
      out.z = p.z;
      out.yaw = p.yaw;
      out.face = 0;
      return true;
    }
    if (!a.status.present) return false;
    out.x = a.status.x;
    out.y = a.status.y;
    out.z = a.status.z;
    out.yaw = a.yaw;
    out.face = 0;
    if (a.def.kind === 'person' || a.def.kind === 'enemy') {
      if (!a.npc) return false;
      out.yaw = a.npc.motor.yaw;
      out.face = a.npc.appearance.body.height * FACE_SHARE;
      if (a.npc.knockedDown) {
        // Lying or getting up: the camera stays on the head.
        a.npc.view.bonePosition(BONE_INDEX.head, local);
        out.x = local.x;
        out.z = local.z;
        out.face = local.y - out.y;
      }
    } else if (a.vehicle) {
      out.yaw = headingOf(a.vehicle.sim.body.rotation());
    }
    return true;
  }

  private yawToward(x: number, z: number, toward: string, fallback: number): number {
    const p =
      toward === 'player' ? this.player() : (this.actors.get(toward)?.status ?? this.places.get(toward));
    if (!p || (p.x - x) ** 2 + (p.z - z) ** 2 < 0.01) return fallback;
    return Math.atan2(p.x - x, p.z - z);
  }

  private disposeScenery(a: Actor): void {
    a.heli?.view.dispose();
    a.heli = null;
    a.scenery?.dispose();
    a.scenery = null;
    if (a.solid) this.host.physics.removeCollider(a.solid);
    a.solid = null;
  }

  private showScenery(a: Actor, model: SceneryModel, y: number): void {
    const view = new SceneryView(model);
    view.root.position.set(a.x, y, a.z);
    view.root.rotation.y = a.yaw;
    this.host.scene.add(view.root);
    a.scenery = view;
    a.status.present = true;
    a.status.y = y;
    const box = view.solid;
    if (box)
      a.solid = this.host.physics.createFixedBox({
        position: [a.x, y + box[1], a.z],
        halfExtents: box,
        rotation: [0, Math.sin(a.yaw / 2), 0, Math.cos(a.yaw / 2)],
        groups: GROUPS_STATIC_PROP,
      });
  }

  stop(vehicle: string): void {
    const a = this.actors.get(vehicle);
    if (!a) return;
    a.order = null;
    a.hunt = 0;
    a.driver?.reset();
  }

  bail(vehicle: string): void {
    const a = this.actors.get(vehicle);
    if (!a) return;
    a.order = null;
    a.hunt = 0;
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

  teleport(place: MissionPlace): void {
    const { driving } = this.host;
    if (driving.busy) driving.forceExit();
    this.seatIn = null;
    this.host.placePlayer(place.x, place.y, place.z, place.yaw);
  }

  board(actor: string, vehicle: string | null): void {
    const a = this.actors.get(actor);
    if (!a || a.def.kind !== 'person') return;
    if (a.ride?.seated) this.unseat(a);
    a.ride = { target: vehicle, seated: null, out: false, waited: 0 };
  }

  alight(actor: string): void {
    const a = this.actors.get(actor);
    if (!a?.ride) return;
    if (a.ride.seated) this.unseat(a);
    a.ride = null;
    a.status.aboard = '';
  }

  leftBehind(): string {
    for (const [id, a] of this.actors)
      if (a.ride?.out === true && !a.ride.seated && a.npc !== null && a.status.alive) return id;
    return '';
  }

  setClock(hours: number): void {
    this.host.setClock(hours);
  }

  notify(text: string): void {
    this.host.notify(text);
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
      a.hunt = 0;
      a.bailing = false;
    }
    this.playerFacing = '';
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
      if (a.ride?.seated) this.unseat(a);
      this.disposeScenery(a);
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
      if (a.def.kind === 'person' && npc) {
        npc.pinned = false;
        npc.handTo('nobody');
        npc.healthFloor = 0;
        if (npc.state === 'walk') npc.state = 'idle';
        npc.driven = false;
      }
      // Fighters that never got close stay out of the world; the rest are the combat AI's.
      if (a.enemy && a.enemy.alive && Math.hypot(a.status.x - p.x, a.status.z - p.z) > 40 && npc)
        this.host.npcs.remove(npc, 'story');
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
        case 'heli':
          this.stepHeli(a, dt);
          break;
        case 'scenery': {
          const speed = a.def.speed ?? 0;
          if (a.def.model !== 'ferry') break;
          const s = a.status;
          s.x += Math.sin(a.yaw) * speed * dt;
          s.z += Math.cos(a.yaw) * speed * dt;
          a.scenery?.sail(s.x, this.host.waterLevel, s.z, dt);
          break;
        }
      }
    }
    this.rejoinCool = Math.max(0, this.rejoinCool - dt);
    this.turnPlayer(dt);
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
    const def = a.def;
    // Boats float at their (water) place; everything else waits for streamed ground.
    const afloat = def.kind === 'vehicle' && host.vehicleDef(def.model)?.kind === 'boat';
    const y = afloat ? a.y : this.groundY(a.x, a.y + 4, a.z);
    if (y === null) return;
    switch (def.kind) {
      case 'vehicle': {
        const vdef = host.vehicleDef(def.model);
        if (!vdef) return;
        // Someone on the spot (a passing car, the player): after a moment try along the kerb.
        const spot = afloat ? { x: a.x, y, z: a.z } : this.carSpot(a, y, vdef.width / 2 + 0.6);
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
        v.frailty = def.frailty ?? 1;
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
          seatDriver(v, npc);
          a.npc = npc;
        }
        break;
      }
      case 'person': {
        const at = this.freeSpot(a.x, y, a.z);
        const npc = host.npcs.spawn(host.appearance(def.character, def.id), at.x, y + 0.1, at.z);
        npc.motor.yaw = a.yaw;
        npc.pinned = true;
        npc.handTo('mission');
        if (def.safe === true) npc.healthFloor = 1;
        a.npc = npc;
        break;
      }
      case 'enemy': {
        const edef = host.enemyDef(def.enemy);
        if (!edef) return;
        const at = this.freeSpot(a.x, y, a.z);
        this.squad ??= host.enemies.newSquad();
        const look = def.character !== undefined ? host.appearance(def.character, def.id) : null;
        const e = host.enemies.spawn(edef, at.x, y + 0.1, at.z, a.yaw, this.squad, false, look);
        if (def.toughness !== undefined) {
          e.npc.maxHealth *= def.toughness;
          e.npc.health = e.npc.maxHealth;
        }
        if (def.yieldAt !== undefined) e.npc.healthFloor = e.npc.maxHealth * def.yieldAt;
        a.enemy = e;
        a.npc = e.npc;
        break;
      }
      case 'pickup':
      case 'heli':
        break;
      case 'scenery':
        this.showScenery(a, def.model, y);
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
    s.yaw = headingOf(v.sim.body.rotation());
    s.speed = v.sim.speed;
    // One at the bottom of the harbour is as lost as a burnt-out one: nobody drives it again.
    s.alive = !v.wrecked && !v.sim.water.drowned;
    s.overturned = lyingOver(v);
    s.health = Math.max(0, v.engineHealth / v.def.durability);
    s.driver = v.driver;
    s.driverAlive = v.driver === 'npc' && v.occupant !== null && v.occupant.alive;
    a.ramCooldown = Math.max(0, a.ramCooldown - dt);
    const sim = v.sim;
    if (v.righting) return;
    if (sim instanceof BoatSim) {
      this.stepBoat(a, v, sim, p);
      return;
    }
    if (!(sim instanceof RaycastVehicle)) return;
    // Near the edge of the collider ring nothing may move (no ground under it farther out).
    const d = Math.hypot(t.x - c.x, t.z - c.z);
    if (v.driver !== 'player') {
      if (!a.frozen && d > this.host.ring - STAGE.freezeInside) {
        a.frozen = true;
        sim.setKinematic(true);
      } else if (a.frozen && d < this.host.ring - STAGE.thawInside) this.thaw(a, sim);
    } else if (a.frozen) this.thaw(a, sim);
    if (a.hunt > 0 && this.rejoin(a, v, sim, dt, p)) return;
    if (a.frozen) return;
    // The player took it, it burns out, or its driver is gone: the order ends.
    const npc = v.occupant;
    const driverOk = v.driver === 'npc' && npc !== null && npc.alive;
    if (!driverOk || v.wrecked) {
      a.order = null;
      a.hunt = 0;
      a.bailing = false;
      v.aiDriven = false;
      return;
    }
    if (v.attitude !== 'wheels' && !v.held && !a.bailing) {
      v.aiDriven = true;
      parkedControls(sim.controls);
      this.rollBack(a, v);
      return;
    }
    if (a.bailing) {
      v.aiDriven = false;
      parkedControls(sim.controls);
      if (sim.speed < 1.5) this.ejectDriver(a, v, p);
      return;
    }
    const order = a.order;
    if ((!order && a.hunt <= 0) || v.held) {
      v.aiDriven = order !== null || a.hunt > 0;
      parkedControls(sim.controls);
      return;
    }
    v.aiDriven = true;
    a.driver ??= new PursuitDriver(sim, this.host.router, (x, y, z, dx, dz, half, max, sensed) =>
      this.ahead(a, sim, x, y, z, dx, dz, half, max, sensed),
    );
    // The story waits for this car: jammed for good, it is helped in the end even in front of the player.
    if (this.host.recovery.helpOut(v, STAGE.helpInSight)) {
      a.driver.reset();
      return;
    }
    const o = a.orders;
    if (!order) {
      this.hunt(a, o, t.x, t.z, p, dt);
      a.driver.drive(dt, o);
      return;
    }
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
    s.yaw = npc.motor.yaw;
    s.alive = npc.alive;
    s.health = npc.health / Math.max(1, npc.maxHealth);
    s.speed = npc.motor.speed;
    if (npc.state === 'down' && npc.timer <= 0 && npc.alive) npc.getUp();
    if (a.ride) {
      this.stepRide(a, a.ride, npc, dt);
      return;
    }
    if (a.walk) {
      this.stepWalk(a, a.walk, npc, dt);
      return;
    }
    if (this.dormant(a, c)) return;
    // Story characters turn toward whom they talk to (the player who comes up to them).
    if (npc.state !== 'idle' || !npc.alive || (a.facing === 'player' && p.inVehicle)) return;
    const to =
      a.facing === 'player' ? p : (this.actors.get(a.facing)?.status ?? this.places.get(a.facing) ?? null);
    if (!to || (a.facing === 'player' && (to.x - q.x) ** 2 + (to.z - q.z) ** 2 > STAGE.faceDistance ** 2))
      return;
    npc.motor.yaw = turnToward(npc.motor.yaw, Math.atan2(to.x - q.x, to.z - q.z), STAGE.turnRate * dt);
  }

  /** A person on the way to their mark (straight there: marks are a few steps apart). */
  private stepWalk(a: Actor, walk: WalkOrder, npc: NpcCharacter, dt: number): void {
    if (!npc.alive || npc.knockedDown) return;
    const q = npc.motor.position;
    const dx = walk.x - q.x;
    const dz = walk.z - q.z;
    const d = Math.hypot(dx, dz);
    if (d < STAGE.markReach) {
      a.walk = null;
      npc.state = 'idle';
      npc.driven = false;
      return;
    }
    const step = Math.min(d, walk.speed * dt);
    const x = q.x + (dx / d) * step;
    const z = q.z + (dz / d) * step;
    const y = this.groundY(x, q.y + 1.2, z) ?? q.y;
    const yaw = turnToward(npc.motor.yaw, Math.atan2(dx, dz), STAGE.turnRate * 2 * dt);
    npc.state = 'walk';
    npc.driven = true;
    npc.moveTo(x, y, z, yaw, walk.speed, dt, this.host.npcs.transformStore);
  }

  /** In a cutscene the player turns to whoever they are talking to. */
  private turnPlayer(dt: number): void {
    const { player } = this.host;
    if (!this.playerFacing || player.seated || player.placing) return;
    const m = player.motor;
    const to = this.actors.get(this.playerFacing)?.status ?? this.places.get(this.playerFacing);
    if (!to) return;
    m.yaw = turnToward(
      m.yaw,
      Math.atan2(to.x - m.position.x, to.z - m.position.z),
      STAGE.turnRate * 1.5 * dt,
    );
  }

  // ---- hunting the player ----------------------------------------------------------------------------

  /** Orders for a car that hunts the player's: bump it on the road, pull up short of a player on foot. */
  private hunt(a: Actor, o: PursuitOrders, x: number, z: number, p: MissionPlayer, dt: number): void {
    const mine = p.inVehicle ? this.host.driving.vehicle : null;
    const d = Math.hypot(p.x - x, p.z - z);
    o.x = p.x;
    o.z = p.z;
    o.pit = false;
    o.boxRole = 0;
    if (!mine) {
      o.kind = d < HUNT.footStop ? 'stop' : 'goto';
      o.inVehicle = false;
      o.maxSpeed = Math.min(a.hunt, 14);
      return;
    }
    const v = mine.sim.body.linvel();
    bodyForward(mine.sim.body.rotation(), forward);
    o.kind = 'chase';
    o.vx = v.x;
    o.vz = v.z;
    o.fx = forward.x;
    o.fz = forward.z;
    o.inVehicle = true;
    o.length = mine.def.length;
    o.width = mine.def.width;
    o.visible = d < HUNT.sight;
    const far = clamp(d / HUNT.farDistance, 0, 1);
    o.maxSpeed = a.hunt * (HUNT.nearShare + (HUNT.farShare - HUNT.nearShare) * far);
    a.ease = Math.max(0, a.ease - dt);
    a.lean = d < HUNT.leanDistance ? a.lean + dt : Math.max(0, a.lean - dt * 0.5);
    if (a.lean > HUNT.leanTime) {
      a.lean = 0;
      a.ease = HUNT.easeTime;
      // The player is stopped, maybe against a wall: make room to back out.
      if (p.speed < HUNT.pinnedSpeed) a.driver?.backUp(HUNT.backTime);
    }
    o.ram = a.ease <= 0;
    o.stopDistance = HUNT.easeGap;
    if (!o.ram) o.maxSpeed = Math.min(o.maxSpeed, p.speed * HUNT.easeShare);
  }

  /**
   * A hunting car that was shaken off (far behind, held at the edge of the streamed ground, or
   * stuck) comes back into the chase on a street behind the player, where they cannot see it.
   */
  private rejoin(a: Actor, v: VehicleInstance, sim: RaycastVehicle, dt: number, p: MissionPlayer): boolean {
    const t = sim.body.translation();
    const d = Math.hypot(t.x - p.x, t.z - p.z);
    const shaken =
      a.frozen || d > HUNT.lostDistance || (d > HUNT.stuckDistance && sim.speed < HUNT.stuckSpeed);
    a.lost = shaken && p.inVehicle ? a.lost + dt : 0;
    if (this.rejoinCool > 0 || a.lost < HUNT.rejoinAfter || v.wrecked || v.occupant?.alive !== true)
      return false;
    if (v.sim.water.drowned) return false;
    if (this.host.inView(t.x, t.z) && d < HUNT.lostDistance) return false;
    const mine = this.host.driving.vehicle;
    if (!mine) return false;
    bodyForward(mine.sim.body.rotation(), forward);
    const net = this.host.router.net;
    net.lanesNear(p.x, p.z, HUNT.rejoinFar, this.lanes);
    const at = this.lanePoint;
    let best = Infinity;
    const out = { x: 0, y: 0, z: 0, yaw: 0 };
    for (const lane of this.lanes) {
      if (net.connector[lane]) continue;
      for (let s = 6; s < net.length[lane] - 6; s += 8) {
        net.sample(lane, s, at);
        const dx = p.x - at.x;
        const dz = p.z - at.z;
        const dist = Math.hypot(dx, dz);
        if (dist < HUNT.rejoinNear || dist > HUNT.rejoinFar || dist >= best) continue;
        // Behind the player, on a lane that runs toward them.
        if (dx * forward.x + dz * forward.z < 0.35 * dist || at.dx * dx + at.dz * dz < 0.5 * dist) continue;
        if (this.host.inView(at.x, at.z)) continue;
        const y = this.groundY(at.x, at.y + 3, at.z);
        if (y === null) continue;
        if (this.host.physics.overlapsSphere(at.x, y + 1.2, at.z, 1.6, CAR_BLOCKERS)) continue;
        best = dist;
        out.x = at.x;
        out.y = y;
        out.z = at.z;
        out.yaw = Math.atan2(at.dx, at.dz);
      }
    }
    if (!Number.isFinite(best)) return false;
    a.lost = 0;
    this.rejoinCool = HUNT.rejoinGap;
    a.frozen = false;
    a.driver?.reset();
    sim.resume(out.x, out.y + sim.def.wheelRadius + 0.35, out.z, out.yaw, 0, clamp(p.speed, 8, a.hunt));
    return true;
  }

  private stepEnemy(a: Actor, c: { x: number; z: number }): void {
    const e = a.enemy;
    const s = a.status;
    if (!e) return;
    const q = e.npc.motor.position;
    s.x = q.x;
    s.y = q.y;
    s.z = q.z;
    s.yaw = e.npc.motor.yaw;
    s.alive = e.alive;
    s.health = e.npc.health / Math.max(1, e.npc.maxHealth);
    // One who was beaten down gives up on his feet, hands in the air: the story goes on from there.
    s.surrendered = e.state === 'surrendered' && !e.npc.knockedDown;
    s.fled = e.tactic === 'retreat';
    if (a.def.kind === 'enemy' && a.def.yieldAt !== undefined && e.fighting) {
      if (e.npc.health <= e.npc.healthFloor + 0.5) e.surrender();
    }
    if (e.state === 'combat' && e.alive) s.alerted = true;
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
    this.host.npcs.remove(npc, 'story');
    // The removal listener marked it gone: it is only waiting.
    a.status.gone = false;
    a.status.present = false;
    a.status.x = a.x;
    a.status.y = a.y;
    a.status.z = a.z;
    return true;
  }

  /** An AI-driven boat: straight across the water through its waypoints (no lanes, no freezing). */
  private stepBoat(a: Actor, v: VehicleInstance, sim: BoatSim, p: MissionPlayer): void {
    const c = sim.controls;
    const npc = v.occupant;
    const driverOk = v.driver === 'npc' && npc !== null && npc.alive;
    if (!driverOk || v.wrecked) {
      a.order = null;
      a.bailing = false;
      v.aiDriven = false;
      if (v.driver !== 'player') parkedControls(c);
      return;
    }
    if (v.attitude !== 'wheels' && !v.held && !a.bailing) {
      v.aiDriven = true;
      parkedControls(c);
      this.rollBack(a, v);
      return;
    }
    if (a.bailing) {
      v.aiDriven = false;
      parkedControls(c);
      if (sim.speed < 1.5) this.ejectDriver(a, v, p);
      return;
    }
    const order = a.order;
    if (!order || a.arrived) {
      v.aiDriven = order !== null;
      parkedControls(c);
      return;
    }
    v.aiDriven = true;
    const t = sim.body.translation();
    const yaw = headingOf(sim.body.rotation());
    const final = a.via >= order.via.length;
    const goal = final ? order.to : order.via[a.via];
    const fx = Math.sin(yaw);
    const fz = Math.cos(yaw);
    if (pilotBoat(t.x, t.z, fx, fz, sim.speed, goal.x, goal.z, order.speed, final, c)) {
      if (final) a.arrived = true;
      else a.via++;
    }
  }

  /**
   * An AI driver whose vehicle lies on its side or roof. Someone on the run gives up and climbs out;
   * everybody else gets it back onto its wheels where it lies, or in the end back on the road.
   */
  private rollBack(a: Actor, v: VehicleInstance): void {
    if (v.overturned < STAGE.rightAfter) return;
    if (a.order?.style === 'flee' || a.hunt > 0) {
      a.order = null;
      a.hunt = 0;
      a.bailing = true;
      return;
    }
    if (this.host.recovery.right(v, { far: v.overturned > STAGE.roadAfter })) a.driver?.reset();
  }

  /**
   * Must a passenger climb out now? The car lies on its side or roof with nobody at the wheel any more
   * (the player got out: nobody stays behind in it), or it burns and is not going anywhere.
   */
  private mustClimbOut(v: VehicleInstance, seat: number): boolean {
    if (v.righting) return false;
    const driverless = v.driver === 'none' || (v.driver === 'npc' && v.occupant?.alive !== true);
    if (v.onFire && v.sim.speed < STAGE.boardWaitSpeed) return driverless || v.attitude !== 'wheels';
    return driverless && v.overturned > STAGE.climbOut + STAGE.climbGap * Math.max(0, seat);
  }

  /** A passenger: walks to the car and gets in, rides along, steps out when the car goes. */
  private stepRide(a: Actor, ride: Ride, npc: NpcCharacter, dt: number): void {
    const s = a.status;
    const { driving, player } = this.host;
    const mine = player.seated && driving.driving ? driving.vehicle : null;
    if (ride.seated) {
      const v = ride.seated;
      if (v.wrecked) {
        this.unseat(a);
        ride.seated = null;
        return;
      }
      if (this.mustClimbOut(v, this.seatOf(a))) {
        this.unseat(a);
        ride.out = true;
        ride.waited = 0;
        return;
      }
      s.aboard = v === mine ? 'player' : (this.actorOf(v) ?? 'car');
      // A passenger is where the car is (the motor stays at the door while seated).
      const t = v.sim.body.translation();
      s.x = t.x;
      s.y = t.y;
      s.z = t.z;
      s.speed = v.sim.speed;
      return;
    }
    s.aboard = '';
    // The car they were to ride in is lost: whatever the player drives now will do.
    const wanted = ride.target !== null ? (this.actors.get(ride.target)?.vehicle ?? null) : null;
    if (ride.out && (!wanted || wanted.wrecked || wanted.sim.water.drowned)) ride.target = null;
    const v = ride.target !== null ? wanted : mine;
    if (!v || v.wrecked || !npc.alive || npc.knockedDown) return;
    if (v.onFire) {
      this.keepClear(v, npc, dt);
      return;
    }
    // Not into a car that lies on its roof: they stand by until it is back on its wheels.
    if (lyingOver(v) || v.sim.water.drowned) {
      this.standBy(npc);
      return;
    }
    const seat = this.freeSeat(v);
    if (seat < 0) return;
    if (ride.out && v.sim.speed < STAGE.boardWaitSpeed) {
      ride.waited += dt;
      if (ride.waited > STAGE.boardPatience) {
        this.seat(a, npc, v, seat);
        return;
      }
    }
    const door = this.doorFor(v, seat);
    toWorld(v, doorWorld.copy(door));
    const q = npc.motor.position;
    const dx = doorWorld.x - q.x;
    const dz = doorWorld.z - q.z;
    const d = Math.hypot(dx, dz);
    if (d < STAGE.boardReach) {
      if (v.sim.speed > STAGE.boardWaitSpeed) return;
      this.seat(a, npc, v, seat);
      return;
    }
    // A car still moving fast is not boarded; close by, they wait for it to stop.
    if (v.sim.speed > STAGE.boardWaitSpeed && d < 8) {
      this.standBy(npc);
      return;
    }
    // Around the car, not through it (a walker shoves what is in the way).
    toVehicle(v, local.set(q.x, q.y, q.z));
    walkAround(local.x, local.z, door.x, door.z, v.def.width / 2, v.def.length / 2, corner);
    toWorld(v, local.set(corner.x, door.y, corner.z));
    this.hurry(npc, local.x, local.z, dt);
  }

  /** One step of a passenger on foot, straight toward (tx, tz). */
  private hurry(npc: NpcCharacter, tx: number, tz: number, dt: number): void {
    const q = npc.motor.position;
    const wx = tx - q.x;
    const wz = tz - q.z;
    const way = Math.max(1e-3, Math.hypot(wx, wz));
    const step = Math.min(way, STAGE.boardSpeed * dt);
    const x = q.x + (wx / way) * step;
    const z = q.z + (wz / way) * step;
    const y = this.groundY(x, q.y + 1.2, z) ?? q.y;
    npc.state = 'walk';
    npc.driven = true;
    npc.moveTo(x, y, z, Math.atan2(wx, wz), STAGE.boardSpeed, dt, this.host.npcs.transformStore);
  }

  /** A passenger who waits stands still. */
  private standBy(npc: NpcCharacter): void {
    if (npc.state !== 'walk') return;
    npc.state = 'idle';
    npc.driven = false;
  }

  /** Away from a burning car, as far as the way is free. */
  private keepClear(v: VehicleInstance, npc: NpcCharacter, dt: number): void {
    const t = v.sim.body.translation();
    const q = npc.motor.position;
    const dx = q.x - t.x;
    const dz = q.z - t.z;
    const d = Math.max(0.1, Math.hypot(dx, dz));
    const blocked = this.host.physics.castRay(q.x, q.y + 1, q.z, dx, 0, dz, 1, this.hit, STEP_BLOCKERS);
    if (d > STAGE.fireDistance || blocked) this.standBy(npc);
    else this.hurry(npc, q.x + dx / d, q.z + dz / d, dt);
  }

  /** Index of a free passenger seat in `v` (0 = front passenger, then the rear), or -1. */
  private freeSeat(v: VehicleInstance): number {
    const seats = Math.max(0, v.def.seats - 1);
    for (let i = 0; i < seats; i++) {
      let taken = false;
      for (const r of this.actors.values()) if (r.ride?.seated === v && this.seatOf(r) === i) taken = true;
      if (!taken) return i;
    }
    return -1;
  }

  private readonly seats = new Map<Actor, number>();

  private seatOf(a: Actor): number {
    return this.seats.get(a) ?? -1;
  }

  /** Seat position in the vehicle mesh frame: the driver's mirrored, then behind. */
  private seatVector(v: VehicleInstance, seat: number): THREE.Vector3 {
    const base = v.view.model.seat;
    if (v.def.style === 'bike') return base.clone().add(new THREE.Vector3(0, 0.04, -0.55));
    const out = base.clone();
    if (seat === 0 || seat === 1) out.x = -base.x;
    if (seat >= 1) out.z -= STAGE.rearSeat;
    return out;
  }

  /** Where a passenger of `seat` stands to get in or out (mesh frame). */
  private doorFor(v: VehicleInstance, seat: number): THREE.Vector3 {
    const doors = v.view.model.doors;
    const side = seat === 2 ? 1 : -1;
    const front = seat === 0;
    const door =
      doors.find((d) => d.front === front && Math.sign(d.side) === side) ??
      doors.find((d) => Math.sign(d.side) === side) ??
      doors[0];
    if (door) return door.stand;
    // Bikes and boats: beside the seat.
    const seatV = v.view.model.seat;
    doorWorld.set(-(Math.abs(seatV.x) + v.def.width / 2 + 0.5), seatV.y, seatV.z);
    return doorWorld.clone();
  }

  private seat(a: Actor, npc: NpcCharacter, v: VehicleInstance, seat: number): void {
    if (!a.ride) return;
    npc.sit(
      {
        anchor: v.view.mesh,
        body: v.sim.body,
        seat: this.seatVector(v, seat),
        door: this.doorFor(v, seat).clone(),
        blend: 1,
        clip: v.def.style === 'bike' ? 'sitRide' : 'sitPassenger',
        room: passengerRoom(v.view.model, seat === 0),
        steer: 0,
        hidden: false,
      },
      v.id,
    );
    a.ride.seated = v;
    a.ride.out = false;
    a.ride.waited = 0;
    this.seats.set(a, seat);
  }

  /** A seated passenger steps out beside their door. */
  private unseat(a: Actor): void {
    const v = a.ride?.seated;
    const npc = a.npc;
    if (!a.ride || !v) return;
    const seat = this.seatOf(a);
    a.ride.seated = null;
    this.seats.delete(a);
    a.status.aboard = '';
    if (!npc) return;
    const s = Math.max(0, seat);
    const at = this.host.exits.fromSeat(v, this.seatVector(v, s), this.doorFor(v, s), this.exit);
    npc.standUp(at.x, at.y + 0.03, at.z, at.yaw);
    npc.pinned = true;
    npc.handTo('mission');
  }

  private spawnHeli(a: Actor, colour: number | undefined): void {
    this.heliMaterials ??= createHeliMaterials();
    const materials = this.heliMaterials;
    const view = new HeliView(
      colour !== undefined
        ? {
            ...materials,
            paint: new THREE.MeshStandardMaterial({
              name: 'heliPaint',
              color: colour,
              roughness: 0.5,
              metalness: 0.3,
            }),
          }
        : materials,
    );
    view.cone.visible = false;
    this.host.scene.add(view.root);
    const back = STAGE.heliFrom;
    const from = new THREE.Vector3(
      a.x - Math.sin(a.yaw) * back,
      a.y + STAGE.heliHeight,
      a.z - Math.cos(a.yaw) * back,
    );
    const to = new THREE.Vector3(a.x, a.y + 0.15, a.z);
    const flight = new HeliFlight(from.x, from.y, from.z, 0);
    flight.yaw = a.yaw;
    a.heli = { flight, view, from, to, t: 0 };
    a.status.present = true;
  }

  /** Flies in along a gentle curve and settles on its place. */
  private stepHeli(a: Actor, dt: number): void {
    const h = a.heli;
    if (!h) return;
    h.t = Math.min(1, h.t + dt / STAGE.heliSeconds);
    const t = h.t;
    // Across first (ease out), then down (ease in) so it does not clip the roof edge.
    const across = 1 - (1 - t) ** 2;
    const down = t * t;
    const f = h.flight;
    f.remember();
    f.pos.set(
      h.from.x + (h.to.x - h.from.x) * across,
      h.from.y + (h.to.y - h.from.y) * down,
      h.from.z + (h.to.z - h.from.z) * across,
    );
    f.pitch = (1 - t) * 0.12;
    const s = a.status;
    s.x = f.pos.x;
    s.y = f.pos.y;
    s.z = f.pos.z;
    s.landed = t >= 1;
  }

  /** Per frame: helicopter views (rotors, pose). */
  renderUpdate(alpha: number, frameSeconds: number): void {
    for (const a of this.actors.values()) if (a.heli) a.heli.view.update(a.heli.flight, alpha, frameSeconds);
  }

  private thaw(a: Actor, sim: RaycastVehicle): void {
    a.frozen = false;
    if (a.status.overturned) {
      // Still on its roof: it lies there until someone turns it over.
      sim.setKinematic(false);
      return;
    }
    const t = sim.body.translation();
    sim.resume(t.x, t.y, t.z, headingOf(sim.body.rotation()), 0, 0);
  }

  private ejectDriver(a: Actor, v: VehicleInstance, p: MissionPlayer): void {
    const npc = v.occupant;
    a.bailing = false;
    if (!npc) return;
    const at = this.host.exits.fromWheel(v, this.exit);
    npc.ejectAndFlee(at.x, at.y + 0.05, at.z, at.yaw, p.x, p.z);
    // On foot the driver is an ordinary person again (the crowd takes them in later).
    npc.pinned = false;
    v.occupant = null;
    v.driver = 'none';
    v.aiDriven = false;
    if (a.npc === npc) a.npc = null;
  }

  /** Extra engine damage when the player's car rams a fleeing mission car. */
  private rammed(vehicle: number, dv: number): void {
    const a = this.byVehicle.get(vehicle);
    const v = a?.vehicle;
    if (
      !a ||
      !v ||
      (a.order?.style !== 'flee' && a.hunt <= 0) ||
      a.ramCooldown > 0 ||
      dv < STAGE.ramSpeed ||
      v.wrecked
    )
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
    sensed: Sensed,
  ): number {
    const physics = this.host.physics;
    const mine = this.host.player.seated ? this.host.driving.vehicle : null;
    const ignore = (a.order?.style === 'flee' || a.hunt > 0) && mine ? mine.sim.body.handle : -1;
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
        sensed.patience = patienceWith(this.hit.collider ?? null, this.host.vehicles);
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
