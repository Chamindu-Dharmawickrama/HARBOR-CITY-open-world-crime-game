import { INJURY } from '../../characters/injury';
import { clamp } from '../../core/math';
import type { CrashInjuries } from '../../save/settings-store';
import type { VehicleDef } from '../vehicle-def';
import type { Harm } from './harm';

/**
 * What a crash does to the people in a vehicle. Blows are changes of its speed (km/h), as in `DAMAGE`; injuries are
 * shares of full health. All of it is much milder than real life, where few survive a wall at 100 km/h.
 */
export const OCCUPANTS = {
  /** Belted, in a sedan, hit from the front: unhurt up to `from`; at `severeAt` it takes `severe`, beyond it more and more. */
  from: 40,
  severeAt: 100,
  severe: INJURY.severe,
  growth: 1.3,
  /** A blow is weaker for them than it looks when it comes from behind (backrests) or from below (springs). */
  behind: 1.15,
  below: 1.15,
  /** A side or a roof that is pushed in protects this much less, the far side only this much. */
  nearSide: 0.3,
  farSide: 0.1,
  roof: 0.3,
  /** Less than this is nothing. */
  least: 0.01,
  /** From here on they are dazed, for so long (s; more the worse it is); from `severe` on they are out for this long. */
  dazed: 0.12,
  dazedFor: [4, 12],
  outFor: [35, 55],
  /** Blows within this time (s) are one crash. */
  together: 0.5,
} as const;

/**
 * How badly crashes hurt the player, by the setting (other people are always hurt as in `mild`): injuries are multiplied
 * by `scale`, one crash never takes more than `most`, and they are dazed no longer than `daze` (s).
 */
export const PLAYER_INJURIES: Readonly<Record<CrashInjuries, { scale: number; most: number; daze: number }>> =
  {
    off: { scale: 0, most: 0, daze: 0 },
    mild: { scale: 1, most: 0.85, daze: 2.2 },
    real: { scale: 1.7, most: 2, daze: 3.5 },
  };

/**
 * Share of full health that a blow (km/h) costs somebody in this vehicle. It is pushed along (x, y, z), in its own axes:
 * pushed back it was hit in front, pushed to the right (−X) on its left. `seat`: which side they sit on (> 0: left).
 */
export function injuryFrom(
  def: VehicleDef,
  harm: Harm,
  blow: number,
  x: number,
  y: number,
  z: number,
  seat: number,
): number {
  const near = x < 0 === seat > 0;
  const side = 1 - (near ? OCCUPANTS.nearSide : OCCUPANTS.farSide) * (x < 0 ? harm.left : harm.right);
  const upright = y < 0 ? 1 - OCCUPANTS.roof * harm.roof : OCCUPANTS.below;
  const along = z < 0 ? 1 : OCCUPANTS.behind;
  const [xx, yy, zz] = [x * x, y * y, z * z];
  const protection = (def.protection * (xx * side + yy * upright + zz * along)) / (xx + yy + zz || 1);
  const { from, severeAt, severe, growth, least } = OCCUPANTS;
  const felt = (blow / protection - from) / (severeAt - from);
  if (felt <= 0) return 0;
  const share = severe * felt ** growth;
  return share < least ? 0 : share;
}

/** How long somebody is dazed by an injury (s), between `shortest` and `longest`. */
export function dazedFor(share: number, shortest: number, longest: number): number {
  const { dazed, severe } = OCCUPANTS;
  return share < dazed
    ? 0
    : shortest + (longest - shortest) * clamp((share - dazed) / (severe - dazed), 0, 1);
}

/** One crash is often several blows in a row: a later one counts only as far as it is worse than those before. */
export class CrashBlows {
  private readonly worst = new Map<number, { share: number; until: number }>();

  /** `now`: simulated seconds. */
  constructor(private readonly now: () => number) {}

  /** What a blow that costs `share` adds for this person. */
  add(person: number, share: number): number {
    const now = this.now();
    for (const [id, w] of this.worst) if (w.until < now) this.worst.delete(id);
    if (share <= 0) return 0;
    const before = this.worst.get(person)?.share ?? 0;
    this.worst.set(person, { share: Math.max(before, share), until: now + OCCUPANTS.together });
    return Math.max(0, share - before);
  }
}
