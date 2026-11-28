import { DEG2RAD } from '../../core/math';
import type { Rng } from '../../core/rng';
import type { RecoilModel } from './weapon-def';

/**
 * Camera recoil: every shot adds a kick from the weapon's pattern (written in the fixed step);
 * the camera drains the pending kick at render rate, and once the trigger rests the accumulated
 * climb is pulled back. Angles are radians; + pitch = up, + yaw = right.
 */
export class RecoilState {
  /** Kick not yet applied to the camera. */
  pendingPitch = 0;
  pendingYaw = 0;
  /** Kick applied since the last recovery (what recovery pulls back). */
  climbPitch = 0;
  climbYaw = 0;
  /** Index into the yaw pattern; resets when the trigger rests. */
  shot = 0;
  /** Seconds since the last shot. */
  sinceShot = 10;
  /** Visual kick of the arms/weapon (0..1), decays quickly. */
  kick = 0;

  /** One shot of `model`; `scale` < 1 when aiming steadies the weapon. */
  fire(model: RecoilModel, rng: Rng, scale: number): void {
    const pattern = model.yaw.length > 0 ? model.yaw[this.shot % model.yaw.length] : 0;
    const yaw = (pattern + rng.range(-model.jitter, model.jitter)) * DEG2RAD * scale;
    const pitch = model.pitch * DEG2RAD * scale;
    this.pendingPitch += pitch;
    this.pendingYaw += yaw;
    this.shot++;
    this.sinceShot = 0;
    this.kick = Math.min(1, this.kick + model.kick);
  }

  /** Advances timers (fixed step). The pattern restarts after a pause in firing. */
  step(dt: number): void {
    this.sinceShot += dt;
    if (this.sinceShot > 0.35) this.shot = 0;
    this.kick = Math.max(0, this.kick - dt * 6);
  }

  /**
   * Camera delta for this frame (render rate): the kick eases in over a few frames, and after
   * firing stops the accumulated climb is recovered at `recovery` (fraction per second).
   */
  consume(dt: number, recovery: number, out: { pitch: number; yaw: number }): void {
    const ease = Math.min(1, dt * 30);
    const p = this.pendingPitch * ease;
    const y = this.pendingYaw * ease;
    this.pendingPitch -= p;
    this.pendingYaw -= y;
    this.climbPitch += p;
    this.climbYaw += y;
    out.pitch = p;
    out.yaw = y;
    if (this.sinceShot > 0.12) {
      const k = Math.min(1, recovery * dt);
      const rp = this.climbPitch * k;
      const ry = this.climbYaw * k * 0.5;
      this.climbPitch -= rp;
      this.climbYaw -= ry;
      out.pitch -= rp;
      out.yaw -= ry;
    }
  }

  reset(): void {
    this.pendingPitch = 0;
    this.pendingYaw = 0;
    this.climbPitch = 0;
    this.climbYaw = 0;
    this.shot = 0;
    this.kick = 0;
  }
}
