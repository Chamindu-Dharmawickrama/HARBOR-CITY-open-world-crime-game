export const BACK_OUT = {
  /** Slower than this (m/s) although it means to drive: something holds it. */
  slow: 0.8,
  /** Pressed against something for this long (s), or standing before something for this long, if not told otherwise. */
  pressed: 1.8,
  before: 2.5,
  /** … and once it has backed out in vain, it does not wait that long again. */
  again: 1.2,
  /** It backs up this far, farther with every try (m), and never for longer than this (s). */
  far: 2.8,
  farther: 1.2,
  time: 4,
  /** It leaves this much room behind it (m) and brakes this hard for it (m/s²). */
  room: 0.6,
  brake: 5,
  /** This far from where it was held (m) it is free, and the tries are forgotten. */
  free: 14,
} as const;

/**
 * A driver whose way is blocked: notices that the car does not move although it should, and backs up with the
 * wheels turned so that the nose swings to the side on which it wants to go on.
 */
export class BackOut {
  /** Backing up now. */
  active = false;
  /** The wheels while it does (−1 … 1, + = right). */
  steer = 0;
  /** How often it has backed out of this trouble. */
  tries = 0;
  /** Gives whoever stands in the way the time to go. */
  waiting = false;
  private time = 0;
  private pressed = 0;
  private waited = 0;
  /** Metres still to back up. */
  private left = 0;
  private x = 0;
  private z = 0;

  /**
   * One step of driving forwards at (x, z). `wants`: the driver means to drive on. `blocked`: they stand before
   * something, and give it `patience` seconds to go away. True: time to back up.
   */
  watch(
    dt: number,
    x: number,
    z: number,
    speed: number,
    wants: boolean,
    blocked = false,
    patience = 0,
  ): boolean {
    if (this.tries > 0 && Math.hypot(x - this.x, z - this.z) > BACK_OUT.free) this.tries = 0;
    const held = wants && Math.abs(speed) < BACK_OUT.slow;
    this.pressed = held && !blocked ? this.pressed + dt : Math.max(0, this.pressed - dt * 2);
    this.waited = held && blocked ? this.waited + dt : Math.max(0, this.waited - dt * 2);
    this.waiting = blocked && this.waited < patience;
    if (this.waiting) return false;
    return (
      this.pressed > BACK_OUT.pressed || this.waited > (this.tries > 0 ? BACK_OUT.again : BACK_OUT.before)
    );
  }

  /** Backs up from (x, z); the nose swings to the right (`side` 1), to the left (−1) or stays (0). */
  start(x: number, z: number, side: number): void {
    if (this.tries === 0) {
      this.x = x;
      this.z = z;
    }
    this.time = BACK_OUT.time;
    this.left = BACK_OUT.far + BACK_OUT.farther * this.tries;
    this.tries++;
    this.active = true;
    this.steer = -side;
  }

  /** Backs straight up for `seconds`, to make room for somebody. */
  back(seconds: number): void {
    this.time = this.active ? Math.max(this.time, seconds) : seconds;
    this.left = Infinity;
    this.active = true;
    this.steer = 0;
  }

  /** One step of backing up at `speed` (forwards +) with `room` metres behind. False: that was it. */
  step(dt: number, speed: number, room: number): boolean {
    this.time -= dt;
    const v = Math.min(0, speed);
    this.left += v * dt;
    if (this.time <= 0 || this.left <= 0 || room < BACK_OUT.room + (v * v) / (2 * BACK_OUT.brake))
      this.stop();
    return this.active;
  }

  stop(): void {
    this.active = false;
    this.pressed = this.waited = 0;
  }
}
