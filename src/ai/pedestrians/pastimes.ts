import { smoothstep, wrapAngle } from '../../core/math';
import { Group, interactionGroups } from '../../physics/collision-groups';
import { createRayHit, type PhysicsWorld } from '../../physics/physics-world';
import type { TalkClip } from '../../characters/anim/animator';
import type { NpcManager } from '../../characters/npc/npc-manager';
import type { PastimePlaces, Place, PlaceKind } from './pastime-places';
import type { ArchetypeId, PastimeKind, Pedestrian, Task } from './pedestrian';
import type { Steering } from './steering';

/** Something people do of their own accord (content data, `content/pastimes.ts`). */
export interface PastimeDef {
  /** Clips; each time it is one of them. */
  readonly gestures: readonly string[];
  readonly seconds: readonly [number, number];
  /** It takes a place of this kind. */
  readonly at?: PlaceKind;
  /** It goes on while they walk. */
  readonly walking?: boolean;
  /** Only two who came together do it. */
  readonly pair?: boolean;
  /** How much which people like to do it. */
  readonly likes: Partial<Record<ArchetypeId, number>>;
}

export type PastimeTable = Readonly<Record<PastimeKind, PastimeDef>>;

const SOLID = interactionGroups(0xffff, Group.WORLD | Group.PROP | Group.VEHICLE);
const ACT = {
  /** They go this far for it (m). */
  reach: 9,
  asked: 25,
  there: 0.12,
  corner: 0.5,
  /** Giving up on the way: this much longer than it takes to walk there (s). */
  patience: 4,
  /** Turned to within this angle (rad), or after so long (s), they sit down. */
  turned: 0.3,
  turning: 1.6,
  settling: 0.9,
  /** Leaving a seat (m/s). */
  rise: 1.1,
  /** It ends this gently (m/s²). */
  riseSlows: 2.5,
  haste: 2,
  /** Two people talk at this distance, within so many metres of each other they are together (m). */
  talkAt: 1.05,
  together: 4,
  /** Aside from where people walk (m). */
  aside: 0.95,
} as const;
/** Talking: how long one of them speaks, and the pauses of people who walk (s). */
const TURN = [1.7, 4] as const;
const PAUSE = [1, 7] as const;
/** On the way they stop for something, or do something meanwhile, after this many metres on average. */
const STOPS_EVERY = 110;
/** So many of those who have just come are in the middle of something already. */
const BUSY_ALREADY = 0.45;

export interface PastimesDeps {
  readonly table: PastimeTable;
  readonly places: PastimePlaces;
  readonly steering: Steering;
  readonly physics: PhysicsWorld;
  readonly npcs: NpcManager;
}

/** What people do of their own accord: sitting on a bench, looking at a shop window, phoning, talking to each other. */
export class Pastimes {
  private readonly kinds: PastimeKind[];
  private readonly options: PastimeKind[] = [];
  private readonly weights: number[] = [];
  private readonly offers = new Map<PastimeKind, Place>();
  private readonly hit = createRayHit();

  constructor(private readonly deps: PastimesDeps) {
    this.kinds = Object.keys(deps.table) as PastimeKind[];
  }

  /**
   * Somebody could do something now: they begin with it if there is anything they like. What goes on while they walk
   * shows at once (`Pedestrian.show`); for the rest they become busy. `only`: that or nothing, from farther away as
   * well. Returns what it is.
   */
  begin(p: Pedestrian, now: number, only?: PastimeKind): PastimeKind | null {
    if (p.leader) return null;
    const mate = this.companionOf(p);
    const { options, weights } = this;
    options.length = weights.length = 0;
    this.offers.clear();
    for (const kind of this.kinds) {
      const { at, pair, likes } = this.deps.table[kind];
      const like = likes[p.archetype.id] ?? 0;
      // Two do things together, or beside each other.
      if (only ? kind !== only : like <= 0) continue;
      if (pair ? !mate : mate && !at) continue;
      if (at) {
        const place = this.placeFor(p, at, mate !== null, only ? ACT.asked : ACT.reach);
        if (!place) continue;
        this.offers.set(kind, place);
      }
      options.push(kind);
      weights.push(only ? 1 : like);
    }
    if (options.length === 0) return null;
    const kind = p.rng.pickWeighted(options, weights);
    const { gestures, seconds, walking } = this.deps.table[kind];
    const length = p.rng.range(seconds[0], seconds[1]);
    if (walking) {
      p.showing(p.rng.pick(gestures), now + length, kind);
      return kind;
    }
    const place = this.offers.get(kind) ?? null;
    this.assign(p, kind, place, mate, length, now);
    if (mate) this.assign(mate, kind, place?.mate ?? null, p, length, now);
    return kind;
  }

  /** Now and then something on the way takes their fancy. Returns whether they stop for it. */
  onTheWay(p: Pedestrian, metres: number, now: number): boolean {
    if (p.crossing >= 0 || p.leader || now < p.show.until || !p.rng.chance(metres / STOPS_EVERY))
      return false;
    this.begin(p, now);
    return p.state === 'busy';
  }

  /**
   * Whoever has just come may be sitting on a bench there already, or talking to the one they came with. Returns
   * whether they are.
   */
  already(p: Pedestrian, now: number): boolean {
    p.fresh = false;
    if (!p.rng.chance(BUSY_ALREADY)) return false;
    const mate = this.companionOf(p);
    if (mate) {
      const seconds = p.rng.range(...this.deps.table.chat.seconds);
      for (const [one, other] of [
        [p, mate],
        [mate, p],
      ] as const) {
        this.assign(one, 'chat', null, other, seconds, now);
        one.task?.way.splice(0);
      }
      return true;
    }
    this.begin(p, now);
    if (!p.task) return false;
    // Not where the player would see them turn up: then they walk there.
    if (p.npc.view.fading || !this.seen(p, p.task.place)) this.settle(p, p.task, now);
    return true;
  }

  private seen({ pos }: Pedestrian, place: Place | null): boolean {
    const { onlooker } = this.deps.npcs;
    return place !== null && (onlooker?.sees(place.x, pos.y, place.z, 1.8, 0.3) ?? false);
  }

  private settle(p: Pedestrian, task: Task, now: number): void {
    const { place } = task;
    if (place) this.deps.steering.putDown(p, place.x, place.z, Math.atan2(place.nx, place.nz));
    p.perch = place && hasSeat(place) ? place : null;
    task.phase = 'doing';
    task.until = now + task.seconds;
  }

  /** One step of it. Returns false once it is over. */
  step(p: Pedestrian, now: number, dt: number): boolean {
    const { task } = p;
    if (!task) return false;
    const { steering } = this.deps;
    const { place, partner, way } = task;
    if (partner && partner.task?.partner !== p && task.phase !== 'leaving') {
      // The other one has left.
      task.phase = 'leaving';
    }
    const fx = place ? place.nx : partner ? partner.pos.x - p.pos.x : Math.sin(p.yaw);
    const fz = place ? place.nz : partner ? partner.pos.z - p.pos.z : Math.cos(p.yaw);
    switch (task.phase) {
      case 'going': {
        const [to] = way;
        if (now > task.until) return false;
        if (to) steering.approach(p, to.x, to.z, p.speed, dt);
        else this.stand(p, dt, fx, fz);
        if (to && Math.hypot(to.x - p.pos.x, to.z - p.pos.z) < (way.length > 1 ? ACT.corner : ACT.there))
          way.shift();
        if (way.length > 0) return true;
        task.phase = 'turning';
        task.until = now + ACT.turning;
        return true;
      }
      case 'turning': {
        this.stand(p, dt, fx, fz);
        const off = Math.abs(wrapAngle(Math.atan2(fx, fz) - p.yaw));
        if (off > ACT.turned && now < task.until) return true;
        const seat = place !== null && hasSeat(place);
        if (seat) p.perch = place;
        task.phase = seat ? 'settling' : 'doing';
        task.until = now + (seat ? ACT.settling : task.seconds);
        return true;
      }
      case 'settling': {
        // Down on the seat, or back against the wall.
        const left = Math.max(0, task.until - now) / ACT.settling;
        const u = smoothstep(0, 1, 1 - left);
        p.npc.gesture = task.gesture;
        if (place) {
          const x = place.frontX + (place.x - place.frontX) * u;
          const z = place.frontZ + (place.z - place.frontZ) * u;
          steering.moveBody(p, x, z, dt, fx, fz);
          p.curSpeed = Math.hypot(p.vx, p.vz);
        }
        if (left > 0) return true;
        task.phase = 'doing';
        task.until = now + task.seconds;
        return true;
      }
      case 'doing':
        this.stand(p, dt, fx, fz);
        if (partner) {
          this.talk(p, partner, now, false);
          if (place) p.npc.gesture = task.gesture;
        } else p.npc.gesture = task.gesture;
        if (now >= task.until) task.phase = 'leaving';
        return true;
      case 'leaving':
        if (p.perch && this.rise(p, dt)) return true;
        this.stand(p, dt, fx, fz);
        return false;
    }
  }

  private stand(p: Pedestrian, dt: number, faceX: number, faceZ: number): void {
    this.deps.steering.stand(p, dt, faceX, faceZ);
    p.curSpeed = Math.hypot(p.vx, p.vz);
  }

  /** Up from the seat, or away from the wall, whatever comes next. Returns false once they are on their feet. */
  rise(p: Pedestrian, dt: number): boolean {
    const { perch } = p;
    if (!perch) return false;
    const dx = perch.frontX - p.pos.x;
    const dz = perch.frontZ - p.pos.z;
    const d = Math.hypot(dx, dz);
    if (d < 0.06) {
      p.perch = null;
      return false;
    }
    // With time they come to a stand in front of it before they walk on.
    const pace = p.state === 'busy' ? Math.min(ACT.rise, Math.sqrt(2 * ACT.riseSlows * d)) : ACT.haste;
    const k = Math.min(1, (pace * dt) / d);
    this.deps.steering.moveBody(p, p.pos.x + dx * k, p.pos.z + dz * k, dt, perch.nx, perch.nz);
    p.curSpeed = Math.hypot(p.vx, p.vz);
    return true;
  }

  /** Not busy with it any more. */
  drop(p: Pedestrian): void {
    const place = p.task?.place;
    if (place?.by === p) place.by = null;
    p.task = null;
  }

  /** Two who came together talk, one at a time; `walking`: with pauses. */
  talk(p: Pedestrian, other: Pedestrian, now: number, walking: boolean): void {
    // The one who leads the way keeps the clock for both.
    if (p.leader === other) return;
    const { talk } = p;
    if (now < talk.until) return;
    if (walking && !talk.pause && p.rng.chance(0.55)) {
      talk.pause = true;
      talk.until = now + p.rng.range(PAUSE[0], PAUSE[1]);
      return;
    }
    talk.pause = false;
    talk.mine = p.rng.chance(talk.mine ? 0.3 : 0.75);
    const seconds = p.rng.range(TURN[0], TURN[1]);
    talk.until = now + seconds;
    const speaker = talk.mine ? p : other;
    const listener = talk.mine ? other : p;
    const { gestures } = this.deps.table.chat;
    speaker.npc.animator.playAction(p.rng.pick(gestures) as TalkClip, seconds);
    listener.npc.lookAt(speaker.pos.x, speaker.pos.z, seconds);
    if (p.rng.chance(0.7)) speaker.npc.lookAt(listener.pos.x, listener.pos.z, seconds * 0.8);
  }

  private assign(
    p: Pedestrian,
    kind: PastimeKind,
    place: Place | null,
    partner: Pedestrian | null,
    seconds: number,
    now: number,
  ): void {
    this.drop(p);
    const way: { x: number; z: number }[] = [];
    if (place) {
      place.by = p;
      const behind = (p.pos.x - place.frontX) * place.nx + (p.pos.z - place.frontZ) * place.nz < -0.2;
      if (behind && place.round.length > 0) way.push(nearestOf(place.round, p.pos.x, p.pos.z));
      way.push({ x: place.frontX, z: place.frontZ });
    } else if (partner) way.push(this.talkingPlace(p, partner));
    let x = p.pos.x;
    let z = p.pos.z;
    let length = 0;
    for (const to of way) {
      length += Math.hypot(to.x - x, to.z - z);
      ({ x, z } = to);
    }
    const until = now + ACT.patience + (1.5 * length) / Math.max(0.8, p.speed);
    p.task = {
      kind,
      gesture: p.rng.pick(this.deps.table[kind].gestures),
      place,
      partner,
      seconds,
      way,
      phase: 'going',
      until,
    };
    p.state = 'busy';
    p.curSpeed = Math.min(p.curSpeed, p.speed);
  }

  /** Two who stop to talk step aside, toward the houses; the second one stands before the first. */
  private talkingPlace(p: Pedestrian, partner: Pedestrian): { x: number; z: number } {
    const first = partner.task?.partner === p ? partner.task.way[0] : undefined;
    const { x, y, z } = p.pos;
    if (first) {
      const dx = x - first.x;
      const dz = z - first.z;
      const d = Math.hypot(dx, dz) || 1;
      return { x: first.x + (dx / d) * ACT.talkAt, z: first.z + (dz / d) * ACT.talkAt };
    }
    const sx = Math.cos(p.yaw);
    const sz = -Math.sin(p.yaw);
    for (const side of [1, -1]) {
      const ux = sx * side;
      const uz = sz * side;
      const wall = this.deps.physics.castRay(x, y + 1, z, ux, 0, uz, 7, this.hit, WALLS);
      if (wall && this.deps.steering.freeTo(p, ux, uz, ACT.aside) >= ACT.aside)
        return { x: x + ux * ACT.aside, z: z + uz * ACT.aside };
    }
    return { x, z };
  }

  /** Whoever walks with them, if they are together. */
  private companionOf(p: Pedestrian): Pedestrian | null {
    const o = p.companion;
    if (!o || o.leader !== p || o.npc.knockedDown || !o.npc.driven || o.crossing >= 0) return null;
    if (o.state !== 'walk' && o.state !== 'dwell' && o.state !== 'route') return null;
    return Math.hypot(o.pos.x - p.pos.x, o.pos.z - p.pos.z) < ACT.together ? o : null;
  }

  private placeFor(p: Pedestrian, kind: PlaceKind, two: boolean, reach: number): Place | null {
    const { physics } = this.deps;
    const { x, y, z } = p.pos;
    return this.deps.places.nearest(kind, x, z, reach, two, (place) => {
      const at = [{ x: place.frontX, z: place.frontZ }];
      const behind = (x - place.frontX) * place.nx + (z - place.frontZ) * place.nz < -0.2;
      if (behind && place.round.length > 0) at.unshift(nearestOf(place.round, x, z));
      let fromX = x;
      let fromZ = z;
      for (const to of at) {
        const dx = to.x - fromX;
        const dz = to.z - fromZ;
        const d = Math.hypot(dx, dz);
        if (physics.overlapsSphere(to.x, y + 0.85, to.z, 0.25, SOLID)) return false;
        if (d > 0.3 && physics.castRay(fromX, y + 0.7, fromZ, dx / d, 0, dz / d, d, this.hit, SOLID))
          return false;
        fromX = to.x;
        fromZ = to.z;
      }
      return true;
    });
  }
}

/** Standing on one leg, a hand on the one that hurts. */
export function soreLeg({ curSpeed, npc: { injury } }: Pedestrian): string | null {
  if (injury.limp === 0 || curSpeed > 0) return null;
  return injury.limp > 0 ? 'holdLegL' : 'holdLegR';
}

const WALLS = interactionGroups(0xffff, Group.WORLD);

const hasSeat = (place: Place): boolean => place.x !== place.frontX || place.z !== place.frontZ;

function nearestOf(
  places: readonly { x: number; z: number }[],
  x: number,
  z: number,
): { x: number; z: number } {
  let best = places[0];
  for (const at of places)
    if ((at.x - x) ** 2 + (at.z - z) ** 2 < (best.x - x) ** 2 + (best.z - z) ** 2) best = at;
  return best;
}
