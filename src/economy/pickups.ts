/** Health and armour packs, weapons (with rounds) and dropped cash. */
export type PickupKind = 'health' | 'armor' | 'weapon' | 'cash';

export interface PickupSpec {
  readonly kind: PickupKind;
  readonly x: number;
  readonly y: number;
  readonly z: number;
  /** Health / armour points, rounds (weapons) or dollars. */
  readonly amount: number;
  /** Weapon id ('weapon' pickups). */
  readonly weapon?: string;
  /** Placed pickups come back this long after being taken (s). */
  readonly respawn?: number;
  /** Dropped pickups vanish after this long (s). */
  readonly ttl?: number;
}

export interface Pickup {
  readonly id: number;
  readonly kind: PickupKind;
  readonly x: number;
  readonly y: number;
  readonly z: number;
  readonly amount: number;
  readonly weapon: string;
  /** Placed (respawns) or dropped (expires). */
  readonly placed: boolean;
  readonly respawn: number;
  /** Showing and collectable. */
  active: boolean;
  /** Placed: seconds until it is back. Dropped: seconds left. */
  timer: number;
}

export const PICKUP_TUNING = {
  /** Collect radius (m) and vertical tolerance (m). */
  radius: 1.3,
  height: 2.2,
  /** In a vehicle the radius is larger (drive over it). */
  vehicleRadius: 2.6,
  /** At most this many dropped pickups at once (the oldest goes). */
  maxDropped: 24,
  defaultTtl: 45,
  defaultRespawn: 90,
} as const;

/**
 * Pickups in the world: placed ones (respawning) and dropped ones (expiring). `step` collects
 * what the player touches if the game accepts it (a full health bar leaves the health pack).
 * Pure and allocation-free per step (the collected list is reused).
 */
export class PickupField {
  readonly pickups: Pickup[] = [];
  private readonly collected: Pickup[] = [];
  private nextId = 1;
  /** Totals by kind (stats, probes). */
  readonly taken: Record<PickupKind, number> = { health: 0, armor: 0, weapon: 0, cash: 0 };

  place(spec: PickupSpec): Pickup {
    const p = this.make(spec, true);
    this.pickups.push(p);
    return p;
  }

  drop(spec: PickupSpec): Pickup {
    let dropped = 0;
    for (const p of this.pickups) if (!p.placed) dropped++;
    if (dropped >= PICKUP_TUNING.maxDropped) {
      const oldest = this.pickups.findIndex((p) => !p.placed);
      if (oldest >= 0) this.pickups.splice(oldest, 1);
    }
    const p = this.make(spec, false);
    this.pickups.push(p);
    return p;
  }

  /** Removes every dropped pickup (a load or a new game). Placed ones come back. */
  reset(): void {
    for (let i = this.pickups.length - 1; i >= 0; i--) {
      const p = this.pickups[i];
      if (!p.placed) this.pickups.splice(i, 1);
      else {
        p.active = true;
        p.timer = 0;
      }
    }
  }

  /**
   * Advances timers and collects pickups within reach of (x, y, z). `accept` applies a pickup
   * and returns false to leave it (no room). Returns the pickups collected this step.
   */
  step(
    dt: number,
    x: number,
    y: number,
    z: number,
    radius: number,
    accept: (p: Pickup) => boolean,
  ): readonly Pickup[] {
    const out = this.collected;
    out.length = 0;
    const r2 = radius * radius;
    for (let i = this.pickups.length - 1; i >= 0; i--) {
      const p = this.pickups[i];
      if (!p.active) {
        p.timer -= dt;
        if (p.timer <= 0) {
          p.active = true;
          p.timer = 0;
        }
        continue;
      }
      if (!p.placed) {
        p.timer -= dt;
        if (p.timer <= 0) {
          this.pickups.splice(i, 1);
          continue;
        }
      }
      const dx = p.x - x;
      const dz = p.z - z;
      if (dx * dx + dz * dz > r2 || Math.abs(p.y - y) > PICKUP_TUNING.height) continue;
      if (!accept(p)) continue;
      this.taken[p.kind]++;
      out.push(p);
      if (p.placed) {
        p.active = false;
        p.timer = p.respawn;
      } else this.pickups.splice(i, 1);
    }
    return out;
  }

  private make(spec: PickupSpec, placed: boolean): Pickup {
    return {
      id: this.nextId++,
      kind: spec.kind,
      x: spec.x,
      y: spec.y,
      z: spec.z,
      amount: spec.amount,
      weapon: spec.weapon ?? '',
      placed,
      respawn: spec.respawn ?? PICKUP_TUNING.defaultRespawn,
      active: true,
      timer: placed ? 0 : (spec.ttl ?? PICKUP_TUNING.defaultTtl),
    };
  }
}
