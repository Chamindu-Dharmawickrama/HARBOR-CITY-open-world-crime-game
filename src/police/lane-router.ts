import { createLanePoint, type LaneNetwork, type LaneProjection } from '../ai/traffic/lane-network';

/** Where a point is on the lane network. */
export interface LaneLocation {
  lane: number;
  s: number;
  /** Distance from the point to the lane (m). */
  dist: number;
}

export function emptyLocation(): LaneLocation {
  return { lane: -1, s: 0, dist: Infinity };
}

/** Fastest plausible speed on any lane (heuristic bound, m/s). */
const MAX_SPEED = 32;

/** Routes for a person at the wheel (`plan`): they change lanes, turn round and stop on either side. */
export const PLAN = {
  /** Lanes this much farther away than the nearest belong to the same road (m). */
  road: 16,
  /** Turning round counts as this many seconds: worth it only to save a real detour. */
  turnRound: 9,
  /** The goal lanes' ends lie within this distance of the destination, or cost no more to reach (m). */
  goalSlack: 60,
} as const;

/**
 * Shortest-time routes over the directed lane graph (A* on lanes, cost = length / speed limit),
 * for vehicles that go somewhere on purpose (police). Allocation-free after construction.
 */
export class LaneRouter {
  private readonly endX: Float32Array;
  private readonly endZ: Float32Array;
  private readonly g: Float64Array;
  private readonly from: Int32Array;
  private readonly stamp: Uint32Array;
  private readonly closed: Uint32Array;
  private readonly heap: Int32Array;
  private readonly heapF: Float64Array;
  private heapSize = 0;
  private search = 0;
  private readonly near: number[] = [];
  /** `plan`: where the trip may end on a lane (valid while its stamp is this search's). */
  private readonly goalStamp: Uint32Array;
  private readonly goalS: Float32Array;
  private readonly startS: Float32Array;
  private readonly proj: LaneProjection = { s: 0, lat: 0, dist: 0 };
  private readonly point = createLanePoint();
  /** Lanes expanded by the last query (tests, budget). */
  expanded = 0;

  constructor(readonly net: LaneNetwork) {
    const n = net.count;
    this.endX = new Float32Array(n);
    this.endZ = new Float32Array(n);
    for (let i = 0; i < n; i++) {
      net.sample(i, net.length[i], this.point);
      this.endX[i] = this.point.x;
      this.endZ[i] = this.point.z;
    }
    this.g = new Float64Array(n);
    this.from = new Int32Array(n);
    this.stamp = new Uint32Array(n);
    this.closed = new Uint32Array(n);
    this.goalStamp = new Uint32Array(n);
    this.goalS = new Float32Array(n);
    this.startS = new Float32Array(n);
    this.heap = new Int32Array(n * 4);
    this.heapF = new Float64Array(n * 4);
  }

  /**
   * Nearest lane to (x, z) within `radius`. With a heading (unit dx, dz) lanes running the other
   * way are skipped (the side of the road a car is on); connectors are allowed only when
   * `connectors` is set.
   */
  locate(
    x: number,
    z: number,
    radius: number,
    out: LaneLocation,
    hx = 0,
    hz = 0,
    connectors = true,
  ): boolean {
    const net = this.net;
    net.lanesNear(x, z, radius, this.near);
    out.lane = -1;
    out.dist = Infinity;
    const heading = hx !== 0 || hz !== 0;
    for (const lane of this.near) {
      if (!connectors && net.connector[lane]) continue;
      const p = net.project(lane, x, z, this.proj);
      if (p.dist >= out.dist || p.dist > radius) continue;
      if (heading) {
        net.sample(lane, p.s, this.point);
        if (this.point.dx * hx + this.point.dz * hz < 0.3) continue;
      }
      out.lane = lane;
      out.s = p.s;
      out.dist = p.dist;
    }
    return out.lane >= 0;
  }

  /**
   * Route from `fromLane` to `toLane` (both included, in driving order) into `out`. Returns false
   * (and leaves `out` empty) when unreachable within `maxExpanded` lanes.
   */
  route(fromLane: number, toLane: number, out: number[], maxExpanded = 5000): boolean {
    out.length = 0;
    const net = this.net;
    if (fromLane === toLane) {
      out.push(fromLane);
      return true;
    }
    const s = ++this.search;
    const tx = this.endX[toLane];
    const tz = this.endZ[toLane];
    this.heapSize = 0;
    this.g[fromLane] = 0;
    this.from[fromLane] = -1;
    this.stamp[fromLane] = s;
    this.push(fromLane, this.h(fromLane, tx, tz));
    this.expanded = 0;
    while (this.heapSize > 0) {
      const lane = this.pop();
      if (this.closed[lane] === s) continue;
      this.closed[lane] = s;
      if (lane === toLane) {
        for (let k = lane; k >= 0; k = this.from[k]) out.push(k);
        out.reverse();
        return true;
      }
      if (++this.expanded > maxExpanded) break;
      const base = this.g[lane];
      for (const next of net.next[lane]) {
        if (this.closed[next] === s) continue;
        const cost = base + net.length[next] / Math.max(4, net.speed[next]);
        if (this.stamp[next] === s && this.g[next] <= cost) continue;
        this.stamp[next] = s;
        this.g[next] = cost;
        this.from[next] = lane;
        this.push(next, cost + this.h(next, tx, tz));
      }
    }
    return false;
  }

  /**
   * The way a person would drive from (x, z), facing (hx, hz), to (tx, tz): any lane of the road
   * they are on may start it (one that runs the other way costs a turn), any lane of the road
   * they go to may end it. Fills `out` with the lanes in driving order, and where on the first and
   * last lane it starts and ends. `turnRound` is the price of a turn in seconds (Infinity: only
   * lanes that run the way they face, for drivers that cannot turn on the spot). False when there is no road within `radius` or no way there.
   */
  plan(
    x: number,
    z: number,
    hx: number,
    hz: number,
    tx: number,
    tz: number,
    radius: number,
    out: number[],
    start: LaneLocation,
    end: LaneLocation,
    maxExpanded = 5000,
    turnRound: number = PLAN.turnRound,
  ): boolean {
    out.length = 0;
    const net = this.net;
    const s = ++this.search;
    if (!this.locate(tx, tz, radius, end, 0, 0, false)) return false;
    for (const lane of this.near) {
      if (net.connector[lane]) continue;
      const p = net.project(lane, tx, tz, this.proj);
      if (p.dist > end.dist + PLAN.road) continue;
      this.goalStamp[lane] = s;
      this.goalS[lane] = p.s;
    }
    if (!this.locate(x, z, radius, start, 0, 0, false)) return false;
    this.heapSize = 0;
    this.expanded = 0;
    for (const lane of this.near) {
      if (net.connector[lane]) continue;
      const p = net.project(lane, x, z, this.proj);
      if (p.dist > start.dist + PLAN.road) continue;
      const at = p.s;
      net.sample(lane, at, this.point);
      const turn = this.point.dx * hx + this.point.dz * hz < 0 ? turnRound : 0;
      if (turn === Infinity) continue;
      const ends = this.goalStamp[lane] === s && this.goalS[lane] >= at;
      this.startS[lane] = at;
      this.g[lane] =
        turn + ((ends ? this.goalS[lane] : net.length[lane]) - at) / Math.max(4, net.speed[lane]);
      this.from[lane] = -1;
      this.stamp[lane] = s;
      this.push(lane, this.g[lane] + this.reach(lane, tx, tz));
    }
    while (this.heapSize > 0) {
      const lane = this.pop();
      if (this.closed[lane] === s) continue;
      this.closed[lane] = s;
      const first = this.from[lane] < 0;
      // A goal behind the car on its own lane is not reached by driving on.
      if (this.goalStamp[lane] === s && !(first && this.goalS[lane] < this.startS[lane])) {
        for (let k = lane; k >= 0; k = this.from[k]) out.push(k);
        out.reverse();
        start.lane = out[0];
        start.s = this.startS[out[0]];
        end.lane = lane;
        end.s = this.goalS[lane];
        return true;
      }
      if (++this.expanded > maxExpanded) break;
      const base = this.g[lane];
      for (const next of net.next[lane]) {
        if (this.closed[next] === s) continue;
        const length = this.goalStamp[next] === s ? this.goalS[next] : net.length[next];
        const cost = base + length / Math.max(4, net.speed[next]);
        if (this.stamp[next] === s && this.g[next] <= cost) continue;
        this.stamp[next] = s;
        this.g[next] = cost;
        this.from[next] = lane;
        this.push(next, cost + this.reach(next, tx, tz));
      }
    }
    return false;
  }

  /** Least time from the end of a lane to somewhere on the destination's road (s). */
  private reach(lane: number, tx: number, tz: number): number {
    const dx = this.endX[lane] - tx;
    const dz = this.endZ[lane] - tz;
    return Math.max(0, Math.sqrt(dx * dx + dz * dz) - PLAN.goalSlack) / MAX_SPEED;
  }

  private h(lane: number, tx: number, tz: number): number {
    const dx = this.endX[lane] - tx;
    const dz = this.endZ[lane] - tz;
    return Math.sqrt(dx * dx + dz * dz) / MAX_SPEED;
  }

  private push(lane: number, f: number): void {
    if (this.heapSize >= this.heap.length) return;
    let i = this.heapSize++;
    while (i > 0) {
      const parent = (i - 1) >> 1;
      if (this.heapF[parent] <= f) break;
      this.heap[i] = this.heap[parent];
      this.heapF[i] = this.heapF[parent];
      i = parent;
    }
    this.heap[i] = lane;
    this.heapF[i] = f;
  }

  private pop(): number {
    const top = this.heap[0];
    const lastLane = this.heap[--this.heapSize];
    const lastF = this.heapF[this.heapSize];
    let i = 0;
    for (;;) {
      const l = 2 * i + 1;
      if (l >= this.heapSize) break;
      const r = l + 1;
      const c = r < this.heapSize && this.heapF[r] < this.heapF[l] ? r : l;
      if (this.heapF[c] >= lastF) break;
      this.heap[i] = this.heap[c];
      this.heapF[i] = this.heapF[c];
      i = c;
    }
    this.heap[i] = lastLane;
    this.heapF[i] = lastF;
    return top;
  }
}

/**
 * Follows a lane route: tracks progress along it from the vehicle position and gives look-ahead
 * points and the sharpest turn ahead (for speed planning).
 */
export class RouteFollower {
  readonly lanes: number[] = [];
  index = 0;
  s = 0;
  private readonly proj: LaneProjection = { s: 0, lat: 0, dist: 0 };
  private readonly a = createLanePoint();
  private readonly b = createLanePoint();

  constructor(private readonly net: LaneNetwork) {}

  get active(): boolean {
    return this.lanes.length > 0;
  }

  /** Is the vehicle on its way through a junction? */
  get inJunction(): boolean {
    return this.active && this.net.connector[this.lanes[this.index]] === 1;
  }

  /** Distance left to the end of the route (m). */
  get remaining(): number {
    const net = this.net;
    if (this.lanes.length === 0) return 0;
    let d = net.length[this.lanes[this.index]] - this.s;
    for (let i = this.index + 1; i < this.lanes.length; i++) d += net.length[this.lanes[i]];
    return Math.max(0, d);
  }

  set(route: readonly number[], s: number): void {
    this.lanes.length = 0;
    for (const l of route) this.lanes.push(l);
    this.index = 0;
    this.s = s;
  }

  clear(): void {
    this.lanes.length = 0;
    this.index = 0;
    this.s = 0;
  }

  /** Updates progress from the vehicle position; returns its distance from the route (m). */
  track(x: number, z: number): number {
    const net = this.net;
    if (this.lanes.length === 0) return Infinity;
    let p = net.project(this.lanes[this.index], x, z, this.proj, this.s, 25);
    this.s = p.s;
    let guard = 0;
    while (
      this.index + 1 < this.lanes.length &&
      this.s >= net.length[this.lanes[this.index]] - 0.5 &&
      guard++ < 3
    ) {
      this.index++;
      p = net.project(this.lanes[this.index], x, z, this.proj, 0, 25);
      this.s = p.s;
    }
    return p.dist;
  }

  /** Point `ahead` metres further along the route (clamped to its end). */
  lookahead(ahead: number, out: { x: number; y: number; z: number; dx: number; dz: number }): void {
    const net = this.net;
    let i = this.index;
    let s = this.s + ahead;
    while (i + 1 < this.lanes.length && s > net.length[this.lanes[i]]) {
      s -= net.length[this.lanes[i]];
      i++;
    }
    net.sample(this.lanes[i], s, out);
  }

  /**
   * Speed (m/s) at which the turns within `horizon` metres can be taken with `lateralAccel`, braking for them
   * with `decel` (m/s²), given the current speed limit `cap`.
   */
  cornerSpeed(horizon: number, lateralAccel: number, decel: number, cap: number): number {
    let v = cap;
    this.lookahead(0, this.a);
    let hx = this.a.dx;
    let hz = this.a.dz;
    for (let d = 6; d <= horizon; d += 6) {
      this.lookahead(d, this.b);
      const turn = Math.abs(Math.atan2(hx * this.b.dz - hz * this.b.dx, hx * this.b.dx + hz * this.b.dz));
      if (turn > 0.08) {
        // Radius of the bend from the heading change over the 6 m step, then the speed that
        // can still brake down to it in the distance left.
        const radius = 6 / turn;
        const vTurn = Math.sqrt(lateralAccel * radius);
        const vHere = Math.sqrt(vTurn * vTurn + 2 * decel * Math.max(0, d - 6));
        v = Math.min(v, vHere);
      }
      hx = this.b.dx;
      hz = this.b.dz;
    }
    return v;
  }
}
