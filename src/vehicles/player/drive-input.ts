/** Tuning for the player's driving inputs (keyboard keys are all-or-nothing; sticks are not). */
export const DRIVE_INPUT = {
  /** Keyboard: seconds from centre to full lock at a standstill, and from `fastSpeed` up. */
  steerInSlow: 0.18,
  steerInFast: 0.5,
  /** Keyboard: seconds from full lock back to centre (releasing, or reversing through centre). */
  steerOutSlow: 0.1,
  steerOutFast: 0.2,
  /** Speed (m/s) from which the high-speed steering rates and stick curve apply in full. */
  fastSpeed: 40,
  /** Stick: response exponent at speed (1 = linear): small deflections steer finely when fast. */
  stickCurveFast: 1.8,
  /** Stick: smoothing time constant, seconds. */
  stickSmoothing: 0.04,
  /** Keyboard: seconds for the accelerator to go from 0 to full (released at once). */
  throttleRise: 0.1,
} as const;

/** Raw driver inputs: steer −1..1 (+ = right), throttle and brake 0..1. */
export interface DriveInputRaw {
  steer: number;
  throttle: number;
  brake: number;
}

function moveToward(value: number, target: number, step: number): number {
  if (value < target) return Math.min(target, value + step);
  return Math.max(target, value - step);
}

/**
 * Turns the player's raw controls into smooth vehicle controls. Keyboard steering ramps toward
 * full lock (slower at speed, so a tap is a small correction rather than a full-lock jerk) and
 * returns to centre quicker than it turns in, also when the other key reverses it through
 * centre. A stick keeps its position but gets a response curve that grows with speed. The
 * accelerator key rises over a few frames; the brake always acts at once.
 */
export class DriveInputShaper {
  steer = 0;
  throttle = 0;
  brake = 0;

  reset(): void {
    this.steer = 0;
    this.throttle = 0;
    this.brake = 0;
  }

  update(raw: DriveInputRaw, analog: boolean, speed: number, dt: number): void {
    const t = DRIVE_INPUT;
    const fast = Math.min(1, Math.abs(speed) / t.fastSpeed);
    const target = Math.max(-1, Math.min(1, raw.steer));
    if (analog) {
      const exponent = 1 + (t.stickCurveFast - 1) * fast;
      const shaped = Math.sign(target) * Math.pow(Math.abs(target), exponent);
      this.steer += (shaped - this.steer) * (1 - Math.exp(-dt / t.stickSmoothing));
      this.throttle = Math.max(0, Math.min(1, raw.throttle));
    } else {
      this.steer = this.rampSteer(target, fast, dt);
      const throttle = Math.max(0, Math.min(1, raw.throttle));
      this.throttle =
        throttle < this.throttle ? throttle : moveToward(this.throttle, throttle, dt / t.throttleRise);
    }
    this.brake = Math.max(0, Math.min(1, raw.brake));
  }

  private rampSteer(target: number, fast: number, dt: number): number {
    const t = DRIVE_INPUT;
    const inTime = t.steerInSlow + (t.steerInFast - t.steerInSlow) * fast;
    const outTime = t.steerOutSlow + (t.steerOutFast - t.steerOutSlow) * fast;
    let s = this.steer;
    let remaining = dt;
    // Back toward centre first (released, eased off, or reversed through centre) at the return rate…
    const sameSide = Math.sign(target) === Math.sign(s);
    if (s !== 0 && (!sameSide || Math.abs(target) < Math.abs(s))) {
      const goal = sameSide ? target : 0;
      const distance = Math.abs(s - goal);
      const reach = remaining / outTime;
      if (reach >= distance) {
        s = goal;
        remaining -= distance * outTime;
      } else {
        s = moveToward(s, goal, reach);
        remaining = 0;
      }
    }
    // …then out toward the requested lock at the turn-in rate.
    if (remaining > 0 && s !== target) s = moveToward(s, target, remaining / inTime);
    return s;
  }
}
