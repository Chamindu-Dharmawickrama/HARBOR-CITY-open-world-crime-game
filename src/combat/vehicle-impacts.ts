import type { VehicleManager } from '../vehicles/vehicle-manager';
import type { Gunfire } from './gunfire';
import { emptyHit, type CombatTarget, type HitOutcome, type TargetRegistry } from './targets';

export const VEHICLE_HIT = {
  /** Below this closing speed (m/s) a vehicle only shoves. */
  knockSpeed: 3.5,
  /** Damage = speed² × this. */
  damagePerSpeed2: 0.7,
  /** Margin around the body box where contact counts (m) — before the solver separates them. */
  margin: 0.38,
} as const;

/**
 * Vehicles running into characters that move on their own (the player on foot, fighters): an
 * oriented-box test against each moving vehicle knocks them down as ragdolls with damage by
 * speed. Crowd pedestrians are handled by the crowd itself.
 */
export class VehicleImpacts {
  private readonly hit = emptyHit();
  private readonly outcome: HitOutcome = { dealt: 0, killed: false, knockedDown: false };
  /** Per target: seconds before it can be struck again. */
  private readonly cooldown = new Map<CombatTarget, number>();
  strikes = 0;

  constructor(
    private readonly vehicles: VehicleManager,
    private readonly targets: TargetRegistry,
    private readonly gunfire: Gunfire,
    /** Which targets this system handles. */
    private readonly applies: (t: CombatTarget) => boolean,
  ) {}

  fixedUpdate(dt: number): void {
    for (const [t, left] of this.cooldown) {
      if (left - dt <= 0) this.cooldown.delete(t);
      else this.cooldown.set(t, left - dt);
    }
    const list = this.targets.list;
    for (const v of this.vehicles.vehicles) {
      const speed = v.sim.speed;
      if (speed < 1.5 || v.def.kind === 'boat') continue;
      const tr = v.sim.body.translation();
      const q = v.sim.body.rotation();
      const fx = 2 * (q.x * q.z + q.w * q.y);
      const fz = 1 - 2 * (q.x * q.x + q.y * q.y);
      const lx = 1 - 2 * (q.y * q.y + q.z * q.z);
      const lz = 2 * (q.x * q.z - q.w * q.y);
      const front = v.def.length - v.def.rearOverhang - v.def.wheelbase / 2;
      const rear = v.def.rearOverhang + v.def.wheelbase / 2;
      const half = v.def.width / 2;
      const reach = v.def.length + 2;
      const lv = v.sim.body.linvel();
      for (let i = 0; i < list.length; i++) {
        const t = list[i];
        if (!t.alive || t.down || t.vehicleId >= 0 || !t.hittable || this.cooldown.has(t) || !this.applies(t))
          continue;
        const p = t.view.root.position;
        const rx = p.x - tr.x;
        const rz = p.z - tr.z;
        if (rx * rx + rz * rz > reach * reach) continue;
        const dy = p.y - tr.y;
        if (dy < -1 || dy > v.def.height) continue;
        const along = rx * fx + rz * fz;
        const across = rx * lx + rz * lz;
        const m = VEHICLE_HIT.margin;
        if (along > front + m || along < -rear - m || Math.abs(across) > half + m) continue;
        // Closing speed toward the character.
        const len = Math.hypot(rx, rz) || 1;
        const closing = -(lv.x * rx + lv.z * rz) / len;
        if (closing < VEHICLE_HIT.knockSpeed * 0.6 && speed < VEHICLE_HIT.knockSpeed) continue;
        this.strike(t, lv.x, lv.z, speed);
      }
    }
  }

  private strike(t: CombatTarget, vx: number, vz: number, speed: number): void {
    const hit = this.hit;
    const s = Math.max(0.1, Math.hypot(vx, vz));
    hit.kind = 'vehicle';
    hit.weapon = 'vehicle';
    hit.damage = speed < VEHICLE_HIT.knockSpeed ? 2 : speed * speed * VEHICLE_HIT.damagePerSpeed2;
    hit.zone = 'torso';
    hit.hitbox = -1;
    hit.attacker = -1;
    hit.attackerFaction = null;
    const p = t.view.root.position;
    hit.x = p.x;
    hit.y = p.y + 1;
    hit.z = p.z;
    hit.dx = vx / s;
    hit.dy = 0.3;
    hit.dz = vz / s;
    hit.push = speed * 0.85;
    hit.knockdown = speed >= VEHICLE_HIT.knockSpeed;
    const wasAlive = t.alive;
    t.applyHit(hit, this.outcome);
    this.gunfire.report(t, wasAlive, hit, this.outcome, false);
    this.cooldown.set(t, 1.5);
    this.strikes++;
  }
}
