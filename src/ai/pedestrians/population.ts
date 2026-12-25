import type { NpcCharacter } from '../../characters/npc/npc-character';
import type { NpcManager, RemovalReason } from '../../characters/npc/npc-manager';
import type { CharacterAppearance } from '../../characters/rig/appearance';
import { Arrival, ARRIVAL_PACE } from '../../core/arrival';
import { damp } from '../../core/math';
import { Rng } from '../../core/rng';
import type { DistrictId } from '../../world/gen/types';
import type { Nearby } from '../nearby';
import type { TrafficView } from '../traffic/traffic-manager';
import { Pedestrian, type Archetype, type ArchetypeId } from './pedestrian';
import type { SidewalkNav } from './sidewalk-nav';
import type { WalkingLine } from './walking-line';

/** Seconds between two new people out of view. One at a time: a body takes milliseconds to build. */
const SPAWN_EVERY = 0.125;
/** Places looked at for one new person; while the camera travels, the first ones have to be ahead of it. */
const ATTEMPTS = 24;
const ATTEMPTS_AHEAD = 20;
/** From this pace of the camera on it travels (m/s). */
const TRAVELS = 4;
/** Somebody comes in plain view only after so many searches in a row found no hidden place. */
const PATIENCE = 4;
/** Where the player sees it, people come only from this share of the spawn radius on, and fade in. */
const FAR_ENOUGH = 0.9;
/** Up to this share of the most people allowed, those who stay only because they are in sight do not count. */
const LINGERING = 0.25;
/** The size of a person who stands (m): height, and half of the width. */
const BODY = { height: 1.8, reach: 0.3 } as const;

export interface CrowdOptions {
  maxPeds: number;
  spawnMin: number;
  spawnMax: number;
  despawn: number;
}

export interface PopulationDeps {
  nav: SidewalkNav;
  /** Where the furniture on the sidewalks lets people walk. */
  walkingLine: WalkingLine;
  npcs: NpcManager;
  nearby: Nearby;
  seed: number;
  archetypes: Readonly<Record<ArchetypeId, Archetype>>;
  /** Picks an archetype for a district at a time of day. */
  pickArchetype: (district: DistrictId | null, rng: Rng) => ArchetypeId;
  appearance: (rng: Rng, archetype: ArchetypeId) => CharacterAppearance;
  /** Counted here: how many have come and gone. */
  counts: { spawned: number; despawned: number };
  view: () => TrafficView;
  target: () => number;
  /** Somebody of the crowd has left it (removed, or taken over by someone else). */
  left: (p: Pedestrian) => void;
}

/** Who is on the street: people come and go around the camera, as many as district and hour ask for. */
export class CrowdPopulation {
  readonly peds: Pedestrian[] = [];
  private readonly byNpc = new Map<NpcCharacter, Pedestrian>();
  private readonly capacity: number;
  private readonly rng: Rng;
  private readonly people: NpcCharacter[] = [];
  private readonly place = { x: 0, z: 0 };
  private readonly nodes: number[] = [];
  private readonly arrival = new Arrival(6);
  /** Where the camera was, and how it moves (m/s, smoothed). */
  private readonly travel = { x: 0, z: 0, vx: 0, vz: 0 };
  private spawnTimer = 0;
  /** Searches in a row that found no hidden place. */
  private searches = 0;
  /** Somebody who came with a companion, who follows in the next step. */
  private awaited: { leader: Pedestrian; node: number } | null = null;
  private serial = 0;

  constructor(
    private readonly deps: PopulationDeps,
    readonly options: CrowdOptions,
  ) {
    this.rng = new Rng(`${deps.seed}:crowd`);
    this.capacity = Math.max(8, options.maxPeds * 2 + 16);
  }

  /** Somebody who came with `p` is about to appear. */
  awaits(p: Pedestrian): boolean {
    return this.awaited?.leader === p;
  }

  pedestrianOf(npc: NpcCharacter): Pedestrian | undefined {
    return this.byNpc.get(npc);
  }

  /** The camera may have jumped: then the street fills at once. */
  watch(dt: number): void {
    const view = this.deps.view();
    const { travel } = this;
    const jumped = this.arrival.update(view.x, view.z, dt);
    if (jumped) this.spawnTimer = 0;
    travel.vx = jumped ? 0 : damp(travel.vx, (view.x - travel.x) / dt, 1.5, dt);
    travel.vz = jumped ? 0 : damp(travel.vz, (view.z - travel.z) / dt, 1.5, dt);
    travel.x = view.x;
    travel.z = view.z;
  }

  /** People come and go. */
  update(dt: number): void {
    this.spawnTimer -= dt;
    if (this.awaited) {
      const { leader, node } = this.awaited;
      this.awaited = null;
      if (this.byNpc.get(leader.npc) === leader) this.spawnAt(node, leader, leader.npc.view.fading);
    } else if (this.spawnTimer <= 0) {
      const view = this.deps.view();
      this.spawnTimer = this.arrival.active ? ARRIVAL_PACE : SPAWN_EVERY;
      this.despawnFar(view);
      this.spawnNear(view);
      this.animationLod(view);
    }
  }

  clear(): void {
    for (const p of [...this.peds]) this.despawn(p, 'cleared');
  }

  private spawnNear(view: TrafficView): void {
    const o = this.options;
    const target = Math.min(o.maxPeds, this.deps.target());
    if (this.present(view) >= target || this.peds.length + 2 > this.capacity) return;
    const nav = this.deps.nav;
    const initial = this.arrival.active;
    nav.nodesNear(view.x, view.z, o.spawnMax, this.nodes);
    if (this.nodes.length === 0) return;
    // Best where nobody sees it: behind a corner or behind the player. Else far away, where it is least noticed.
    let far = -1;
    const { vx, vz } = this.travel;
    const pace = Math.hypot(vx, vz);
    for (let attempt = 0; attempt < ATTEMPTS; attempt++) {
      if (attempt === ATTEMPTS_AHEAD && far >= 0) break;
      const node = this.nodes[this.rng.int(0, this.nodes.length)];
      const dx = nav.x[node] - view.x;
      const dz = nav.z[node] - view.z;
      const d = Math.hypot(dx, dz);
      if (d < (initial ? 6 : o.spawnMin)) continue;
      // Whoever comes where the camera has just left is of no use to the street ahead.
      if (attempt < ATTEMPTS_AHEAD && pace > TRAVELS && dx * vx + dz * vz < 0.3 * d * pace) continue;
      // Not on top of someone.
      if (this.deps.nearby.peopleWithin(nav.x[node], nav.z[node], 2, this.people).length > 0) continue;
      if (!initial && this.seen(view, nav.x[node], nav.y[node], nav.z[node])) {
        if (d >= o.spawnMax * FAR_ENOUGH) far = node;
        continue;
      }
      this.searches = 0;
      this.arrive(node, target, false);
      return;
    }
    if (far < 0 || ++this.searches < PATIENCE) return;
    this.searches = 0;
    this.arrive(far, target, true);
  }

  /** Somebody comes, perhaps with a companion. */
  private arrive(node: number, target: number, fades: boolean): void {
    const leader = this.spawnAt(node, null, fades);
    if (
      leader &&
      leader.archetype.group > 0 &&
      this.rng.chance(leader.archetype.group) &&
      this.peds.length < target
    )
      this.awaited = { leader, node };
  }

  /** The player would see somebody at this place. */
  private seen(view: TrafficView, x: number, y: number, z: number): boolean {
    const dx = x - view.x;
    const dz = z - view.z;
    const d = Math.hypot(dx, dz);
    if (d < 1 || (dx * view.fx + dz * view.fz) / d <= view.cosHalfFov) return false;
    return this.deps.npcs.onlooker?.sees(x, y, z, BODY.height, BODY.reach) ?? true;
  }

  /** How many people there are; those far away who only stay because they are in sight hardly count. */
  private present(view: TrafficView): number {
    const { despawn, maxPeds } = this.options;
    let lingering = 0;
    for (const { pos } of this.peds)
      if ((pos.x - view.x) ** 2 + (pos.z - view.z) ** 2 > despawn * despawn) lingering++;
    return this.peds.length - Math.min(lingering, Math.floor(maxPeds * LINGERING));
  }

  private spawnAt(node: number, leader: Pedestrian | null, fades: boolean): Pedestrian | null {
    const nav = this.deps.nav;
    const rng = new Rng(`${this.deps.seed}:ped:${this.deps.counts.spawned}`);
    const id = leader?.archetype.id ?? this.deps.pickArchetype(nav.district[node], rng);
    const archetype = this.deps.archetypes[id];
    const { place } = this;
    this.deps.walkingLine.standAt(node, place);
    if (leader) {
      this.beside(leader, place);
      // Behind the corner there is only room for one: they come alone.
      const open = !fades && !this.arrival.active;
      if (open && this.seen(this.deps.view(), place.x, nav.y[node], place.z)) return null;
    }
    const npc = this.deps.npcs.spawn(this.deps.appearance(rng, id), place.x, nav.y[node], place.z);
    npc.driven = true;
    npc.state = 'walk';
    npc.handTo('crowd', () => this.letGo(npc));
    const p = new Pedestrian(npc, archetype, rng, this.serial++);
    p.fresh = !leader;
    p.pos.x = place.x;
    p.pos.y = nav.y[node];
    p.pos.z = place.z;
    p.navY = nav.y[node];
    p.yaw = rng.range(-Math.PI, Math.PI);
    // A companion sets off with its leader (route() copies the leader's route once it walks).
    if (leader) {
      p.leader = p.companion = leader;
      leader.companion = p;
    }
    this.peds.push(p);
    this.byNpc.set(npc, p);
    this.deps.counts.spawned++;
    if (fades) this.deps.npcs.fadeIn(npc);
    npc.moveTo(p.pos.x, p.pos.y, p.pos.z, p.yaw, 0, 1 / 60, this.deps.npcs.transformStore);
    return p;
  }

  /** A free place next to somebody, for the one they came with. */
  private beside({ pos }: Pedestrian, place: { x: number; z: number }): void {
    for (let i = 0; i < 4; i++) {
      place.x = pos.x + [1, -1, 0, 0][i];
      place.z = pos.z + [0, 0, 1, -1][i];
      if (!this.deps.walkingLine.closeTo(place.x, pos.y, place.z)) return;
    }
  }

  private despawnFar(view: TrafficView): void {
    const o = this.options;
    const target = Math.min(o.maxPeds, this.deps.target());
    for (let i = this.peds.length - 1; i >= 0; i--) {
      const p = this.peds[i];
      const dx = p.pos.x - view.x;
      const dz = p.pos.z - view.z;
      const d = Math.hypot(dx, dz);
      const { npc } = p;
      const why: RemovalReason | null =
        d > o.despawn
          ? 'far'
          : npc.state === 'dead' && d > 30
            ? 'dead'
            : d > o.spawnMin && this.peds.length > target + 2 && !npc.knockedDown
              ? 'surplus'
              : null;
      // Nobody vanishes before the eyes of the player.
      if (why && !this.seen(view, p.pos.x, p.pos.y, p.pos.z)) this.despawn(p, why);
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

  private despawn(p: Pedestrian, why: RemovalReason): void {
    this.deps.npcs.remove(p.npc, why);
    this.deps.counts.despawned++;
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
    this.deps.left(p);
    for (const o of this.peds) {
      if (o.leader === p) o.leader = null;
      if (o.companion === p) o.companion = null;
    }
  }

  /** Takes over an NPC that is standing around (a driver who fled their car) as a pedestrian. */
  adopt(npc: NpcCharacter, archetype: ArchetypeId): boolean {
    if (this.byNpc.has(npc) || this.peds.length >= this.capacity) return false;
    const pos = npc.motor.position;
    const node = this.deps.nav.nearest(pos.x, pos.z, 30);
    if (node < 0) return false;
    const slot = this.serial++;
    const p = new Pedestrian(
      npc,
      this.deps.archetypes[archetype],
      new Rng(`${this.deps.seed}:adopt:${slot}`),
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
    this.byNpc.set(npc, p);
    return true;
  }
}
