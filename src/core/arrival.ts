/** Farther than this in one step is a jump: a respawn, a lift, a loaded game (m). */
const JUMP = 60;
/** Seconds of quick filling after a jump, while the picture still fades in. */
const AFTER_JUMP = 2;

/**
 * When may a street be filled at once, even where one can see it? In the first seconds of a session, and
 * again when the camera has jumped to another place. Otherwise things appear one by one and out of view.
 */
export class Arrival {
  private x = Number.NaN;
  private z = Number.NaN;

  /** `left`: seconds of quick filling from the start. */
  constructor(private left: number) {}

  get active(): boolean {
    return this.left > 0;
  }

  /** Where the camera is after another `dt` seconds. True if it has jumped there. */
  update(x: number, z: number, dt: number): boolean {
    const jumped = (x - this.x) ** 2 + (z - this.z) ** 2 > JUMP * JUMP;
    this.x = x;
    this.z = z;
    this.left = jumped ? Math.max(this.left, AFTER_JUMP) : this.left - dt;
    return jumped;
  }
}
