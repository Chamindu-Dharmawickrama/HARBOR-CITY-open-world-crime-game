/** A point on a planned path (ground plane). */
export interface Waypoint {
  x: number;
  z: number;
}

/** Physics probes the planner needs (injected; the planner itself is pure). */
export interface PlannerProbes {
  /** True if a standing body at cell centre (x, z) (around height y) would overlap something. */
  blocked(x: number, y: number, z: number): boolean;
  /** True if a body can walk straight from a to b (sweep). */
  walkable(ax: number, y: number, az: number, bx: number, bz: number): boolean;
}

interface Cell {
  blocked: boolean;
  time: number;
}

const DIRS: readonly (readonly [number, number, number])[] = [
  [1, 0, 1],
  [-1, 0, 1],
  [0, 1, 1],
  [0, -1, 1],
  [1, 1, Math.SQRT2],
  [1, -1, Math.SQRT2],
  [-1, 1, Math.SQRT2],
  [-1, -1, Math.SQRT2],
];

/** Binary min-heap of grid keys ordered by their f score (parallel arrays, reused). */
class KeyHeap {
  private readonly keys: number[] = [];
  private readonly scores: number[] = [];

  get size(): number {
    return this.keys.length;
  }

  clear(): void {
    this.keys.length = 0;
    this.scores.length = 0;
  }

  push(key: number, score: number): void {
    const keys = this.keys;
    const scores = this.scores;
    let i = keys.length;
    keys.push(key);
    scores.push(score);
    while (i > 0) {
      const parent = (i - 1) >> 1;
      if (scores[parent] <= score) break;
      keys[i] = keys[parent];
      scores[i] = scores[parent];
      i = parent;
    }
    keys[i] = key;
    scores[i] = score;
  }

  pop(): number {
    const keys = this.keys;
    const scores = this.scores;
    const top = keys[0];
    const lastKey = keys.pop() as number;
    const lastScore = scores.pop() as number;
    const n = keys.length;
    if (n > 0) {
      let i = 0;
      for (;;) {
        const l = i * 2 + 1;
        if (l >= n) break;
        const r = l + 1;
        const c = r < n && scores[r] < scores[l] ? r : l;
        if (scores[c] >= lastScore) break;
        keys[i] = keys[c];
        scores[i] = scores[c];
        i = c;
      }
      keys[i] = lastKey;
      scores[i] = lastScore;
    }
    return top;
  }
}

/**
 * Local path planning without a navmesh: A* over a uniform grid whose cells are probed against
 * the physics world only when the search reaches them (and cached for a while, so parked cars
 * that drive off free up again), then string-pulled with sweeps into a few straight legs. The work
 * per tick is budgeted across all plans: a plan that runs out fails and is retried later (with the
 * cells it probed already cached).
 */
export class LocalPlanner {
  private readonly cells = new Map<number, Cell>();
  private time = 0;
  /** Probes made (stats). */
  probes = 0;
  /** New physics probes allowed per tick across all plans. */
  maxProbesPerTick = 200;
  /** A* expansions plus straight-line checks allowed per tick across all plans. */
  maxWorkPerTick = 1500;
  private tickProbes = 0;
  private tickWork = 0;
  /** The last failed plan ran out of this tick's budget (try again later) rather than finding no way. */
  busy = false;
  // A* scratch (reused).
  private readonly open = new KeyHeap();
  private readonly g = new Map<number, number>();
  private readonly parent = new Map<number, number>();
  private readonly closed = new Set<number>();
  private readonly path: number[] = [];

  constructor(
    private readonly probe: PlannerProbes,
    readonly cellSize = 1,
    /** Seconds a probed cell stays cached. */
    private readonly ttl = 8,
  ) {}

  /** Advances the cache clock and refills the per-tick budgets. */
  tick(dt: number): void {
    this.time += dt;
    this.tickProbes = 0;
    this.tickWork = 0;
    if (this.cells.size > 20000) this.cells.clear();
  }

  private get exhausted(): boolean {
    return this.tickProbes > this.maxProbesPerTick || this.tickWork > this.maxWorkPerTick;
  }

  /**
   * Plans from (fx, fz) to (tx, tz) at height y. Writes the waypoints (not including the start,
   * ending exactly at the goal) and returns true, or false when no way was found within
   * `maxNodes` expansions (or this tick's budget ran out).
   */
  plan(fx: number, y: number, fz: number, tx: number, tz: number, out: Waypoint[], maxNodes = 900): boolean {
    out.length = 0;
    this.busy = this.exhausted;
    if (this.busy) return false;
    this.tickWork++;
    if (this.probe.walkable(fx, y, fz, tx, tz)) {
      out.push({ x: tx, z: tz });
      return true;
    }
    const s = this.cellSize;
    const sx = Math.round(fx / s);
    const sz = Math.round(fz / s);
    const gx = Math.round(tx / s);
    const gz = Math.round(tz / s);
    const start = key(sx, sz);
    const open = this.open;
    const g = this.g;
    const parent = this.parent;
    const closed = this.closed;
    open.clear();
    g.clear();
    parent.clear();
    closed.clear();
    g.set(start, 0);
    open.push(start, octile(sx, sz, gx, gz));
    let reached = -1;
    let expansions = 0;
    while (open.size > 0 && expansions < maxNodes && !this.exhausted) {
      const current = open.pop();
      if (closed.has(current)) continue;
      closed.add(current);
      expansions++;
      this.tickWork++;
      const cx = keyX(current);
      const cz = keyZ(current);
      // Close enough to the goal (its own cell may sit inside the obstacle's margin).
      if (Math.abs(cx - gx) <= 1 && Math.abs(cz - gz) <= 1) {
        reached = current;
        break;
      }
      const gc = g.get(current) ?? 0;
      for (const [dx, dz, cost] of DIRS) {
        const nx = cx + dx;
        const nz = cz + dz;
        const n = key(nx, nz);
        if (closed.has(n) || this.isBlocked(nx, nz, y)) continue;
        // No cutting corners past obstacles.
        if (dx !== 0 && dz !== 0 && (this.isBlocked(cx + dx, cz, y) || this.isBlocked(cx, cz + dz, y)))
          continue;
        const ng = gc + cost;
        if (ng >= (g.get(n) ?? Infinity)) continue;
        g.set(n, ng);
        parent.set(n, current);
        open.push(n, ng + octile(nx, nz, gx, gz));
      }
    }
    if (reached < 0) {
      this.busy = this.exhausted;
      return false;
    }
    // Cells back to the start.
    const path = this.path;
    path.length = 0;
    for (let c: number | undefined = reached; c !== undefined && c !== start; c = parent.get(c)) path.push(c);
    path.reverse();
    // String pulling, greedy forward: from each anchor keep going while the straight line still
    // walks; the cell before the first failure becomes the next waypoint (linear in path length).
    let ax = fx;
    let az = fz;
    let i = 0;
    while (i < path.length) {
      let j = i;
      while (j + 1 < path.length) {
        this.tickWork++;
        if (!this.probe.walkable(ax, y, az, keyX(path[j + 1]) * s, keyZ(path[j + 1]) * s)) break;
        j++;
      }
      const wx = keyX(path[j]) * s;
      const wz = keyZ(path[j]) * s;
      out.push({ x: wx, z: wz });
      ax = wx;
      az = wz;
      i = j + 1;
      if (out.length > 24) break;
    }
    // Finish at the goal itself.
    const last = out[out.length - 1];
    if (last && this.probe.walkable(last.x, y, last.z, tx, tz)) out.push({ x: tx, z: tz });
    else if (!last) out.push({ x: tx, z: tz });
    else {
      last.x = tx;
      last.z = tz;
    }
    return true;
  }

  private isBlocked(ix: number, iz: number, y: number): boolean {
    const k = key(ix, iz);
    const cell = this.cells.get(k);
    if (cell && this.time - cell.time < this.ttl) return cell.blocked;
    this.probes++;
    this.tickProbes++;
    const blocked = this.probe.blocked(ix * this.cellSize, y, iz * this.cellSize);
    if (cell) {
      cell.blocked = blocked;
      cell.time = this.time;
    } else this.cells.set(k, { blocked, time: this.time });
    return blocked;
  }
}

/** Grid keys pack signed cell coordinates into one number. */
function key(ix: number, iz: number): number {
  return (ix + 65536) * 131072 + (iz + 65536);
}
function keyX(k: number): number {
  return Math.floor(k / 131072) - 65536;
}
function keyZ(k: number): number {
  return (k % 131072) - 65536;
}

function octile(ax: number, az: number, bx: number, bz: number): number {
  const dx = Math.abs(ax - bx);
  const dz = Math.abs(az - bz);
  return Math.max(dx, dz) + (Math.SQRT2 - 1) * Math.min(dx, dz);
}
