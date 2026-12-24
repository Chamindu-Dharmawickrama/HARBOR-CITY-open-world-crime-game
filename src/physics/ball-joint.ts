import type { ImpulseJoint, ImpulseJointSet, RigidBody, World } from '@dimforge/rapier3d-compat';
import type { Rapier } from './rapier';

interface Point {
  x: number;
  y: number;
  z: number;
}

interface Turn extends Point {
  w: number;
}

/** The axes of a joint's frame, by the numbers the library has for them. */
const AXES = { x: 3, y: 4, z: 5 } as const;
export type TurnAxis = keyof typeof AXES;

/**
 * What Rapier can do with a joint, but its JavaScript classes do not offer for ball joints: version 0.21 has no method for
 * their limits, and gives back plain joints without the ones for motors. All of it is in the set behind them, which is
 * not a documented interface: `ball-joint.int.test.ts` says what has to be checked after an update.
 */
type RawJoints = Pick<
  ImpulseJointSet['raw'],
  'jointSetLimits' | 'jointConfigureMotorModel' | 'jointConfigureMotorPosition' | 'jointSetMotorMaxForce'
>;

/**
 * A ball joint with limits and with motors as muscles, each per axis of its frame. An angle about an axis is what the turn
 * of the child has of it: 2·asin of that part of the quaternion, seen from the frame. That is exact for a turn about one
 * axis, and well-behaved up to half a turn away from the frame.
 */
export class BallJoint {
  readonly joint: ImpulseJoint;
  private readonly raw: RawJoints;

  /** `frame`: which way the child is turned, seen from the parent, when all angles are 0. */
  constructor(rapier: Rapier, world: World, parent: RigidBody, child: RigidBody, anchor: Point, frame: Turn) {
    this.joint = world.createImpulseJoint(
      rapier.JointData.spherical(anchor, { x: 0, y: 0, z: 0 }),
      parent,
      child,
      true,
    );
    this.joint.setFrameX1(frame);
    this.raw = world.impulseJoints.raw;
    // Muscles in N·m. By default they would go by the inertia of the child, which is next to nothing about its length.
    for (const axis of Object.values(AXES))
      this.raw.jointConfigureMotorModel(this.joint.handle, axis, rapier.MotorModel.ForceBased as number);
  }

  /** Range of the angle about one axis (rad). */
  limit(axis: TurnAxis, min: number, max: number): void {
    this.raw.jointSetLimits(this.joint.handle, AXES[axis], min, max);
  }

  /**
   * A muscle that pulls toward an angle (rad) with `stiffness` (N·m per rad) and `damping` (N·m·s per rad), at most
   * `strength` (N·m). With neither it lets go.
   */
  pull(axis: TurnAxis, angle: number, stiffness: number, damping: number, strength: number): void {
    const { raw, joint } = this;
    raw.jointConfigureMotorPosition(joint.handle, AXES[axis], angle, stiffness, damping);
    // A motor with neither would hold like a weld.
    raw.jointSetMotorMaxForce(joint.handle, AXES[axis], stiffness + damping > 0 ? strength : 0);
  }
}
