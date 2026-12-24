import { Group, interactionGroups } from '../../physics/collision-groups';
import { createRayHit, type PhysicsWorld } from '../../physics/physics-world';
import { MOTOR } from '../controller/character-motor';

/** A wall the player is taking cover at. */
export interface CoverSpot {
  /** Where the player stands (feet), and the unit normal out of the wall (toward the player). */
  x: number;
  y: number;
  z: number;
  nx: number;
  nz: number;
  /** Low cover (crouch behind it, stand up to shoot over). */
  low: boolean;
}

export const PLAYER_COVER = {
  /** How far a wall may be to snap to it (m). */
  reach: 2.2,
  /** Probe heights above the feet: chest (wall present), head (high or low cover), knee. */
  chest: 1.0,
  head: 1.55,
  knee: 0.75,
  /** Gap kept between the capsule and the wall. */
  gap: 0.1,
  /** Cover that has gone (a car that drove off) is left after this long (s). */
  gone: 0.3,
  /** Sideways step out of high cover to shoot past its edge (m). */
  peek: 0.65,
} as const;

const WALL_GROUPS = interactionGroups(0xffff, Group.WORLD | Group.VEHICLE | Group.PROP);
const ANGLES = [0, 0.45, -0.45, 0.9, -0.9, 1.35, -1.35] as const;

/**
 * Wall probes for player cover: finds a wall near the view direction (chest-high, roughly
 * vertical), tells low from high cover, and checks whether the wall continues to either side
 * (cover edges, where the player stops and can peek out).
 */
export class PlayerCover {
  private readonly hit = createRayHit();

  constructor(private readonly physics: PhysicsWorld) {}

  /** A wall within reach around `yaw` (0 = +Z) from feet (x, y, z), written to `out`. */
  find(x: number, y: number, z: number, yaw: number, out: CoverSpot): boolean {
    let best = Infinity;
    for (const a of ANGLES) {
      const dx = Math.sin(yaw + a);
      const dz = Math.cos(yaw + a);
      if (
        !this.physics.castRay(
          x,
          y + PLAYER_COVER.chest,
          z,
          dx,
          0,
          dz,
          PLAYER_COVER.reach,
          this.hit,
          WALL_GROUPS,
        )
      )
        continue;
      const h = this.hit;
      if (Math.abs(h.ny) > 0.35) continue;
      const nl = Math.hypot(h.nx, h.nz) || 1;
      const score = h.distance + Math.abs(a) * 0.8;
      if (score >= best) continue;
      const nx = h.nx / nl;
      const nz = h.nz / nl;
      // The probes below reuse the hit record: keep the chest hit.
      const hitX = h.x;
      const hitZ = h.z;
      const distance = h.distance;
      // Something to crouch behind: knee-high at least.
      if (
        !this.physics.castRay(x, y + PLAYER_COVER.knee, z, -nx, 0, -nz, distance + 0.6, this.hit, WALL_GROUPS)
      )
        continue;
      const tall = this.physics.castRay(
        x,
        y + PLAYER_COVER.head,
        z,
        -nx,
        0,
        -nz,
        distance + 0.5,
        this.hit,
        WALL_GROUPS,
      );
      best = score;
      const stand = MOTOR.radius + PLAYER_COVER.gap;
      out.x = hitX + nx * stand;
      out.z = hitZ + nz * stand;
      out.y = y;
      out.nx = nx;
      out.nz = nz;
      out.low = !tall;
    }
    return best < Infinity;
  }

  /** Is there still something to hide behind at the spot? */
  stands({ x, y, z, nx, nz }: CoverSpot): boolean {
    const reach = MOTOR.radius + PLAYER_COVER.gap + 0.7;
    return [PLAYER_COVER.knee, PLAYER_COVER.chest].some((height) =>
      this.physics.castRay(x, y + height, z, -nx, 0, -nz, reach, this.hit, WALL_GROUPS),
    );
  }

  /** True if the wall is still there behind a point `side` metres along the wall from (x, z). */
  wallAt(spot: CoverSpot, x: number, y: number, z: number, side: number): boolean {
    // Tangent along the wall: right of facing the wall.
    const tx = -spot.nz;
    const tz = spot.nx;
    const px = x + tx * side;
    const pz = z + tz * side;
    const height = spot.low ? PLAYER_COVER.knee : PLAYER_COVER.chest;
    return this.physics.castRay(
      px,
      y + height,
      pz,
      -spot.nx,
      0,
      -spot.nz,
      MOTOR.radius + PLAYER_COVER.gap + 0.45,
      this.hit,
      WALL_GROUPS,
    );
  }
}
