import { ALL_GROUPS, Group, interactionGroups } from '../../physics/collision-groups';
import { createRayHit, type PhysicsWorld } from '../../physics/physics-world';

/** Static world only (ground, buildings, bridges, the tunnel): what sound has to go around. */
const AUDIO_QUERY = interactionGroups(ALL_GROUPS, Group.WORLD);

const hit = createRayHit();

/**
 * Ray tests for the audio: is a building between the listener and a source (occlusion), is
 * there a roof overhead, how far are the walls (reverb). Building colliders exist only in the
 * streamed near ring, so distant sources are never occluded.
 */
export class AudioRays {
  /** Rays cast since boot (probe). */
  casts = 0;

  constructor(private readonly physics: PhysicsWorld) {}

  /** 1 when the straight path from the listener to the source is blocked, else 0. */
  blocked(lx: number, ly: number, lz: number, sx: number, sy: number, sz: number): number {
    const dx = sx - lx;
    const dy = sy + 0.8 - ly;
    const dz = sz - lz;
    const length = Math.sqrt(dx * dx + dy * dy + dz * dz);
    if (length < 2) return 0;
    this.casts++;
    // Stop short of the source so its own ground patch does not count.
    const ok = this.physics.castRay(lx, ly, lz, dx, dy, dz, length - 1.5, hit, AUDIO_QUERY);
    return ok ? 1 : 0;
  }

  /** Distance to the first world collider along (dx, dy, dz) (unit), or `max` if none. */
  distance(x: number, y: number, z: number, dx: number, dy: number, dz: number, max: number): number {
    this.casts++;
    return this.physics.castRay(x, y, z, dx, dy, dz, max, hit, AUDIO_QUERY) ? hit.distance : max;
  }
}
