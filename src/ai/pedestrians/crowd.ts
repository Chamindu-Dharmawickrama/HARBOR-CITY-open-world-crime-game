import type { NpcCharacter } from '../../characters/npc/npc-character';
import type { NpcManager } from '../../characters/npc/npc-manager';
import type { EventBus, GameEvents } from '../../core/events';
import { approach, clamp } from '../../core/math';
import type { FixedContext, FixedSystem } from '../../ecs/scheduler';
import { Group, interactionGroups } from '../../physics/collision-groups';
import { createRayHit, type PhysicsWorld } from '../../physics/physics-world';
import type { VehicleInstance, VehicleManager } from '../../vehicles/vehicle-manager';
import type { Crosswalk } from '../../world/gen/types';
import type { Impression } from '../senses/memory';
import { Senses } from '../senses/senses';
import type { StimulusBoard } from '../senses/stimulus';
import { Walk, type WalkState } from '../traffic/signals';
import { Pastimes, soreLeg, type PastimeTable } from './pastimes';
import { PastimePlaces, type Place } from './pastime-places';
import type { MindDeps } from './mind/mind';
import { FEARFUL, type Reaction, type ReactionTable } from './mind/reactions';
import { Flight } from './flight';
import type { ArchetypeId, PastimeKind, Pedestrian, PedState } from './pedestrian';
import { CrowdPopulation, type CrowdOptions, type PopulationDeps } from './population';
import { Responses } from './responses';
import { takeRoute } from './route';
import type { Door, Shelter } from './shelter';
import { emptyLinkPoint } from './sidewalk-nav';
import { CAR_LOOK_TICKS, EVADE_ACCEL, Steering, type CrowdPlayer } from './steering';

export interface CrowdDeps extends Omit<PopulationDeps, 'left' | 'counts'> {
  npcs: NpcManager;
  vehicles: VehicleManager;
  /** Entrances of buildings. */
  doors: readonly Door[];
  /** What people do of their own accord, where they can do it, and whether a piece of furniture is gone. */
  pastimes: PastimeTable;
  places: readonly Place[];
  gone: (prop: number) => boolean;
  /** What there is to see and hear, and the daylight to see it by (0..1). */
  stimuli: StimulusBoard;
  light: () => number;
  /** What people do about it, and for how long. */
  reactions: ReactionTable;
  physics: PhysicsWorld;
  bus: EventBus<GameEvents>;
  /** Pedestrian signal for a crosswalk (null when it has none). */
  walkSignal: (crosswalk: Crosswalk) => WalkState | null;
  player: () => CrowdPlayer | null;
}

/** What somebody decided (the last few are kept for the overlay). */
export interface DecisionNote {
  time: number;
  slot: number;
  about: string;
  distance: number;
  reaction: Reaction;
  score: number;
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
/** So often people think about what is on their mind (s). */
const THINK_EVERY = 0.2;
/** Decisions kept for the overlay. */
const NOTES = 5;
/** Somebody attacked, or scared by name, runs for this long (s). */
const FLIGHT = [10, 15] as const;
/** Whoever is busy running for their life does not stop to phone the police. */
const CALLS_FROM: ReadonlySet<PedState> = new Set<PedState>(['walk', 'route', 'dwell', 'busy', 'react']);
/** A jump out of a car's way goes about this far (m). */
const JUMP = 2.2;
/** Whoever has run this far and is out of sight is safe (m). */
const SAFE = 25;
/** What carries at least this far makes people start (m). */
const STARTLING = 60;
const PATHS_PER_TICK = 3;
/** Vehicles faster than this (m/s) are jumped away from. */
const DODGE_SPEED = 6;
/** Walking accelerations (m/s²): setting off, slowing for someone ahead, braking to a stop. */
const ACCEL = 1.6;
const DECEL = 3.2;
const BRAKE = 1.5;
/** Running away from danger. */
const FLEE_ACCEL = 5;
/** Within this of a link's end people look ahead for a stop (end of the route, a kerb to wait at). */
const BRAKE_LOOKAHEAD = 2.5;
/** Slower than this (m/s), someone facing more than ~60° away from the way to go turns first. */
const TURN_SPEED = 0.5;
const TURN_FIRST = 0.5;
/** Lagging more than this (m) behind the point they follow, the path waits for them (until REJOIN_DONE). */
const REJOIN_GAP = 0.6;
const REJOIN_DONE = 0.25;
/** A companion walks this far behind its leader along the path (m) and lets go beyond PAIR_BREAK. */
const PAIR_GAP = 0.3;
/** Two people side by side need this much room; with less one walks this far behind the other (m). */
const SHOULDERS = 0.55;
const IN_FILE = 0.9;
const PAIR_BREAK = 8;

const POINT = emptyLinkPoint();

/**
 * Sidewalk crowds: a density-driven number of pedestrians around the camera with routines per
 * archetype (commuters, shoppers, joggers, dock workers, night crowds) walking A* routes between
 * places, keeping right and stepping around each other (spatial hash), walking in pairs, crossing
 * on WALK signals or when the road is clear, jumping out of the way of speeding cars. What they notice
 * (`Senses`) and what they are like (`Mind`) decides what they do when something happens. Who is on the
 * street is the business of `CrowdPopulation`, how a body follows its path that of `Steering`.
 */
export class Crowd {
  readonly peds: readonly Pedestrian[];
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
  /** What people decided to do so far (probe). */
  readonly choices: Partial<Record<Reaction, number>> = {};
  enabled = true;
  readonly senses: Senses;
  /** The last decisions, newest first. */
  readonly notes: DecisionNote[] = [];
  private readonly population: CrowdPopulation;
  private readonly steering: Steering;
  private readonly responses: Responses;
  private readonly pastimes: Pastimes;
  private readonly flight: Flight;
  private readonly minds: MindDeps;
  /** Who is thinking right now. */
  private thinking: Pedestrian | null = null;
  private readonly people: NpcCharacter[] = [];
  private readonly vehicles: VehicleInstance[] = [];
  private readonly nodes: number[] = [];
  private readonly hit = createRayHit();
  private pathBudget = 0;
  private now = 0;
  private readonly local = { x: 0, y: 0, z: 0 };

  constructor(
    private readonly deps: CrowdDeps,
    readonly options: CrowdOptions,
  ) {
    const { nav, nearby, physics, npcs, vehicles } = deps;
    this.population = new CrowdPopulation(
      {
        ...deps,
        counts: this.stats,
        left: (p) => {
          this.senses.forget(p);
          this.pastimes.drop(p);
        },
      },
      options,
    );
    this.peds = this.population.peds;
    this.steering = new Steering({
      nav,
      walkingLine: deps.walkingLine,
      nearby,
      physics,
      vehicles,
      transforms: npcs.transformStore,
      pedestrianOf: (npc) => this.pedestrianOf(npc),
    });
    this.flight = new Flight(nav, nearby, physics, deps.doors);
    this.responses = new Responses({
      peds: this.peds,
      nav,
      nearby,
      physics,
      steering: this.steering,
      flight: this.flight,
      table: deps.reactions,
    });
    this.pastimes = new Pastimes({
      table: deps.pastimes,
      places: new PastimePlaces(deps.places, deps.gone),
      steering: this.steering,
      physics,
      npcs,
    });
    this.minds = {
      table: deps.reactions,
      judge: (situation, focus) => {
        if (this.thinking) this.responses.judge(this.thinking, situation, focus, this.now);
      },
    };
    this.senses = new Senses({
      board: deps.stimuli,
      people: this.peds,
      clear: (ax, ay, az, bx, by, bz) => this.free(ax, ay, az, bx, by, bz),
      light: deps.light,
      notice: (who, what, again) => this.notice(who as Pedestrian, what, again),
    });
    deps.bus.on('person:struck', (e) => this.struck(e));
    deps.bus.on('crime:calling', ({ witness, delay, x, z }) => {
      const p = this.peds.find((o) => o.npc.entity === witness);
      if (p) Object.assign(p.reporting, { x, z, until: this.now + delay });
    });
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

  /** Somebody has become aware of something: they start, look that way, and think about it. */
  private notice(p: Pedestrian, { def, x, z }: Impression, again: boolean): void {
    if (!p.awake) return;
    p.thinkIn = Math.min(p.thinkIn, 0);
    if (again) return;
    if (p.state !== 'flee') p.npc.lookAt(x, z, 1);
    if (def.loudness >= STARTLING) p.npc.animator.flinch(0.35 + 0.5 * p.mind.character.traits.nervous);
  }

  /** What to do about the things on their mind. */
  private consider(p: Pedestrian): void {
    p.thinkIn = THINK_EVERY;
    const { mind } = p;
    if (mind.reaction === 'flee' && p.state !== 'flee') mind.finish();
    this.thinking = p;
    const decision = mind.think(p.pos.x, p.pos.z, this.now, this.minds);
    this.thinking = null;
    if (!decision) return;
    const { reaction, focus, score } = decision;
    const seconds = mind.until - this.now;
    this.note(p, focus, reaction, score);
    if (FEARFUL.has(reaction)) {
      p.threat.x = focus.x;
      p.threat.z = focus.z;
      this.stats.panics++;
      this.deps.bus.emit('ped:panicked', { count: 1, x: focus.x, z: focus.z });
      if (reaction === 'flee') {
        this.startFleeing(p, seconds);
        return;
      }
      this.hide(p, reaction, seconds);
      return;
    }
    const passing = reaction === 'ignore' || reaction === 'look';
    if (passing || p.crossing >= 0) {
      if (reaction !== 'ignore') {
        const until = this.now + Math.min(4, seconds);
        p.npc.lookAt(focus.x, focus.z, until - this.now);
        // With busy hands they only turn their head.
        if (this.now >= p.show.until) p.showing(this.deps.reactions.look.gestures[0], until);
      }
      // Nobody stops on a crosswalk: they think again on the other side.
      if (passing) mind.finish();
      else mind.interrupt();
      if (p.state === 'react' || p.state === 'cower') this.goOn(p);
      return;
    }
    p.show.until = -Infinity;
    p.state = 'react';
  }

  /** Freezing on the spot, or out of sight: round the corner, behind a car, into a door. */
  private hide(p: Pedestrian, reaction: Reaction, seconds: number): void {
    const at = reaction === 'hide' ? p.shelter : null;
    if (at && at.node >= 0) this.startFleeing(p, seconds, at.node);
    else if (at && at.kind !== 'here') {
      p.show.until = -Infinity;
      p.state = 'react';
    } else this.cower(p, seconds, this.deps.reactions[reaction].gestures[0]);
  }

  private cower(p: Pedestrian, seconds: number, gesture: string): void {
    p.showing(gesture, this.now + seconds);
    p.state = 'cower';
    p.timer = seconds;
    p.hides = false;
  }

  /** Back to what they were doing. */
  private goOn(p: Pedestrian): void {
    p.state = p.index < p.path.length - 1 ? 'walk' : 'route';
    // They may have stood at a kerb.
    if (p.along === 0) p.entered = false;
  }

  private note(p: Pedestrian, focus: Impression, reaction: Reaction, score: number): void {
    if (reaction !== 'ignore') this.choices[reaction] = (this.choices[reaction] ?? 0) + 1;
    const note = this.notes.length >= NOTES ? (this.notes.pop() as DecisionNote) : ({} as DecisionNote);
    note.time = this.now;
    note.slot = p.slot;
    note.about = focus.kind;
    note.distance = Math.hypot(focus.x - p.pos.x, focus.z - p.pos.z);
    note.reaction = reaction;
    note.score = score;
    this.notes.unshift(note);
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
    this.population.clear();
  }

  /** Everyone within `radius` of (x, z) runs away from there, whatever they know (dev, tests). Returns how many. */
  panic(x: number, z: number, radius: number): number {
    let n = 0;
    for (const p of this.peds)
      if ((p.pos.x - x) ** 2 + (p.pos.z - z) ** 2 <= radius * radius && this.scare(p.npc, x, z)) n++;
    this.stats.panics += n;
    return n;
  }

  /** One pedestrian was attacked from (x, z): it runs away (if it is one of the crowd and still up). */
  scare(npc: NpcCharacter, x: number, z: number): boolean {
    const p = this.pedestrianOf(npc);
    if (!p?.awake || p.state === 'down') return false;
    p.threat.x = x;
    p.threat.z = z;
    const seconds = p.rng.range(FLIGHT[0], FLIGHT[1]);
    p.mind.mustRun(this.now + seconds);
    this.startFleeing(p, seconds);
    return true;
  }

  /** Somebody who is at ease begins with something (console). Returns whether they do. */
  ask(p: Pedestrian, kind: PastimeKind): boolean {
    const free = p.state === 'walk' || p.state === 'dwell';
    return free && p.crossing < 0 && this.pastimes.begin(p, this.now, kind) !== null;
  }

  /** Where somebody could hide from (x, z). */
  shelterFor(p: Pedestrian, x: number, z: number): Shelter | null {
    return this.flight.shelterFrom(p, x, z, this.now);
  }

  /** No wall between a place and somebody. */
  sees(from: { x: number; y: number; z: number }, { pos }: Pedestrian): boolean {
    return this.free(from.x, from.y, from.z, pos.x, pos.y + 1.4, pos.z);
  }

  /** The pedestrian record of an NPC (if it belongs to the crowd). */
  pedestrianOf(npc: NpcCharacter): Pedestrian | undefined {
    return this.population.pedestrianOf(npc);
  }

  /** Stops managing an NPC (it keeps existing, e.g. to fight back). Returns false if not a pedestrian. */
  release(npc: NpcCharacter): boolean {
    if (!this.pedestrianOf(npc)) return false;
    npc.handTo('nobody');
    npc.driven = false;
    return true;
  }

  /** Takes over an NPC that is standing around (a driver who fled their car) as a pedestrian. */
  adopt(npc: NpcCharacter, archetype: ArchetypeId): boolean {
    return this.population.adopt(npc, archetype);
  }

  private fixedUpdate(ctx: FixedContext): void {
    const dt = ctx.dt;
    this.steering.tick++;
    this.now = ctx.time;
    if (!this.enabled) {
      if (this.peds.length > 0) this.clear();
      return;
    }
    this.pathBudget = PATHS_PER_TICK;
    this.population.watch(dt);
    this.deps.nearby.refresh(this.deps.physics.stepCount);
    if (this.steering.tick % CAR_LOOK_TICKS === 0) this.steering.noticeCars(this.peds);
    const player = this.deps.player();
    for (let i = this.peds.length - 1; i >= 0; i--) this.updatePed(this.peds[i], dt, player);
    this.dodgeVehicles();
    this.population.update(dt);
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
    p.thinkIn -= dt;
    npc.gesture = this.now < p.show.until ? p.show.gesture : soreLeg(p);
    if (p.thinkIn <= 0 && p.state !== 'evade') this.consider(p);
    if (this.now < p.reporting.until && CALLS_FROM.has(p.state) && p.crossing < 0) {
      this.report(p, dt);
      return;
    }
    if (p.state !== 'busy' && p.task) this.pastimes.drop(p);
    if (p.perch && p.state !== 'busy' && this.pastimes.rise(p, dt)) return;
    switch (p.state) {
      case 'route':
        p.curSpeed = 0;
        if (p.fresh) {
          // Their companion comes a moment later.
          const early = this.population.awaits(p);
          if (early || this.pastimes.already(p, this.now)) {
            this.steering.place(p, 0, dt);
            return;
          }
        }
        if (this.pathBudget > 0) this.route(p);
        this.steering.place(p, 0, dt);
        return;
      case 'dwell':
        p.curSpeed = 0;
        if (p.timer <= 0) p.state = 'route';
        this.steering.place(p, 0, dt);
        return;
      case 'busy':
        if (!this.pastimes.step(p, this.now, dt)) this.goOn(p);
        return;
      case 'cower':
        // A startled stop on the spot, or out of sight, turned toward the danger. After it they run, or go on.
        if (p.timer <= 0) this.comeRound(p);
        else this.steering.coast(p, dt, p.threat.x - p.pos.x, p.threat.z - p.pos.z);
        return;
      case 'react':
        if (this.responses.perform(p, this.now, dt)) return;
        if (p.mind.afraid) this.comeRound(p);
        else {
          p.mind.finish();
          this.goOn(p);
        }
        this.steering.brake(p, dt, 0, 0);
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
        this.backOnFeet(p);
        return;
    }
  }

  /** A witness of a crime stands there with the phone, for everybody to see (and to stop). */
  private report(p: Pedestrian, dt: number): void {
    const { x, z } = p.reporting;
    if (p.state === 'react' || p.state === 'busy') {
      p.mind.finish();
      this.goOn(p);
    }
    if (p.perch && this.pastimes.rise(p, dt)) return;
    p.npc.gesture = this.deps.reactions.call.gestures[0];
    p.npc.lookAt(x, z, 0.5);
    this.steering.coast(p, dt, x - p.pos.x, z - p.pos.z);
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
        if (c >= 0 && nav.distance(start, c) > 100 && nav.connected(start, c)) goal = c;
        continue;
      }
      const kind = p.archetype.destinations[p.rng.int(0, p.archetype.destinations.length)];
      const list = nav.poisByKind.get(kind) ?? [];
      if (list.length === 0) continue;
      // Sample a few places and take one at a walkable distance.
      for (let k = 0; k < 8; k++) {
        const poi = nav.pois[list[p.rng.int(0, list.length)]];
        const d = nav.distance(start, poi.node);
        if (d > 40 && d < 420 && nav.connected(start, poi.node)) {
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

  /** The fright is over: away from there if it is still dangerous, else on with what they were doing. */
  private comeRound(p: Pedestrian): void {
    const { danger } = p.mind.situation;
    p.mind.finish();
    p.show.until = -Infinity;
    if (danger > 0.3) this.startFleeing(p, p.rng.range(FLIGHT[0], FLIGHT[1]));
    else this.goOn(p);
  }

  /** Off along the sidewalks, away from their threat (or to a corner to hide behind). */
  private startFleeing(p: Pedestrian, seconds: number, corner = -1): void {
    p.state = 'flee';
    p.timer = seconds;
    p.hides = corner >= 0;
    p.showing(this.deps.reactions.flee.gestures[0], this.now + seconds);
    if (this.flight.run(p, corner)) return;
    // Nowhere to go along the sidewalks: dodge straight away from the threat.
    const dx = p.pos.x - p.threat.x;
    const dz = p.pos.z - p.threat.z;
    const len = Math.hypot(dx, dz) || 1;
    p.evadeDir.x = dx / len;
    p.evadeDir.z = dz / len;
    p.path.length = 0;
    p.hides = false;
    p.state = 'evade';
    p.fleesOn = true;
    p.timer = 1.2;
  }

  /** Replaces the route with one from `start` to `goal`. */
  private newRoute(p: Pedestrian, start: number, goal: number, maxExpand: number): boolean {
    const { nav } = this.deps;
    return takeRoute(nav, p, (out) => nav.findPath(start, goal, out, maxExpand) && out.length >= 2);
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
    want = p.npc.injury.slowed(want);
    if (p.leader && !fleeing) {
      want = this.pace(p, want);
      if (p.leader && p.curSpeed > 0) this.pastimes.talk(p.leader, p, this.now, true);
    }
    want *= this.steering.avoidance(p, player, POINT.dx, POINT.dz);
    if (!fleeing) want = Math.min(want, this.stopSpeed(p, b, len));
    if (p.railGap > REJOIN_GAP) p.rejoining = true;
    else if (p.railGap < REJOIN_DONE) p.rejoining = false;
    // The way the body is about to go: toward the point it follows.
    this.steering.aim(p, p.curSpeed);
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
      this.steering.brake(p, dt, hx, hz);
      return;
    }
    const accel = want > p.curSpeed ? (fleeing ? FLEE_ACCEL : ACCEL) : DECEL;
    p.curSpeed = approach(p.curSpeed, want, accel * dt);
    if (p.rejoining) {
      // Well off the path (a new route from a node, after a dodge, getting up): the path waits.
      this.steering.place(p, p.curSpeed, dt);
      return;
    }
    p.along += p.curSpeed * dt;
    while (p.along >= len) {
      p.along -= len;
      p.index++;
      p.crossing = -1;
      if (p.index >= p.path.length - 1) {
        p.along = 0;
        this.steering.place(p, p.curSpeed, dt);
        this.arrive(p);
        return;
      }
      if (!this.enterLink(p, fleeing, dt)) return;
      a = p.path[p.index];
      b = p.path[p.index + 1];
      len = nav.linkLength(a, b);
      if (!fleeing && this.pastimes.onTheWay(p, len, this.now)) {
        this.pastimes.step(p, this.now, dt);
        return;
      }
    }
    this.steering.place(p, p.curSpeed, dt);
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
      this.steering.place(p, 0, dt, nav.x[b] - nav.x[a], nav.z[b] - nav.z[a]);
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
    // Where there is no room for two, one goes first.
    const gap = Math.abs(p.line - l.line) < SHOULDERS ? IN_FILE : PAIR_GAP;
    return clamp(l.curSpeed + (ahead - gap) * 1.2, 0, Math.max(want, l.speed) * 1.3);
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
      const away = Math.hypot(p.pos.x - p.threat.x, p.pos.z - p.threat.z);
      // Out of sight they stop and get their breath back, before they go on.
      if (p.hides || (away > SAFE && this.flight.safe(p)))
        if (p.hides) this.cower(p, Math.max(p.timer, 4), this.deps.reactions.hide.gestures[0]);
        else this.cower(p, p.rng.range(3, 6), this.deps.reactions.flee.gestures[1]);
      else this.startFleeing(p, p.timer);
      return;
    }
    p.state = 'dwell';
    p.timer = p.rng.range(p.archetype.dwell[0], p.archetype.dwell[1]);
    // They have come to do something there.
    this.pastimes.begin(p, this.now);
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
    this.steering.place(p, 0, dt, nav.x[b] - nav.x[a], nav.z[b] - nav.z[a]);
    if (p.timer > 0) return;
    p.timer = 0.25;
    const cw = nav.crossing(a, b);
    if (cw < 0 || this.mayCross(nav.crosswalks[cw], a, b)) {
      p.state = 'walk';
      if (cw >= 0) this.beginCrossing(p, cw, false);
    }
  }

  /** A quick sideways jump (out of a car's way, or away from a threat when trapped). */
  private evade(p: Pedestrian, dt: number): void {
    p.curSpeed = approach(p.curSpeed, 4.5, 14 * dt);
    const x = p.pos.x + p.evadeDir.x * p.curSpeed * dt;
    const z = p.pos.z + p.evadeDir.z * p.curSpeed * dt;
    this.steering.moveBody(p, x, z, dt, p.evadeDir.x, p.evadeDir.z, EVADE_ACCEL);
    if (p.timer > 0) return;
    p.path.length = 0;
    p.state = 'route';
    if (!p.fleesOn) return;
    p.fleesOn = false;
    this.startFleeing(p, p.rng.range(FLIGHT[0], FLIGHT[1]));
    // Nowhere to run to: they stay.
    if ((p.state as PedState) === 'evade') p.state = 'route';
  }

  private updateDown(p: Pedestrian): void {
    const npc = p.npc;
    if (p.state !== 'down') this.goDown(p, false);
    if (npc.state !== 'dying') npc.gesture = null;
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
    }
  }

  /** Knocked over. `flees`: once back on their feet they run from whatever did it. */
  private goDown(p: Pedestrian, flees: boolean): void {
    p.state = 'down';
    p.fleesOn = flees;
    p.perch = null;
    p.show.until = -Infinity;
    this.pastimes.drop(p);
    p.mind.interrupt();
  }

  /** They have got up, and are on their way again. */
  private backOnFeet(p: Pedestrian): void {
    const root = p.npc.downRoot;
    p.path.length = 0;
    p.navY = root.y;
    p.groundOffset = 0;
    p.groundTarget = 0;
    p.pos.x = root.x;
    p.pos.y = root.y;
    p.pos.z = root.z;
    p.yaw = root.yaw;
    if (p.fleesOn) this.startFleeing(p, p.rng.range(FLIGHT[0], FLIGHT[1]));
    else this.goOn(p);
    p.fleesOn = p.state === 'evade';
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
        const p = this.pedestrianOf(npc);
        if (!p || npc.knockedDown || !p.npc.driven || p.state === 'evade') continue;
        const rx = p.pos.x - t.x;
        const rz = p.pos.z - t.z;
        const along = rx * fx + rz * fz;
        const across = rx * lx + rz * lz;
        const sees = -(rx * Math.sin(p.yaw) + rz * Math.cos(p.yaw)) > -0.3 * Math.hypot(rx, rz);
        if (along <= front || !sees) continue;
        if ((along - front) / speed < 1.1 && Math.abs(across) < half + 0.9) {
          this.jumpAside(p, lx, lz, across, half, 0.65);
          this.stats.dodges++;
        }
      }
    }
  }

  /** Off to the side of a vehicle they are on; (lx, lz) points to its left. */
  private jumpAside(
    p: Pedestrian,
    lx: number,
    lz: number,
    across: number,
    half: number,
    seconds: number,
  ): void {
    let away = across >= 0 ? 1 : -1;
    // A wall on that side: over to the other one, if there is more room.
    const clear = half + 0.5;
    const room = this.steering.freeTo(p, lx * away, lz * away, JUMP);
    if (room < Math.min(JUMP, clear - Math.abs(across))) {
      const other = this.steering.freeTo(p, -lx * away, -lz * away, JUMP);
      if (other >= Math.min(JUMP, clear + Math.abs(across))) away = -away;
    }
    p.evadeDir.x = lx * away;
    p.evadeDir.z = lz * away;
    p.perch = null;
    p.show.until = -Infinity;
    p.state = 'evade';
    p.fleesOn = false;
    p.mind.interrupt();
    p.timer = seconds;
    p.path.length = 0;
  }

  /** A vehicle has hit somebody: is it one of the crowd? */
  private struck({ person, vehicle, result, killed }: GameEvents['person:struck']): void {
    const p = this.peds.find((c) => c.npc.entity === person);
    if (!p) return;
    const from = this.deps.vehicles.byId(vehicle)?.sim.body.translation(this.local);
    if (from) {
      p.threat.x = from.x;
      p.threat.z = from.z;
    }
    if (result === 'thrown') {
      this.goDown(p, true);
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
    this.jumpAside(p, lx, lz, (p.pos.x - t.x) * lx + (p.pos.z - t.z) * lz, v.def.width / 2, 0.5);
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
