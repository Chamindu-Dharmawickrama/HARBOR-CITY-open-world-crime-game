import type { SidewalkNav } from './sidewalk-nav';

const ESCAPE = {
  /** People look this far along the sidewalks (m). */
  reach: 90,
  /** Running past whoever they flee from counts as this many metres more. */
  past: 60,
  /** So does crossing a road. */
  crossing: 8,
  /** What a metre on the way costs against a metre of distance gained. */
  effort: 0.35,
  /** Two people beside each other do not run to the same spot (m). */
  whim: 6,
} as const;

/**
 * Ways to run from a danger: everything within reach along the sidewalks, where a way that leads past the danger is
 * long. The first steps count as much as the goal: nobody runs through their attacker to get away from them.
 */
export class Escape {
  /** Nodes reached by the last search, nearest first. */
  readonly reached: number[] = [];
  private readonly cost: Float64Array;
  private readonly from: Int32Array;
  private readonly stamp: Uint32Array;
  private readonly open: number[] = [];
  private search = 0;
  private dangerX = 0;
  private dangerZ = 0;
  /** How far the danger is now (m). */
  private now = 1;

  constructor(private readonly nav: SidewalkNav) {
    this.cost = new Float64Array(nav.count);
    this.from = new Int32Array(nav.count);
    this.stamp = new Uint32Array(nav.count);
  }

  /** Looks for ways away from (x, z) for somebody at (px, pz) who can get to the nodes `seeds`. */
  look(px: number, pz: number, seeds: readonly number[], x: number, z: number): void {
    const { nav, open, reached } = this;
    this.search++;
    this.dangerX = x;
    this.dangerZ = z;
    this.now = Math.max(0.3, Math.hypot(px - x, pz - z));
    reached.length = 0;
    open.length = 0;
    for (const node of seeds) this.reach(node, -1, this.leg(px, pz, nav.x[node], nav.z[node]));
    while (open.length > 0) {
      let k = 0;
      for (let i = 1; i < open.length; i++) if (this.cost[open[i]] < this.cost[open[k]]) k = i;
      const node = open[k];
      open[k] = open[open.length - 1];
      open.pop();
      reached.push(node);
      const { x: nx, z: nz } = nav;
      for (const m of nav.links[node]) {
        const crossing = nav.crossing(node, m) >= 0 ? ESCAPE.crossing : 0;
        const cost = this.cost[node] + this.leg(nx[node], nz[node], nx[m], nz[m]) + crossing;
        if (cost <= ESCAPE.reach) this.reach(m, node, cost);
      }
    }
  }

  costOf(node: number): number {
    return this.cost[node];
  }

  /** The best place to run to (−1: there is none better than here). `whim` gives a chance number 0..1. */
  best(whim: () => number): number {
    let best = -1;
    let most = 0;
    for (const node of this.reached) {
      const gain = Math.hypot(this.nav.x[node] - this.dangerX, this.nav.z[node] - this.dangerZ) - this.now;
      const score = gain - ESCAPE.effort * this.cost[node] + ESCAPE.whim * whim();
      if (gain <= 0 || score <= most) continue;
      most = score;
      best = node;
    }
    return best;
  }

  /** The way to a node that was reached, first node first (into `out`). */
  wayTo(node: number, out: number[]): void {
    out.length = 0;
    for (let n = node; n >= 0; n = this.from[n]) out.push(n);
    out.reverse();
  }

  private reach(node: number, from: number, cost: number): void {
    const known = this.stamp[node] === this.search;
    if (known && cost >= this.cost[node]) return;
    if (!known || !this.open.includes(node)) this.open.push(node);
    this.stamp[node] = this.search;
    this.cost[node] = cost;
    this.from[node] = from;
  }

  /** Length of a straight piece of the way, more if it leads closer to the danger than they are now. */
  private leg(ax: number, az: number, bx: number, bz: number): number {
    const dx = bx - ax;
    const dz = bz - az;
    const length = Math.hypot(dx, dz);
    if (length < 1e-6) return 0;
    const rx = this.dangerX - ax;
    const rz = this.dangerZ - az;
    const u = Math.max(0, Math.min(1, (rx * dx + rz * dz) / (length * length)));
    const nearest = Math.hypot(rx - dx * u, rz - dz * u);
    return length + ESCAPE.past * Math.max(0, 1 - nearest / this.now);
  }
}
