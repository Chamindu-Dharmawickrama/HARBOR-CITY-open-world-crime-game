import type { EventBus, GameEvents } from '../../core/events';
import type { Rng } from '../../core/rng';
import type { VehicleDamage } from '../../vehicles/damage/vehicle-damage';
import type { VehicleManager } from '../../vehicles/vehicle-manager';
import type { CombatFx } from '../effects/combat-fx';
import type { Gunfire } from '../gunfire';
import { emptyHit, type Faction, type HitOutcome, type TargetRegistry } from '../targets';
import { FireField, patchStrength, type FireGroundProbe } from './fire-field';

/** Seconds between fire damage ticks. */
const TICK = 0.25;

/**
 * Burning ground from molotovs: owns the fire field, hurts whoever stands in it (characters
 * panic out of it on their own), sets vehicles parked over it alight, and draws the flames.
 */
export class FireSystem {
  readonly field = new FireField();
  private tickTimer = 0;
  private fxTimer = 0;
  private readonly hit = emptyHit();
  private readonly outcome: HitOutcome = { dealt: 0, killed: false, knockedDown: false };
  /** Who started each fire (damage attribution), by ignition. */
  private attacker = -1;
  private faction: Faction | null = null;
  /** Damage per second at full strength. */
  dps = 22;

  constructor(
    private readonly targets: TargetRegistry,
    private readonly gunfire: Gunfire,
    private readonly vehicles: VehicleManager | null,
    private readonly vehicleDamage: VehicleDamage | null,
    private readonly fx: CombatFx | null,
    private readonly bus: EventBus<GameEvents>,
    private readonly rng: Rng,
    private readonly probe: FireGroundProbe,
  ) {}

  /** A molotov broke at (x, y, z): ignite the ground below it. */
  ignite(x: number, y: number, z: number, attacker: number, faction: Faction | null, dps: number): boolean {
    const ground = this.probe(x, z, y + 0.6);
    if (ground === null) return false;
    this.attacker = attacker;
    this.faction = faction;
    this.dps = dps;
    this.field.ignite(x, ground, z, this.rng);
    this.bus.emit('combat:fire', { x, y: ground, z, attacker });
    return true;
  }

  fixedUpdate(dt: number): void {
    const field = this.field;
    if (field.patches.length === 0) return;
    field.step(dt, this.rng, this.probe);
    this.tickTimer -= dt;
    if (this.tickTimer > 0) return;
    this.tickTimer = TICK;
    const list = this.targets.list;
    for (let i = 0; i < list.length; i++) {
      const t = list[i];
      if (!t.hittable || t.vehicleId >= 0) continue;
      const p = t.view.root.position;
      const s = field.strengthAt(p.x, p.y, p.z, 0.25);
      if (s <= 0.05) continue;
      const hit = this.hit;
      hit.kind = 'fire';
      hit.weapon = 'molotov';
      hit.damage = this.dps * TICK * s;
      hit.zone = 'leg';
      hit.hitbox = -1;
      hit.attacker = this.attacker;
      hit.attackerFaction = this.faction;
      hit.x = p.x;
      hit.y = p.y + 0.3;
      hit.z = p.z;
      hit.dx = 0;
      hit.dy = 1;
      hit.dz = 0;
      hit.push = 0.5;
      hit.knockdown = false;
      const wasAlive = t.alive;
      t.applyHit(hit, this.outcome);
      this.gunfire.report(t, wasAlive, hit, this.outcome, this.faction === 'player');
    }
    if (this.vehicles && this.vehicleDamage) {
      for (const v of this.vehicles.vehicles) {
        if (v.wrecked) continue;
        const t = v.sim.body.translation();
        const s = field.strengthAt(t.x, t.y, t.z, v.def.width * 0.5);
        if (s > 0.2) this.vehicleDamage.damage(v, v.def.durability * 0.03 * s);
      }
    }
  }

  /** Render: flames for every patch (a few emissions per second each). */
  renderUpdate(dt: number): void {
    const fx = this.fx;
    if (!fx || this.field.patches.length === 0) return;
    this.fxTimer -= dt;
    if (this.fxTimer > 0) return;
    this.fxTimer = 1 / 18;
    for (const p of this.field.patches) {
      const s = patchStrength(p);
      if (s > 0.05) fx.flames(p.x, p.y, p.z, p.radius, s);
    }
  }

  clear(): void {
    this.field.clear();
  }
}
