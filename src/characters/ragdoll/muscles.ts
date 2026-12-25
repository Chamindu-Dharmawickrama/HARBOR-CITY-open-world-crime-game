import type { RevoluteImpulseJoint, RigidBody, World } from '@dimforge/rapier3d-compat';
import * as THREE from 'three';
import { clamp } from '../../core/math';
import { BallJoint, type TurnAxis } from '../../physics/ball-joint';
import type { Rapier } from '../../physics/rapier';
import type { BallJointSpec, HingeSpec } from './anatomy';

const DEG = Math.PI / 180;
const AXES = ['x', 'y', 'z'] as const satisfies readonly TurnAxis[];

const MUSCLE = {
  /** A muscle gives all it has when the joint is this far from where it should be (rad). */
  full: 0.5,
  /** Damping in relation to the stiffness (s). */
  damping: 0.15,
  /** A joint that started beyond its range (a pose of the animation) is brought back at this rate (rad/s). */
  ease: 2.5,
  /** Tone changes are passed on in steps of this size. */
  step: 0.05,
  /** Share of their strength that people use once the fall is over. */
  lying: 0.15,
} as const;

const middle = new THREE.Quaternion();
const turn = new THREE.Quaternion();
const euler = new THREE.Euler();

interface Point {
  readonly x: number;
  readonly y: number;
  readonly z: number;
}

/** A limit that the first pose was beyond of: it closes in over the first moments. */
interface Slack {
  readonly joint: BallJoint;
  readonly axis: TurnAxis;
  readonly reach: number;
  /** Beyond the lower and the upper limit (rad). */
  low: number;
  high: number;
}

/** The joints of a ragdoll, their limits and the muscles that work against the fall. */
export class Muscles {
  private readonly balls: { joint: BallJoint; spec: BallJointSpec }[] = [];
  private readonly hinges: { joint: RevoluteImpulseJoint; spec: HingeSpec }[] = [];
  private readonly slack: Slack[] = [];
  private tone = 0;

  constructor(
    private readonly rapier: Rapier,
    private readonly world: World,
  ) {}

  /**
   * A ball joint. `above`: how the bones between the two parts are turned, `now`: how the child is turned against the bone
   * above it at the start.
   */
  ball(
    parent: RigidBody,
    child: RigidBody,
    anchor: Point,
    above: THREE.Quaternion,
    now: THREE.Quaternion,
    spec: BallJointSpec,
  ): BallJoint {
    const [x, y, z] = spec.middle;
    middle.setFromEuler(euler.set(x * DEG, y * DEG, z * DEG));
    turn.copy(middle).invert().multiply(now);
    const joint = new BallJoint(
      this.rapier,
      this.world,
      parent,
      child,
      anchor,
      middle.premultiply(above).normalize(),
    );
    const sign = turn.w < 0 ? -2 : 2;
    AXES.forEach((axis, i) => {
      const angle = sign * Math.asin(clamp(turn[axis], -1, 1));
      const reach = spec.reach[i] * DEG;
      const slack = {
        joint,
        axis,
        reach,
        low: Math.max(0, -angle - reach),
        high: Math.max(0, angle - reach),
      };
      joint.limit(axis, -reach - slack.low, reach + slack.high);
      if (slack.low + slack.high > 0) this.slack.push(slack);
    });
    this.balls.push({ joint, spec });
    return joint;
  }

  /** A hinge about the X axis of both parts. */
  hinge(parent: RigidBody, child: RigidBody, anchor: Point, spec: HingeSpec): RevoluteImpulseJoint {
    const { rapier } = this;
    const data = rapier.JointData.revolute(anchor, { x: 0, y: 0, z: 0 }, { x: 1, y: 0, z: 0 });
    data.limitsEnabled = true;
    data.limits = [spec.limits[0] * DEG, spec.limits[1] * DEG];
    const joint = this.world.createImpulseJoint(data, parent, child, true) as RevoluteImpulseJoint;
    joint.configureMotorModel(rapier.MotorModel.ForceBased);
    this.hinges.push({ joint, spec });
    return joint;
  }

  /**
   * `awake`: 0 = unconscious or dead, 1 = wide awake. `brace`: 1 in a fall (arms up, knees and elbows bent, chin on the chest),
   * 0 when it is over (arms and legs come down).
   */
  step(dt: number, awake: number, brace: number): void {
    for (let i = this.slack.length - 1; i >= 0; i--) {
      const s = this.slack[i];
      s.low = Math.max(0, s.low - MUSCLE.ease * dt);
      s.high = Math.max(0, s.high - MUSCLE.ease * dt);
      s.joint.limit(s.axis, -s.reach - s.low, s.reach + s.high);
      if (s.low + s.high === 0) this.slack.splice(i, 1);
    }
    const tone = awake * (MUSCLE.lying + (1 - MUSCLE.lying) * brace);
    if (tone === this.tone || (tone > 0 && Math.abs(tone - this.tone) < MUSCLE.step)) return;
    this.tone = tone;
    for (const { joint, spec } of this.balls) {
      const strength = spec.strength * tone;
      const stiffness = strength / MUSCLE.full;
      AXES.forEach((axis, i) => {
        const angle = spec.rest[i] + (spec.guard[i] - spec.rest[i]) * brace;
        joint.pull(axis, angle * DEG, stiffness, stiffness * MUSCLE.damping, strength);
      });
    }
    for (const { joint, spec } of this.hinges) {
      const strength = spec.strength * tone;
      const stiffness = strength / MUSCLE.full;
      const angle = spec.rest + (spec.guard - spec.rest) * brace;
      joint.configureMotorPosition(angle * DEG, stiffness, stiffness * MUSCLE.damping);
      joint.setMotorMaxForce(strength);
    }
  }
}
