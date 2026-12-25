import { clamp } from '../../core/math';
import type { PhysicsWorld } from '../../physics/physics-world';
import type { Nearby } from '../nearby';
import { Escape } from './escape';
import type { Pedestrian } from './pedestrian';
import { takeRoute } from './route';
import { Shelters, type Door, type Shelter } from './shelter';
import { emptyLinkPoint, type SidewalkNav } from './sidewalk-nav';

/** Somebody this far from the line of a sidewalk stands on it (m). */
const ON_SIDEWALK = 2.4;
/** Others run to one of the sidewalk nodes around them. */
const NEAREST = 30;
/** A shelter is looked for again after this long (s). */
const SHELTER_KEEPS = 2;

const POINT = emptyLinkPoint();

/** Where people run: ways out, and places to hide. */
export class Flight {
  private readonly escape: Escape;
  private readonly shelters: Shelters;
  private readonly seeds: number[] = [];
  private readonly link = { a: -1, b: -1, along: 0 };

  constructor(
    private readonly nav: SidewalkNav,
    nearby: Nearby,
    physics: PhysicsWorld,
    doors: readonly Door[],
  ) {
    this.escape = new Escape(nav);
    this.shelters = new Shelters(nav, nearby, physics, doors);
  }

  /** Where `p` could hide from (x, z). */
  shelterFrom(p: Pedestrian, x: number, z: number, now: number): Shelter | null {
    if (now - p.shelterSince < SHELTER_KEEPS) return p.shelter;
    p.shelterSince = now;
    this.lookAround(p, x, z);
    return (p.shelter = this.shelters.find(p.pos, x, z, this.escape));
  }

  /** No line of sight from their threat to them. */
  safe(p: Pedestrian): boolean {
    return this.shelters.hidden(p.threat.x, p.threat.z, p.pos.x, p.pos.z, p.pos.y);
  }

  /** A route away from their threat, or to `goal`. False when there is none. */
  run(p: Pedestrian, goal = -1): boolean {
    this.stepOn(p);
    this.lookAround(p, p.threat.x, p.threat.z);
    const to = goal >= 0 ? goal : this.escape.best(() => p.rng.next());
    if (to < 0 || !this.escape.reached.includes(to)) return false;
    return takeRoute(this.nav, p, (out) => {
      this.escape.wayTo(to, out);
      return true;
    });
  }

  /** Whoever stands on a sidewalk without a route is on the link there. */
  private stepOn(p: Pedestrian): void {
    if (p.path.length >= 2 && p.index < p.path.length - 1) return;
    const { nav, link } = this;
    if (!nav.linkAt(p.pos.x, p.pos.z, ON_SIDEWALK, link)) return;
    p.path = [link.a, link.b];
    p.index = 0;
    p.along = link.along;
    p.entered = true;
    p.crossing = -1;
    nav.linkPoint(link.a, link.b, link.along, POINT);
    p.offX = POINT.dx;
    p.offZ = POINT.dz;
    p.offSet = true;
    p.side = clamp((p.pos.z - POINT.z) * POINT.dx - (p.pos.x - POINT.x) * POINT.dz, -0.9, 0.9);
    p.sideTarget = p.side;
    p.line = p.side;
  }

  private lookAround(p: Pedestrian, x: number, z: number): void {
    const { nav, seeds, link } = this;
    seeds.length = 0;
    if (p.path.length >= 2 && p.index < p.path.length - 1) seeds.push(p.path[p.index], p.path[p.index + 1]);
    else if (nav.linkAt(p.pos.x, p.pos.z, ON_SIDEWALK, link)) seeds.push(link.a, link.b);
    else nav.nodesNear(p.pos.x, p.pos.z, NEAREST, seeds);
    this.escape.look(p.pos.x, p.pos.z, seeds, x, z);
  }
}
