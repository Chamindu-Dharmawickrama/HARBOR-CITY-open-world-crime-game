import { clamp } from '../core/math';
import type { HitReactZone } from './anim/animator';

export const INJURY = {
  /** A blow to a leg that takes this share of full health hurts it; so bad it is at least, and that much more per share. */
  leg: 0.08,
  least: 0.5,
  more: 1.5,
  /** Hurt less than this (0..1) nobody limps; this is what gets better per second. */
  limps: 0.2,
  heals: 1 / 50,
  /** Limping they do this share less of their pace, and never more than `top` m/s, less `topLess` with a leg at its worst. */
  slower: 0.35,
  top: 3.1,
  topLess: 1.2,
  /** One blow of this share of full health, or this little health left, and they cannot get up for a while. */
  severe: 0.45,
  weak: 0.3,
  /** They lie there for so long (s); with somebody at their side the time runs this much faster per helper. */
  laidUp: [30, 50],
  help: 3,
  /** Back on their feet the worse leg is at least this bad. */
  after: 0.7,
  /** Legs are hurt by a fall from here on (m). */
  fall: 2.5,
} as const;

/** What blows, crashes and falls have left behind: a hurt leg that gets better, or so much that they stay down. */
export class Injury {
  /** Cannot get up for now. */
  severe = false;
  /** How bad each leg is (0..1). */
  private left = 0;
  private right = 0;

  /** The leg they spare: 1 = the left one, −1 = the right one, 0 = none (as in `AnimatorInput.limp`). */
  get limp(): -1 | 0 | 1 {
    if (Math.max(this.left, this.right) < INJURY.limps) return 0;
    return this.left >= this.right ? 1 : -1;
  }

  /** The speed they manage when they want to go at `speed` (m/s). */
  slowed(speed: number): number {
    if (this.limp === 0) return speed;
    const k = Math.max(this.left, this.right);
    return Math.min(speed * (1 - INJURY.slower * k), INJURY.top - INJURY.topLess * k);
  }

  /** A blow at `zone` that took `share` of their full health. */
  blow(zone: HitReactZone, share: number): void {
    if (share < INJURY.leg) return;
    const bad = clamp(INJURY.least + share * INJURY.more, 0, 1);
    if (zone === 'legL') this.left = Math.max(this.left, bad);
    else if (zone === 'legR') this.right = Math.max(this.right, bad);
  }

  /** On their feet again after they lay there. */
  recover(): void {
    if (!this.severe) return;
    this.severe = false;
    if (this.right > this.left) this.right = Math.max(this.right, INJURY.after);
    else this.left = Math.max(this.left, INJURY.after);
  }

  step(dt: number): void {
    if (this.severe) return;
    this.left = Math.max(0, this.left - INJURY.heals * dt);
    this.right = Math.max(0, this.right - INJURY.heals * dt);
  }
}
