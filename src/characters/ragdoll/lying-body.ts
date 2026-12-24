import type { RigidBody } from '@dimforge/rapier3d-compat';
import { smoothstep } from '../../core/math';
import { Group, interactionGroups } from '../../physics/collision-groups';
import { createRayHit, type PhysicsWorld } from '../../physics/physics-world';
import { Pose } from '../anim/pose';
import { MOTOR, type MotorEnvironment } from '../controller/character-motor';
import type { Ragdoll } from './ragdoll';

/** The pelvis of someone lying is this far above what carries them (m). */
export const LYING_PELVIS = 0.15;

const LYING = {
  /** How far below the pelvis the support is looked for (m). */
  reach: 4,
  /** People get up where they lie, else on the nearest of these rings around it (m) with room to stand. */
  rings: [0.6, 1.1, 1.7, 2.4, 3.2],
  directions: 12,
  /** That place may be this much higher or lower than they lie (m), from the top of a vehicle down to the street. */
  up: 0.5,
  down: 0.8,
  offVehicle: 4,
  /** Ground less steep than this (normal y). */
  flat: 0.6,
  /** Room for a standing body: three spheres (m above the feet). */
  radius: 0.3,
  heights: [0.45, 1, 1.5],
  /** With no room anywhere they try again this often, then stand up where they lie. */
  tries: 5,
  /** Whatever they lie on has moved by this much (m): they fall off it. */
  carried: 0.05,
} as const;

const CARRIES = interactionGroups(0xffff, Group.WORLD | Group.PROP | Group.VEHICLE | Group.SEABED);
const SOLID = interactionGroups(0xffff, Group.WORLD | Group.PROP | Group.VEHICLE);
const WALLS = interactionGroups(0xffff, Group.WORLD | Group.PROP);

const hit = createRayHit();
const pelvis = { x: 0, y: 0, z: 0 };

/** How a ragdoll ends: where it is, set down on the ground below it, or where the person stood. */
export type LayDown = 'here' | 'ground' | 'stand';

/**
 * Someone who lies still after a fall: the pose, what carries them, and the way back onto their feet. They
 * stand up on real ground with room for a standing body: not under the street of a hill, not inside the
 * car they fell on.
 */
export class LyingBody {
  readonly pose = new Pose();
  /** The pose hangs on this point; while they get up it glides to where they will stand. */
  readonly root = { x: 0, y: 0, z: 0, yaw: 0 };
  private pelvisY = 0;
  private readonly from = { x: 0, y: 0, z: 0 };
  private readonly to = { x: 0, y: 0, z: 0 };
  private carrier: RigidBody | null = null;
  private readonly carrierAt = { x: 0, y: 0, z: 0 };
  private tries = 0;

  constructor(
    private readonly physics: PhysicsWorld,
    private readonly env: MotorEnvironment,
  ) {}

  /** Takes over from a ragdoll. `standY`: the ground where the person stood before. */
  lay(ragdoll: Ragdoll, how: LayDown, standY: number): void {
    ragdoll.pelvis(pelvis);
    const r = this.root;
    r.x = pelvis.x;
    r.z = pelvis.z;
    r.yaw = ragdoll.heading();
    this.carrier = null;
    this.tries = 0;
    let height: number | undefined;
    if (how === 'stand') r.y = standY;
    else if (this.below(pelvis.x, pelvis.y, pelvis.z)) {
      r.y = Math.min(hit.y, pelvis.y);
      this.carriedBy(this.onVehicle() ? (hit.collider?.parent() ?? null) : null);
    } else r.y = pelvis.y - LYING_PELVIS;
    if (how !== 'here') height = r.y + LYING_PELVIS;
    this.pelvisY = height ?? pelvis.y;
    ragdoll.writePose(this.pose, r.x, r.y, r.z, r.yaw, 1, height);
  }

  /** Height of what is below a tumbling body, `otherwise` over open water or nothing. */
  groundBelow(x: number, y: number, z: number, otherwise: number): number {
    return !this.env.isWater(x, z) && this.below(x, y, z) ? hit.y : otherwise;
  }

  /** The vehicle they lie on drives off, or is gone. Its speed goes into `out`. */
  isCarriedOff(out: { x: number; y: number; z: number }): boolean {
    const c = this.carrier;
    if (!c) return false;
    out.x = out.y = out.z = 0;
    if (c.isValid()) {
      const t = c.translation();
      const a = this.carrierAt;
      if (Math.hypot(t.x - a.x, t.y - a.y, t.z - a.z) < LYING.carried) return false;
      c.linvel(out);
    }
    this.carrier = null;
    return true;
  }

  /** Looks for a place to stand up. False: there is no room for now, try again a little later. */
  findPlace(): boolean {
    const { root: r, from, to } = this;
    from.x = to.x = r.x;
    from.y = to.y = r.y;
    from.z = to.z = r.z;
    if (this.standsAt(r.x, r.z)) return true;
    // To the side of a vehicle they lie on, else the way they face.
    const first = this.carrier ? Math.atan2(r.x - this.carrierAt.x, r.z - this.carrierAt.z) : r.yaw;
    for (const gap of LYING.rings)
      for (let i = 0; i < LYING.directions; i++) {
        // 0, +1, −1, +2, … steps away from the first direction.
        const k = ((i + 1) >> 1) * (i % 2 === 0 ? 1 : -1);
        const a = first + (k / LYING.directions) * Math.PI * 2;
        const dx = Math.sin(a);
        const dz = Math.cos(a);
        if (!this.standsAt(r.x + dx * gap, r.z + dz * gap)) continue;
        // Never through a wall.
        const eye = Math.max(this.pelvisY + 0.35, this.to.y + LYING.heights[0]);
        if (this.physics.castRay(r.x, eye, r.z, dx, 0, dz, gap + LYING.radius, hit, WALLS)) continue;
        return true;
      }
    from.x = to.x = r.x;
    from.y = to.y = r.y;
    from.z = to.z = r.z;
    return ++this.tries >= LYING.tries;
  }

  /** On the way up: 0 lying, 1 standing. */
  rise(u: number): void {
    const { root: r, from, to } = this;
    const k = smoothstep(0, 1, u);
    r.x = from.x + (to.x - from.x) * k;
    r.y = from.y + (to.y - from.y) * k;
    r.z = from.z + (to.z - from.z) * k;
  }

  /** Is there ground (or water to swim in) at (x, z), and room to stand on it? Then that is the place. */
  private standsAt(x: number, z: number): boolean {
    const { waterLevel } = this.env;
    const top = this.pelvisY + LYING.up;
    const lowest = this.root.y - (this.carrier ? LYING.offVehicle : LYING.down);
    const wet = this.env.isWater(x, z);
    const afloat = waterLevel - MOTOR.floatDepth;
    let y: number;
    if (this.physics.castRay(x, top, z, 0, -1, 0, top - lowest, hit, CARRIES)) {
      if (hit.ny < LYING.flat || this.onVehicle()) return false;
      ({ y } = hit);
      if (wet) y = Math.max(y, afloat);
    } else if (wet && this.pelvisY < waterLevel + 1) y = afloat;
    else return false;
    for (const h of LYING.heights)
      if (this.physics.overlapsSphere(x, y + h, z, LYING.radius, SOLID)) return false;
    this.to.x = x;
    this.to.y = y;
    this.to.z = z;
    return true;
  }

  private below(x: number, y: number, z: number): boolean {
    return this.physics.castRay(x, y, z, 0, -1, 0, LYING.reach, hit, CARRIES);
  }

  /** Is what the last ray hit part of a vehicle? */
  private onVehicle(): boolean {
    const { collider } = hit;
    return collider !== null && this.physics.contacts.thingOf(collider.handle)?.kind === 'vehicle';
  }

  private carriedBy(body: RigidBody | null): void {
    this.carrier = body;
    if (!body) return;
    const t = body.translation();
    this.carrierAt.x = t.x;
    this.carrierAt.y = t.y;
    this.carrierAt.z = t.z;
  }
}
