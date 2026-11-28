import type { EventBus, GameEvents } from '../core/events';
import type { VehicleDamage } from '../vehicles/damage/vehicle-damage';
import type { CombatFx } from './effects/combat-fx';
import type { Gunfire } from './gunfire';
import type { Hitscan } from './hitscan';
import { emptyHit, type Faction, type HitOutcome, type TargetRegistry } from './targets';
import { blastDamage } from './weapons/damage';

export interface BlastSpec {
  x: number;
  y: number;
  z: number;
  radius: number;
  /** Damage at the centre. */
  damage: number;
  weapon: string;
  attacker: number;
  faction: Faction | null;
  /** Push and damage vehicles too (grenades yes; a vehicle explosion already did its own). */
  vehicles: boolean;
  /** Draw the fireball (vehicle explosions draw their own). */
  effects: boolean;
}

export function emptyBlast(): BlastSpec {
  return {
    x: 0,
    y: 0,
    z: 0,
    radius: 9,
    damage: 150,
    weapon: 'grenade',
    attacker: -1,
    faction: null,
    vehicles: true,
    effects: true,
  };
}

/**
 * Blasts (grenades, exploding vehicles): damage falls off with distance and is cut by cover between
 * the centre and the victim's chest; close victims are knocked down and thrown, bodies are pushed,
 * vehicles are shoved and damaged (chain reactions), and the scene gets a fireball and a scorch.
 */
export class Explosions {
  private readonly hit = emptyHit();
  private readonly outcome: HitOutcome = { dealt: 0, killed: false, knockedDown: false };
  count = 0;

  constructor(
    private readonly targets: TargetRegistry,
    private readonly hitscan: Hitscan,
    private readonly gunfire: Gunfire,
    private readonly vehicleDamage: VehicleDamage | null,
    private readonly fx: CombatFx | null,
    private readonly bus: EventBus<GameEvents>,
    /** Ground height below a point (for the scorch mark), or null. */
    private readonly groundAt: (x: number, y: number, z: number) => number | null,
  ) {}

  detonate(b: BlastSpec): void {
    this.count++;
    if (b.effects) this.fx?.explosion(b.x, b.y, b.z, b.radius, this.groundAt(b.x, b.y + 0.5, b.z));
    if (b.vehicles) this.vehicleDamage?.blast(b.x, b.y, b.z, b.radius * 1.1, 0.55);
    const list = this.targets.list;
    for (let i = 0; i < list.length; i++) {
      const t = list[i];
      if (!t.hittable) continue;
      const p = t.view.root.position;
      const cy = p.y + (t.down ? 0.3 : t.height * 0.6);
      const dx = p.x - b.x;
      const dy = cy - b.y;
      const dz = p.z - b.z;
      const d = Math.hypot(dx, dy, dz);
      if (d >= b.radius) continue;
      const covered = !this.hitscan.clear(b.x, b.y + 0.3, b.z, p.x, cy, p.z);
      const damage = blastDamage(b.damage, b.radius, d, covered);
      if (damage <= 0.5 && t.alive) continue;
      const len = Math.max(0.3, Math.hypot(dx, dz));
      const hit = this.hit;
      hit.kind = 'blast';
      hit.weapon = b.weapon;
      hit.damage = t.vehicleId >= 0 ? damage * 0.5 : damage;
      hit.zone = 'torso';
      hit.hitbox = -1;
      hit.attacker = b.attacker;
      hit.attackerFaction = b.faction;
      hit.x = p.x;
      hit.y = cy;
      hit.z = p.z;
      hit.dx = dx / len;
      hit.dy = 0.5;
      hit.dz = dz / len;
      const falloff = 1 - d / b.radius;
      hit.push = (covered ? 2 : 4) + 9 * falloff;
      hit.knockdown = !covered && d < b.radius * 0.65;
      const wasAlive = t.alive;
      t.applyHit(hit, this.outcome);
      this.gunfire.report(t, wasAlive, hit, this.outcome, b.faction === 'player');
    }
    this.bus.emit('combat:explosion', {
      x: b.x,
      y: b.y,
      z: b.z,
      radius: b.radius,
      weapon: b.weapon,
      attacker: b.attacker,
    });
  }
}
