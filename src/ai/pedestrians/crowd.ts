import type { NpcCharacter, NpcManager } from '../../characters/npc/npc-character';
import type { CharacterAppearance } from '../../characters/rig/appearance';
import { Arrival, ARRIVAL_PACE } from '../../core/arrival';
import type { EventBus, GameEvents } from '../../core/events';
import { approach, clamp, smoothstep, wrapAngle } from '../../core/math';
import { Rng } from '../../core/rng';
import type { FixedContext, FixedSystem } from '../../ecs/scheduler';
import type { TransformStore } from '../../ecs/transform';
import { Group, interactionGroups } from '../../physics/collision-groups';
import { createRayHit, type PhysicsWorld } from '../../physics/physics-world';
import type { VehicleInstance, VehicleManager } from '../../vehicles/vehicle-manager';
import type { Crosswalk, DistrictId } from '../../world/gen/types';
import type { Nearby } from '../nearby';
import { Memory, type Impression } from '../senses/memory';
import { Senses, type Observer } from '../senses/senses';
import type { StimulusBoard } from '../senses/stimulus';
import { Walk, type WalkState } from '../traffic/signals';
import type { TrafficView } from '../traffic/traffic-manager';
import { emptyLinkPoint, type PoiKind, type SidewalkNav } from './sidewalk-nav';
import { StandingCar } from './standing-cars';

export type ArchetypeId = 'commuter' | 'shopper' | 'jogger' | 'dockWorker' | 'nightCrowd';

/** How a kind of pedestrian behaves (content data). */
export interface Archetype {
  id: ArchetypeId;
  /** Walking (or running) speed range, m/s. */
  speed: readonly [number, number];
  /** Where they go. */
  destinations: readonly PoiKind[];
  /** Seconds spent at a destination. */
  dwell: readonly [number, number];
  /** Chance of walking with a companion. */
  group: number;
}

export interface CrowdOptions {
  maxPeds: number;
  spawnMin: number;
  spawnMax: number;
  despawn: number;
}

export interface CrowdPlayer {
  x: number;
  z: number;
  vx: number;
  vz: number;
  speed: number;
  onFoot: boolean;
}

export interface CrowdDeps {
  nav: SidewalkNav;
  npcs: NpcManager;
  vehicles: VehicleManager;
  /** Who is near (shared with everybody else who asks). */
  nearby: Nearby;
  /** What there is to see and hear, and the daylight to see it by (0..1). */
  stimuli: StimulusBoard;
  light: () => number;
  physics: PhysicsWorld;
  bus: EventBus<GameEvents>;
  seed: number;
  archetypes: Readonly<Record<ArchetypeId, Archetype>>;
  /** Picks an archetype for a district at a time of day. */
  pickArchetype: (district: DistrictId | null, rng: Rng) => ArchetypeId;
  appearance: (rng: Rng, archetype: ArchetypeId) => CharacterAppearance;
  /** Pedestrian signal for a crosswalk (null when it has none). */
  walkSignal: (crosswalk: Crosswalk) => WalkState | null;
  view: () => TrafficView;
  target: () => number;
  player: () => CrowdPlayer | null;
}

type PedState = 'walk' | 'wait' | 'dwell' | 'flee' | 'cower' | 'evade' | 'down' | 'route';

/** One pedestrian of the crowd. */
export class Pedestrian implements Observer {
  /** What they have seen and heard. */
  readonly memory = new Memory();
  readonly alertness: number;
  path: number[] = [];
  /** Current link: path[index] → path[index + 1], metres along it. */
  index = 0;
  along = 0;
  /** Lateral offset from the sidewalk centre line (+ = right of travel), and where it eases to. */
  side = 0;
  sideTarget = 0;
  /** Archetype walking speed (m/s), and the speed actually walked (accelerations are limited). */
  speed: number;
  curSpeed = 0;
  state: PedState = 'route';
  timer = 0;
  /** Crosswalk being crossed (−1) and whether it was started on a walk signal. */
  crossing = -1;
  readonly pos = { x: 0, y: 0, z: 0 };
  yaw = 0;
  vx = 0;
  vz = 0;
  leader: Pedestrian | null = null;
  readonly threat = { x: 0, z: 0 };
  readonly evadeDir = { x: 0, z: 0 };
  /** Height of the sidewalk line under them, and the probed ground relative to it (smoothed). */
  navY = 0;
  groundOffset = 0;
  groundTarget = 0;
  /**
   * Direction the lateral offset is measured from: it turns with the path over a short radius, so a
   * bend in the path never throws the body sideways. Unset until the first link.
   */
  offX = 0;
  offZ = 1;
  offSet = false;
  /** Share of the lateral offset used (narrower on crosswalks). */
  sideScale = 1;
  /** How far the body lags behind the path point it follows (> REJOIN_GAP: the path waits). */
  railGap = 0;
  rejoining = false;
  /** Where the body was heading for on the last tick (its place on the path). */
  readonly goal = { x: 0, z: 0 };
  /** The standing vehicle next to them, and whether they are walking round it. */
  car: StandingCar | null = null;
  detour = false;
  /** The current link was checked on stepping onto it (kerbs). */
  entered = false;
  /** Bumped on every new route; a companion compares it with the route it copied. */
  routeId = 0;
  leaderRoute = -1;
  slot: number;
  private readonly rayPhase: number;

  constructor(
    readonly npc: NpcCharacter,
    readonly archetype: Archetype,
    readonly rng: Rng,
    slot: number,
  ) {
    this.speed = rng.range(archetype.speed[0], archetype.speed[1]);
    this.slot = slot;
    this.side = rng.range(-0.6, 0.6);
    this.sideTarget = this.side;
    this.rayPhase = slot & 1;
    this.alertness = rng.next();
  }

  get self(): number {
    return this.npc.entity;
  }

  get gaze(): number {
    return this.npc.gaze;
  }

  get awake(): boolean {
    return this.npc.driven && !this.npc.knockedDown;
  }

  /** Every other tick (alternating between pedestrians) the ground is probed. */
  probeThisTick(tick: number): boolean {
    return ((tick + this.rayPhase) & 1) === 0;
  }
}

export interface CrowdStats {
  spawned: number;
  despawned: number;
  /** Signalled crossings started on WALK (and, against the signal, only while fleeing). */
  walkCrossings: number;
  signalViolations: number;
  unsignalledCrossings: number;
  panics: number;
  hitByVehicle: number;
  killed: number;
  dodges: number;
  gotUp: number;
}

const GROUND = interactionGroups(0xffff, Group.WORLD);
/** A look at something that is no danger lasts this long (s). */
const LOOK = [1.5, 4] as const;
const MAX_SIDE = 0.9;
const PATHS_PER_TICK = 3;
/** Seconds between two new people out of view. One at a time: a body takes milliseconds to build. */
const SPAWN_EVERY = 0.125;
/** Vehicles faster than this (m/s) are jumped away from. */
const DODGE_SPEED = 6;
/** Walking accelerations (m/s²): setting off, slowing for someone ahead, braking to a stop. */
const ACCEL = 1.6;
const DECEL = 3.2;
const BRAKE = 1.5;
/** Running away from danger. */
const FLEE_ACCEL = 5;
/** A startled stop (cowering, turning back). */
const STARTLE_DECEL = 6;
/** The body's velocity never changes faster than this (m/s²), calm and in fear; a jump out of a car's way, EVADE_ACCEL. */
const CALM_ACCEL = 11.5;
const BODY_ACCEL = 15;
const EVADE_ACCEL = 25;
/** Within this of a link's end people look ahead for a stop (end of the route, a kerb to wait at). */
const BRAKE_LOOKAHEAD = 2.5;
/** Sidestep speed toward a new lateral offset (m/s). */
const SIDE_SPEED = 0.45;
/** The lateral offset turns with the path over this radius (m). */
const OFFSET_TURN_RADIUS = 1.6;
/**
 * The body heads for a point this far ahead on the path (s × speed, LEAD_MIN..MAX m): corners are
 * walked round in a curve instead of turned on the spot. Its pace is the path's, scaled by
 * (distance to that point ÷ lead), at most PURSUIT_MAX (making up a lag).
 */
const LEAD_TIME = 0.6;
const LEAD_MIN = 0.3;
const LEAD_MAX = 1.6;
const PURSUIT_MAX = 1.25;
/** Slower than this (m/s), someone facing more than ~60° away from the way to go turns first. */
const TURN_SPEED = 0.5;
const TURN_FIRST = 0.5;
/** Lagging more than this (m) behind the point they follow, the path waits for them (until REJOIN_DONE). */
const REJOIN_GAP = 0.6;
const REJOIN_DONE = 0.25;
/** Feet follow the probed ground at this rate (1/s): kerbs are stepped down, not dropped. */
const GROUND_RATE = 12;
/** Ground hits higher than this above the sidewalk line are inside or on top of something. */
const GROUND_ABOVE = 0.6;
/** Kerb drop in the middle of a crosswalk (m) where no ground collider tells better. */
const KERB = 0.15;
/** A companion walks this far behind its leader along the path (m) and lets go beyond PAIR_BREAK. */
const PAIR_GAP = 0.3;
const PAIR_BREAK = 8;

/** Vehicles slower than this (m/s) are walked round; people look for them every so many ticks. */
const CAR_STANDS = 1.2;
const CAR_LOOK_TICKS = 8;
/** How near they notice one, from its ends (m). */
const CAR_NOTICE = 3.5;
/** On a detour the path runs ahead of the body by at most this much (m). */
const DETOUR_LEASH = 5;
/** The path is searched this far ahead for the place where it comes out behind a vehicle (m). */
const DETOUR_AHEAD = 14;

const POINT = emptyLinkPoint();
const LEAD = emptyLinkPoint();

/**
 * Sidewalk crowds: a density-driven number of pedestrians around the camera with routines per
 * archetype (commuters, shoppers, joggers, dock workers, night crowds) walking A* routes between
 * places, keeping right and stepping around each other (spatial hash), walking in pairs, crossing
 * on WALK signals or when the road is clear, panicking and fleeing from gunshots and explosions,
 * jumping out of the way of speeding cars, and ragdolling when a vehicle hits them.
 *
 * Motion is continuous: speeds change with limited acceleration (and brake for kerbs and
 * destinations), the lateral offset turns smoothly through bends, a new route starts where the
 * person stands, the body never jumps to its path point (it walks back to it), heights follow the
 * probed ground smoothly, and the walk animation gets the speed actually moved.
 */
export class Crowd {
  readonly peds: Pedestrian[] = [];
  readonly stats: CrowdStats = {
    spawned: 0,
    despawned: 0,
    walkCrossings: 0,
    signalViolations: 0,
    unsignalledCrossings: 0,
    panics: 0,
    hitByVehicle: 0,
    killed: 0,
    dodges: 0,
    gotUp: 0,
  };
  enabled = true;
  readonly senses: Senses;
  private readonly byNpc = new Map<NpcCharacter, Pedestrian>();
  private readonly bySlot: (Pedestrian | undefined)[] = [];
  private readonly freeSlots: number[] = [];
  private readonly rng: Rng;
  private readonly people: NpcCharacter[] = [];
  private readonly vehicles: VehicleInstance[] = [];
  private readonly nodes: number[] = [];
  private readonly hit = createRayHit();
  private readonly transforms: TransformStore;
  private spawnTimer = 0;
  /** Somebody who came with a companion, who follows in the next step. */
  private awaited: { leader: Pedestrian; node: number } | null = null;
  private pathBudget = 0;
  private readonly arrival = new Arrival(6);
  private tick = 0;
  private readonly local = { x: 0, y: 0, z: 0 };
  private readonly cars = new WeakMap<VehicleInstance, StandingCar>();

  constructor(
    private readonly deps: CrowdDeps,
    readonly options: CrowdOptions,
  ) {
    this.rng = new Rng(`${deps.seed}:crowd`);
    const capacity = Math.max(8, options.maxPeds * 2 + 16);
    for (let i = capacity - 1; i >= 0; i--) this.freeSlots.push(i);
    this.transforms = deps.npcs.transformStore;
    this.senses = new Senses({
      board: deps.stimuli,
      people: this.peds,
      clear: (ax, ay, az, bx, by, bz) => this.free(ax, ay, az, bx, by, bz),
      light: deps.light,
      notice: (who, what) => this.notice(who as Pedestrian, what),
    });
    deps.bus.on('person:struck', (e) => this.struck(e));
  }

  get count(): number {
    return this.peds.length;
  }

  createSystem(): FixedSystem {
    return { name: 'crowd', phase: 'ai', fixedUpdate: (ctx) => this.fixedUpdate(ctx) };
  }

  /** What people see and hear (runs before the crowd). */
  createSensesSystem(): FixedSystem {
    return {
      name: 'senses',
      phase: 'ai',
      fixedUpdate: (ctx) => {
        if (this.enabled) this.senses.update(ctx.time, ctx.dt);
      },
    };
  }

  /** Somebody has become aware of something: they flee or cower from a danger, and look at anything else. */
  private notice(p: Pedestrian, { def, strength, x, z }: Impression): void {
    if (p.npc.knockedDown || !p.npc.driven || p.state === 'down') return;
    const d = Math.hypot(x - p.pos.x, z - p.pos.z);
    if (def.threat >= 1 && d < def.reach * strength) this.alarm(p, x, z);
    else p.npc.lookAt(x, z, p.rng.range(LOOK[0], LOOK[1]));
  }

  /** No building, ground or bridge between two points. */
  private free(ax: number, ay: number, az: number, bx: number, by: number, bz: number): boolean {
    const dx = bx - ax;
    const dy = by - ay;
    const dz = bz - az;
    const d = Math.hypot(dx, dy, dz);
    if (d < 0.5) return true;
    return !this.deps.physics.castRay(ax, ay, az, dx / d, dy / d, dz / d, d - 0.3, this.hit, GROUND);
  }

  /** Removes everyone (debug / tests). */
  clear(): void {
    for (const p of [...this.peds]) this.despawn(p);
  }

  /** Scares everyone within `radius` of (x, z). Returns how many panicked. */
  panic(x: number, z: number, radius: number): number {
    let n = 0;
    for (const p of this.peds) {
      if (p.npc.knockedDown || p.state === 'down') continue;
      const d2 = (p.pos.x - x) ** 2 + (p.pos.z - z) ** 2;
      if (d2 > radius * radius) continue;
      this.alarm(p, x, z);
      n++;
    }
    return n;
  }

  private alarm(p: Pedestrian, x: number, z: number): void {
    p.threat.x = x;
    p.threat.z = z;
    // On the run already, or crouching: they go on.
    if (p.state === 'flee' || p.state === 'cower') {
      p.timer = Math.max(p.timer, p.state === 'flee' ? 6 : 1);
      return;
    }
    if (Math.hypot(p.pos.x - x, p.pos.z - z) < 10 && p.rng.chance(0.35)) {
      p.state = 'cower';
      p.timer = p.rng.range(1.5, 3.5);
      p.npc.animator.flinch(1);
    } else this.startFleeing(p);
    this.stats.panics++;
    this.deps.bus.emit('ped:panicked', { count: 1, x, z });
  }

  /** One pedestrian was attacked from (x, z): it runs away (if it is one of the crowd and still up). */
  scare(npc: NpcCharacter, x: number, z: number): boolean {
    const p = this.byNpc.get(npc);
    if (!p || npc.knockedDown || !npc.driven) return false;
    p.threat.x = x;
    p.threat.z = z;
    this.startFleeing(p);
    return true;
  }

  /** The pedestrian record of an NPC (if it belongs to the crowd). */
  pedestrianOf(npc: NpcCharacter): Pedestrian | undefined {
    return this.byNpc.get(npc);
  }

  /** Stops managing an NPC (it keeps existing, e.g. to fight back). Returns false if not a pedestrian. */
  release(npc: NpcCharacter): boolean {
    const p = this.byNpc.get(npc);
    if (!p) return false;
    npc.handTo('nobody');
    npc.driven = false;
    return true;
  }

  private fixedUpdate(ctx: FixedContext): void {
    const dt = ctx.dt;
    this.tick++;
    if (!this.enabled) {
      if (this.peds.length > 0) this.clear();
      return;
    }
    this.pathBudget = PATHS_PER_TICK;
    const view = this.deps.view();
    if (this.arrival.update(view.x, view.z, dt)) this.spawnTimer = 0;
    this.deps.nearby.refresh(this.deps.physics.stepCount);
    if (this.tick % CAR_LOOK_TICKS === 0) this.noticeCars();
    const player = this.deps.player();
    for (let i = this.peds.length - 1; i >= 0; i--) {
      const p = this.peds[i];
      this.updatePed(p, dt, player);
    }
    this.dodgeVehicles();
    this.spawnTimer -= dt;
    if (this.awaited) {
      const { leader, node } = this.awaited;
      this.awaited = null;
      if (this.bySlot[leader.slot] === leader) this.spawnAt(node, leader);
    } else if (this.spawnTimer <= 0) {
      this.spawnTimer = this.arrival.active ? ARRIVAL_PACE : SPAWN_EVERY;
      this.despawnFar(view);
      this.spawnNear(view);
      this.animationLod(view);
    }
  }

  // ---- one pedestrian --------------------------------------------------------------------------

  private updatePed(p: Pedestrian, dt: number, player: CrowdPlayer | null): void {
    const npc = p.npc;
    if (npc.knockedDown) {
      this.updateDown(p);
      return;
    }
    if (!npc.driven) return; // running on its own motor (pulled out of a car)
    p.timer -= dt;
    switch (p.state) {
      case 'route':
        p.curSpeed = 0;
        if (this.pathBudget > 0) this.route(p);
        this.place(p, 0, dt);
        return;
      case 'dwell':
        p.curSpeed = 0;
        if (p.timer <= 0) p.state = 'route';
        this.place(p, 0, dt);
        return;
      case 'cower':
        // A startled stop on the spot, turned toward the danger.
        if (p.timer <= 0) this.startFleeing(p);
        else this.coast(p, dt, p.threat.x - p.pos.x, p.threat.z - p.pos.z);
        return;
      case 'wait':
        this.waitAtKerb(p, dt);
        return;
      case 'evade':
        this.evade(p, dt);
        return;
      case 'walk':
      case 'flee':
        this.walk(p, dt, player);
        return;
      case 'down':
        return;
    }
  }

  /** Picks a destination for the archetype and finds a route there (A*, budgeted per tick). */
  private route(p: Pedestrian): void {
    if (p.leader && this.followLeader(p)) return;
    const nav = this.deps.nav;
    const start = this.currentNode(p);
    if (start < 0) {
      p.state = 'dwell';
      p.timer = 2;
      return;
    }
    let goal = -1;
    for (let attempt = 0; attempt < 6 && goal < 0; attempt++) {
      if (p.archetype.id === 'jogger' || p.archetype.destinations.length === 0) {
        nav.nodesNear(nav.x[start], nav.z[start], 260, this.nodes);
        const c = this.nodes[p.rng.int(0, Math.max(1, this.nodes.length))] ?? -1;
        if (c >= 0 && nav.distance(start, c) > 100) goal = c;
        continue;
      }
      const kind = p.archetype.destinations[p.rng.int(0, p.archetype.destinations.length)];
      const list = nav.poisByKind.get(kind) ?? [];
      if (list.length === 0) continue;
      // Sample a few places and take one at a walkable distance.
      for (let k = 0; k < 8; k++) {
        const poi = nav.pois[list[p.rng.int(0, list.length)]];
        const d = nav.distance(start, poi.node);
        if (d > 40 && d < 420) {
          goal = poi.node;
          break;
        }
      }
    }
    if (goal < 0) {
      nav.nodesNear(nav.x[start], nav.z[start], 140, this.nodes);
      goal = this.nodes[p.rng.int(0, Math.max(1, this.nodes.length))] ?? -1;
    }
    this.pathBudget--;
    if (goal < 0 || !this.newRoute(p, start, goal, 5000)) {
      p.state = 'dwell';
      p.timer = p.rng.range(1, 3);
      return;
    }
    p.state = 'walk';
  }

  /**
   * A companion sets off with its leader along the leader's route (its own copy of it). Returns
   * false once they have drifted apart (the pairing ends and it goes its own way).
   */
  private followLeader(p: Pedestrian): boolean {
    const l = p.leader as Pedestrian;
    if (
      l.npc.knockedDown ||
      !l.npc.driven ||
      (l.pos.x - p.pos.x) ** 2 + (l.pos.z - p.pos.z) ** 2 > PAIR_BREAK ** 2
    ) {
      p.leader = null;
      return false;
    }
    if (l.state === 'walk' && l.path.length >= 2 && l.index < l.path.length - 1) {
      p.path.length = 0;
      for (const node of l.path) p.path.push(node);
      p.index = l.index;
      p.along = l.along;
      p.crossing = l.crossing;
      p.entered = true;
      p.routeId++;
      p.leaderRoute = l.routeId;
      p.state = 'walk';
    } else {
      // Wait for them to set off.
      p.state = 'dwell';
      p.timer = 0.3;
    }
    return true;
  }

  private startFleeing(p: Pedestrian): void {
    const nav = this.deps.nav;
    p.state = 'flee';
    p.timer = p.rng.range(10, 15);
    // Partway along a link: start from whichever end is away from the danger (turning round if so).
    let start: number;
    if (p.path.length >= 2 && p.index < p.path.length - 1) {
      const a = p.path[p.index];
      const b = p.path[p.index + 1];
      const da = (nav.x[a] - p.threat.x) ** 2 + (nav.z[a] - p.threat.z) ** 2;
      const db = (nav.x[b] - p.threat.x) ** 2 + (nav.z[b] - p.threat.z) ** 2;
      start = da > db ? a : b;
    } else start = nav.nearest(p.pos.x, p.pos.z, 30);
    if (start < 0) {
      p.crossing = -1;
      return;
    }
    // Run to the reachable spot farthest from the threat among a handful of candidates.
    nav.nodesNear(nav.x[start], nav.z[start], 90, this.nodes);
    let best = -1;
    let bestD = -1;
    for (let k = 0; k < 14 && this.nodes.length > 0; k++) {
      const c = this.nodes[p.rng.int(0, this.nodes.length)];
      const d = (nav.x[c] - p.threat.x) ** 2 + (nav.z[c] - p.threat.z) ** 2;
      if (d > bestD) {
        bestD = d;
        best = c;
      }
    }
    if (best < 0 || !this.newRoute(p, start, best, 3000)) {
      // Nowhere to go along the sidewalks: dodge straight away from the threat.
      const dx = p.pos.x - p.threat.x;
      const dz = p.pos.z - p.threat.z;
      const len = Math.hypot(dx, dz) || 1;
      p.evadeDir.x = dx / len;
      p.evadeDir.z = dz / len;
      p.path.length = 0;
      p.state = 'evade';
      p.timer = 1.2;
    }
  }

  /**
   * Replaces the route with one from `start` to `goal`. Someone partway along a link that ends at
   * `start` stays where they are on it — heading on to `start`, or turning round when the route goes
   * back the other way — instead of jumping to the node.
   */
  private newRoute(p: Pedestrian, start: number, goal: number, maxExpand: number): boolean {
    const nav = this.deps.nav;
    const onLink = p.path.length >= 2 && p.index < p.path.length - 1 && p.along > 0;
    const a = onLink ? p.path[p.index] : -1;
    const b = onLink ? p.path[p.index + 1] : -1;
    const len = onLink ? nav.linkLength(a, b) : 0;
    const along = p.along;
    const crossing = p.crossing;
    p.index = 0;
    p.along = 0;
    p.crossing = -1;
    p.entered = false;
    p.routeId++;
    if (!nav.findPath(start, goal, p.path, maxExpand) || p.path.length < 2) {
      p.path.length = 0;
      return false;
    }
    if (onLink && (start === a || start === b)) {
      const other = start === a ? b : a;
      if (p.path[1] !== other) p.path.unshift(other);
      p.along = p.path[0] === a ? along : len - along;
      p.crossing = crossing;
      p.entered = true;
      // Going back the way they came: stop and turn round (not walk backwards).
      if (p.path[0] !== a) p.curSpeed = 0;
    }
    return true;
  }

  private currentNode(p: Pedestrian): number {
    if (p.path.length >= 2 && p.index < p.path.length - 1) {
      const a = p.path[p.index];
      const b = p.path[p.index + 1];
      const len = this.deps.nav.linkLength(a, b);
      return p.along > len / 2 ? b : a;
    }
    if (p.path.length > 0 && p.index < p.path.length) return p.path[Math.min(p.index, p.path.length - 1)];
    return this.deps.nav.nearest(p.pos.x, p.pos.z, 30);
  }

  private walk(p: Pedestrian, dt: number, player: CrowdPlayer | null): void {
    const nav = this.deps.nav;
    if (p.index >= p.path.length - 1) {
      this.arrive(p);
      return;
    }
    if (p.state === 'flee' && p.timer <= 0) p.state = 'walk';
    const fleeing = p.state === 'flee';
    // About to step onto a crosswalk: check the signal or the traffic.
    if (!p.entered) {
      p.entered = true;
      if (!this.enterLink(p, fleeing, dt)) return;
    }
    let a = p.path[p.index];
    let b = p.path[p.index + 1];
    let len = nav.linkLength(a, b);
    nav.linkPoint(a, b, p.along, POINT);
    let want = fleeing ? Math.max(p.speed * 2.2, 5.6) : p.speed;
    if (p.leader && !fleeing) want = this.pace(p, want);
    want *= this.avoidance(p, player, POINT.dx, POINT.dz);
    if (!fleeing) want = Math.min(want, this.stopSpeed(p, b, len));
    if (p.railGap > REJOIN_GAP) p.rejoining = true;
    else if (p.railGap < REJOIN_DONE) p.rejoining = false;
    // The way the body is about to go: toward the point it follows.
    this.aim(p, p.curSpeed);
    let hx = p.goal.x - p.pos.x;
    let hz = p.goal.z - p.pos.z;
    const hl = Math.hypot(hx, hz);
    if (hl > 0.05) {
      hx /= hl;
      hz /= hl;
    } else {
      hx = POINT.dx;
      hz = POINT.dz;
    }
    if (p.curSpeed < TURN_SPEED && Math.sin(p.yaw) * hx + Math.cos(p.yaw) * hz < TURN_FIRST) {
      // Setting off (or turned back) facing away from the way to go: stop and turn toward it first.
      p.curSpeed = 0;
      this.brake(p, dt, hx, hz);
      return;
    }
    const accel = want > p.curSpeed ? (fleeing ? FLEE_ACCEL : ACCEL) : DECEL;
    p.curSpeed = approach(p.curSpeed, want, accel * dt);
    if (p.rejoining) {
      // Well off the path (a new route from a node, after a dodge, getting up): the path waits.
      this.place(p, p.curSpeed, dt);
      return;
    }
    p.along += p.curSpeed * dt;
    while (p.along >= len) {
      p.along -= len;
      p.index++;
      p.crossing = -1;
      if (p.index >= p.path.length - 1) {
        p.along = 0;
        this.place(p, p.curSpeed, dt);
        this.arrive(p);
        return;
      }
      if (!this.enterLink(p, fleeing, dt)) return;
      a = p.path[p.index];
      b = p.path[p.index + 1];
      len = nav.linkLength(a, b);
    }
    this.place(p, p.curSpeed, dt);
  }

  /** Steps onto the current link: a crosswalk it may not use yet makes it wait at the kerb. */
  private enterLink(p: Pedestrian, fleeing: boolean, dt: number): boolean {
    const nav = this.deps.nav;
    const a = p.path[p.index];
    const b = p.path[p.index + 1];
    const cw = nav.crossing(a, b);
    if (cw < 0) return true;
    if (!fleeing && !this.mayCross(nav.crosswalks[cw], a, b)) {
      p.state = 'wait';
      p.crossing = -1;
      p.timer = 0;
      p.along = 0;
      p.curSpeed = 0;
      this.place(p, 0, dt, nav.x[b] - nav.x[a], nav.z[b] - nav.z[a]);
      return false;
    }
    this.beginCrossing(p, cw, fleeing);
    return true;
  }

  /**
   * Speed that still stops in time where the route ends or at a kerb it may not cross yet
   * (Infinity when there is no stop ahead on this link).
   */
  private stopSpeed(p: Pedestrian, b: number, len: number): number {
    const rem = len - p.along;
    if (rem > BRAKE_LOOKAHEAD) return Infinity;
    if (p.index + 2 < p.path.length) {
      const nav = this.deps.nav;
      const c = p.path[p.index + 2];
      const cw = nav.crossing(b, c);
      if (cw < 0 || this.mayCross(nav.crosswalks[cw], b, c)) return Infinity;
    }
    return Math.max(0.12, Math.sqrt(2 * BRAKE * Math.max(0, rem - 0.03)));
  }

  /** A companion keeps a step behind its leader, beside them (and lets go once they are apart). */
  private pace(p: Pedestrian, want: number): number {
    const l = p.leader as Pedestrian;
    if (l.npc.knockedDown || (l.pos.x - p.pos.x) ** 2 + (l.pos.z - p.pos.z) ** 2 > PAIR_BREAK ** 2) {
      p.leader = null;
      return want;
    }
    if (l.routeId !== p.leaderRoute) return want;
    const ahead = this.progressGap(p, l);
    return clamp(l.curSpeed + (ahead - PAIR_GAP) * 1.2, 0, Math.max(want, l.speed) * 1.3);
  }

  /** How far the leader is ahead along the route they share (m; negative = behind). */
  private progressGap(p: Pedestrian, l: Pedestrian): number {
    if (l.index === p.index) return l.along - p.along;
    const back = l.index < p.index;
    const from = back ? l : p;
    const to = back ? p : l;
    let gap = this.linkLen(p, from.index) - from.along;
    for (let i = from.index + 1; i < to.index && i < from.index + 4; i++) gap += this.linkLen(p, i);
    gap += to.along;
    return back ? -gap : gap;
  }

  private linkLen(p: Pedestrian, i: number): number {
    return i < p.path.length - 1 ? this.deps.nav.linkLength(p.path[i], p.path[i + 1]) : 0;
  }

  private arrive(p: Pedestrian): void {
    p.path.length = 0;
    p.index = 0;
    p.along = 0;
    if (p.state === 'flee' && p.timer > 0) {
      this.startFleeing(p);
      return;
    }
    p.state = 'dwell';
    p.timer = p.rng.range(p.archetype.dwell[0], p.archetype.dwell[1]);
  }

  /** May this pedestrian step off the kerb now? */
  private mayCross(cw: Crosswalk, a: number, b: number): boolean {
    const signal = this.deps.walkSignal(cw);
    if (signal !== null) {
      if (signal !== Walk.walk) return false;
      // Even on WALK, do not step in front of a car still coming through.
      return !this.vehicleApproaching(a, b, 2.2);
    }
    return !this.vehicleApproaching(a, b, 4.5);
  }

  private beginCrossing(p: Pedestrian, cw: number, fleeing: boolean): void {
    const crosswalk = this.deps.nav.crosswalks[cw];
    p.crossing = cw;
    if (!crosswalk.signalized) {
      this.stats.unsignalledCrossings++;
      return;
    }
    const signal = this.deps.walkSignal(crosswalk);
    if (signal === Walk.walk) this.stats.walkCrossings++;
    else if (fleeing) this.stats.signalViolations++;
  }

  /** A vehicle will reach the crossing a→b within `seconds` (or is standing on it). */
  private vehicleApproaching(a: number, b: number, seconds: number): boolean {
    const nav = this.deps.nav;
    const mx = (nav.x[a] + nav.x[b]) / 2;
    const mz = (nav.z[a] + nav.z[b]) / 2;
    for (const v of this.deps.nearby.vehiclesWithin(mx, mz, 40, this.vehicles)) {
      const t = v.sim.body.translation(this.local);
      const dx = mx - t.x;
      const dz = mz - t.z;
      const d = Math.hypot(dx, dz);
      if (d < v.def.length / 2 + 2.5 && v.sim.speed > 0.5) return true;
      const lv = v.sim.body.linvel();
      const closing = (lv.x * dx + lv.z * dz) / Math.max(0.01, d);
      if (closing > 1.5 && d / closing < seconds) return true;
    }
    return false;
  }

  private waitAtKerb(p: Pedestrian, dt: number): void {
    const nav = this.deps.nav;
    const a = p.path[p.index];
    const b = p.path[p.index + 1];
    if (a === undefined || b === undefined) {
      p.state = 'route';
      return;
    }
    p.curSpeed = 0;
    // Stand back from the kerb, facing the road.
    this.place(p, 0, dt, nav.x[b] - nav.x[a], nav.z[b] - nav.z[a]);
    if (p.timer > 0) return;
    p.timer = 0.25;
    const cw = nav.crossing(a, b);
    if (cw < 0 || this.mayCross(nav.crosswalks[cw], a, b)) {
      p.state = 'walk';
      if (cw >= 0) this.beginCrossing(p, cw, false);
    }
  }

  /** Lateral stepping and slowing for people (and the player) ahead; returns a speed factor. */
  private avoidance(p: Pedestrian, player: CrowdPlayer | null, fx: number, fz: number): number {
    let factor = 1;
    let push = 0;
    const consider = (ox: number, oz: number, ovx: number, ovz: number): void => {
      const rx = ox - p.pos.x;
      const rz = oz - p.pos.z;
      const ahead = rx * fx + rz * fz;
      const lateral = rx * -fz + rz * fx; // + = to my right
      if (ahead < -0.4 || ahead > 2.2 || Math.abs(lateral) > 1.1) return;
      const oncoming = ovx * fx + ovz * fz < -0.3;
      // Step to the side away from them (oncoming people pass on the right).
      push += oncoming ? -0.6 : lateral > 0 ? -0.5 : 0.5;
      if (ahead > 0 && Math.abs(lateral) < 0.65) factor = Math.min(factor, ahead < 0.9 ? 0.25 : 0.6);
    };
    for (const npc of this.deps.nearby.peopleWithin(p.pos.x, p.pos.z, 2.4, this.people)) {
      if (npc === p.npc) continue;
      const o = this.byNpc.get(npc);
      // Companions walk beside each other.
      if (o && (o === p.leader || o.leader === p)) continue;
      const { position, velocity } = npc.motor;
      consider(position.x, position.z, velocity.x, velocity.z);
    }
    if (player?.onFoot) {
      consider(player.x, player.z, player.vx, player.vz);
      const d2 = (player.x - p.pos.x) ** 2 + (player.z - p.pos.z) ** 2;
      // Bumped by a sprinting player: a startled flinch.
      if (d2 < 0.6 && player.speed > 4.5) p.npc.animator.flinch(0.6);
    }
    if (p.leader) p.sideTarget = clamp(p.leader.side + 0.75, -MAX_SIDE, MAX_SIDE);
    else if (push !== 0) p.sideTarget = clamp(p.side + push, -MAX_SIDE, MAX_SIDE);
    return factor;
  }

  /** Comes to a quick stop along the current link (no further than its end), facing (faceX, faceZ). */
  private coast(p: Pedestrian, dt: number, faceX: number, faceZ: number): void {
    p.curSpeed = approach(p.curSpeed, 0, STARTLE_DECEL * dt);
    if (p.path.length >= 2 && p.index < p.path.length - 1 && !p.rejoining) {
      const len = this.deps.nav.linkLength(p.path[p.index], p.path[p.index + 1]);
      p.along = Math.min(len, p.along + p.curSpeed * dt);
    }
    this.place(p, p.curSpeed, dt, faceX, faceZ);
  }

  /**
   * Moves the pedestrian along its path: the body heads for the path point a little ahead of its
   * place (`along` plus the lateral offset) at `speed` — exactly along the path on a straight, in a
   * curve round corners, a little faster while it lags — so it never jumps. Its height is the
   * sidewalk line plus the smoothly followed ground probe. Facing follows the motion (or turns to
   * face (faceX, faceZ)); the animation gets the speed moved.
   */
  private place(p: Pedestrian, speed: number, dt: number, faceX?: number, faceZ?: number): void {
    const nav = this.deps.nav;
    // Where the body heads this tick, and how far it lags behind the point it follows.
    let tx = p.pos.x;
    let tz = p.pos.z;
    let gap = 0;
    if (p.path.length >= 2 && p.index < p.path.length - 1) {
      const a = p.path[p.index];
      const b = p.path[p.index + 1];
      const len = nav.linkLength(a, b);
      nav.linkPoint(a, b, p.along, POINT);
      if (!p.offSet) {
        p.offX = POINT.dx;
        p.offZ = POINT.dz;
        p.offSet = true;
      } else turnOffset(p, POINT.dx, POINT.dz, (speed * dt) / OFFSET_TURN_RADIUS);
      p.side += clamp(p.sideTarget - p.side, -SIDE_SPEED * dt, SIDE_SPEED * dt);
      const crossing = p.crossing >= 0;
      p.sideScale += ((crossing ? 0.5 : 1) - p.sideScale) * Math.min(1, dt * 1.5);
      // Pure pursuit of the point `lead` ahead (the place itself at the very end of the route).
      const lead = this.aim(p, speed);
      const rx = p.goal.x - p.pos.x;
      const rz = p.goal.z - p.pos.z;
      const rl = Math.hypot(rx, rz);
      let pace = lead > 0.02 ? clamp(rl / lead, 0, PURSUIT_MAX) : PURSUIT_MAX;
      if (p.detour) {
        pace = 1;
        gap = Math.max(0, Math.hypot(POINT.x - p.pos.x, POINT.z - p.pos.z) - DETOUR_LEASH);
      } else gap = Math.max(0, rl - lead);
      const stride = Math.min(rl, speed * dt * pace);
      if (rl > 1e-6) {
        tx = p.pos.x + (rx / rl) * stride;
        tz = p.pos.z + (rz / rl) * stride;
      }
      const t = len > 0 ? p.along / len : 0;
      const dip = crossing ? KERB * smoothstep(0.1, 0.3, t) * (1 - smoothstep(0.7, 0.9, t)) : 0;
      this.setNavY(p, POINT.y - dip);
    }
    p.railGap = gap;
    this.moveBody(p, tx, tz, dt, faceX, faceZ);
  }

  /**
   * The point the body follows at path speed `speed` (into `goal`): `lead` metres ahead of its
   * place, with the lateral offset (the place itself at the very end of the route), or the way round
   * a standing vehicle. Leaves the place's path point in POINT and returns the lead.
   */
  private aim(p: Pedestrian, speed: number): number {
    p.detour = false;
    if (p.path.length < 2 || p.index >= p.path.length - 1) {
      p.goal.x = p.pos.x;
      p.goal.z = p.pos.z;
      return 0;
    }
    this.deps.nav.linkPoint(p.path[p.index], p.path[p.index + 1], p.along, POINT);
    const side = p.side * p.sideScale;
    const lead = this.leadPoint(p, clamp(speed * LEAD_TIME, LEAD_MIN, LEAD_MAX));
    const at = lead > 0.02 ? LEAD : POINT;
    p.goal.x = at.x - p.offZ * side;
    p.goal.z = at.z + p.offX * side;
    if (p.car) p.detour = this.roundCar(p, p.car, side, lead);
    return lead;
  }

  /** Changes `goal` when a standing vehicle is on it or in the way there. Returns whether it is. */
  private roundCar(p: Pedestrian, car: StandingCar, side: number, lead: number): boolean {
    const { goal } = p;
    let covered = false;
    while (car.covers(goal.x, goal.z)) {
      covered = true;
      // On to where the path comes out behind it; when it ends there, they stay in front.
      lead++;
      if (lead > DETOUR_AHEAD || this.leadPoint(p, lead) < lead - 0.01) {
        goal.x = p.pos.x;
        goal.z = p.pos.z;
        return true;
      }
      goal.x = LEAD.x - p.offZ * side;
      goal.z = LEAD.z + p.offX * side;
    }
    return car.wayRound(p.pos.x, p.pos.y, p.pos.z, goal) || covered;
  }

  /** Everybody learns about the vehicle that stands next to them. */
  private noticeCars(): void {
    for (const p of this.peds) p.car = null;
    for (const v of this.deps.vehicles.vehicles) {
      if (v.sim.speed > CAR_STANDS || v.def.kind === 'boat') continue;
      const { x, z } = v.sim.body.translation(this.local);
      this.deps.nearby.peopleWithin(x, z, v.def.length / 2 + CAR_NOTICE, this.people);
      if (this.people.length === 0) continue;
      let car = this.cars.get(v);
      if (!car) {
        car = new StandingCar(v, this.deps.physics);
        this.cars.set(v, car);
      }
      car.look();
      for (const npc of this.people) {
        const p = this.byNpc.get(npc);
        if (p && (!p.car || car.distance2(p.pos.x, p.pos.z) < p.car.distance2(p.pos.x, p.pos.z))) p.car = car;
      }
    }
  }

  /** Slows the body's own motion to a stop (startled: briskly), turning toward (faceX, faceZ). */
  private brake(p: Pedestrian, dt: number, faceX: number, faceZ: number): void {
    const v = Math.hypot(p.vx, p.vz);
    const k = v > 1e-6 ? Math.max(0, v - STARTLE_DECEL * dt) / v : 0;
    this.moveBody(p, p.pos.x + p.vx * k * dt, p.pos.z + p.vz * k * dt, dt, faceX, faceZ);
  }

  /**
   * The path point `lead` metres ahead of the pedestrian's place (into LEAD), on later links when
   * need be. Returns the lead found: less near the end of the route.
   */
  private leadPoint(p: Pedestrian, lead: number): number {
    const nav = this.deps.nav;
    let s = p.along + lead;
    for (let i = p.index; i < p.path.length - 1; i++) {
      const a = p.path[i];
      const b = p.path[i + 1];
      const len = nav.linkLength(a, b);
      if (s <= len || i + 2 >= p.path.length || i >= p.index + 2) {
        const at = Math.min(s, len);
        nav.linkPoint(a, b, at, LEAD);
        return lead - (s - at);
      }
      s -= len;
    }
    return 0;
  }

  /** Sets the sidewalk height under the pedestrian; a jump (new route, adopted) keeps the body height. */
  private setNavY(p: Pedestrian, y: number): void {
    const jump = y - p.navY;
    if (Math.abs(jump) > 0.05) {
      p.groundOffset -= jump;
      p.groundTarget -= jump;
    }
    p.navY = y;
  }

  /**
   * Moves the body toward (tx, tz) — its velocity changes by at most `accel` m/s² whatever asked for
   * the move, so it never snaps — then sets the ground height, facing and the NPC itself.
   */
  private moveBody(
    p: Pedestrian,
    tx: number,
    tz: number,
    dt: number,
    faceX?: number,
    faceZ?: number,
    accel = p.state === 'walk' ? CALM_ACCEL : BODY_ACCEL,
  ): void {
    let x = tx;
    let z = tz;
    if (dt > 0) {
      const dvx = (tx - p.pos.x) / dt - p.vx;
      const dvz = (tz - p.pos.z) / dt - p.vz;
      const dv = Math.hypot(dvx, dvz);
      const max = accel * dt;
      if (dv > max) {
        x = p.pos.x + (p.vx + (dvx * max) / dv) * dt;
        z = p.pos.z + (p.vz + (dvz * max) / dv) * dt;
      }
    }
    if (
      p.probeThisTick(this.tick) &&
      this.deps.physics.castRay(x, p.navY + 1.2, z, 0, -1, 0, 2.6, this.hit, GROUND) &&
      this.hit.y < p.navY + GROUND_ABOVE
    )
      p.groundTarget = this.hit.y - p.navY;
    p.groundOffset += (p.groundTarget - p.groundOffset) * Math.min(1, dt * GROUND_RATE);
    const y = p.navY + p.groundOffset;
    p.vx = dt > 0 ? (x - p.pos.x) / dt : 0;
    p.vz = dt > 0 ? (z - p.pos.z) / dt : 0;
    const moved = Math.hypot(p.vx, p.vz);
    p.pos.x = x;
    p.pos.y = y;
    p.pos.z = z;
    let yaw = p.yaw;
    if (faceX !== undefined && faceZ !== undefined && (faceX !== 0 || faceZ !== 0))
      yaw = Math.atan2(faceX, faceZ);
    else if (moved > 0.15) yaw = Math.atan2(p.vx, p.vz);
    p.yaw = turnSmooth(p.yaw, yaw, dt);
    p.npc.moveTo(x, y, z, p.yaw, moved, dt, this.transforms);
  }

  /** A quick sideways jump (out of a car's way, or away from a threat when trapped). */
  private evade(p: Pedestrian, dt: number): void {
    p.curSpeed = approach(p.curSpeed, 4.5, 14 * dt);
    const x = p.pos.x + p.evadeDir.x * p.curSpeed * dt;
    const z = p.pos.z + p.evadeDir.z * p.curSpeed * dt;
    this.moveBody(p, x, z, dt, p.evadeDir.x, p.evadeDir.z, EVADE_ACCEL);
    if (p.timer <= 0) {
      p.path.length = 0;
      p.threat.x = p.pos.x - p.evadeDir.x * 10;
      p.threat.z = p.pos.z - p.evadeDir.z * 10;
      this.startFleeing(p);
      if (p.state === 'evade') p.state = 'route';
    }
  }

  private updateDown(p: Pedestrian): void {
    const npc = p.npc;
    p.vx = 0;
    p.vz = 0;
    p.curSpeed = 0;
    if (npc.ragdoll) {
      npc.ragdoll.pelvis(this.local);
      p.pos.x = this.local.x;
      p.pos.z = this.local.z;
      return;
    }
    p.pos.x = npc.downRoot.x;
    p.pos.z = npc.downRoot.z;
    if (npc.state === 'down' && npc.timer <= 0) {
      npc.getUp();
      this.stats.gotUp++;
    } else if (npc.state === 'idle') {
      // Back on their feet: run from whatever hit them, along the sidewalks again.
      npc.driven = true;
      p.path.length = 0;
      p.navY = npc.downRoot.y;
      p.groundOffset = 0;
      p.groundTarget = 0;
      p.pos.y = npc.downRoot.y;
      p.yaw = npc.downRoot.yaw;
      this.startFleeing(p);
    }
  }

  // ---- vehicles ---------------------------------------------------------------------------------

  /** People jump out of the way of speeders they see coming. Who is hit is decided in combat (`PeopleAndVehicles`). */
  private dodgeVehicles(): void {
    for (const v of this.deps.vehicles.vehicles) {
      const speed = v.sim.speed;
      if (speed <= DODGE_SPEED) continue;
      const t = v.sim.body.translation(this.local);
      const reach = v.def.length / 2 + 2.5 + speed * 0.9;
      this.deps.nearby.peopleWithin(t.x, t.z, reach, this.people);
      if (this.people.length === 0) continue;
      const q = v.sim.body.rotation();
      // Body axes: forward (+Z), left (+X).
      const fx = 2 * (q.x * q.z + q.w * q.y);
      const fz = 1 - 2 * (q.x * q.x + q.y * q.y);
      const lx = 1 - 2 * (q.y * q.y + q.z * q.z);
      const lz = 2 * (q.x * q.z - q.w * q.y);
      const front = v.def.length - v.def.rearOverhang - v.def.wheelbase / 2;
      const half = v.def.width / 2;
      for (const npc of this.people) {
        const p = this.byNpc.get(npc);
        if (!p || npc.knockedDown || !p.npc.driven || p.state === 'evade') continue;
        const rx = p.pos.x - t.x;
        const rz = p.pos.z - t.z;
        const along = rx * fx + rz * fz;
        const across = rx * lx + rz * lz;
        const sees = -(rx * Math.sin(p.yaw) + rz * Math.cos(p.yaw)) > -0.3 * Math.hypot(rx, rz);
        if (along <= front || !sees) continue;
        if ((along - front) / speed < 1.1 && Math.abs(across) < half + 0.9) {
          this.jumpAside(p, lx, lz, across, 0.65);
          this.stats.dodges++;
        }
      }
    }
  }

  /** Off to the side of a vehicle they are on; (lx, lz) points to its left. */
  private jumpAside(p: Pedestrian, lx: number, lz: number, across: number, seconds: number): void {
    const away = across >= 0 ? 1 : -1;
    p.evadeDir.x = lx * away;
    p.evadeDir.z = lz * away;
    p.state = 'evade';
    p.timer = seconds;
    p.path.length = 0;
  }

  /** A vehicle has hit somebody: is it one of the crowd? */
  private struck({ person, vehicle, result, killed }: GameEvents['person:struck']): void {
    const p = this.peds.find((c) => c.npc.entity === person);
    if (!p) return;
    if (result === 'thrown') {
      p.state = 'down';
      this.stats.hitByVehicle++;
      if (killed) this.stats.killed++;
      return;
    }
    const v = this.deps.vehicles.byId(vehicle);
    if (!v || !p.npc.driven || p.npc.knockedDown) return;
    p.npc.animator.flinch(0.8);
    const t = v.sim.body.translation();
    const q = v.sim.body.rotation();
    const lx = 1 - 2 * (q.y * q.y + q.z * q.z);
    const lz = 2 * (q.x * q.z - q.w * q.y);
    this.jumpAside(p, lx, lz, (p.pos.x - t.x) * lx + (p.pos.z - t.z) * lz, 0.5);
  }

  // ---- population -------------------------------------------------------------------------------

  private spawnNear(view: TrafficView): void {
    const o = this.options;
    const target = Math.min(o.maxPeds, this.deps.target());
    if (this.peds.length >= target || this.freeSlots.length < 2) return;
    const nav = this.deps.nav;
    const initial = this.arrival.active;
    nav.nodesNear(view.x, view.z, o.spawnMax, this.nodes);
    if (this.nodes.length === 0) return;
    for (let attempt = 0; attempt < 10; attempt++) {
      const node = this.nodes[this.rng.int(0, this.nodes.length)];
      const dx = nav.x[node] - view.x;
      const dz = nav.z[node] - view.z;
      const d = Math.hypot(dx, dz);
      if (d < (initial ? 6 : o.spawnMin)) continue;
      const visible = d > 1 && (dx * view.fx + dz * view.fz) / d > view.cosHalfFov;
      if (!initial && visible && d < o.spawnMax * 0.8) continue;
      // Not on top of someone.
      if (this.deps.nearby.peopleWithin(nav.x[node], nav.z[node], 2, this.people).length > 0) continue;
      const leader = this.spawnAt(node, null);
      if (
        leader &&
        leader.archetype.group > 0 &&
        this.rng.chance(leader.archetype.group) &&
        this.peds.length < target
      )
        this.awaited = { leader, node };
      return;
    }
  }

  private spawnAt(node: number, leader: Pedestrian | null): Pedestrian | null {
    const slot = this.freeSlots.pop();
    if (slot === undefined) return null;
    const nav = this.deps.nav;
    const rng = new Rng(`${this.deps.seed}:ped:${this.stats.spawned}`);
    const id = leader?.archetype.id ?? this.deps.pickArchetype(nav.district[node], rng);
    const archetype = this.deps.archetypes[id];
    const npc = this.deps.npcs.spawn(this.deps.appearance(rng, id), nav.x[node], nav.y[node], nav.z[node]);
    npc.driven = true;
    npc.state = 'walk';
    npc.handTo('crowd', () => this.letGo(npc));
    const p = new Pedestrian(npc, archetype, rng, slot);
    p.pos.x = nav.x[node] + (leader ? 0.6 : 0);
    p.pos.y = nav.y[node];
    p.pos.z = nav.z[node];
    p.navY = nav.y[node];
    p.yaw = rng.range(-Math.PI, Math.PI);
    // A companion sets off with its leader (route() copies the leader's route once it walks).
    if (leader) p.leader = leader;
    this.peds.push(p);
    this.bySlot[slot] = p;
    this.byNpc.set(npc, p);
    this.stats.spawned++;
    npc.moveTo(p.pos.x, p.pos.y, p.pos.z, p.yaw, 0, 1 / 60, this.transforms);
    return p;
  }

  private despawnFar(view: TrafficView): void {
    const o = this.options;
    const target = Math.min(o.maxPeds, this.deps.target());
    for (let i = this.peds.length - 1; i >= 0; i--) {
      const p = this.peds[i];
      const dx = p.pos.x - view.x;
      const dz = p.pos.z - view.z;
      const d = Math.hypot(dx, dz);
      const visible = d > 1 && (dx * view.fx + dz * view.fz) / d > view.cosHalfFov;
      let remove = d > o.despawn;
      if (!remove && !visible && d > o.spawnMin && this.peds.length > target + 2 && !p.npc.knockedDown)
        remove = true;
      if (!remove && p.npc.state === 'dead' && !visible && d > 30) remove = true;
      if (remove) this.despawn(p);
    }
  }

  private animationLod(view: TrafficView): void {
    for (const p of this.peds) {
      const dx = p.pos.x - view.x;
      const dz = p.pos.z - view.z;
      const d = Math.hypot(dx, dz);
      const behind = d > 12 && (dx * view.fx + dz * view.fz) / d < 0;
      p.npc.animStride = behind ? 6 : d < 35 ? 1 : d < 70 ? 2 : 4;
    }
  }

  private despawn(p: Pedestrian): void {
    this.deps.npcs.remove(p.npc);
    this.stats.despawned++;
  }

  /** Somebody else decides about them from now on. */
  private letGo(npc: NpcCharacter): void {
    const p = this.byNpc.get(npc);
    if (p) this.forget(p);
  }

  private forget(p: Pedestrian): void {
    const i = this.peds.indexOf(p);
    if (i < 0) return;
    this.peds.splice(i, 1);
    this.byNpc.delete(p.npc);
    this.senses.forget(p);
    this.bySlot[p.slot] = undefined;
    this.freeSlots.push(p.slot);
    for (const o of this.peds) if (o.leader === p) o.leader = null;
  }

  /** Takes over an NPC that is standing around (a driver who fled their car) as a pedestrian. */
  adopt(npc: NpcCharacter, archetype: ArchetypeId): boolean {
    if (this.byNpc.has(npc) || this.freeSlots.length === 0) return false;
    const pos = npc.motor.position;
    const node = this.deps.nav.nearest(pos.x, pos.z, 30);
    if (node < 0) return false;
    const slot = this.freeSlots.pop() as number;
    const p = new Pedestrian(
      npc,
      this.deps.archetypes[archetype],
      new Rng(`${this.deps.seed}:adopt:${slot}:${this.tick}`),
      slot,
    );
    p.pos.x = pos.x;
    p.pos.y = pos.y;
    p.pos.z = pos.z;
    p.navY = pos.y;
    p.yaw = npc.motor.yaw;
    // Walk straight over to the sidewalk (the body walks back to its path), then on as usual.
    p.path = [node, node];
    p.state = 'route';
    npc.driven = true;
    npc.state = 'walk';
    npc.handTo('crowd', () => this.letGo(npc));
    this.peds.push(p);
    this.bySlot[slot] = p;
    this.byNpc.set(npc, p);
    return true;
  }

  /** Counts by state for probes. */
  summary(): Record<string, number> {
    const out: Record<string, number> = {};
    for (const p of this.peds) {
      const key = p.npc.knockedDown ? p.npc.state : p.state;
      out[key] = (out[key] ?? 0) + 1;
    }
    return out;
  }
}

/** Turns the pedestrian's offset direction toward (dx, dz) by at most `maxAngle` radians. */
function turnOffset(p: Pedestrian, dx: number, dz: number, maxAngle: number): void {
  const cross = p.offX * dz - p.offZ * dx;
  const dot = p.offX * dx + p.offZ * dz;
  const angle = Math.atan2(cross, dot);
  if (Math.abs(angle) <= maxAngle) {
    p.offX = dx;
    p.offZ = dz;
    return;
  }
  const step = angle > 0 ? maxAngle : -maxAngle;
  const c = Math.cos(step);
  const s = Math.sin(step);
  const x = p.offX * c - p.offZ * s;
  const z = p.offX * s + p.offZ * c;
  const len = Math.hypot(x, z) || 1;
  p.offX = x / len;
  p.offZ = z / len;
}

/** Eases a heading toward `target` (rate-limited), the way people turn. */
function turnSmooth(current: number, target: number, dt: number): number {
  const d = wrapAngle(target - current);
  const step = clamp(d * Math.min(1, dt * 9), -7 * dt, 7 * dt);
  return wrapAngle(current + step);
}
