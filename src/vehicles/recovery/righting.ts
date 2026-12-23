import * as THREE from 'three';
import { supportOf, type QuatLike } from '../../core/attitude';
import { clamp01, lerp, smoothstep } from '../../core/math';
import type { VehicleBox } from './vehicle-box';

/** Where a vehicle's origin is and how it is turned. */
export interface VehiclePose {
  readonly position: THREE.Vector3;
  readonly rotation: THREE.Quaternion;
}

export const RIGHTING = {
  /** Rolling over takes this long, plus this much for a half turn (s). */
  base: 0.45,
  halfTurn: 0.95,
  /** Carried clear of the ground at the middle of the roll (m). */
  lift: 0.04,
  /** Angle (rad) from which either way round is as good: it rolls away from who pushes. */
  eitherWay: 2.4,
  /** Moving it to the road: fade to black, stay black, fade back (s). */
  fadeOut: 0.3,
  black: 0.15,
  fadeIn: 0.45,
} as const;

const rel = new THREE.Quaternion();
const middle = new THREE.Vector3();

/**
 * One vehicle on its way back onto its wheels. `roll`: tipped over where it lies — it turns about its
 * middle, which rises and falls so that the lowest edge stays on the ground, like a car being
 * heaved over. `move`: put on a clear spot elsewhere, behind a short fade when the player is in it.
 */
export class Righting {
  /** Seconds since it began. */
  time = 0;
  /** Seconds until it stands on its wheels again. */
  readonly length: number;
  private readonly axis = new THREE.Vector3(0, 0, 1);
  private readonly angle: number;
  private readonly fromMiddle = new THREE.Vector3();
  private readonly toMiddle = new THREE.Vector3();
  private readonly fromGround: number;
  private readonly toGround: number;
  /** `move`: the vehicle has been set down on the new spot. */
  placed = false;

  /**
   * @param pusher Horizontal position of whoever pushes (null: nobody); a car on its roof rolls away
   *   from them.
   */
  constructor(
    readonly kind: 'roll' | 'move',
    private readonly box: VehicleBox,
    private readonly from: VehiclePose,
    readonly to: VehiclePose,
    pusher: { readonly x: number; readonly z: number } | null,
  ) {
    this.centre(from, this.fromMiddle);
    this.centre(to, this.toMiddle);
    this.fromGround = this.fromMiddle.y - this.support(from.rotation);
    this.toGround = this.toMiddle.y - this.support(to.rotation);
    // The turn between the two poses, as an axis and an angle up to half a turn.
    rel.copy(from.rotation).invert().premultiply(to.rotation);
    if (rel.w < 0) rel.set(-rel.x, -rel.y, -rel.z, -rel.w);
    let angle = 2 * Math.acos(Math.min(1, rel.w));
    const s = Math.hypot(rel.x, rel.y, rel.z);
    if (s > 1e-5) this.axis.set(rel.x / s, rel.y / s, rel.z / s);
    if (pusher && angle > RIGHTING.eitherWay) {
      // Speed of the top edge along the way to the pusher: axis × up.
      const px = pusher.x - this.fromMiddle.x;
      const pz = pusher.z - this.fromMiddle.z;
      if (-this.axis.z * px + this.axis.x * pz > 0) {
        this.axis.negate();
        angle = Math.PI * 2 - angle;
      }
    }
    this.angle = angle;
    this.length =
      kind === 'roll'
        ? RIGHTING.base + (RIGHTING.halfTurn * angle) / Math.PI
        : RIGHTING.fadeOut + RIGHTING.black + RIGHTING.fadeIn;
  }

  get done(): boolean {
    return this.time >= this.length;
  }

  /** How dark the picture is for whoever sits in it, 0..1. */
  get cover(): number {
    if (this.kind === 'roll') return 0;
    const back = this.time - RIGHTING.fadeOut - RIGHTING.black;
    return back > 0 ? 1 - clamp01(back / RIGHTING.fadeIn) : clamp01(this.time / RIGHTING.fadeOut);
  }

  /** `move`: dark enough to set it down elsewhere. */
  get dark(): boolean {
    return this.kind === 'move' && this.time >= RIGHTING.fadeOut;
  }

  /** The pose of the roll right now. */
  pose(outPosition: THREE.Vector3, outRotation: THREE.Quaternion): void {
    const u = clamp01(this.time / this.length);
    const k = smoothstep(0, 1, u);
    outRotation.setFromAxisAngle(this.axis, this.angle * k).multiply(this.from.rotation);
    middle.lerpVectors(this.fromMiddle, this.toMiddle, k);
    middle.y =
      lerp(this.fromGround, this.toGround, k) +
      this.support(outRotation) +
      RIGHTING.lift * Math.sin(Math.PI * u);
    outPosition.set(0, -this.box.cy, -this.box.cz).applyQuaternion(outRotation).add(middle);
  }

  private support(q: QuatLike): number {
    return supportOf(q, this.box.hx, this.box.hy, this.box.hz);
  }

  private centre(pose: VehiclePose, out: THREE.Vector3): void {
    out.set(0, this.box.cy, this.box.cz).applyQuaternion(pose.rotation).add(pose.position);
  }
}
