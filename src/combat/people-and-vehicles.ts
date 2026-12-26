import type { Rotation, Vector } from '@dimforge/rapier3d-compat';
import type { EventBus, GameEvents } from '../core/events';
import type { PhysicsWorld } from '../physics/physics-world';
import type { VehicleInstance, VehicleManager } from '../vehicles/vehicle-manager';
import { createWayOut, wayOutOf, willHit } from '../vehicles/way-out';
import type { Gunfire } from './gunfire';
import { emptyHit, type CombatTarget, type HitOutcome, type TargetRegistry } from './targets';

export const STRUCK = {
  /** The vehicle comes at them this fast (m/s): below, it only shoves them aside; from here they jump away … */
  nudged: 1.2,
  /** … stagger … */
  stumbles: 2.5,
  /** … and are thrown. */
  thrown: 4,
  /** Damage = speed² × this, from `stumbles` on: deadly from 43 km/h. */
  damage: 0.7,
  /** Share of the speed a person takes over from the vehicle. */
  carried: 0.95,
  /** Thrown upwards (m/s), and more per m/s of speed. */
  lift: 1.2,
  liftPerSpeed: 0.12,
  /** kg. */
  mass: 75,
  /** One blow is one hit; within this time (s) only a worse one counts. */
  again: 1.5,
  /** Room a body needs beside a vehicle (m); less than its capsule, whose own sweep keeps it farther away. */
  radius: 0.28,
  /** Someone pushed along by the nose or the tail slips off sideways at this share of its speed. */
  slip: 0.6,
  /**
   * Who lies still is loose again when a vehicle this fast (m/s) will be over them within this time (s); limbs reach
   * this far from the hips (m), and they lie at most this much above or below it (m).
   */
  drivesOver: 0.3,
  soon: 0.25,
  limbs: 0.9,
  level: 1.6,
} as const;

export type StruckResult = GameEvents['person:struck']['result'];
const RESULTS: readonly StruckResult[] = ['nudged', 'stumbles', 'thrown'];

/** What a vehicle does to someone it meets at this speed (m/s); null: it shoves them aside. */
export function struckAt(speed: number): { result: StruckResult; damage: number } | null {
  if (speed < STRUCK.nudged) return null;
  if (speed < STRUCK.stumbles) return { result: 'nudged', damage: 0 };
  return { result: speed < STRUCK.thrown ? 'stumbles' : 'thrown', damage: speed * speed * STRUCK.damage };
}

const at: Vector = { x: 0, y: 0, z: 0 };
const turn: Rotation = { x: 0, y: 0, z: 0, w: 1 };
const velocity: Vector = { x: 0, y: 0, z: 0 };
const impulse: Vector = { x: 0, y: 0, z: 0 };
const way = createWayOut();

/**
 * Vehicles against people on foot, whoever they are: pedestrians, officers, fighters, story characters, the
 * player. The two do not meet in the physics step (`CAPSULE_GROUPS` of the character motor), so nobody can
 * push a vehicle. Right before the step this finds who will be hit in it: they are nudged, stumble or are
 * thrown, the vehicle loses the speed that takes, and `person:struck` tells everybody. Whoever overlaps a
 * vehicle is moved out of it.
 */
export class PeopleAndVehicles {
  /** People struck so far. */
  strikes = 0;
  private readonly hit = emptyHit();
  private readonly outcome: HitOutcome = { dealt: 0, killed: false, knockedDown: false };
  /** The last blow somebody got: how bad, and seconds until the same counts again. */
  private readonly recent = new Map<CombatTarget, { result: number; left: number }>();
  /** Everybody on foot in this step, and where (x, z). */
  private readonly walkers: CombatTarget[] = [];
  private readonly places: number[] = [];
  /** Everybody who lies on the ground at rest. */
  private readonly lying: CombatTarget[] = [];

  constructor(
    private readonly physics: PhysicsWorld,
    private readonly bus: EventBus<GameEvents>,
    private readonly vehicles: VehicleManager,
    private readonly targets: TargetRegistry,
    private readonly gunfire: Gunfire,
    /** Who is moved out of a vehicle here: people of the crowd get out of the way by themselves. */
    private readonly onOwnFeet: (t: CombatTarget) => boolean,
  ) {}

  /** After everybody has moved, before the physics step. */
  fixedUpdate(dt: number): void {
    for (const [t, blow] of this.recent) if ((blow.left -= dt) <= 0) this.recent.delete(t);
    const { walkers, places, lying } = this;
    walkers.length = places.length = lying.length = 0;
    for (const t of this.targets.list) {
      if (t.vehicleId >= 0 || !t.hittable) continue;
      if (t.liesStill) lying.push(t);
      if (!t.alive || t.down) continue;
      walkers.push(t);
      places.push(t.feet.x, t.feet.z);
    }
    if (lying.length > 0) this.loosenUnder();
    if (walkers.length === 0) return;
    for (const v of this.vehicles.vehicles) {
      const { def, sim } = v;
      if (def.kind === 'boat' || v.righting) continue;
      sim.body.translation(at);
      sim.body.linvel(velocity);
      // No part of it is farther from its middle than this, seen from above.
      const ahead = Math.hypot(velocity.x, velocity.z) * dt;
      const reach = def.length * 0.75 + 0.5 + ahead;
      const beside = Math.max(def.width, def.height) * 0.75 + 0.5 + ahead;
      let turned = false;
      for (let i = 0; i < walkers.length; i++) {
        const dx = places[i * 2] - at.x;
        const dz = places[i * 2 + 1] - at.z;
        if (dx * dx + dz * dz > reach * reach) continue;
        if (!turned) sim.body.rotation(turn);
        turned = true;
        const t = walkers[i];
        // Distance from its long axis, whichever way it lies.
        const fx = 2 * (turn.x * turn.z + turn.w * turn.y);
        const fz = 1 - 2 * (turn.x * turn.x + turn.y * turn.y);
        if (Math.abs(dx * fz - dz * fx) > beside * Math.hypot(fx, fz) || t.down) continue;
        const { x, y, z } = t.feet;
        const inside = wayOutOf(def, at, turn, x, y, z, t.height, STRUCK.radius, way);
        if (!inside && ahead < STRUCK.nudged * dt) continue;
        if (!inside && !willHit(def, at, turn, velocity, x, y, z, t.height, STRUCK.radius, dt, way)) continue;
        // Only the speed of the vehicle hurts: nobody is run over by a parked car.
        const own = t.velocity;
        const speed =
          velocity.x * way.nx + velocity.z * way.nz - Math.max(0, own.x * way.nx + own.z * way.nz);
        if (speed >= STRUCK.nudged) this.strike(v, t, speed, dt);
        if (inside && !t.down && this.onOwnFeet(t)) this.shove(t, dt);
      }
    }
  }

  /** Vehicles that drive over somebody feel them, and move them. */
  private loosenUnder(): void {
    for (const { def, sim, righting } of this.vehicles.vehicles) {
      if (def.kind === 'boat' || righting || sim.speed < STRUCK.drivesOver) continue;
      sim.body.translation(at);
      sim.body.rotation(turn);
      sim.body.linvel(velocity);
      const fx = 2 * (turn.x * turn.z + turn.w * turn.y);
      const fz = 1 - 2 * (turn.x * turn.x + turn.y * turn.y);
      const beside = def.width / 2;
      const along = def.length / 2;
      for (const t of this.lying) {
        const { x, y, z } = t.feet;
        if (Math.abs(y - at.y) > STRUCK.level) continue;
        // Where they are, seen from the vehicle, now and in a moment: roughly, then every limb.
        for (const time of [0, STRUCK.soon]) {
          const cx = at.x + velocity.x * time;
          const cz = at.z + velocity.z * time;
          const dx = x - cx;
          const dz = z - cz;
          if (Math.abs(dx * fx + dz * fz) > along + STRUCK.limbs) continue;
          if (Math.abs(dx * fz - dz * fx) > beside + STRUCK.limbs) continue;
          t.hitboxes.update();
          if (!t.hitboxes.inRectangle(cx, cz, fx, fz, along, beside)) continue;
          t.loosen();
          break;
        }
      }
    }
  }

  /** Out of the vehicle the shortest way, and off to the side they are on when it pushes them along. */
  private shove(t: CombatTarget, dt: number): void {
    const lx = 1 - 2 * (turn.y * turn.y + turn.z * turn.z);
    const lz = 2 * (turn.x * turn.z - turn.w * turn.y);
    const side = (t.feet.x - at.x) * lx + (t.feet.z - at.z) * lz >= 0 ? 1 : -1;
    const across = 1 - Math.abs(way.nx * lx + way.nz * lz);
    const pushed = Math.max(0, velocity.x * way.nx + velocity.z * way.nz);
    const slip = pushed * STRUCK.slip * dt * side * across;
    t.shove(way.nx * way.depth + lx * slip, way.nz * way.depth + lz * slip);
  }

  private strike(v: VehicleInstance, t: CombatTarget, speed: number, dt: number): void {
    const struck = struckAt(speed);
    if (!struck) return;
    const { result, damage } = struck;
    const badness = RESULTS.indexOf(result);
    if (badness <= (this.recent.get(t)?.result ?? -1)) return;
    this.recent.set(t, { result: badness, left: STRUCK.again });
    this.strikes++;

    const { nx, nz } = way;
    const { body } = v.sim;
    const { mass } = v.def;
    const carried = (speed * STRUCK.carried * mass) / (mass + STRUCK.mass);
    const push = carried * STRUCK.mass;
    impulse.x = -nx * push;
    impulse.z = -nz * push;
    body.applyImpulse(impulse, true);
    const { contacts } = this.physics;
    if (t.body) contacts.strike(body, t.body, way, speed, push / dt);

    const { hit, outcome } = this;
    const wasAlive = t.alive;
    if (damage > 0) {
      hit.kind = 'vehicle';
      hit.weapon = 'vehicle';
      hit.damage = damage;
      hit.zone = 'torso';
      hit.hitbox = -1;
      hit.attacker = -1;
      hit.attackerFaction = null;
      hit.x = way.x;
      hit.y = way.y;
      hit.z = way.z;
      hit.dx = nx;
      hit.dy = (STRUCK.lift + STRUCK.liftPerSpeed * speed) / carried;
      hit.dz = nz;
      hit.push = carried;
      hit.knockdown = result === 'thrown';
      t.applyHit(hit, outcome);
      this.gunfire.report(t, wasAlive, hit, outcome, false);
    }
    const thing = contacts.thingOf(body.collider(0).handle);
    const cause = thing && contacts.causeOf(thing);
    this.bus.emit('person:struck', {
      person: t.id,
      vehicle: v.id,
      cause: cause?.kind === 'vehicle' ? cause.id : v.id,
      result,
      speed,
      damage,
      killed: wasAlive && !t.alive,
      x: way.x,
      y: way.y,
      z: way.z,
    });
  }
}
