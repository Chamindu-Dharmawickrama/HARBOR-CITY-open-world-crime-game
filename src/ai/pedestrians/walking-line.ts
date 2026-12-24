import { clamp, smoothstep } from '../../core/math';
import { SpatialHash2D } from '../../core/spatial-hash';
import type { PropSpec } from '../../world/gen/types';
import { PROP_PHYSICS } from '../../world/props/prop-library';
import { emptyLinkPoint, type SidewalkNav } from './sidewalk-nav';

/** The walking line keeps this far from everything solid (m): half a metre, also while it swings back. */
const CLEARANCE = 0.56;
/** Nor does it get closer to the kerb and to the lots than this (m). */
const EDGE = 0.35;
/** Half the width people use on a crosswalk (m). */
const CROSSWALK_HALF = 1.3;
/** Props that begin above this height are walked under (m). */
const HEAD_ROOM = 1.8;
/** The line swings out over this distance: farther for people who run (m, s × speed). */
const SWING = { least: 2.4, perSpeed: 0.8, most: 6 } as const;
/** Beside a prop the line stays out for this much longer than the prop is (m). */
const HOLD = 0.4;
/** Two props closer together than this are passed as one (m along the line). */
const TOGETHER = 3;
/** Within this distance of the middle of a piece of street furniture a body can touch it (m). */
const TOUCH = 1.3;
/** Links are measured in steps of this size where they bend (m). */
const STEP = 0.5;
/** Furniture this far round a corner still counts for the piece before it (m). */
const CORNER = 0.8;
const CELL = 8;

/** A place where furniture stands on a link: between `lo` and `hi` beside its centre line there is no way through. */
interface Barrier {
  from: number;
  to: number;
  lo: number;
  hi: number;
  /** There is room to pass on the side of `lo`, of `hi`. */
  low: boolean;
  high: boolean;
  props: number[];
}

/** A straight piece of a link: the stretch of it, where it starts and its direction. */
interface Piece {
  from: number;
  to: number;
  x: number;
  y: number;
  z: number;
  dx: number;
  dz: number;
}

export interface WalkingLineOptions {
  /** Width of the sidewalk at a node (m). */
  widthAt: (node: number) => number;
  /** Furniture that was knocked over is in nobody's way. */
  gone?: (prop: number) => boolean;
}

const POINT = emptyLinkPoint();

/**
 * Where people can walk on the sidewalks: the furniture beside each link, and how far a walking line has to move aside to
 * keep clear of it. The generated city stays as it is. Links are looked at when somebody first walks there.
 */
export class WalkingLine {
  private readonly links = new Map<number, Barrier[]>();
  private readonly grid: SpatialHash2D;
  private readonly found: number[] = [];

  constructor(
    private readonly props: readonly PropSpec[],
    private readonly nav: SidewalkNav,
    private readonly options: WalkingLineOptions,
  ) {
    this.grid = new SpatialHash2D(CELL, Math.max(1, props.length));
    props.forEach((p, id) => this.grid.insertPoint(id, p.x, p.z));
  }

  /**
   * How far beside the centre line of a → b (+ = right of travel) somebody walks at `s` who wants to walk at `want`.
   * `now` is where they walk already: they pass a prop on the side they are on. `lead` says how far their body is behind.
   */
  sideAt(a: number, b: number, s: number, want: number, speed: number, now = want, lead = 0): number {
    const barriers = this.barriersOf(a, b);
    if (barriers.length === 0) return want;
    const turned = a > b;
    const at = turned ? this.nav.linkLength(a, b) - s : s;
    const swing = clamp(SWING.perSpeed * speed, SWING.least, SWING.most);
    const before = HOLD + (turned ? lead : 0);
    const after = HOLD + (turned ? 0 : lead);
    let side = turned ? -want : want;
    const walks = turned ? -now : now;
    for (const o of barriers) {
      const away = Math.max(o.from - before - at, at - o.to - after, 0);
      if (away >= swing || side <= o.lo || side >= o.hi) continue;
      const nearer = walks - o.lo < o.hi - walks;
      const pass = (nearer && o.low) || !o.high ? o.lo : o.hi;
      side += (pass - side) * (1 - smoothstep(0, swing, away));
    }
    return turned ? -side : side;
  }

  /** A place to stand at a node, clear of the furniture. */
  standAt(node: number, out: { x: number; z: number }): void {
    const { nav } = this;
    out.x = nav.x[node];
    out.z = nav.z[node];
    const to = nav.links[node].find((m) => nav.crossing(node, m) < 0);
    if (to === undefined) return;
    nav.linkPoint(node, to, 0, POINT);
    const side = this.sideAt(node, to, 0, 0, 0);
    out.x -= POINT.dz * side;
    out.z += POINT.dx * side;
  }

  /** Something stands so near (x, z) that a body could touch it. */
  closeTo(x: number, y: number, z: number): boolean {
    this.grid.queryRadius(x, z, TOUCH, this.found);
    for (const id of this.found) {
      const p = this.props[id];
      const dy = p.y - y;
      if ((p.x - x) ** 2 + (p.z - z) ** 2 < TOUCH * TOUCH && dy > -HEAD_ROOM && dy < HEAD_ROOM) return true;
    }
    return false;
  }

  private barriersOf(a: number, b: number): readonly Barrier[] {
    const from = Math.min(a, b);
    const to = Math.max(a, b);
    const key = from * this.nav.count + to;
    let list = this.links.get(key);
    const { gone } = this.options;
    if (list && gone) {
      for (const { props } of list)
        for (const id of props)
          if (gone(id)) {
            list = undefined;
            break;
          }
    }
    if (!list) this.links.set(key, (list = this.look(from, to)));
    return list;
  }

  /** The furniture beside a link, along it. */
  private look(a: number, b: number): Barrier[] {
    const { nav, options, props } = this;
    const crossing = nav.crossing(a, b) >= 0;
    const half = crossing ? CROSSWALK_HALF : Math.min(options.widthAt(a), options.widthAt(b)) / 2 - EDGE;
    const length = nav.linkLength(a, b);
    nav.linkPoint(a, b, length / 2, POINT);
    const reach = length / 2 + SWING.most + 2;
    const out: Barrier[] = [];
    this.grid.queryRadius(POINT.x, POINT.z, reach, this.found);
    const pieces = this.piecesOf(a, b, length);
    for (const id of this.found) {
      if (options.gone?.(id) === true) continue;
      for (const piece of pieces) {
        const o = this.barrierOf(props[id], piece);
        if (o && o.hi > -half && o.lo < half) out.push(o);
      }
    }
    out.sort((p, q) => p.from - q.from);
    // Where two stand so close together that nobody fits between them, there is one way past both.
    for (let merged = true; merged;) {
      merged = false;
      for (let i = 0; i < out.length && !merged; i++)
        for (let j = i + 1; j < out.length && !merged; j++) {
          const p = out[i];
          const q = out[j];
          if (q.from - p.to > TOGETHER || p.from - q.to > TOGETHER || q.lo > p.hi || p.lo > q.hi) continue;
          p.from = Math.min(p.from, q.from);
          p.to = Math.max(p.to, q.to);
          p.lo = Math.min(p.lo, q.lo);
          p.hi = Math.max(p.hi, q.hi);
          p.props.push(...q.props);
          out.splice(j, 1);
          merged = true;
        }
    }
    for (const o of out) {
      o.low = o.lo >= -half;
      o.high = o.hi <= half;
      // No room on either side: past it where there is more.
      if (!o.low && !o.high) {
        if (o.lo + half > half - o.hi) o.low = true;
        else o.high = true;
      }
    }
    return out;
  }

  /** The straight pieces of a link: a bent one has several. */
  private piecesOf(a: number, b: number, length: number): Piece[] {
    const out: Piece[] = [];
    for (let at = 0; ; at = Math.min(length, at + STEP)) {
      this.nav.linkPoint(a, b, at, POINT);
      const { x, y, z, dx, dz } = POINT;
      const last = out[out.length - 1];
      if (last && last.dx * dx + last.dz * dz > 0.9999999) last.to = at;
      else out.push({ from: at, to: at, x, y, z, dx, dz });
      if (at >= length) break;
    }
    // Furniture beyond the ends of a link still bends the line on it.
    out[0].from = -Infinity;
    out[out.length - 1].to = Infinity;
    return out;
  }

  /** What a prop takes away from a straight piece (null: nothing, at the height of a person). */
  private barrierOf(prop: PropSpec, piece: Piece): Barrier | null {
    if (Math.abs(prop.y - piece.y) > HEAD_ROOM) return null;
    const { dx, dz, x, z } = piece;
    const start = piece.from === -Infinity ? 0 : piece.from;
    const cos = Math.cos(prop.rotY);
    const sin = Math.sin(prop.rotY);
    const o: Barrier = {
      from: Infinity,
      to: -Infinity,
      lo: Infinity,
      hi: -Infinity,
      low: true,
      high: true,
      props: [prop.id],
    };
    for (const { half, at } of PROP_PHYSICS[prop.type].parts) {
      if (at[1] - half[1] > HEAD_ROOM) continue;
      const rx = prop.x + at[0] * cos + at[2] * sin - x;
      const rz = prop.z - at[0] * sin + at[2] * cos - z;
      const along = start + rx * dx + rz * dz;
      const across = rz * dx - rx * dz;
      // Extents of the turned box along the piece and across it.
      const xAlong = Math.abs(cos * dx - sin * dz);
      const zAlong = Math.abs(sin * dx + cos * dz);
      const long = half[0] * xAlong + half[2] * zAlong;
      const wide = half[0] * zAlong + half[2] * xAlong + CLEARANCE;
      o.from = Math.min(o.from, along - long);
      o.to = Math.max(o.to, along + long);
      o.lo = Math.min(o.lo, across - wide);
      o.hi = Math.max(o.hi, across + wide);
    }
    if (o.from > piece.to + CORNER || o.to < piece.from - CORNER) return null;
    o.from = Math.max(o.from, piece.from);
    o.to = Math.min(o.to, piece.to);
    return o.from <= o.to + 2 * CORNER ? o : null;
  }
}
