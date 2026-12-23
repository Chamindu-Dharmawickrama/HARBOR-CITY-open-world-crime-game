import type { CameraDef } from './mission-def';

/** Where someone (or something) of a shot stands: feet or base, facing, and face height above it. */
export interface ShotPoint {
  readonly x: number;
  readonly y: number;
  readonly z: number;
  /** Facing (0 = +Z). */
  readonly yaw: number;
  /** Height of the face above `y` (m; 0 for places and vehicles). */
  readonly face: number;
}

/** A camera pose: eye, the point it looks at, and the vertical field of view (degrees). */
export interface CameraPose {
  ex: number;
  ey: number;
  ez: number;
  lx: number;
  ly: number;
  lz: number;
  fov: number;
}

export const SHOT = {
  fov: { close: 32, over: 38, two: 40, frame: 45 },
  /** Close-up: camera distance and how far off the partner's line it sits (rad). */
  closeDistance: 1.35,
  closeAngle: 0.42,
  /** Over the shoulder: behind, beside and above the listener's face (m). */
  overBack: 0.95,
  overSide: 0.48,
  overRise: 0.06,
  /** Two-shot: distance from the middle of the pair (m). */
  twoDistance: 3.2,
  /** Aim this far below the faces so heads sit in the upper third (m). */
  headroom: 0.07,
  twoHeadroom: 0.22,
  /** The camera keeps this far from what it looks at however far it pushes in (m). */
  minDistance: 0.6,
} as const;

export function cameraPose(): CameraPose {
  return { ex: 0, ey: 0, ez: 0, lx: 0, ly: 0, lz: 1, fov: 45 };
}

/** The ids a camera needs the position of. */
export function cameraSubjects(c: CameraDef): string[] {
  switch (c.kind) {
    case 'close':
    case 'over':
      return [c.who, c.from];
    case 'two':
      return [c.who, c.and];
    case 'frame':
      return [c.at];
  }
}

/**
 * Computes a shot's camera from where its people stand. `side` flips the camera to the other
 * side of the line between them (used when a wall is in the way); `t` 0..1 is the progress of the
 * shot's push. Returns false when someone it needs is not there.
 *
 * Right of a facing `yaw` is (−cos yaw, sin yaw): −Z is north, +X east.
 */
export function frameShot(
  c: CameraDef,
  point: (id: string) => ShotPoint | null,
  flip: boolean,
  t: number,
  out: CameraPose,
): boolean {
  out.fov = c.fov ?? SHOT.fov[c.kind];
  switch (c.kind) {
    case 'close': {
      const who = point(c.who);
      const from = point(c.from);
      if (!who || !from) return false;
      const side = (c.side ?? 1) * (flip ? -1 : 1);
      // From the partner's direction, turned a little to one side: a three-quarter view of the face.
      const yaw = Math.atan2(from.x - who.x, from.z - who.z) + SHOT.closeAngle * side;
      const d = c.distance ?? SHOT.closeDistance;
      const face = who.y + who.face;
      out.lx = who.x;
      out.ly = face - SHOT.headroom;
      out.lz = who.z;
      out.ex = who.x + Math.sin(yaw) * d;
      out.ey = face + (c.rise ?? 0);
      out.ez = who.z + Math.cos(yaw) * d;
      break;
    }
    case 'over': {
      const who = point(c.who);
      const from = point(c.from);
      if (!who || !from) return false;
      const side = (c.side ?? 1) * (flip ? -1 : 1);
      const yaw = Math.atan2(who.x - from.x, who.z - from.z);
      const s = Math.sin(yaw);
      const k = Math.cos(yaw);
      out.lx = who.x;
      out.ly = who.y + who.face - SHOT.headroom;
      out.lz = who.z;
      out.ex = from.x - s * SHOT.overBack - k * SHOT.overSide * side;
      out.ey = from.y + from.face + SHOT.overRise;
      out.ez = from.z - k * SHOT.overBack + s * SHOT.overSide * side;
      break;
    }
    case 'two': {
      const a = point(c.who);
      const b = point(c.and);
      if (!a || !b) return false;
      const side = (c.side ?? 1) * (flip ? -1 : 1);
      const yaw = Math.atan2(b.x - a.x, b.z - a.z);
      const d = c.distance ?? SHOT.twoDistance;
      const face = (a.y + a.face + b.y + b.face) / 2;
      out.lx = (a.x + b.x) / 2;
      out.ly = face - SHOT.twoHeadroom;
      out.lz = (a.z + b.z) / 2;
      out.ex = out.lx - Math.cos(yaw) * d * side;
      out.ey = face + (c.rise ?? 0);
      out.ez = out.lz + Math.sin(yaw) * d * side;
      break;
    }
    case 'frame': {
      const p = point(c.at);
      if (!p) return false;
      const mirror = flip ? -1 : 1;
      const s = Math.sin(p.yaw);
      const k = Math.cos(p.yaw);
      const [er, eu, ef] = c.eye;
      const [lr, lu, lf] = c.look;
      out.ex = p.x + ef * s - er * mirror * k;
      out.ey = p.y + eu;
      out.ez = p.z + ef * k + er * mirror * s;
      out.lx = p.x + lf * s - lr * mirror * k;
      out.ly = p.y + lu;
      out.lz = p.z + lf * k + lr * mirror * s;
      break;
    }
  }
  const push = (c.push ?? 0) * t;
  if (push !== 0) {
    const dx = out.lx - out.ex;
    const dy = out.ly - out.ey;
    const dz = out.lz - out.ez;
    const d = Math.hypot(dx, dy, dz);
    const step = Math.min(push, d - SHOT.minDistance);
    if (d > 1e-6 && (push < 0 || step > 0)) {
      const m = (push < 0 ? push : step) / d;
      out.ex += dx * m;
      out.ey += dy * m;
      out.ez += dz * m;
    }
  }
  return true;
}
