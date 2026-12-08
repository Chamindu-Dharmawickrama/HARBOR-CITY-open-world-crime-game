import type { ActorDef } from './mission-def';
import type { ActorStatus, DriveOrder, MissionPlace, MissionPlayer, MissionWorld } from './mission-world';

interface ScriptActor {
  readonly def: ActorDef;
  readonly status: ActorStatus;
  order: DriveOrder | null;
}

/**
 * A `MissionWorld` without a game: actors are records that appear at once, AI drivers move in
 * straight lines toward their destination, and tests (or headless mission walkthroughs) move the
 * player, damage actors and change the heat by hand. Every world call is logged.
 */
export class ScriptWorld implements MissionWorld {
  readonly places = new Map<string, MissionPlace>();
  readonly actors = new Map<string, ScriptActor>();
  readonly me: MissionPlayer = {
    x: 0,
    y: 0,
    z: 0,
    alive: true,
    cuffed: false,
    inVehicle: false,
    vehicle: null,
    speed: 0,
  };
  heatLevel = 0;
  money = 0;
  readonly log: string[] = [];
  readonly weapons: string[] = [];
  readonly helps: string[] = [];
  /** Spawned actors wait this many `advance` calls before they are present (streaming). */
  spawnDelay = 0;
  private readonly pending = new Map<string, number>();

  constructor(places: Iterable<MissionPlace> = []) {
    for (const p of places) this.places.set(p.id, p);
  }

  // ---- MissionWorld ------------------------------------------------------------------------------

  player(): MissionPlayer {
    return this.me;
  }

  heat(): number {
    return this.heatLevel;
  }

  place(id: string): MissionPlace | undefined {
    return this.places.get(id);
  }

  actor(id: string): ActorStatus | null {
    return this.actors.get(id)?.status ?? null;
  }

  spawn(def: ActorDef, place: MissionPlace): void {
    this.log.push(`spawn ${def.id}`);
    const [right, forward] = def.offset ?? [0, 0];
    const c = Math.cos(place.yaw);
    const s = Math.sin(place.yaw);
    const delayed = this.spawnDelay > 0;
    const status: ActorStatus = {
      kind: def.kind,
      present: !delayed,
      gone: false,
      // Forward is (sin yaw, cos yaw); right is (−cos yaw, sin yaw) (−Z is north, +X east).
      x: place.x + forward * s - right * c,
      y: place.y,
      z: place.z + forward * c + right * s,
      alive: true,
      health: def.kind === 'vehicle' ? (def.health ?? 1) : 1,
      speed: 0,
      driver: def.kind === 'vehicle' && def.driver !== undefined ? 'npc' : 'none',
      driverAlive: def.kind === 'vehicle' && def.driver !== undefined,
      surrendered: false,
      fled: false,
      collected: false,
    };
    this.actors.set(def.id, { def, status, order: null });
    if (delayed) this.pending.set(def.id, this.spawnDelay);
  }

  remove(id: string): void {
    this.log.push(`remove ${id}`);
    const a = this.actors.get(id);
    if (!a) return;
    a.status.present = false;
    a.status.gone = true;
    if (this.me.vehicle === id) this.exitVehicle();
  }

  drive(vehicle: string, order: DriveOrder): void {
    this.log.push(`drive ${vehicle} ${order.to.id} ${order.style}`);
    const a = this.actors.get(vehicle);
    if (a) a.order = order;
  }

  stop(vehicle: string): void {
    this.log.push(`stop ${vehicle}`);
    const a = this.actors.get(vehicle);
    if (a) {
      a.order = null;
      a.status.speed = 0;
    }
  }

  bail(vehicle: string): void {
    this.log.push(`bail ${vehicle}`);
    const a = this.actors.get(vehicle);
    if (!a) return;
    a.order = null;
    a.status.speed = 0;
    a.status.driver = 'none';
    a.status.driverAlive = false;
  }

  attack(actors: readonly string[]): void {
    this.log.push(`attack ${actors.join(',')}`);
  }

  give(weapon: string, ammo: number): void {
    this.log.push(`give ${weapon} ${ammo}`);
    this.weapons.push(weapon);
  }

  help(text: string): void {
    this.helps.push(text);
  }

  raiseHeat(level: number): void {
    this.log.push(`heat ${level}`);
    this.heatLevel = Math.max(this.heatLevel, level);
  }

  placePlayer(place: MissionPlace, vehicle: string | null): void {
    this.log.push(`placePlayer ${place.id}${vehicle ? ` ${vehicle}` : ''}`);
    this.me.alive = true;
    this.me.cuffed = false;
    this.me.speed = 0;
    if (vehicle && this.actors.get(vehicle)?.status.present) {
      this.enterVehicle(vehicle);
      return;
    }
    this.exitVehicle();
    this.me.x = place.x;
    this.me.y = place.y;
    this.me.z = place.z;
  }

  clearHeat(): void {
    this.log.push('clearHeat');
    this.heatLevel = 0;
  }

  pay(amount: number): void {
    this.log.push(`pay ${amount}`);
    this.money += amount;
  }

  halt(): void {
    this.log.push('halt');
    for (const a of this.actors.values()) a.order = null;
  }

  clear(): void {
    this.log.push('clear');
    this.exitVehicle();
    this.actors.clear();
    this.pending.clear();
  }

  release(): void {
    this.log.push('release');
    this.actors.clear();
    this.pending.clear();
  }

  // ---- script controls ---------------------------------------------------------------------------

  /** Moves the player (and the vehicle they sit in). */
  movePlayer(x: number, z: number, speed = 0): void {
    this.me.x = x;
    this.me.z = z;
    this.me.speed = speed;
    const v = this.me.vehicle ? this.actors.get(this.me.vehicle) : undefined;
    if (v) {
      v.status.x = x;
      v.status.z = z;
      v.status.speed = speed;
    }
  }

  /** Moves the player to a place (or an actor), plus an optional offset along +X. */
  movePlayerTo(id: string, offset = 0): void {
    const p = this.places.get(id) ?? this.actors.get(id)?.status;
    if (!p) throw new Error(`ScriptWorld: nothing called "${id}"`);
    this.me.y = p.y;
    this.movePlayer(p.x + offset, p.z);
  }

  /** The player gets into a vehicle actor (or an anonymous car with null). */
  enterVehicle(id: string | null): void {
    this.me.inVehicle = true;
    this.me.vehicle = id;
    const v = id ? this.actors.get(id) : undefined;
    if (v) {
      v.order = null;
      v.status.driver = 'player';
      v.status.driverAlive = false;
      this.me.x = v.status.x;
      this.me.y = v.status.y;
      this.me.z = v.status.z;
    }
  }

  exitVehicle(): void {
    const v = this.me.vehicle ? this.actors.get(this.me.vehicle) : undefined;
    if (v) v.status.driver = 'none';
    this.me.inVehicle = false;
    this.me.vehicle = null;
    this.me.speed = 0;
  }

  /** Changes an actor's status fields. */
  setActor(id: string, change: Partial<ActorStatus>): void {
    const a = this.actors.get(id);
    if (!a) throw new Error(`ScriptWorld: no actor "${id}"`);
    Object.assign(a.status, change);
  }

  /** Every spawned actor of a group (or with that id). */
  members(target: string): string[] {
    const out: string[] = [];
    for (const [id, a] of this.actors) if (id === target || a.def.group === target) out.push(id);
    return out;
  }

  /** Advances the scripted world: pending spawns appear, AI drivers move toward their places. */
  advance(dt: number): void {
    for (const [id, left] of this.pending) {
      if (left > 1) this.pending.set(id, left - 1);
      else {
        this.pending.delete(id);
        const a = this.actors.get(id);
        if (a) a.status.present = true;
      }
    }
    for (const a of this.actors.values()) {
      const o = a.order;
      if (!o || !a.status.present) continue;
      const dx = o.to.x - a.status.x;
      const dz = o.to.z - a.status.z;
      const d = Math.hypot(dx, dz);
      const step = o.speed * dt;
      if (d <= step) {
        a.status.x = o.to.x;
        a.status.z = o.to.z;
        a.status.speed = 0;
        a.order = null;
      } else {
        a.status.x += (dx / d) * step;
        a.status.z += (dz / d) * step;
        a.status.speed = o.speed;
      }
    }
  }
}
