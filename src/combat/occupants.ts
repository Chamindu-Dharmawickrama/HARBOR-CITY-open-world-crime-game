import * as THREE from 'three';
import type { EventBus, GameEvents } from '../core/events';
import { clamp01 } from '../core/math';
import type { Rng } from '../core/rng';
import type { PhysicsWorld } from '../physics/physics-world';
import { CrashBlows, dazedFor, injuryFrom, OCCUPANTS } from '../vehicles/damage/occupant-injury';
import type { VehicleInstance, VehicleManager } from '../vehicles/vehicle-manager';
import type { Gunfire } from './gunfire';
import type { NpcTarget } from './target-adapters';
import { emptyHit, type CombatTarget, type HitOutcome, type TargetRegistry } from './targets';

/** Everybody in a vehicle is thrown about by a blow of this many km/h, and as hard as it goes by this one. */
const JOLT = [8, 45] as const;

const push = new THREE.Vector3();
const turn = new THREE.Quaternion();

/**
 * What crashes do to the people in vehicles, the player excepted (`PlayerVehicleController` sees to that): they are
 * thrown about, hurt, dazed, knocked out or killed, and `occupant:hurt` tells everybody. The people of a story, and
 * whoever sits in one of its cars, only get the jolt: scenes and chases need them.
 */
export class Occupants {
  private readonly blows: CrashBlows;
  private readonly hit = emptyHit();
  private readonly outcome: HitOutcome = { dealt: 0, killed: false, knockedDown: false };

  constructor(
    private readonly physics: PhysicsWorld,
    private readonly bus: EventBus<GameEvents>,
    private readonly vehicles: VehicleManager,
    private readonly targets: TargetRegistry,
    private readonly gunfire: Gunfire,
    private readonly rng: Rng,
    now: () => number,
  ) {
    this.blows = new CrashBlows(now);
    bus.on('vehicle:impact', (e) => this.feel(e));
  }

  private feel(e: GameEvents['vehicle:impact']): void {
    const blow = e.dv * 3.6;
    if (blow < JOLT[0]) return;
    const v = this.vehicles.byId(e.vehicle);
    if (!v) return;
    const { x, y, z, w } = v.sim.body.rotation();
    push.set(e.nx, e.ny, e.nz).applyQuaternion(turn.set(-x, -y, -z, w));
    for (const t of this.targets.list)
      if (t.kind === 'npc' && t.alive && t.vehicleId === v.id) this.hurt(t, v, blow, e);
  }

  private hurt(t: CombatTarget, v: VehicleInstance, blow: number, e: GameEvents['vehicle:impact']): void {
    const { npc } = t as NpcTarget;
    npc.animator.flinch(0.3 + 0.7 * clamp01((blow - JOLT[0]) / (JOLT[1] - JOLT[0])));
    if (npc.controlledBy === 'mission' || v.owner === 'mission') return;
    const side = npc.seat?.seat.x ?? 0;
    const share = this.blows.add(t.id, injuryFrom(v.def, v.harm, blow, push.x, push.y, push.z, side));
    if (share <= 0) return;
    const { hit, outcome, rng } = this;
    hit.kind = 'crash';
    hit.weapon = 'vehicle';
    hit.damage = share * npc.maxHealth;
    hit.x = e.x;
    hit.y = e.y;
    hit.z = e.z;
    hit.dx = e.nx;
    hit.dy = 0;
    hit.dz = e.nz;
    t.applyHit(hit, outcome);
    let result: GameEvents['occupant:hurt']['result'] = 'hurt';
    if (outcome.killed) result = 'killed';
    else if (share >= OCCUPANTS.severe || npc.injury.severe) {
      result = 'out';
      npc.daze(rng.range(OCCUPANTS.outFor[0], OCCUPANTS.outFor[1]));
    } else if (share >= OCCUPANTS.dazed) {
      result = 'dazed';
      npc.daze(dazedFor(share, OCCUPANTS.dazedFor[0], OCCUPANTS.dazedFor[1]));
    }
    this.gunfire.report(t, true, hit, outcome, false);
    const { contacts } = this.physics;
    const thing = contacts.thingOf(v.sim.body.collider(0).handle);
    const cause = thing && contacts.causeOf(thing);
    this.bus.emit('occupant:hurt', {
      person: t.id,
      vehicle: v.id,
      cause: cause?.kind === 'vehicle' ? cause.id : v.id,
      share,
      result,
      x: e.x,
      y: e.y,
      z: e.z,
    });
  }
}
