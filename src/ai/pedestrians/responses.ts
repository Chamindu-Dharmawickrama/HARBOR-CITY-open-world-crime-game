import { clamp01 } from '../../core/math';
import type { NpcCharacter } from '../../characters/npc/npc-character';
import { Group, interactionGroups } from '../../physics/collision-groups';
import { createRayHit, type PhysicsWorld } from '../../physics/physics-world';
import type { Nearby } from '../nearby';
import type { Flight } from './flight';
import type { Impression } from '../senses/memory';
import type { StimulusKind } from '../senses/stimulus';
import type { ReactionTable, Situation } from './mind/reactions';
import type { Pedestrian } from './pedestrian';
import type { SidewalkNav } from './sidewalk-nav';
import type { Steering } from './steering';

const SOLID = interactionGroups(0xffff, Group.WORLD | Group.PROP);

const RESPOND = {
  /** Whoever is hurt is helped from this far away (m), and somebody to blame is told so. */
  helpFrom: 25,
  /** From here on it is somebody else's turn more and more (m). */
  helpNear: 10,
  blameFrom: 12,
  /** So near they go (m). */
  helpAt: 0.9,
  confrontAt: 1.9,
  there: 0.25,
  /** On the phone for this share of a call, then they wave. */
  phone: 0.7,
  /** Telling somebody off they change the gesture this often (s). */
  turn: 2.6,
  /** Paces (m/s): hurrying over, going up to somebody, backing off. */
  hurry: 2.6,
  approach: 1.5,
  run: 5,
  back: 1.1,
  /** From this danger on they look for cover. */
  afraid: 0.3,
  /** Things this dangerous are not watched from inside their reach. */
  danger: 0.2,
} as const;

/** How much somebody deserves to be told off for it. */
const BLAME: Partial<Record<StimulusKind, number>> = { struck: 0.75, fight: 0.75, crash: 0.35, bump: 0.2 };

export interface ResponsesDeps {
  peds: readonly Pedestrian[];
  nav: SidewalkNav;
  nearby: Nearby;
  physics: PhysicsWorld;
  steering: Steering;
  flight: Flight;
  table: ReactionTable;
}

/** Carries out what somebody has decided to do about a thing they noticed, and tells them what is possible. */
export class Responses {
  private readonly people: NpcCharacter[] = [];
  private readonly hit = createRayHit();

  constructor(private readonly deps: ResponsesDeps) {}

  /** What can be done about `focus` by `p`: somebody to help or to blame, cover, others who are at it already. */
  judge(p: Pedestrian, s: Situation, focus: Impression, now: number): void {
    const d = Math.hypot(focus.x - p.pos.x, focus.z - p.pos.z);
    const { kind } = focus;
    const heard = kind === 'cry';
    const hurt = heard || (focus.seen && (kind === 'body' || kind === 'struck' || kind === 'crash'));
    if (hurt && d < RESPOND.helpFrom) {
      const lying = this.lyingAt(focus);
      // Nobody leaves the one they came with lying there.
      const own = lying && p.companion?.npc.entity === focus.victim;
      const near = 1 - 0.4 * clamp01((d - RESPOND.helpNear) / (RESPOND.helpFrom - RESPOND.helpNear));
      const need = own ? 2.5 : lying ? near : kind === 'crash' && focus.strength >= 1 ? 0.35 * near : 0;
      if (need > 0 && this.freeWay(p, focus.x, focus.z)) s.need = need;
    }
    if (focus.seen && d < RESPOND.blameFrom && this.freeWay(p, focus.x, focus.z)) s.blame = BLAME[kind] ?? 0;
    if (s.danger > RESPOND.afraid)
      s.shelter = this.deps.flight.shelterFrom(p, focus.x, focus.z, now)?.quality ?? 0;
    for (const o of this.deps.peds) {
      if (o === p || o.mind.focus?.id !== focus.id) continue;
      const { reaction } = o.mind;
      if (reaction === 'watch') s.watchers++;
      else if (reaction === 'film') s.filming++;
      else if (reaction === 'call') s.callers++;
      else if (reaction === 'help') s.helpers++;
      else if (reaction === 'confront') s.confronting++;
    }
  }

  /** One step of it. Returns false once it is over. */
  perform(p: Pedestrian, now: number, dt: number): boolean {
    const { reaction, focus } = p.mind;
    if (!focus || now >= p.mind.until) return false;
    const { steering, table } = this.deps;
    const { gestures } = table[reaction ?? 'ignore'];
    const dx = focus.x - p.pos.x;
    const dz = focus.z - p.pos.z;
    const d = Math.hypot(dx, dz);
    p.npc.lookAt(focus.x, focus.z, 0.5);
    switch (reaction) {
      case 'stepBack':
        p.npc.gesture = gestures[0];
        this.retreat(p, focus, dt);
        return true;
      case 'help':
        if (focus.victim >= 0 && !this.lyingAt(focus)) p.mind.until = Math.min(p.mind.until, now + 1.5);
        if (d > RESPOND.helpAt) steering.approach(p, focus.x, focus.z, RESPOND.hurry, dt);
        else {
          steering.stand(p, dt, dx, dz);
          const lying = this.lyingAt(focus);
          lying?.tend(dt);
          p.npc.gesture = gestures[focus.victim < 0 ? 2 : lying && lying.state !== 'getUp' ? 0 : 1];
        }
        return true;
      case 'confront':
        if (d > RESPOND.confrontAt) steering.approach(p, focus.x, focus.z, RESPOND.approach, dt);
        else {
          steering.stand(p, dt, dx, dz);
          p.npc.gesture = gestures[Math.floor((p.mind.until - now) / RESPOND.turn) % 2];
        }
        return true;
      case 'watch':
      case 'film':
      case 'call':
        // From too near something dangerous they back off first.
        if (focus.def.threat > RESPOND.danger && d < focus.def.reach * focus.strength)
          this.retreat(p, focus, dt);
        else {
          steering.coast(p, dt, dx, dz);
          const waves =
            reaction === 'call' && p.mind.until - now < (1 - RESPOND.phone) * table.call.seconds[0];
          p.npc.gesture = gestures[reaction === 'call' ? Number(waves) : p.slot % gestures.length];
        }
        return true;
      case 'hide': {
        // Behind a car or into a door, and down.
        const to = p.shelter;
        if (!to) return false;
        const way = Math.hypot(to.x - p.pos.x, to.z - p.pos.z);
        if (way > RESPOND.there) steering.approach(p, to.x, to.z, RESPOND.run, dt);
        else {
          steering.stand(p, dt, dx, dz);
          p.npc.gesture = gestures[0];
        }
        return true;
      }
      case 'ignore':
      case 'look':
      case 'freeze':
      case 'flee':
      case null:
        return false;
    }
  }

  /** Backs off along the sidewalk, facing the thing. */
  private retreat(p: Pedestrian, from: Impression, dt: number): void {
    const dx = p.pos.x - from.x;
    const dz = p.pos.z - from.z;
    this.stepOnLink(p, dx, dz);
    this.deps.steering.slide(p, dx, dz, RESPOND.back, dt);
  }

  /** Somebody without a path, or at a kerb, gets the piece of sidewalk that leads away along (dx, dz). */
  private stepOnLink(p: Pedestrian, dx: number, dz: number): void {
    const { nav } = this.deps;
    const a = p.path[p.index];
    const b = p.path[p.index + 1];
    if (b !== undefined && nav.crossing(a, b) < 0) return;
    const from = a ?? nav.nearest(p.pos.x, p.pos.z, 30);
    if (from < 0) return;
    let best = -1;
    let most = -Infinity;
    for (const to of nav.links[from] ?? []) {
      if (nav.crossing(from, to) >= 0) continue;
      const lx = nav.x[to] - nav.x[from];
      const lz = nav.z[to] - nav.z[from];
      const along = (lx * dx + lz * dz) / Math.max(0.1, Math.hypot(lx, lz));
      if (along <= most) continue;
      most = along;
      best = to;
    }
    if (best < 0) return;
    const lx = nav.x[best] - nav.x[from];
    const lz = nav.z[best] - nav.z[from];
    const length = Math.max(0.1, Math.hypot(lx, lz));
    p.path = [from, best];
    p.index = 0;
    p.along = Math.max(
      0,
      Math.min(length, ((p.pos.x - nav.x[from]) * lx + (p.pos.z - nav.z[from]) * lz) / length),
    );
    p.entered = true;
    p.routeId++;
  }

  /** The person a stimulus is about still lies there. */
  private lyingAt(focus: Impression): NpcCharacter | null {
    if (focus.victim < 0) return null;
    for (const npc of this.deps.nearby.peopleWithin(focus.x, focus.z, 6, this.people))
      if (npc.entity === focus.victim) return npc.knockedDown ? npc : null;
    return null;
  }

  /** Nothing solid at the height of the hips on the straight way there. */
  private freeWay(p: Pedestrian, x: number, z: number): boolean {
    const dx = x - p.pos.x;
    const dz = z - p.pos.z;
    const d = Math.hypot(dx, dz);
    if (d < 1) return true;
    return !this.deps.physics.castRay(
      p.pos.x,
      p.pos.y + 0.8,
      p.pos.z,
      dx / d,
      0,
      dz / d,
      d - 0.8,
      this.hit,
      SOLID,
    );
  }
}
