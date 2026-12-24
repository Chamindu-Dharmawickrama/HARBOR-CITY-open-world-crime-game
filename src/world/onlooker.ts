import type * as THREE from 'three';
import { Group, interactionGroups } from '../physics/collision-groups';
import { createRayHit, type PhysicsWorld } from '../physics/physics-world';

const ONLOOKER = {
  /** What is lower than this share of the picture is a speck: 8 lines of a full-HD screen. */
  speck: 8 / 1080,
  /** A little beyond the edges of the picture counts as seen: the camera turns (rad). */
  margin: 0.25,
  /** A line of sight ends this far before its aim, not to hit the wall somebody leans on (m). */
  short: 0.3,
} as const;

const COVER = interactionGroups(0xffff, Group.WORLD);
/** Lines of sight go to these parts of the height and of the reach to either side; mostly the first one settles it. */
const HEIGHTS = [0.95, 0.55, 0.2] as const;
const SIDES = [0, -1, 1] as const;

/**
 * What the player sees of the world: the one answer to "would they see it if somebody or something came into
 * being here, or was gone all at once?" Buildings and hills hide things, but only where they are solid (near the
 * player); furniture and vehicles do not count, one can see past them.
 */
export class Onlooker {
  private readonly hit = createRayHit();

  constructor(
    private readonly camera: THREE.PerspectiveCamera,
    private readonly physics: PhysicsWorld,
  ) {}

  /**
   * Whether any part of something with its foot at (x, y, z), this high and reaching this far to either side, can be
   * seen. Costs up to nine rays for what is hidden, mostly one for what is not, none for what is out of the picture.
   */
  sees(x: number, y: number, z: number, height: number, reach: number): boolean {
    const { camera } = this;
    const from = camera.position;
    const e = camera.matrixWorld.elements;
    const dx = x - from.x;
    const dz = z - from.z;
    const flat = Math.hypot(dx, dz);
    if (flat < 1) return true;
    const halfHeight = Math.tan((camera.fov * Math.PI) / 360);
    const size = Math.max(height, reach);
    if (size < flat * 2 * halfHeight * ONLOOKER.speck) return false;
    // The camera looks along -Z of its own axes.
    const ahead = Math.hypot(e[8], e[10]) || 1;
    const half = Math.atan(halfHeight * camera.aspect) + ONLOOKER.margin + Math.atan(reach / flat);
    if (-(dx * e[8] + dz * e[10]) / (flat * ahead) < Math.cos(Math.min(Math.PI, half))) return false;
    for (const side of SIDES)
      for (const share of HEIGHTS) {
        const tx = dx + (dz / flat) * side * reach;
        const ty = y + share * height - from.y;
        const tz = dz - (dx / flat) * side * reach;
        const far = Math.hypot(tx, ty, tz);
        const length = far - ONLOOKER.short;
        if (
          !this.physics.castRay(from.x, from.y, from.z, tx / far, ty / far, tz / far, length, this.hit, COVER)
        )
          return true;
      }
    return false;
  }
}
