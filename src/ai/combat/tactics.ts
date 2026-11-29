import { clamp01 } from '../../core/math';
import { MORALE } from './morale';

/** What a fighter can do in a fight (chosen by utility inside the combat state). */
export type Tactic =
  'cover' | 'peek' | 'flank' | 'grenade' | 'rush' | 'search' | 'shoot' | 'retreat' | 'surrender' | 'arrest';

export const TACTICS: readonly Tactic[] = [
  'cover',
  'peek',
  'flank',
  'grenade',
  'rush',
  'search',
  'shoot',
  'retreat',
  'surrender',
  'arrest',
];

/** Everything the utility scores look at (filled by the brain each decision). */
export interface TacticContext {
  /** Fractions 0..1. */
  health: number;
  morale: number;
  ammo: number;
  /** Distance to the target's last known position (m) and preferred range. */
  distance: number;
  range: number;
  targetVisible: boolean;
  /** Seconds since the target was last seen. */
  sinceSeen: number;
  /** Seconds the target has been out of sight while its position is known (hiding in cover). */
  targetHidden: number;
  inCover: boolean;
  coverAvailable: boolean;
  flankAvailable: boolean;
  /** 0..1: recent near misses and hits. */
  suppressed: number;
  grenades: number;
  /** Seconds until the squad may throw again. */
  grenadeCooldown: number;
  /** A squad mate is near the target (no grenades). */
  allyNearTarget: boolean;
  /** Squad mates still fighting, and how many of them are flanking now. */
  allies: number;
  flankers: number;
  aggressive: boolean;
  melee: boolean;
  surrenders: boolean;
  /** Under orders to arrest, not to shoot (police at low heat): close in with the weapon raised. */
  arrest: boolean;
}

export function emptyTacticContext(): TacticContext {
  return {
    health: 1,
    morale: 1,
    ammo: 1,
    distance: 20,
    range: 16,
    targetVisible: false,
    sinceSeen: 0,
    targetHidden: 0,
    inCover: false,
    coverAvailable: false,
    flankAvailable: false,
    suppressed: 0,
    grenades: 0,
    grenadeCooldown: 0,
    allyNearTarget: false,
    allies: 0,
    flankers: 0,
    aggressive: false,
    melee: false,
    surrenders: true,
    arrest: false,
  };
}

/** Utility of every tactic (higher is better; ≤ 0 = not an option). */
export function scoreTactics(c: TacticContext, out: Record<Tactic, number>): void {
  const breaking = c.morale < MORALE.retreat;
  const broken = c.morale < MORALE.surrender;
  out.surrender = broken && c.surrenders && c.distance < 16 && c.targetVisible ? 3 : 0;
  out.retreat = breaking ? 1.6 + (MORALE.retreat - c.morale) * 4 + (1 - c.health) * 0.5 : 0;
  if (broken && !c.surrenders) out.retreat += 1;
  out.arrest = 0;
  // Arrest orders: walk up to the target with the weapon raised; nothing else (except running
  // away when the nerve breaks).
  if (c.arrest) {
    out.arrest = breaking ? 0 : 2.4;
    out.surrender = 0;
    out.cover = 0;
    out.peek = 0;
    out.flank = 0;
    out.grenade = 0;
    out.rush = 0;
    out.shoot = 0;
    out.search = !c.targetVisible && c.sinceSeen > 4 && !breaking ? 2.6 : 0;
    return;
  }
  // Melee fighters just close in.
  if (c.melee) {
    out.rush = breaking ? 0 : 2.2;
    out.cover = 0;
    out.peek = 0;
    out.flank = 0;
    out.grenade = 0;
    out.shoot = 0;
    out.search = !c.targetVisible && c.sinceSeen > 4 ? 1.2 : 0;
    return;
  }
  out.cover = !c.inCover && c.coverAvailable ? 1.1 + c.suppressed * 0.9 + (c.targetVisible ? 0.3 : 0) : 0;
  out.peek = c.inCover ? 1.15 - c.suppressed * 0.2 : 0;
  // Flank a target that has been hiding: one flanker at a time unless the squad is big.
  const flankSlots = c.allies >= 3 ? 2 : 1;
  out.flank =
    c.flankAvailable && !breaking && c.morale >= 0.4 && c.targetHidden > 3 && c.flankers < flankSlots
      ? 1.25 + clamp01((c.targetHidden - 3) / 8) * 0.8 + (c.allies > 0 ? 0.2 : 0)
      : 0;
  out.grenade =
    c.grenades > 0 &&
    c.grenadeCooldown <= 0 &&
    c.targetHidden > 2.5 &&
    c.distance > 7 &&
    c.distance < 32 &&
    !c.allyNearTarget
      ? 1.5 + clamp01((c.targetHidden - 2.5) / 5) * 0.6
      : 0;
  const close = c.distance < Math.max(6, c.range * 0.7);
  out.rush =
    !breaking &&
    (c.aggressive || (c.morale > 0.72 && c.health > 0.6)) &&
    (close || (c.aggressive && c.targetHidden > 4))
      ? 1 + (c.aggressive ? 0.6 : 0) + (c.coverAvailable ? 0 : 0.4)
      : 0;
  out.search =
    !c.targetVisible && c.sinceSeen > 6 && !breaking ? 0.9 + clamp01((c.sinceSeen - 6) / 10) * 0.8 : 0;
  out.shoot = c.targetVisible && c.ammo > 0 ? (c.coverAvailable ? 0.5 : 0.95) : 0;
}

/**
 * The tactic to follow: the best score, with a bonus for the current one so decisions do not
 * flap between two close options.
 */
export function chooseTactic(
  scores: Record<Tactic, number>,
  current: Tactic | null,
  stickiness = 0.25,
): Tactic | null {
  let best: Tactic | null = null;
  let bestScore = 0;
  for (const t of TACTICS) {
    const s = scores[t] + (t === current && scores[t] > 0 ? stickiness : 0);
    if (s > bestScore) {
      bestScore = s;
      best = t;
    }
  }
  return best;
}

export function emptyScores(): Record<Tactic, number> {
  return {
    cover: 0,
    peek: 0,
    flank: 0,
    grenade: 0,
    rush: 0,
    search: 0,
    shoot: 0,
    retreat: 0,
    surrender: 0,
    arrest: 0,
  };
}
