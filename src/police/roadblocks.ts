import { createLanePoint, type LaneNetwork, type LaneProjection } from '../ai/traffic/lane-network';

/** Where a roadblock goes: a point on the road ahead and how wide the road is there. */
export interface RoadblockPlan {
  /** Centre line point of the blocked road, on the ground. */
  x: number;
  y: number;
  z: number;
  /** Unit direction the player is driving (toward the block). */
  dx: number;
  dz: number;
  /** Road extent to the left / right of the centre point (m, along the right vector). */
  left: number;
  right: number;
  /** Extent of the lanes running the player's way (spike strip). */
  approachLeft: number;
  approachRight: number;
  /** Lane the prediction ended on. */
  lane: number;
}

export function emptyPlan(): RoadblockPlan {
  return { x: 0, y: 0, z: 0, dx: 0, dz: 1, left: 0, right: 0, approachLeft: 0, approachRight: 0, lane: -1 };
}

const point = createLanePoint();
const other = createLanePoint();
const proj: LaneProjection = { s: 0, lat: 0, dist: 0 };
const near: number[] = [];

/**
 * Follows the lane graph from (lane, s) for `distance` metres, taking the straightest way at
 * every junction (the route the player most likely drives). Writes the point and direction;
 * returns the lane it ends on (−1 at a dead end before the distance).
 */
export function predictAhead(
  net: LaneNetwork,
  lane: number,
  s: number,
  distance: number,
  out: { x: number; y: number; z: number; dx: number; dz: number },
): number {
  let l = lane;
  let left = distance + s;
  for (let guard = 0; guard < 64; guard++) {
    const len = net.length[l];
    if (left <= len) {
      net.sample(l, left, out);
      return l;
    }
    left -= len;
    net.sample(l, len, point);
    let best = -1;
    let bestDot = -2;
    for (const next of net.next[l]) {
      net.sample(next, Math.min(net.length[next], 8), other);
      const dot = point.dx * other.dx + point.dz * other.dz;
      if (dot > bestDot) {
        bestDot = dot;
        best = next;
      }
    }
    if (best < 0 || bestDot < -0.2) return -1;
    l = best;
  }
  return -1;
}

/**
 * A roadblock site `distance` metres ahead of (lane, s): it must be on an ordinary street lane
 * (not inside a junction), and the road's full width is measured from the lanes beside it.
 */
export function planRoadblock(
  net: LaneNetwork,
  lane: number,
  s: number,
  distance: number,
  out: RoadblockPlan,
): boolean {
  const end = predictAhead(net, lane, s, distance, point);
  if (end < 0 || net.connector[end]) return false;
  out.x = point.x;
  out.y = point.y;
  out.z = point.z;
  out.dx = point.dx;
  out.dz = point.dz;
  out.lane = end;
  const rx = -point.dz;
  const rz = point.dx;
  let minAll = 0;
  let maxAll = 0;
  let minWay = 0;
  let maxWay = 0;
  net.lanesNear(point.x, point.z, 16, near);
  for (const l of near) {
    if (net.connector[l]) continue;
    const p = net.project(l, point.x, point.z, proj);
    if (p.dist > 16) continue;
    net.sample(l, p.s, other);
    const dot = other.dx * point.dx + other.dz * point.dz;
    if (Math.abs(dot) < 0.85) continue;
    const lat = (other.x - point.x) * rx + (other.z - point.z) * rz;
    const half = net.width[l] / 2;
    minAll = Math.min(minAll, lat - half);
    maxAll = Math.max(maxAll, lat + half);
    if (dot > 0) {
      minWay = Math.min(minWay, lat - half);
      maxWay = Math.max(maxWay, lat + half);
    }
  }
  out.left = -minAll;
  out.right = maxAll;
  out.approachLeft = -minWay;
  out.approachRight = maxWay;
  return out.left + out.right > 2.5;
}
