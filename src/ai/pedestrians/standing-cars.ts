import type { Rotation, Vector } from '@dimforge/rapier3d-compat';
import { Group, interactionGroups } from '../../physics/collision-groups';
import type { PhysicsWorld } from '../../physics/physics-world';
import { hullShapeOf } from '../../vehicles/sim/raycast-vehicle';
import type { VehicleInstance } from '../../vehicles/vehicle-manager';
import { cornersTaken, insideCar, walkAround } from '../../vehicles/walk-around';

/** Room a person needs to pass a corner of a car: a ball at waist height (m). */
const PASSAGE = { height: 0.9, radius: 0.3 } as const;
const SOLID = interactionGroups(0xffff, Group.WORLD | Group.PROP | Group.VEHICLE);

const at: Vector = { x: 0, y: 0, z: 0 };
const turn: Rotation = { x: 0, y: 0, z: 0, w: 1 };
const corner = { x: 0, z: 0 };

/** A vehicle that stands among the people, seen from above. */
export class StandingCar {
  private x = 0;
  private z = 0;
  /** Its forward direction on the ground. */
  private fx = 0;
  private fz = 1;
  private readonly halfWidth: number;
  private readonly halfLength: number;
  private readonly centre: number;
  /** Corners nobody gets past, as bits (−1: not looked at yet). */
  private closed = -1;

  constructor(
    private readonly vehicle: VehicleInstance,
    private readonly physics: PhysicsWorld,
  ) {
    const { def } = vehicle;
    this.halfWidth = def.width / 2;
    this.halfLength = def.length / 2;
    this.centre = hullShapeOf(def).centreZ;
  }

  /** Takes over where the vehicle stands now. */
  look(): void {
    const { body } = this.vehicle.sim;
    body.translation(at);
    body.rotation(turn);
    const fx = 2 * (turn.x * turn.z + turn.w * turn.y);
    const fz = 1 - 2 * (turn.x * turn.x + turn.y * turn.y);
    const len = Math.hypot(fx, fz);
    this.x = at.x;
    this.z = at.z;
    if (len > 0.1) {
      this.fx = fx / len;
      this.fz = fz / len;
    }
    this.closed = -1;
  }

  distance2(x: number, z: number): number {
    return (x - this.x) ** 2 + (z - this.z) ** 2;
  }

  /** Is (x, z) in the vehicle, or too close to it to stand there? */
  covers(x: number, z: number): boolean {
    const dx = x - this.x;
    const dz = z - this.z;
    return insideCar(
      dx * this.fz - dz * this.fx,
      dx * this.fx + dz * this.fz,
      this.halfWidth,
      this.halfLength,
      this.centre,
    );
  }

  /**
   * Someone at (x, y, z) wants to get to `goal`: if the vehicle is in the way, `goal` becomes the next corner
   * of the shortest way round it. Returns whether it did.
   */
  wayRound(x: number, y: number, z: number, goal: { x: number; z: number }): boolean {
    const { fx, fz, halfWidth, halfLength, centre } = this;
    const px = (x - this.x) * fz - (z - this.z) * fx;
    const pz = (x - this.x) * fx + (z - this.z) * fz;
    const tx = (goal.x - this.x) * fz - (goal.z - this.z) * fx;
    const tz = (goal.x - this.x) * fx + (goal.z - this.z) * fz;
    if (!walkAround(px, pz, tx, tz, halfWidth, halfLength, corner, centre)) return false;
    if (this.closed < 0)
      this.closed = cornersTaken(halfWidth, halfLength, centre, (cx, cz) =>
        this.physics.overlapsSphere(
          this.x + cx * fz + cz * fx,
          y + PASSAGE.height,
          this.z - cx * fx + cz * fz,
          PASSAGE.radius,
          SOLID,
          this.vehicle.sim.body,
        ),
      );
    if (this.closed > 0 && !walkAround(px, pz, tx, tz, halfWidth, halfLength, corner, centre, this.closed))
      return false;
    goal.x = this.x + corner.x * fz + corner.z * fx;
    goal.z = this.z - corner.x * fx + corner.z * fz;
    return true;
  }
}
