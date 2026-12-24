import type { RigidBody } from '@dimforge/rapier3d-compat';

interface Point {
  x: number;
  y: number;
  z: number;
}

interface Turn extends Point {
  w: number;
}

const now = { x: 0, y: 0, z: 0 };
const turned = { x: 0, y: 0, z: 0, w: 1 };

/**
 * A moving body as the picture shows it: between where it was before the last step (`alpha` 0) and where it
 * is now (1). Comes from `PhysicsWorld.follow`, for things that have no `Transform` of their own.
 */
export class DrawnBody {
  private readonly was: Point = { x: 0, y: 0, z: 0 };
  private readonly wasTurned: Turn = { x: 0, y: 0, z: 0, w: 1 };

  constructor(readonly body: RigidBody) {
    this.remember();
  }

  /** Before each step of the physics. */
  remember(): void {
    this.body.translation(this.was);
    this.body.rotation(this.wasTurned);
  }

  position(alpha: number, out: Point): void {
    this.body.translation(now);
    const { was } = this;
    out.x = was.x + (now.x - was.x) * alpha;
    out.y = was.y + (now.y - was.y) * alpha;
    out.z = was.z + (now.z - was.z) * alpha;
  }

  /** The short way round; the steps are small enough for a straight blend. */
  rotation(alpha: number, out: Turn): void {
    this.body.rotation(turned);
    const a = this.wasTurned;
    const b = turned;
    const k = a.x * b.x + a.y * b.y + a.z * b.z + a.w * b.w < 0 ? -alpha : alpha;
    const x = a.x * (1 - alpha) + b.x * k;
    const y = a.y * (1 - alpha) + b.y * k;
    const z = a.z * (1 - alpha) + b.z * k;
    const w = a.w * (1 - alpha) + b.w * k;
    const len = Math.hypot(x, y, z, w) || 1;
    out.x = x / len;
    out.y = y / len;
    out.z = z / len;
    out.w = w / len;
  }
}
