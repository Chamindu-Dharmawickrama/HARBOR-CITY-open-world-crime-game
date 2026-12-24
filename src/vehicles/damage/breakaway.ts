import type { Collider, RigidBody, Vector } from '@dimforge/rapier3d-compat';
import * as THREE from 'three';
import type { FixedSystem } from '../../ecs/scheduler';
import type { PropManager } from '../../world/props/prop-manager';
import type { VehicleManager } from '../vehicle-manager';

const BREAKAWAY = {
  /** Slower than this (m/s) nothing breaks. */
  minSpeed: 0.3,
  /** Things this close to the path count as hit (m): what the solver would call a touch. */
  skin: 0.01,
  /** Room around the vehicle (m) within which a thing is looked at closely: half a bench and mirrors. */
  room: 1.1,
} as const;

const position: Vector = { x: 0, y: 0, z: 0 };
const linear: Vector = { x: 0, y: 0, z: 0 };
const at: Vector = { x: 0, y: 0, z: 0 };
const there: Vector = { x: 0, y: 0, z: 0 };
const still: Vector = { x: 0, y: 0, z: 0 };
const impulse: Vector = { x: 0, y: 0, z: 0 };
const normal = new THREE.Vector3();
const side = new THREE.Vector3();
const ahead = new THREE.Vector3();
const turn = new THREE.Quaternion();

/**
 * Street furniture gives way: whatever a vehicle will run into in the coming step with enough energy to
 * break it comes off its foundation before the two meet. Then the solver sees two moving bodies: the thing
 * flies off, the vehicle loses the matching speed. Against a fixed collider it would stand still at once.
 */
export class Breakaway {
  /** Things broken off so far. */
  broken = 0;
  private readonly near: number[] = [];

  constructor(
    private readonly vehicles: VehicleManager,
    private readonly props: PropManager,
  ) {}

  /** After the vehicles have worked out their forces, before the physics step. */
  createFixedSystem(): FixedSystem {
    return {
      name: 'breakaway',
      phase: 'prePhysics',
      fixedUpdate: (ctx): void => {
        for (const v of this.vehicles.vehicles) {
          const { body } = v.sim;
          if (v.def.kind === 'boat' || body.isSleeping() || !body.isDynamic()) continue;
          body.linvel(linear);
          const speed = Math.hypot(linear.x, linear.z);
          if (speed < BREAKAWAY.minSpeed) continue;
          body.translation(position);
          const way = speed * ctx.dt;
          this.props.breakableNear(position.x, position.z, v.def.length * 0.75 + way, this.near);
          if (this.near.length === 0) continue;
          const q = body.rotation();
          turn.set(q.x, q.y, q.z, q.w);
          side.set(1, 0, 0).applyQuaternion(turn);
          ahead.set(0, 0, 1).applyQuaternion(turn);
          const halfWidth = v.def.width / 2 + BREAKAWAY.room + way;
          const halfLength = v.def.length / 2 + BREAKAWAY.room + way;
          // On its side or roof a vehicle takes up other room: then only the distance counts.
          const upright = Math.abs(side.y) < 0.5 && Math.abs(ahead.y) < 0.5;
          for (const id of this.near) {
            const collider = this.props.colliderOf(id);
            if (!collider) continue;
            collider.translation(at);
            const dx = at.x - position.x;
            const dz = at.z - position.z;
            if (
              upright &&
              (Math.abs(dx * side.x + dz * side.z) > halfWidth ||
                Math.abs(dx * ahead.x + dz * ahead.z) > halfLength)
            )
              continue;
            this.test(body, v.def.mass, id, collider, ctx.dt);
          }
        }
      },
    };
  }

  private test(body: RigidBody, mass: number, id: number, collider: Collider, dt: number): void {
    // The tail that swings round moves another way than the middle.
    body.velocityAtPoint(at, there);
    for (let i = 0; i < body.numColliders(); i++) {
      const hit = collider.castCollider(still, body.collider(i), there, BREAKAWAY.skin, dt, true);
      if (!hit) continue;
      const q = collider.rotation();
      normal.set(hit.normal1.x, hit.normal1.y, hit.normal1.z).applyQuaternion(turn.set(q.x, q.y, q.z, q.w));
      const speed = -(there.x * normal.x + there.y * normal.y + there.z * normal.z);
      if (speed < BREAKAWAY.minSpeed) continue;
      const energy = this.props.breakEnergy(id);
      const left = speed * speed - (2 * energy) / mass;
      if (left < 0 || !this.props.knock(id)) return;
      this.broken++;
      // Tearing it off its foundation costs this much; throwing it away is up to the solver.
      const lost = (speed - Math.sqrt(left)) * mass;
      impulse.x = normal.x * lost;
      impulse.y = 0;
      impulse.z = normal.z * lost;
      body.applyImpulse(impulse, true);
      return;
    }
  }
}
