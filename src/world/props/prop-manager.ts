import type { Collider, ColliderDesc } from '@dimforge/rapier3d-compat';
import * as THREE from 'three';
import type { Entity } from '../../ecs/entity';
import type { FixedSystem } from '../../ecs/scheduler';
import { teleport, Transform } from '../../ecs/transform';
import type { World } from '../../ecs/world';
import { GROUPS_DYNAMIC_PROP, GROUPS_STATIC_PROP } from '../../physics/collision-groups';
import { Thing, type Touch } from '../../physics/contacts';
import type { PhysicsWorld } from '../../physics/physics-world';
import { RigidBodyRef } from '../../physics/rigid-body-sync';
import { RenderObject } from '../../rendering/render-sync';
import type { PropSpec } from '../gen/types';
import {
  CONTAINER_COLORS,
  farGeometryKey,
  PROP_PHYSICS,
  propGeometryKey,
  type SolidPart,
} from './prop-library';

const MAX_DEBRIS = 40;
/**
 * Most props shown at once (the batch's capacity). Only props in range are instances, so three's
 * per-pass loop over the batch (main view and each shadow cascade) stays short.
 */
const MAX_SHOWN = 8192;
const DEBRIS_LIFETIME = 45;
/** Side of a cell of the grid in which breakable props are looked up (m). */
const CELL = 8;
/** Share of the prop distance within which props draw their detailed version. */
const DETAIL_SHARE = 0.35;

const NONE: readonly number[] = [];
const cellOf = (cx: number, cz: number): number => (cx + 4096) * 8192 + (cz + 4096);

interface Debris {
  entity: Entity;
  mesh: THREE.Mesh;
  bornAt: number;
}

/**
 * All street furniture in one BatchedMesh (a single draw call). Only props within the prop
 * distance are instances (added and removed as the camera moves); static colliders are created
 * per streamed chunk; props hit hard enough are knocked loose and become pooled dynamic debris
 * bodies.
 */
export class PropManager {
  readonly mesh: THREE.BatchedMesh;
  /** Batch instance of each prop while shown, else −1. */
  private readonly instanceOf: Int32Array;
  /** Batch geometry of each prop (−1: no geometry). */
  private readonly geometryOf: Int32Array;
  /** Batch geometry of its distant version (same as `geometryOf` when it has none). */
  private readonly farGeometryOf: Int32Array;
  private readonly capacity: number;
  /**
   * Knocked-loose debris draws with its own copy of the props material: sharing the batch's would
   * flip that material between its batched and plain shader variants, and the first knock would
   * stall a frame compiling the plain one (see `warmUp`).
   */
  private readonly debrisMaterial: THREE.Material;
  private readonly knocked: Uint8Array;
  private readonly colliders = new Map<number, readonly Collider[]>();
  /** What physics knows the props by: the same thing standing and knocked loose. */
  private readonly things = new Map<number, Thing>();
  /** Props that vehicles can break off, by grid cell. */
  private readonly breakable = new Map<number, number[]>();
  private readonly debris: Debris[] = [];
  private readonly matrix = new THREE.Matrix4();
  private readonly quat = new THREE.Quaternion();
  private readonly up = new THREE.Vector3(0, 1, 0);
  private readonly pos = new THREE.Vector3();
  private readonly one = new THREE.Vector3(1, 1, 1);
  private readonly color = new THREE.Color();
  private visibleCount = 0;
  private simTime = 0;

  constructor(
    private readonly props: readonly PropSpec[],
    private readonly library: Map<string, THREE.BufferGeometry>,
    material: THREE.Material,
    private readonly physics: PhysicsWorld,
    private readonly world: World,
    private readonly scene: THREE.Scene,
  ) {
    let vertices = 0;
    let indices = 0;
    for (const g of library.values()) {
      vertices += g.getAttribute('position').count;
      indices += g.index?.count ?? 0;
    }
    this.debrisMaterial = material.clone();
    this.debrisMaterial.name = `${material.name}:debris`;
    this.debrisMaterial.onBeforeCompile = (shader, renderer) => material.onBeforeCompile(shader, renderer);
    this.debrisMaterial.customProgramCacheKey = () => material.customProgramCacheKey();
    this.capacity = Math.max(1, Math.min(props.length, MAX_SHOWN));
    this.mesh = new THREE.BatchedMesh(this.capacity, vertices, indices, material);
    this.mesh.perObjectFrustumCulled = true;
    this.mesh.sortObjects = false;
    this.mesh.castShadow = true;
    this.mesh.receiveShadow = true;
    this.mesh.name = 'props';
    const geometryIds = new Map<string, number>();
    for (const [key, g] of library) geometryIds.set(key, this.mesh.addGeometry(g));
    this.instanceOf = new Int32Array(props.length).fill(-1);
    this.geometryOf = new Int32Array(props.length).fill(-1);
    this.farGeometryOf = new Int32Array(props.length).fill(-1);
    this.knocked = new Uint8Array(props.length);
    props.forEach((p, i) => {
      const key = propGeometryKey(p.type, p.variant);
      this.geometryOf[i] = geometryIds.get(key) ?? -1;
      this.farGeometryOf[i] = geometryIds.get(farGeometryKey(key)) ?? this.geometryOf[i];
      if (!Number.isFinite(PROP_PHYSICS[p.type].breakEnergy)) return;
      const cell = cellOf(Math.floor(p.x / CELL), Math.floor(p.z / CELL));
      const there = this.breakable.get(cell);
      if (there) there.push(i);
      else this.breakable.set(cell, [i]);
    });
    // The colour texture exists from the start (it is part of the batch's shader variant).
    if (geometryIds.size > 0) {
      const probe = this.mesh.addInstance(0);
      this.mesh.setColorAt(probe, this.color.setHex(0xffffff));
      this.mesh.deleteInstance(probe);
    }
    scene.add(this.mesh);
  }

  get stats(): { total: number; visible: number; knocked: number; debris: number; colliders: number } {
    let knocked = 0;
    for (let i = 0; i < this.knocked.length; i++) knocked += this.knocked[i];
    return {
      total: this.props.length,
      visible: this.visibleCount,
      knocked,
      debris: this.debris.length,
      colliders: this.colliders.size,
    };
  }

  /**
   * Shader warm-up: a piece of debris near `at` (the first knock would stall a frame compiling its
   * shader). Returns its removal.
   */
  warmUp(at: THREE.Vector3): () => void {
    const geometry = this.library.values().next().value;
    if (!geometry) return () => undefined;
    const mesh = new THREE.Mesh(geometry, this.debrisMaterial);
    mesh.position.set(at.x, at.y - 2, at.z - 6);
    mesh.castShadow = true;
    mesh.receiveShadow = true;
    this.scene.add(mesh);
    return () => this.scene.remove(mesh);
  }

  /**
   * Shows props within `radius` of (x, z) (cranes farther); removes the rest from the batch.
   * Props with a distant version (trees) use it beyond `DETAIL_SHARE` of the radius.
   */
  updateVisibility(x: number, z: number, radius: number): void {
    const r2 = radius * radius;
    const detail2 = r2 * DETAIL_SHARE * DETAIL_SHARE;
    // Leaving props first, so their batch slots are free for the ones coming into range.
    for (let i = 0; i < this.props.length; i++) {
      const instance = this.instanceOf[i];
      if (instance < 0) continue;
      if (!this.inRange(i, x, z, r2)) {
        this.mesh.deleteInstance(instance);
        this.instanceOf[i] = -1;
      } else if (this.farGeometryOf[i] !== this.geometryOf[i]) {
        const want = this.detailFor(i, x, z, detail2);
        if (this.mesh.getGeometryIdAt(instance) !== want) this.mesh.setGeometryIdAt(instance, want);
      }
    }
    for (let i = 0; i < this.props.length; i++) {
      if (this.instanceOf[i] >= 0) continue;
      if (this.geometryOf[i] < 0 || this.mesh.instanceCount >= this.capacity || !this.inRange(i, x, z, r2))
        continue;
      const p = this.props[i];
      const instance = this.mesh.addInstance(this.detailFor(i, x, z, detail2));
      this.instanceOf[i] = instance;
      this.mesh.setMatrixAt(instance, this.propMatrix(p));
      this.color.setHex(
        p.type === 'container' ? CONTAINER_COLORS[p.variant % CONTAINER_COLORS.length] : 0xffffff,
      );
      this.mesh.setColorAt(instance, this.color);
    }
    this.visibleCount = this.mesh.instanceCount;
    // three computes a batch's bounds once and never again; stale bounds around the old camera
    // position culled the whole batch (every lamp, tree and hydrant) when that area left the view.
    this.mesh.computeBoundingBox();
    this.mesh.computeBoundingSphere();
  }

  private detailFor(i: number, x: number, z: number, detail2: number): number {
    const p = this.props[i];
    const dx = p.x - x;
    const dz = p.z - z;
    return dx * dx + dz * dz < detail2 ? this.geometryOf[i] : this.farGeometryOf[i];
  }

  private inRange(i: number, x: number, z: number, r2: number): boolean {
    const p = this.props[i];
    const dx = p.x - x;
    const dz = p.z - z;
    return this.knocked[i] === 0 && dx * dx + dz * dz < r2 * (p.type === 'crane' ? 6 : 1);
  }

  addColliders(propIds: readonly number[]): void {
    const { rapier, world, contacts } = this.physics;
    for (const id of propIds) {
      if (this.colliders.has(id) || this.knocked[id] === 1) continue;
      const p = this.props[id];
      const spec = PROP_PHYSICS[p.type];
      let thing = this.things.get(id);
      if (!thing) this.things.set(id, (thing = new Thing('prop', id, spec.material, Infinity)));
      this.quat.setFromAxisAngle(this.up, p.rotY);
      const { x, y, z, w } = this.quat;
      const colliders: Collider[] = [];
      for (const part of spec.parts) {
        const at = this.pos.fromArray(part.at).applyQuaternion(this.quat);
        const desc = this.shapeOf(part)
          .setTranslation(p.x + at.x, p.y + at.y, p.z + at.z)
          .setRotation({ x, y, z, w })
          .setCollisionGroups(GROUPS_STATIC_PROP);
        if (Number.isFinite(spec.knockForce)) {
          desc
            .setActiveEvents(rapier.ActiveEvents.CONTACT_FORCE_EVENTS)
            .setContactForceEventThreshold(spec.knockForce);
        }
        const collider = world.createCollider(desc);
        contacts.register(thing, collider);
        colliders.push(collider);
      }
      this.colliders.set(id, colliders);
    }
  }

  private shapeOf({ half: [x, y, z], round }: SolidPart): ColliderDesc {
    const { ColliderDesc } = this.physics.rapier;
    return round ? ColliderDesc.cylinder(y, x) : ColliderDesc.cuboid(x, y, z);
  }

  removeColliders(propIds: readonly number[]): void {
    for (const id of propIds) {
      const colliders = this.colliders.get(id);
      if (!colliders) continue;
      for (const collider of colliders) this.physics.removeCollider(collider);
      this.colliders.delete(id);
    }
  }

  /** Standing props within `radius` of (x, z) that a vehicle can break off (into `out`). */
  breakableNear(x: number, z: number, radius: number, out: number[]): void {
    out.length = 0;
    // A prop counts from its middle; a bench is 1.7 m long.
    radius += 1;
    const x1 = Math.floor((x + radius) / CELL);
    const z1 = Math.floor((z + radius) / CELL);
    for (let cx = Math.floor((x - radius) / CELL); cx <= x1; cx++)
      for (let cz = Math.floor((z - radius) / CELL); cz <= z1; cz++)
        for (const id of this.breakable.get(cellOf(cx, cz)) ?? NONE) {
          const p = this.props[id];
          if (this.knocked[id] === 0 && (p.x - x) ** 2 + (p.z - z) ** 2 < radius * radius) out.push(id);
        }
  }

  /** Energy (J) it takes to break a prop off. */
  breakEnergy(id: number): number {
    return PROP_PHYSICS[this.props[id].type].breakEnergy;
  }

  /** The collider of a prop that stands and can be broken off, while its chunk is near. */
  colliderOf(id: number): Collider | undefined {
    return this.colliders.get(id)?.[0];
  }

  /** Converts a prop into a loose dynamic body. Returns false if it cannot be knocked. */
  knock(id: number): boolean {
    const p = this.props[id];
    if (!p || this.knocked[id] === 1) return false;
    const spec = PROP_PHYSICS[p.type];
    const geometry = this.library.get(propGeometryKey(p.type, p.variant));
    if (!Number.isFinite(spec.knockForce) || !geometry) return false;
    this.knocked[id] = 1;
    this.removeColliders([id]);
    const instance = this.instanceOf[id];
    if (instance >= 0) {
      this.mesh.deleteInstance(instance);
      this.instanceOf[id] = -1;
    }
    if (this.debris.length >= MAX_DEBRIS) this.despawn(this.debris.shift() as Debris);

    this.quat.setFromAxisAngle(this.up, p.rotY);
    const body = this.physics.world.createRigidBody(
      this.physics.rapier.RigidBodyDesc.dynamic()
        .setTranslation(p.x, p.y + 0.02, p.z)
        .setRotation({ x: this.quat.x, y: this.quat.y, z: this.quat.z, w: this.quat.w })
        .setCcdEnabled(true),
    );
    const [part] = spec.parts;
    const volume = 8 * part.half[0] * part.half[1] * part.half[2];
    const collider = this.physics.world.createCollider(
      this.shapeOf(part)
        .setTranslation(...part.at)
        .setDensity(spec.mass / Math.max(1e-3, volume))
        .setFriction(0.8)
        // Without a bounce it stays on the bumper until it goes under the car.
        .setRestitution(0.3)
        .setCollisionGroups(GROUPS_DYNAMIC_PROP),
      body,
    );
    const thing = this.things.get(id) ?? new Thing('prop', id, spec.material, spec.mass);
    thing.mass = spec.mass;
    this.physics.contacts.register(thing, collider);
    const mesh = new THREE.Mesh(geometry, this.debrisMaterial);
    mesh.castShadow = true;
    mesh.receiveShadow = true;
    this.scene.add(mesh);
    const entity = this.world.create();
    this.world.add(entity, Transform);
    teleport(
      this.world.soa(Transform),
      entity,
      p.x,
      p.y + 0.02,
      p.z,
      this.quat.x,
      this.quat.y,
      this.quat.z,
      this.quat.w,
    );
    this.world.set(entity, RigidBodyRef, body);
    this.world.set(entity, RenderObject, mesh);
    this.debris.push({ entity, mesh, bornAt: this.simTime });
    return true;
  }

  /** After the physics step: props that were hit hard enough come loose. */
  createSystem(): FixedSystem {
    return {
      name: 'propKnock',
      phase: 'postPhysics',
      fixedUpdate: (ctx): void => {
        this.simTime = ctx.time;
        for (const touch of this.physics.contacts.touches) {
          if (!touch.now) continue;
          this.feel(touch, touch.a.thing, touch.b.thing, ctx.dt);
          this.feel(touch, touch.b.thing, touch.a.thing, ctx.dt);
        }
        while (this.debris.length > 0 && ctx.time - this.debris[0].bornAt > DEBRIS_LIFETIME) {
          this.despawn(this.debris.shift() as Debris);
        }
      },
    };
  }

  private feel(touch: Touch, { kind, id }: Thing, other: Thing, dt: number): void {
    if (kind !== 'prop' || this.knocked[id] === 1) return;
    // What the blow of a vehicle breaks has come off before (`Breakaway`): the rest withstands it.
    if (touch.impact && other.kind === 'vehicle') return;
    const force = touch.impulse / dt;
    if (force >= PROP_PHYSICS[this.props[id].type].knockForce) this.knock(id);
  }

  /** Nearest knockable prop within `radius` of (x, z) (used by tests and the dev console). */
  nearestKnockable(x: number, z: number, radius: number): number {
    let best = -1;
    let bestD = radius * radius;
    this.props.forEach((p, i) => {
      if (this.knocked[i] === 1 || !Number.isFinite(PROP_PHYSICS[p.type].knockForce)) return;
      const d = (p.x - x) ** 2 + (p.z - z) ** 2;
      if (d < bestD) {
        bestD = d;
        best = i;
      }
    });
    return best;
  }

  isKnocked(id: number): boolean {
    return this.knocked[id] === 1;
  }

  hasCollider(id: number): boolean {
    return this.colliders.has(id);
  }

  private despawn(d: Debris): void {
    const body = this.world.get(d.entity, RigidBodyRef);
    if (body) this.physics.removeBody(body);
    this.world.destroy(d.entity);
    this.scene.remove(d.mesh);
  }

  private propMatrix(p: PropSpec): THREE.Matrix4 {
    this.quat.setFromAxisAngle(this.up, p.rotY);
    this.pos.set(p.x, p.y, p.z);
    return this.matrix.compose(this.pos, this.quat, this.one);
  }
}
