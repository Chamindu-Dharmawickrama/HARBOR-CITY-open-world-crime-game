import type { Pedestrian } from './pedestrian';
import type { SidewalkNav } from './sidewalk-nav';

/**
 * Gives somebody a new route; `find` writes its nodes (at least two) and says whether there is one. Someone partway along a
 * link that ends where the route starts stays where they are on it: heading on to that end, or turning round when the route
 * goes back the other way, instead of jumping to the node.
 */
export function takeRoute(nav: SidewalkNav, p: Pedestrian, find: (out: number[]) => boolean): boolean {
  const onLink = p.path.length >= 2 && p.index < p.path.length - 1 && p.along > 0;
  const a = onLink ? p.path[p.index] : -1;
  const b = onLink ? p.path[p.index + 1] : -1;
  const len = onLink ? nav.linkLength(a, b) : 0;
  const { along, crossing } = p;
  p.index = 0;
  p.along = 0;
  p.crossing = -1;
  p.entered = false;
  p.routeId++;
  if (!find(p.path)) {
    p.path.length = 0;
    return false;
  }
  const start = p.path[0];
  if (onLink && (start === a || start === b)) {
    const other = start === a ? b : a;
    if (p.path[1] !== other) p.path.unshift(other);
    p.along = p.path[0] === a ? along : len - along;
    p.crossing = crossing;
    p.entered = true;
    // Going back the way they came: stop and turn round (not walk backwards), on the same side of the sidewalk.
    if (p.path[0] !== a) {
      p.curSpeed = 0;
      p.side = -p.side;
      p.sideTarget = -p.sideTarget;
      p.line = -p.line;
      p.offX = -p.offX;
      p.offZ = -p.offZ;
    }
  }
  if (p.path.length >= 2) return true;
  p.path.length = 0;
  return false;
}
