import type {
  Ball,
  Collider,
  EventQueue,
  RigidBody,
  World as RapierWorld,
  Ray,
  Vector,
} from '@dimforge/rapier3d-compat';
import { FIXED_STEP_SECONDS } from '../core/loop';
import { GROUPS_DYNAMIC_PROP, GROUPS_STATIC_WORLD } from './collision-groups';
import { Contacts } from './contacts';
import { DrawnBody } from './drawn-body';
import type { Rapier } from './rapier';

export interface RayHit {
  hit: boolean;
  distance: number;
  x: number;
  y: number;
  z: number;
  nx: number;
  ny: number;
  nz: number;
  collider: Collider | null;
}

export function createRayHit(): RayHit {
  return { hit: false, distance: 0, x: 0, y: 0, z: 0, nx: 0, ny: 1, nz: 0, collider: null };
}

export interface BoxBodyOptions {
  halfExtents: readonly [number, number, number];
  position: readonly [number, number, number];
  rotation?: readonly [number, number, number, number];
  density?: number;
  friction?: number;
  restitution?: number;
  groups?: number;
  linearVelocity?: readonly [number, number, number];
  ccd?: boolean;
}

/** Thin wrapper around a Rapier world: fixed timestep, body helpers, allocation-free ray casts. */
export class PhysicsWorld {
  readonly world: RapierWorld;
  /** What touched what in the last step (colliders with CONTACT_FORCE_EVENTS, above their threshold). */
  readonly contacts: Contacts;
  private readonly ray: Ray;
  private readonly events: EventQueue;
  private readonly balls = new Map<number, Ball>();
  private readonly drawn = new Map<number, DrawnBody>();
  private readonly shapePos: Vector = { x: 0, y: 0, z: 0 };
  private readonly shapeVel: Vector = { x: 0, y: 0, z: 0 };
  private readonly identityRot = { x: 0, y: 0, z: 0, w: 1 };

  constructor(
    readonly rapier: Rapier,
    gravityY = -9.81,
    readonly stepSeconds = FIXED_STEP_SECONDS,
  ) {
    this.world = new rapier.World({ x: 0, y: gravityY, z: 0 });
    this.world.timestep = stepSeconds;
    // After every step the wrapper goes through all bodies and colliders for pieces torn off soft bodies.
    // The game has none, and with a city of colliders that took 5 % of the main thread.
    const { world } = this;
    const mapPieces = world.mapNewSoftBodies.bind(world);
    world.mapNewSoftBodies = () => {
      if (world.softBodies.len() > 0) mapPieces();
    };
    this.ray = new rapier.Ray({ x: 0, y: 0, z: 0 }, { x: 0, y: -1, z: 0 });
    this.events = new rapier.EventQueue(true);
    this.contacts = new Contacts(this.world, stepSeconds);
  }

  /** Fixed steps taken so far (lets a body's controller tell consecutive steps apart). */
  stepCount = 0;

  /** Advances one fixed step and works out what touched what (`contacts`). */
  step(): void {
    this.stepCount++;
    for (const body of this.drawn.values()) body.remember();
    this.events.clear();
    this.contacts.beforeStep();
    this.world.step(this.events);
    this.contacts.afterStep(this.events);
  }

  get bodyCount(): number {
    return this.world.bodies.len();
  }

  get colliderCount(): number {
    return this.world.colliders.len();
  }

  /** Dynamic bodies that are currently simulated (not asleep). O(n): call at UI rate, not per tick. */
  countAwakeDynamic(): number {
    let n = 0;
    this.world.bodies.forEach((body) => {
      if (body.isDynamic() && !body.isSleeping()) n++;
    });
    return n;
  }

  createFixedBox(options: BoxBodyOptions): Collider {
    const { rapier } = this;
    const [hx, hy, hz] = options.halfExtents;
    const [x, y, z] = options.position;
    const desc = rapier.ColliderDesc.cuboid(hx, hy, hz)
      .setTranslation(x, y, z)
      .setFriction(options.friction ?? 0.8)
      .setRestitution(options.restitution ?? 0)
      .setCollisionGroups(options.groups ?? GROUPS_STATIC_WORLD);
    if (options.rotation) {
      const [qx, qy, qz, qw] = options.rotation;
      desc.setRotation({ x: qx, y: qy, z: qz, w: qw });
    }
    return this.world.createCollider(desc);
  }

  createDynamicBox(options: BoxBodyOptions): RigidBody {
    const { rapier } = this;
    const [x, y, z] = options.position;
    const bodyDesc = rapier.RigidBodyDesc.dynamic()
      .setTranslation(x, y, z)
      .setCcdEnabled(options.ccd ?? false);
    if (options.rotation) {
      const [qx, qy, qz, qw] = options.rotation;
      bodyDesc.setRotation({ x: qx, y: qy, z: qz, w: qw });
    }
    if (options.linearVelocity) {
      const [vx, vy, vz] = options.linearVelocity;
      bodyDesc.setLinvel(vx, vy, vz);
    }
    const body = this.world.createRigidBody(bodyDesc);
    const [hx, hy, hz] = options.halfExtents;
    const colliderDesc = rapier.ColliderDesc.cuboid(hx, hy, hz)
      .setDensity(options.density ?? 400)
      .setFriction(options.friction ?? 0.7)
      .setRestitution(options.restitution ?? 0.05)
      .setCollisionGroups(options.groups ?? GROUPS_DYNAMIC_PROP);
    this.world.createCollider(colliderDesc, body);
    return body;
  }

  /** Keeps the last pose of a body as well, so that it can be drawn between two steps, until it is removed. */
  follow(body: RigidBody): DrawnBody {
    const drawn = new DrawnBody(body);
    this.drawn.set(body.handle, drawn);
    return drawn;
  }

  removeBody(body: RigidBody): void {
    this.drawn.delete(body.handle);
    this.contacts.forgetBody(body);
    this.world.removeRigidBody(body);
  }

  removeCollider(collider: Collider): void {
    this.contacts.forget(collider);
    this.world.removeCollider(collider, false);
  }

  /**
   * Casts a ray (direction need not be normalised; distance is along the normalised direction).
   * Writes into `out` and returns `out.hit`.
   */
  castRay(
    ox: number,
    oy: number,
    oz: number,
    dx: number,
    dy: number,
    dz: number,
    maxDistance: number,
    out: RayHit,
    groups?: number,
    excludeBody?: RigidBody,
  ): boolean {
    const len = Math.hypot(dx, dy, dz);
    out.hit = false;
    out.collider = null;
    if (len === 0) return false;
    const ray = this.ray;
    ray.origin.x = ox;
    ray.origin.y = oy;
    ray.origin.z = oz;
    ray.dir.x = dx / len;
    ray.dir.y = dy / len;
    ray.dir.z = dz / len;
    const hit = this.world.castRayAndGetNormal(
      ray,
      maxDistance,
      true,
      undefined,
      groups,
      undefined,
      excludeBody,
    );
    if (!hit) return false;
    out.hit = true;
    out.distance = hit.timeOfImpact;
    out.x = ox + ray.dir.x * hit.timeOfImpact;
    out.y = oy + ray.dir.y * hit.timeOfImpact;
    out.z = oz + ray.dir.z * hit.timeOfImpact;
    out.nx = hit.normal.x;
    out.ny = hit.normal.y;
    out.nz = hit.normal.z;
    out.collider = hit.collider;
    return true;
  }

  /**
   * Sweeps a sphere from the origin along the direction (normalised internally) and returns the
   * free travel distance (`maxDistance` when nothing is hit, 0 when it starts overlapping).
   */
  castSphere(
    ox: number,
    oy: number,
    oz: number,
    dx: number,
    dy: number,
    dz: number,
    radius: number,
    maxDistance: number,
    groups?: number,
    excludeBody?: RigidBody,
  ): number {
    const len = Math.hypot(dx, dy, dz);
    if (len === 0 || maxDistance <= 0) return Math.max(0, maxDistance);
    this.shapePos.x = ox;
    this.shapePos.y = oy;
    this.shapePos.z = oz;
    this.shapeVel.x = dx / len;
    this.shapeVel.y = dy / len;
    this.shapeVel.z = dz / len;
    const hit = this.world.castShape(
      this.shapePos,
      this.identityRot,
      this.shapeVel,
      this.ball(radius),
      0,
      maxDistance,
      true,
      undefined,
      groups,
      undefined,
      excludeBody,
    );
    return hit ? Math.max(0, Math.min(maxDistance, hit.time_of_impact)) : maxDistance;
  }

  /** True if a sphere at the point overlaps any collider (matching `groups`). */
  overlapsSphere(
    x: number,
    y: number,
    z: number,
    radius: number,
    groups?: number,
    excludeBody?: RigidBody,
  ): boolean {
    this.shapePos.x = x;
    this.shapePos.y = y;
    this.shapePos.z = z;
    return (
      this.world.intersectionWithShape(
        this.shapePos,
        this.identityRot,
        this.ball(radius),
        undefined,
        groups,
        undefined,
        excludeBody,
      ) !== null
    );
  }

  /** True if a box (half extents hx, hy, hz, rotation `q`) at the point overlaps any collider (matching `groups`). */
  overlapsBox(
    x: number,
    y: number,
    z: number,
    q: { x: number; y: number; z: number; w: number },
    hx: number,
    hy: number,
    hz: number,
    groups?: number,
    excludeBody?: RigidBody,
  ): boolean {
    this.shapePos.x = x;
    this.shapePos.y = y;
    this.shapePos.z = z;
    return (
      this.world.intersectionWithShape(
        this.shapePos,
        q,
        new this.rapier.Cuboid(hx, hy, hz),
        undefined,
        groups,
        undefined,
        excludeBody,
      ) !== null
    );
  }

  private ball(radius: number): Ball {
    const key = Math.round(radius * 1000);
    let ball = this.balls.get(key);
    if (!ball) {
      ball = new this.rapier.Ball(key / 1000);
      this.balls.set(key, ball);
    }
    return ball;
  }

  /** Line-segment buffers of every collider (for the physics debug view). */
  debugBuffers(): { vertices: Float32Array; colors: Float32Array } {
    return this.world.debugRender();
  }

  dispose(): void {
    this.world.free();
  }
}
