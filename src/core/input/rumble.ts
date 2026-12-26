/** Makes a controller shake for `seconds`: the heavy and the light motor, each 0 … 1. */
export type Vibrate = (strong: number, weak: number, seconds: number) => void;

/**
 * Vibration of the controller. A controller plays one effect at a time, and a new one ends the last: so a light touch must
 * not cut off what is left of a crash.
 */
export class Rumble {
  on = true;
  private until = 0;
  private force = 0;

  constructor(private readonly vibrate: Vibrate) {}

  /** One effect at `now` (simulated s). */
  pulse(strong: number, weak: number, seconds: number, now: number): void {
    const force = Math.max(strong, weak);
    if (!this.on || force <= 0 || (now < this.until && force <= this.force)) return;
    this.force = force;
    this.until = now + seconds;
    this.vibrate(Math.min(1, strong), Math.min(1, weak), seconds);
  }

  /** Silent at once (menus). */
  stop(): void {
    if (this.force > 0) this.vibrate(0, 0, 0);
    this.force = this.until = 0;
  }
}
