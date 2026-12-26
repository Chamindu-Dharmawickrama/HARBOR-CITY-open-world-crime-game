import type { RigidBody } from '@dimforge/rapier3d-compat';
import * as THREE from 'three';
import type { Rng } from '../../core/rng';
import { Group, interactionGroups } from '../../physics/collision-groups';
import { Thing } from '../../physics/contacts';
import type { DrawnBody } from '../../physics/drawn-body';
import type { PhysicsWorld } from '../../physics/physics-world';
import type { ParticleSystem } from '../../rendering/particles/particle-system';
import { PARTICLES } from '../../rendering/particles/particle-system';
import { assignShadowDepthMaterials } from '../../rendering/shadow-depth';
import type { VehicleMaterials } from '../body/vehicle-materials';
import type { WheelState } from '../sim/raycast-vehicle';
import type { VehicleInstance } from '../vehicle-manager';

const LOOSE = {
  /** They lie about for this long (s), and only so many at a time: the oldest goes first. */
  lifetime: 30,
  most: 14,
  /** For this long a part does not touch vehicles: it starts inside the one it comes from (s). */
  apart: 0.6,
  /** Mass (kg). */
  mass: { door: 24, bonnet: 16, bumper: 7 },
  /** Half of the least thickness of a solid (m). */
  thin: 0.03,
} as const;

const WITHOUT_VEHICLES = Group.WORLD | Group.DEBRIS | Group.PROP | Group.SEABED;
const GROUPS = interactionGroups(Group.DEBRIS, WITHOUT_VEHICLES | Group.VEHICLE);
const FRESH = interactionGroups(Group.DEBRIS, WITHOUT_VEHICLES);

interface Loose {
  readonly body: RigidBody;
  readonly drawn: DrawnBody;
  mesh: THREE.Mesh | null;
  /** Makes the mesh of a part, when its turn comes. */
  make: (() => THREE.Mesh) | null;
  /** What is its own and must be freed with it. */
  own: readonly { dispose(): void }[];
  readonly isWheel: boolean;
  age: number;
}

const at = new THREE.Vector3();
const turn = new THREE.Quaternion();
const out = new THREE.Vector3();
const size = new THREE.Vector3();

/** Wheels, doors, bonnets and bumpers that have come off: things of their own that lie on the road for a while. */
export class LooseParts {
  private readonly list: Loose[] = [];
  private readonly wheelGeometry = new THREE.CylinderGeometry(1, 1, 1, 14).rotateZ(Math.PI / 2);
  private readonly wheelMaterial = new THREE.MeshStandardMaterial({
    name: 'looseWheel',
    color: 0x161616,
    roughness: 0.9,
  });

  constructor(
    private readonly physics: PhysicsWorld,
    private readonly scene: THREE.Scene,
    private readonly materials: VehicleMaterials,
    private readonly sparks: ParticleSystem,
    private readonly rng: Rng,
  ) {}

  get wheels(): number {
    return this.list.reduce((n, l) => n + (l.isWheel ? 1 : 0), 0);
  }

  get count(): number {
    return this.list.length;
  }

  /** A wheel has come off at its hub. */
  wheel(v: VehicleInstance, w: WheelState): void {
    const { rapier } = this.physics;
    const mesh = new THREE.Mesh(this.wheelGeometry, this.wheelMaterial);
    mesh.scale.set(v.def.wheelWidth, v.def.wheelRadius, v.def.wheelRadius);
    at.set(w.hx, w.hy - w.suspensionLength, w.hz);
    // Cylinder axis along local X like the wheel.
    const solid = rapier.ColliderDesc.cylinder(v.def.wheelWidth / 2, v.def.wheelRadius)
      .setRotation({ x: 0, y: 0, z: Math.SQRT1_2, w: Math.SQRT1_2 })
      .setDensity(120)
      .setCollisionGroups(GROUPS);
    this.release(v, solid, 'rubber', true, () => mesh);
  }

  /** A door, the bonnet or a bumper (index into the parts of the model) has come off. */
  part(v: VehicleInstance, index: number): void {
    const { view } = v;
    const { kind, box } = view.model.parts[index];
    box.getCenter(at);
    box.getSize(size).multiplyScalar(0.5);
    const solid = this.physics.rapier.ColliderDesc.cuboid(
      Math.max(LOOSE.thin, size.x),
      Math.max(LOOSE.thin, size.y),
      Math.max(LOOSE.thin, size.z),
    )
      .setMass(LOOSE.mass[kind])
      .setFriction(0.5)
      .setCollisionGroups(FRESH);
    const loose = this.release(v, solid, 'metal', false, () => {
      const geometry = view.cutPart(index);
      const paint = view.burnt ? null : this.materials.createPaint(0, view.paint, THREE.DoubleSide);
      loose.own = paint ? [geometry, paint] : [geometry];
      return new THREE.Mesh(geometry, paint ?? this.materials.burnt);
    });
  }

  /** Sets something free that was at `at` (in the axes of the vehicle), thrown a little outward and up. */
  private release(
    v: VehicleInstance,
    solid: InstanceType<PhysicsWorld['rapier']['ColliderDesc']>,
    material: 'rubber' | 'metal',
    isWheel: boolean,
    make: () => THREE.Mesh,
  ): Loose {
    const { rapier, world } = this.physics;
    const { rng } = this;
    const r = v.sim.body.rotation();
    turn.set(r.x, r.y, r.z, r.w);
    out.set(at.x, 0, at.z).normalize().applyQuaternion(turn).multiplyScalar(1.5);
    at.applyQuaternion(turn).add(v.sim.body.translation());
    const lv = v.sim.body.linvel();
    const body = world.createRigidBody(
      rapier.RigidBodyDesc.dynamic()
        .setTranslation(at.x, at.y, at.z)
        .setRotation(r)
        .setLinvel(lv.x + out.x + rng.range(-1, 1), lv.y + 3, lv.z + out.z + rng.range(-1, 1))
        .setAngvel({ x: rng.range(-6, 6), y: rng.range(-2, 2), z: isWheel ? 0 : rng.range(-3, 3) }),
    );
    const collider = world.createCollider(solid, body);
    this.physics.contacts.register(new Thing('debris', -1, material, body.mass()), collider);
    const drawn = this.physics.follow(body);
    const loose: Loose = { body, drawn, mesh: null, make, own: [], isWheel, age: 0 };
    this.list.push(loose);
    if (this.list.length > LOOSE.most) this.drop(0);
    for (let i = 0; i < 12; i++)
      this.sparks.emit(
        at.x,
        at.y,
        at.z,
        rng.range(-4, 4),
        rng.range(1, 5),
        rng.range(-4, 4),
        PARTICLES.spark,
      );
    return loose;
  }

  step(dt: number): void {
    for (let i = this.list.length - 1; i >= 0; i--) {
      const l = this.list[i];
      const fresh = l.age < LOOSE.apart;
      l.age += dt;
      if (fresh && l.age >= LOOSE.apart) l.body.collider(0).setCollisionGroups(GROUPS);
      if (l.age > LOOSE.lifetime) this.drop(i);
    }
  }

  private drop(index: number): void {
    const [l] = this.list.splice(index, 1);
    this.physics.removeBody(l.body);
    l.mesh?.removeFromParent();
    for (const thing of l.own) thing.dispose();
  }

  /** Moves what is there; one new part a frame gets its mesh (some 0.5 ms). */
  draw(alpha: number): void {
    let made = false;
    for (const l of this.list) {
      if (!l.mesh) {
        if (made || !l.make) continue;
        made = true;
        l.mesh = l.make();
        l.make = null;
        l.mesh.castShadow = true;
        // (Otherwise it gets its shadow material half a second later, and that is a second shader.)
        assignShadowDepthMaterials(l.mesh);
        this.scene.add(l.mesh);
      }
      l.drawn.position(alpha, l.mesh.position);
      l.drawn.rotation(alpha, l.mesh.quaternion);
    }
  }

  /** A sample of everything that may come off in view of the camera (else its shader is compiled in the crash). */
  warmUp(x: number, y: number, z: number): () => void {
    const box = new THREE.BoxGeometry(1, 1, 1);
    const count = box.getAttribute('position').count;
    box.setAttribute('color', new THREE.BufferAttribute(new Uint8Array(count * 4), 4, true));
    box.setAttribute('aSurf', new THREE.BufferAttribute(new Uint8Array(count * 4), 4, true));
    const like = this.materials.createPaint(0);
    const paint = this.materials.createPaint(0, like, THREE.DoubleSide);
    const samples = [
      new THREE.Mesh(this.wheelGeometry, this.wheelMaterial),
      new THREE.Mesh(box, paint),
      new THREE.Mesh(box, this.materials.burnt),
    ];
    samples.forEach((mesh, i) => {
      mesh.position.set(x + i * 2, y - 2, z - 8);
      mesh.castShadow = true;
      assignShadowDepthMaterials(mesh);
      this.scene.add(mesh);
    });
    return () => {
      for (const mesh of samples) this.scene.remove(mesh);
      box.dispose();
      like.dispose();
      paint.dispose();
    };
  }
}
