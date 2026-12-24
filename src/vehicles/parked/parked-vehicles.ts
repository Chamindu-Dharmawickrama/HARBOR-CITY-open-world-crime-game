import type { NpcManager } from '../../characters/npc/npc-manager';
import type { CharacterAppearance } from '../../characters/rig/appearance';
import { Arrival, ARRIVAL_PACE } from '../../core/arrival';
import { Rng } from '../../core/rng';
import { Group, interactionGroups } from '../../physics/collision-groups';
import { createRayHit, type PhysicsWorld } from '../../physics/physics-world';
import type { ParkingKind, ParkingSpot } from '../../world/gen/parking';
import type { DistrictId } from '../../world/gen/types';
import type { Onlooker } from '../../world/onlooker';
import { createExitSpot, type ExitSpots } from '../recovery/exit-spots';
import { RECOVERY } from '../recovery/vehicle-recovery';
import type { VehicleDef } from '../vehicle-def';
import type { VehicleInstance, VehicleManager } from '../vehicle-manager';

/** Which models park where, and how often spots are taken (content data). */
export interface ParkingRules {
  /** Model id weights per district (and for boats). */
  models: Readonly<Record<DistrictId | 'boat', Readonly<Record<string, number>>>>;
  /** Chance a spot of each kind holds a vehicle. */
  occupancy: Readonly<Record<ParkingKind, number>>;
  /** Chance a parked car is locked / has a driver at the wheel (carjack target). */
  locked: number;
  occupied: number;
}

export interface ParkedVehiclesOptions {
  maxVehicles: number;
  /** Spawn within this radius; despawn untouched ones beyond `despawnRadius`. */
  spawnRadius: number;
  despawnRadius: number;
  /** The ground is solid this far out: vehicles that are kept beyond it are held where they are. */
  solidRadius: number;
  /** Do not pop vehicles into existence closer than this (except on arrival in a place). */
  minSpawnDistance: number;
  /** What the player sees: nothing comes or goes before their eyes (nobody looks without one). */
  onlooker?: Onlooker;
}

const GROUND = interactionGroups(0xffff, Group.WORLD);
const CELL = 64;
/** Vehicles created per update (spreads the cost of building bodies and meshes over frames). */
const SPAWNS_PER_UPDATE = 2;
/** Let go again only this much closer (m). */
const HOLD_MARGIN = 12;
/** Where the player sees it, a vehicle comes only from this share of the spawn radius on, and fades in. */
const FAR_ENOUGH = 0.8;
/** A spot in plain view is not looked at again for so long (s); and so many looks at most in one update. */
const LOOK_AGAIN = 1;
const LOOKS_PER_UPDATE = 16;
/** Up to this share of the budget, vehicles that stay only because they are in sight do not count. */
const LINGERING = 0.25;

/**
 * Keeps the streets furnished: fills parking spots near the player with deterministic vehicles
 * (the same spot always gets the same car, colour, lock state), up to a budget, nearest first,
 * only once the ground collider under the spot has streamed in, and where the player does not see them
 * come. Untouched vehicles far away are removed once they are out of sight; vehicles the player used are
 * kept until much farther.
 */
export class ParkedVehicles {
  private readonly grid = new Map<string, ParkingSpot[]>();
  private readonly bySpot = new Map<number, VehicleInstance>();
  /** Spots whose car was taken: left empty until the player has gone away. */
  private readonly vacated = new Set<number>();
  /** Spots kept empty for a mission (see `reserve`), by reservation key. */
  private readonly reserved = new Map<string, number[]>();
  private readonly reservedSpots = new Set<number>();
  private readonly hit = createRayHit();
  private readonly candidates: { spot: ParkingSpot; d2: number }[] = [];
  private readonly arrival = new Arrival(8);
  /** Kept vehicles with no ground under them: they do not move until their street is back. */
  private readonly held = new Set<VehicleInstance>();
  private readonly exit = createExitSpot();
  private timer = 0;
  /** Spots in plain view, too close to put something there now. */
  private readonly inView = new Set<number>();
  private lookTimer = 0;
  /** Vehicles beyond the despawn radius that are still in sight. */
  private lingering = 0;

  constructor(
    private readonly spots: readonly ParkingSpot[],
    private readonly catalogue: readonly VehicleDef[],
    private readonly rules: ParkingRules,
    private readonly vehicles: VehicleManager,
    private readonly physics: PhysicsWorld,
    private readonly npcs: NpcManager,
    private readonly exits: ExitSpots,
    private readonly seed: number,
    private readonly appearance: (rng: Rng) => CharacterAppearance,
    private readonly options: ParkedVehiclesOptions,
  ) {
    for (const s of spots) {
      const key = `${Math.floor(s.x / CELL)},${Math.floor(s.z / CELL)}`;
      let cell = this.grid.get(key);
      if (!cell) this.grid.set(key, (cell = []));
      cell.push(s);
    }
    vehicles.listeners.removed.push((v) => {
      this.held.delete(v);
      if (v.spot >= 0 && this.bySpot.get(v.spot) === v) this.bySpot.delete(v.spot);
    });
  }

  get parkedCount(): number {
    return this.bySpot.size;
  }

  /** The vehicle a spot would hold (deterministic), or null if it stays empty. */
  plan(spot: ParkingSpot): { def: VehicleDef; colour: number; locked: boolean; occupied: boolean } | null {
    const rng = new Rng(`${this.seed}:park:${spot.index}`);
    if (!rng.chance(this.rules.occupancy[spot.kind])) return null;
    const table = this.rules.models[spot.kind === 'boat' ? 'boat' : (spot.district ?? 'meridian')];
    const entries = Object.entries(table);
    let total = 0;
    for (const [, w] of entries) total += w;
    let pick = rng.range(0, total);
    let id = entries[0]?.[0] ?? '';
    for (const [key, w] of entries) {
      pick -= w;
      if (pick <= 0) {
        id = key;
        break;
      }
    }
    const def = this.catalogue.find((d) => d.id === id);
    if (!def) return null;
    const colour = def.colours[rng.int(0, def.colours.length)];
    const land = spot.kind !== 'boat' && def.kind === 'car';
    return {
      def,
      colour,
      locked: land && rng.chance(this.rules.locked),
      occupied: spot.kind === 'curb' && def.kind === 'car' && rng.chance(this.rules.occupied),
    };
  }

  /**
   * Keeps the spots within `radius` of (x, z) empty under `key` (a mission parks its own car
   * there): parked cars already on them are removed, none are spawned until `release(key)`.
   */
  reserve(key: string, x: number, z: number, radius: number): void {
    this.release(key);
    const list: number[] = [];
    const r2 = radius * radius;
    for (let cx = Math.floor((x - radius) / CELL); cx <= Math.floor((x + radius) / CELL); cx++) {
      for (let cz = Math.floor((z - radius) / CELL); cz <= Math.floor((z + radius) / CELL); cz++) {
        for (const s of this.grid.get(`${cx},${cz}`) ?? []) {
          if ((s.x - x) ** 2 + (s.z - z) ** 2 > r2) continue;
          list.push(s.index);
          this.reservedSpots.add(s.index);
          const v = this.bySpot.get(s.index);
          if (!v || v.driver === 'player') continue;
          this.bySpot.delete(s.index);
          if (v.occupant) {
            this.npcs.remove(v.occupant, 'vehicle');
            v.occupant = null;
          }
          this.vehicles.remove(v);
        }
      }
    }
    this.reserved.set(key, list);
  }

  /** Ends a reservation made with `reserve`. */
  release(key: string): void {
    const list = this.reserved.get(key);
    if (!list) return;
    this.reserved.delete(key);
    for (const index of list) this.reservedSpots.delete(index);
    // Another reservation may still hold some of these spots.
    for (const other of this.reserved.values()) for (const index of other) this.reservedSpots.add(index);
  }

  /** Call every frame with the streaming centre; does the work a few times a second. */
  update(x: number, z: number, dt: number): void {
    this.timer -= dt;
    this.lookTimer -= dt;
    // After a jump the ground out there is gone before the next step.
    if (this.arrival.update(x, z, dt)) this.timer = 0;
    if (this.timer > 0) return;
    this.timer = this.arrival.active ? ARRIVAL_PACE : 0.25;
    this.despawnFar(x, z);
    this.spawnNear(x, z);
  }

  /** The player would see it if this vehicle were gone now. */
  private inSight(v: VehicleInstance, at: { x: number; y: number; z: number }): boolean {
    return this.sees(v.def, at.x, at.y - 0.6, at.z);
  }

  private sees(def: VehicleDef, x: number, y: number, z: number): boolean {
    return this.options.onlooker?.sees(x, y, z, def.height, def.length / 2) ?? false;
  }

  private despawnFar(x: number, z: number): void {
    this.lingering = 0;
    const far2 = this.options.despawnRadius ** 2;
    for (const v of [...this.vehicles.vehicles]) {
      // Traffic and missions manage their own vehicles.
      if (v.driver === 'player' || v.owner === 'traffic' || v.owner === 'mission') continue;
      const t = v.sim.body.translation();
      const d2 = (t.x - x) ** 2 + (t.z - z) ** 2;
      const limit = v.persistent ? far2 * 4 : far2;
      if (d2 <= limit) {
        if (v.owner === 'parked' && (v.onFire || v.overturned > RECOVERY.climbOutAfter)) this.climbOut(v);
        this.holdInPlace(v, t, d2);
        continue;
      }
      if (this.inSight(v, t)) {
        this.holdInPlace(v, t, d2);
        if (v.spot >= 0) this.lingering++;
        continue;
      }
      if (v.occupant) {
        this.npcs.remove(v.occupant, 'vehicle');
        v.occupant = null;
      }
      if (v.spot >= 0) this.bySpot.delete(v.spot);
      this.vehicles.remove(v);
    }
    // Forget vacated spots once the player is far from them.
    for (const index of this.vacated) {
      const s = this.spots[index];
      if (s && (s.x - x) ** 2 + (s.z - z) ** 2 > far2) this.vacated.delete(index);
    }
    // A parked car that moved away from its spot no longer counts as parked there.
    for (const [index, v] of this.bySpot) {
      const s = this.spots[index];
      const t = v.sim.body.translation();
      if (s && (t.x - s.x) ** 2 + (t.z - s.z) ** 2 > 25) {
        this.bySpot.delete(index);
        this.vacated.add(index);
        v.persistent = true;
      }
    }
  }

  /** Whoever waited at the wheel gets out and away. */
  private climbOut(v: VehicleInstance): void {
    const npc = v.occupant;
    if (!npc?.alive || v.driver !== 'npc') return;
    const at = this.exits.fromWheel(v, this.exit);
    const { x, z } = v.sim.body.translation();
    npc.ejectAndFlee(at.x, at.y + 0.05, at.z, at.yaw, x, z);
    v.occupant = null;
    v.driver = 'none';
  }

  private holdInPlace(v: VehicleInstance, at: { x: number; y: number; z: number }, d2: number): void {
    const { solidRadius } = this.options;
    if (!this.held.has(v)) {
      if (d2 <= solidRadius ** 2 || v.sim.kinematic || v.def.kind === 'boat') return;
      this.held.add(v);
      v.sim.setKinematic(true);
    } else if (
      d2 < (solidRadius - HOLD_MARGIN) ** 2 &&
      this.physics.castRay(at.x, at.y + 0.5, at.z, 0, -1, 0, 4, this.hit, GROUND)
    ) {
      this.held.delete(v);
      v.sim.setKinematic(false);
    }
  }

  private spawnNear(x: number, z: number): void {
    const { spawnRadius, minSpawnDistance, maxVehicles } = this.options;
    const r = spawnRadius;
    this.candidates.length = 0;
    for (let cx = Math.floor((x - r) / CELL); cx <= Math.floor((x + r) / CELL); cx++) {
      for (let cz = Math.floor((z - r) / CELL); cz <= Math.floor((z + r) / CELL); cz++) {
        const cell = this.grid.get(`${cx},${cz}`);
        if (!cell) continue;
        for (const s of cell) {
          if (this.bySpot.has(s.index) || this.vacated.has(s.index) || this.reservedSpots.has(s.index))
            continue;
          const d2 = (s.x - x) ** 2 + (s.z - z) ** 2;
          if (d2 > r * r) continue;
          if (!this.arrival.active && d2 < minSpawnDistance * minSpawnDistance) continue;
          this.candidates.push({ spot: s, d2 });
        }
      }
    }
    this.candidates.sort((a, b) => a.d2 - b.d2);
    let spawned = 0;
    let looks = 0;
    if (this.lookTimer <= 0) {
      this.lookTimer = LOOK_AGAIN;
      this.inView.clear();
    }
    const kept = Math.min(this.lingering, Math.floor(maxVehicles * LINGERING));
    const far2 = (spawnRadius * FAR_ENOUGH) ** 2;
    const most = this.arrival.active ? 1 : SPAWNS_PER_UPDATE;
    for (const { spot, d2 } of this.candidates) {
      if (this.bySpot.size - kept >= maxVehicles || spawned >= most || looks >= LOOKS_PER_UPDATE) break;
      if (this.inView.has(spot.index)) continue;
      const plan = this.plan(spot);
      if (!plan) {
        this.vacated.add(spot.index);
        continue;
      }
      // Wait for the streamed ground under the spot (boats float on the water level).
      let y = spot.y;
      if (spot.kind !== 'boat') {
        if (!this.physics.castRay(spot.x, spot.y + 4, spot.z, 0, -1, 0, 10, this.hit, GROUND)) continue;
        y = this.hit.y;
      }
      let fades = false;
      if (!this.arrival.active) {
        looks++;
        fades = this.sees(plan.def, spot.x, y, spot.z);
        if (fades && d2 < far2) {
          this.inView.add(spot.index);
          continue;
        }
      }
      const v = this.vehicles.spawn(
        plan.def,
        spot.x,
        y + (spot.kind === 'boat' ? -0.3 : 0.05),
        spot.z,
        spot.yaw,
        {
          colour: plan.colour,
          locked: plan.locked,
          spot: spot.index,
          engineOn: plan.occupied,
          owner: 'parked',
        },
      );
      if (plan.occupied) this.seatDriver(v, spot);
      this.bySpot.set(spot.index, v);
      if (fades) {
        v.view.fadeIn();
        if (v.occupant) this.npcs.fadeIn(v.occupant);
      }
      spawned++;
    }
  }

  private seatDriver(v: VehicleInstance, spot: ParkingSpot): void {
    const rng = new Rng(`${this.seed}:driver:${spot.index}`);
    const npc = this.npcs.spawn(this.appearance(rng), spot.x, spot.y + 1, spot.z);
    npc.sit(
      {
        anchor: v.view.mesh,
        body: v.sim.body,
        seat: v.view.model.seat.clone(),
        door: (v.view.model.doors.find((d) => d.front && d.side > 0)?.stand ?? v.view.model.seat).clone(),
        blend: 1,
        clip: 'sitDrive',
        steer: 0,
        hidden: false,
      },
      v.id,
    );
    v.occupant = npc;
    v.driver = 'npc';
  }
}
