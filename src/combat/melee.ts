import { DEG2RAD, wrapAngle } from '../core/math';
import type { Gunfire } from './gunfire';
import { hitboxZone } from './hitboxes/hitbox-set';
import type { Hitscan } from './hitscan';
import { emptyHit, type CombatTarget, type Faction, type HitOutcome, type TargetRegistry } from './targets';
import type { MeleeStrike } from './weapons/weapon-def';

/** Sample points across a swing: angles across the arc × distances × heights. */
const ARC_SAMPLES = 7;
const REACH_SAMPLES = [0.45, 0.75, 1] as const;
/** Heights as a fraction of the attacker's height (head, chest, belly). */
const HEIGHTS = [0.88, 0.7, 0.55] as const;
const SAMPLE_RADIUS = 0.17;

const centre = { x: 0, y: 0, z: 0 };

/**
 * Sneak takedowns: a player strike on an unaware fighter from behind (the attacker outside this
 * angle from the victim's facing, radians) deals `damage` (enough for any ordinary fighter; bosses
 * survive it).
 */
export const SNEAK = { behind: 1.9, damage: 300 } as const;

/** True when (ax, az) stands behind a character at (x, z) facing `yaw` (yaw 0 = +Z). */
export function isBehind(x: number, z: number, yaw: number, ax: number, az: number): boolean {
  const dx = ax - x;
  const dz = az - z;
  if (dx * dx + dz * dz < 1e-6) return false;
  return Math.abs(wrapAngle(Math.atan2(dx, dz) - yaw)) > SNEAK.behind;
}

/** Decides whether a player strike is a takedown (the victim has not noticed the player). */
export type SneakCheck = (target: CombatTarget, swing: MeleeSwing) => boolean;

/** The swing of one strike. */
export interface MeleeSwing {
  attacker: CombatTarget | null;
  faction: Faction;
  /** Attacker feet and facing (yaw 0 = +Z) and height. */
  x: number;
  y: number;
  z: number;
  yaw: number;
  height: number;
  strike: MeleeStrike;
  weapon: string;
  /** Damage multiplier (difficulty for AI attackers). */
  damageScale?: number;
  /** false: even the finishing blow leaves the target standing. */
  knockdown?: boolean;
}

/**
 * Melee hits: a strike sweeps small spheres along its arc (several distances and heights in
 * front of the attacker) against the per-bone hitboxes of nearby characters. The target nearest
 * the centre of the swing is hit once — never through a wall. Finishers knock the victim down.
 */
export class Melee {
  private readonly hit = emptyHit();
  private readonly outcome: HitOutcome = { dealt: 0, killed: false, knockedDown: false };
  hits = 0;
  takedowns = 0;
  /** Injected by the game (it knows who is unaware); null: no takedowns. */
  sneak: SneakCheck | null = null;

  constructor(
    private readonly targets: TargetRegistry,
    private readonly hitscan: Hitscan,
    private readonly gunfire: Gunfire,
  ) {}

  /** Finds the target the swing connects with (without hitting it), or null. */
  find(s: MeleeSwing, out: { hitbox: number }): CombatTarget | null {
    const reach = s.strike.reach * (s.height / 1.8);
    const halfArc = (s.strike.arc * DEG2RAD) / 2;
    let best: CombatTarget | null = null;
    let bestAngle = Infinity;
    const list = this.targets.list;
    for (let i = 0; i < list.length; i++) {
      const t = list[i];
      if (t === s.attacker || !t.alive || !t.hittable || t.down || t.vehicleId >= 0) continue;
      const p = t.view.root.position;
      const dx = p.x - s.x;
      const dz = p.z - s.z;
      const d2 = dx * dx + dz * dz;
      if (d2 > (reach + 0.8) ** 2 || Math.abs(p.y - s.y) > 1.5) continue;
      const angle = Math.abs(wrapAngle(Math.atan2(dx, dz) - s.yaw));
      if (angle > halfArc + 0.6 || angle >= bestAngle) continue;
      t.hitboxes.update();
      let found = -1;
      for (let a = 0; a < ARC_SAMPLES && found < 0; a++) {
        const yaw = s.yaw - halfArc + (2 * halfArc * a) / (ARC_SAMPLES - 1);
        const sx = Math.sin(yaw);
        const sz = Math.cos(yaw);
        for (const r of REACH_SAMPLES) {
          for (const h of HEIGHTS) {
            found = t.hitboxes.overlapSphere(
              s.x + sx * reach * r,
              s.y + s.height * h,
              s.z + sz * reach * r,
              SAMPLE_RADIUS,
            );
            if (found >= 0) break;
          }
          if (found >= 0) break;
        }
      }
      if (found < 0) continue;
      // Not through walls: chest to the hitbox.
      t.hitboxes.centre(found, centre);
      if (
        !this.hitscan.clear(
          s.x,
          s.y + s.height * 0.72,
          s.z,
          centre.x,
          centre.y,
          centre.z,
          s.attacker?.body ?? undefined,
        )
      )
        continue;
      best = t;
      bestAngle = angle;
      out.hitbox = found;
    }
    return best;
  }

  /** Performs the strike. Returns the target hit (or null). */
  swing(s: MeleeSwing): CombatTarget | null {
    const pick = { hitbox: -1 };
    const target = this.find(s, pick);
    if (!target) return null;
    const p = target.view.root.position;
    const dx = p.x - s.x;
    const dz = p.z - s.z;
    const len = Math.hypot(dx, dz) || 1;
    const hit = this.hit;
    hit.kind = 'melee';
    hit.weapon = s.weapon;
    hit.zone = hitboxZone(pick.hitbox);
    hit.hitbox = pick.hitbox;
    // Head blows hurt more; limbs less.
    hit.damage =
      s.strike.damage *
      (s.damageScale ?? 1) *
      (hit.zone === 'head' ? 1.35 : hit.zone === 'arm' || hit.zone === 'leg' ? 0.8 : 1);
    hit.attacker = s.attacker?.id ?? -1;
    hit.attackerFaction = s.faction;
    target.hitboxes.centre(pick.hitbox, centre);
    hit.x = centre.x;
    hit.y = centre.y;
    hit.z = centre.z;
    hit.dx = dx / len;
    hit.dy = 0;
    hit.dz = dz / len;
    hit.push = s.strike.push;
    hit.knockdown = s.strike.knockdown && s.knockdown !== false;
    if (s.faction === 'player' && this.sneak?.(target, s)) {
      hit.damage = Math.max(hit.damage, SNEAK.damage);
      hit.knockdown = true;
      this.takedowns++;
    }
    const wasAlive = target.alive;
    target.applyHit(hit, this.outcome);
    this.gunfire.report(target, wasAlive, hit, this.outcome, s.faction === 'player');
    this.hits++;
    return target;
  }
}
