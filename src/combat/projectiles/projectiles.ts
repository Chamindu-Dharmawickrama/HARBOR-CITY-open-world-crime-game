import type { RigidBody } from '@dimforge/rapier3d-compat';
import * as THREE from 'three';
import { Group, interactionGroups } from '../../physics/collision-groups';
import type { DrawnBody } from '../../physics/drawn-body';
import type { PhysicsWorld } from '../../physics/physics-world';
import type { Faction } from '../targets';
import type { WeaponDef } from '../weapons/weapon-def';
import { weaponModel } from '../weapons/weapon-models';

/** Grenades bounce off the world, vehicles, props and people (never other projectiles). */
export const PROJECTILE_GROUPS = interactionGroups(
  Group.PROJECTILE,
  Group.WORLD | Group.PROP | Group.VEHICLE | Group.CHARACTER | Group.DEBRIS | Group.SEABED,
);

export interface Projectile {
  readonly def: WeaponDef;
  readonly body: RigidBody;
  readonly drawn: DrawnBody;
  readonly mesh: THREE.Mesh;
  /** Thrower entity and side. */
  readonly thrower: number;
  readonly faction: Faction;
  age: number;
  /** Seconds left on the fuse (null: breaks on impact). */
  fuse: number | null;
  readonly lastVel: THREE.Vector3;
  /** Ignore impacts this early (leaving the hand). */
  grace: number;
}

/** Called when a projectile goes off (fuse) or breaks (impact) at a point. */
export type DetonateHandler = (p: Projectile, x: number, y: number, z: number) => void;

const vel = new THREE.Vector3();
const pos = new THREE.Vector3();

/**
 * Thrown weapons in flight: Rapier balls with CCD (bouncy grenades on a fuse, molotovs that break
 * on the first real impact — a sudden change of velocity), each with its weapon mesh. A hard cap
 * keeps the count bounded; anything still flying after 12 s is detonated.
 */
export class Projectiles {
  readonly active: Projectile[] = [];
  thrown = 0;

  constructor(
    private readonly physics: PhysicsWorld,
    private readonly scene: THREE.Scene,
    private readonly material: THREE.Material,
    private readonly onDetonate: DetonateHandler,
    private readonly cap = 12,
  ) {}

  throw(
    def: WeaponDef,
    x: number,
    y: number,
    z: number,
    vx: number,
    vy: number,
    vz: number,
    thrower: number,
    faction: Faction,
  ): Projectile | null {
    const spec = def.thrown;
    if (!spec || !def.model) return null;
    if (this.active.length >= this.cap) {
      const oldest = this.active[0];
      if (oldest) this.detonate(oldest);
    }
    const { rapier, world } = this.physics;
    const body = world.createRigidBody(
      rapier.RigidBodyDesc.dynamic()
        .setTranslation(x, y, z)
        .setLinvel(vx, vy, vz)
        .setAngvel({ x: 6, y: 2, z: 1 })
        .setLinearDamping(0.05)
        .setAngularDamping(1.2)
        .setCcdEnabled(true),
    );
    world.createCollider(
      rapier.ColliderDesc.ball(spec.fire ? 0.045 : 0.05)
        .setDensity(700)
        .setRestitution(spec.bounce)
        .setFriction(0.8)
        .setCollisionGroups(PROJECTILE_GROUPS),
      body,
    );
    const mesh = new THREE.Mesh(weaponModel(def.model).geometry, this.material);
    mesh.castShadow = true;
    mesh.position.set(x, y, z);
    this.scene.add(mesh);
    const p: Projectile = {
      def,
      body,
      drawn: this.physics.follow(body),
      mesh,
      thrower,
      faction,
      age: 0,
      fuse: spec.fuse,
      lastVel: new THREE.Vector3(vx, vy, vz),
      grace: 0.06,
    };
    this.active.push(p);
    this.thrown++;
    return p;
  }

  /** Fixed step (after physics): fuses, impacts. */
  step(dt: number): void {
    for (let i = this.active.length - 1; i >= 0; i--) {
      const p = this.active[i];
      p.age += dt;
      p.grace -= dt;
      const v = p.body.linvel();
      vel.set(v.x, v.y, v.z);
      let boom = p.age > 12;
      if (p.fuse !== null) {
        p.fuse -= dt;
        if (p.fuse <= 0) boom = true;
      } else if (p.grace <= 0 && vel.distanceTo(p.lastVel) > 3.5) boom = true;
      p.lastVel.copy(vel);
      if (boom) this.detonate(p);
    }
  }

  /** Render: meshes follow their bodies, `alpha` of the way between the last two steps. */
  sync(alpha: number): void {
    for (const p of this.active) {
      p.drawn.position(alpha, p.mesh.position);
      p.drawn.rotation(alpha, p.mesh.quaternion);
    }
  }

  detonate(p: Projectile): void {
    const i = this.active.indexOf(p);
    if (i < 0) return;
    this.active.splice(i, 1);
    const t = p.body.translation();
    pos.set(t.x, t.y, t.z);
    this.physics.removeBody(p.body);
    p.mesh.removeFromParent();
    this.onDetonate(p, pos.x, pos.y, pos.z);
  }

  clear(): void {
    for (const p of this.active) {
      this.physics.removeBody(p.body);
      p.mesh.removeFromParent();
    }
    this.active.length = 0;
  }
}
