import type { Collider } from '@dimforge/rapier3d-compat';
import * as THREE from 'three';
import type { Attitude } from '../core/attitude';
import { lerp } from '../core/math';
import { Headlights } from '../rendering/effects/headlights';
import type { NpcCharacter } from '../characters/npc/npc-character';
import type { Entity } from '../ecs/entity';
import type { FixedSystem, RenderContext, RenderSystem } from '../ecs/scheduler';
import { interpolatePose, teleport, Transform, type PoseOut, type TransformStore } from '../ecs/transform';
import type { World } from '../ecs/world';
import { Thing } from '../physics/contacts';
import type { PhysicsWorld } from '../physics/physics-world';
import { RigidBodyRef } from '../physics/rigid-body-sync';
import { buildVehicleModel } from './body/vehicle-mesh';
import type { Righting } from './recovery/righting';
import { VehicleView, type VehicleMaterials } from './body/vehicle-view';
import { createHarm, type Harm } from './damage/harm';
import { BoatSim } from './sim/boat-sim';
import { RaycastVehicle } from './sim/raycast-vehicle';
import { PLAIN_ROAD, type Road } from './sim/road';
import { parkedControls } from './sim/vehicle-controls';
import type { VehicleSim, WaterQuery } from './sim/vehicle-sim';
import type { VehicleDef } from './vehicle-def';

export type DriverKind = 'none' | 'player' | 'npc';
/**
 * Who keeps the vehicle in the world: parked-car streaming, the traffic system, a story mission
 * (never despawned by distance), or nobody (spawned).
 */
export type VehicleOwner = 'parked' | 'traffic' | 'free' | 'mission';

/** One vehicle in the world: simulation, view, ECS entity and gameplay state. */
export interface VehicleInstance {
  readonly id: number;
  readonly def: VehicleDef;
  readonly sim: VehicleSim;
  readonly view: VehicleView;
  readonly entity: Entity;
  /** Paint colour (changed by a Fresh Coat respray). */
  colour: number;
  /** Locked parked cars need a window smash and a hotwire. */
  locked: boolean;
  driver: DriverKind;
  /** What is left of the engine (0 = destroyed) out of def.durability. */
  engineHealth: number;
  /** Damage to its parts, and what follows from it (cooling, fuel, lamps). */
  readonly harm: Harm;
  /** Share of every knock the engine feels (1: all of it; story cars take less). */
  frailty: number;
  onFire: boolean;
  /** Seconds the fire has burned (explodes after the fuse). */
  fireTime: number;
  wrecked: boolean;
  siren: boolean;
  /** Kept alive by the parked-car manager (the player used it). */
  persistent: boolean;
  /** Where it came from (parking spot index, or −1). */
  spot: number;
  /** Seconds a driverless vehicle has been at rest (it is put to sleep after a moment). */
  restTime: number;
  /** An NPC sitting at the wheel (carjack target). */
  occupant: NpcCharacter | null;
  /**
   * Seconds left in which impacts do no damage: a vehicle spawned overlapping something is pushed
   * apart by the solver with huge contact forces that are not a crash.
   */
  spawnGrace: number;
  owner: VehicleOwner;
  /** Controls are written by an AI driver (the manager leaves them alone). */
  aiDriven: boolean;
  /** Someone is getting in (or pulling the driver out): an AI driver must stop and wait. */
  held: boolean;
  /** How it lies, seconds it has lain still off its wheels, seconds its driver has tried in vain to move it. */
  attitude: Attitude;
  overturned: number;
  stuck: number;
  /** Where it was when it last got anywhere, and how long it had been stuck when help was last looked for (s). */
  readonly heldAt: { x: number; z: number; asked: number };
  /** On its way back onto its wheels (`VehicleRecovery`): nobody drives it, gets in or gets out. */
  righting: Righting | null;
  /** Turn signal (−1 left, 1 right, 0 off) and hazard lights. */
  indicator: number;
  hazard: boolean;
}

export interface SpawnOptions {
  colour?: number;
  locked?: boolean;
  engineOn?: boolean;
  spot?: number;
  owner?: VehicleOwner;
}

const pose: PoseOut = { x: 0, y: 0, z: 0, qx: 0, qy: 0, qz: 0, qw: 1 };
const lampPose = new THREE.Matrix4();
const lampPos = new THREE.Vector3();
const lampRot = new THREE.Quaternion();
const lampScale = new THREE.Vector3(1, 1, 1);
/** So many vehicles have dented meshes of their own at a time (0.5 to 0.8 MB each), and this many are worked out per frame. */
const DENTED = { most: 12, perFrame: 1 } as const;
/** Headlight beams are drawn for running vehicles within this distance of the camera (m). */
const BEAM_RANGE = 120;
const drift = { x: 0, y: 0, z: 0 };
/** A vehicle without a driver falls asleep after lying still for this long (s). */
const SLEEP_AFTER = 1;

/** Does a wheel of `v` stand on `other`? */
function standsOn({ sim }: VehicleInstance, other: VehicleInstance): boolean {
  return sim instanceof RaycastVehicle && sim.wheels.some((w) => w.on?.handle === other.sim.body.handle);
}

/** What a sleeping vehicle stands on besides the ground has begun to move, or is gone. */
function hasLostFooting({ sim }: VehicleInstance): boolean {
  if (!(sim instanceof RaycastVehicle)) return false;
  for (const { on } of sim.wheels) if (on && (!on.isValid() || !on.isSleeping())) return true;
  return false;
}

/** Creates, steps, renders and removes vehicles. */
export class VehicleManager {
  readonly vehicles: VehicleInstance[] = [];
  private readonly byBodyHandle = new Map<number, VehicleInstance>();
  private readonly byColliderHandle = new Map<number, VehicleInstance>();
  private readonly byIdentity = new Map<number, VehicleInstance>();
  private readonly transforms: TransformStore;
  private nextId = 1;
  private barPhase = 0;
  private readonly dented: VehicleInstance[] = [];
  /** How dark it is (0 day … 1 night): head lamps brighten and throw beams. */
  night = 0;
  private headlights: Headlights | null = null;
  private viewer: THREE.Object3D | null = null;
  /** Vehicles that touch each other, while they are looked at (`fallAsleep`). */
  private readonly group: VehicleInstance[] = [];
  /** Vehicles farther than this from `shadowViewer` (the camera) cast no shadow (a draw per cascade). */
  shadowViewer: THREE.Object3D | null = null;
  shadowCastDistance = Infinity;
  /** Vehicles within this of `shadowViewer` show their detailed mesh (interior, brakes, glass). */
  detailDistance = 45;
  readonly listeners: {
    spawned: ((v: VehicleInstance) => void)[];
    removed: ((v: VehicleInstance) => void)[];
  } = {
    spawned: [],
    removed: [],
  };

  constructor(
    private readonly physics: PhysicsWorld,
    private readonly world: World,
    private readonly scene: THREE.Scene,
    readonly materials: VehicleMaterials,
    /** Open water: boats float on it, cars and bikes flood and sink in it. */
    readonly water: WaterQuery,
    /** What the wheels roll on, and how wet it is. */
    private readonly road: Road = PLAIN_ROAD,
  ) {
    this.transforms = world.soa(Transform);
  }

  spawn(
    def: VehicleDef,
    x: number,
    y: number,
    z: number,
    yaw: number,
    options: SpawnOptions = {},
  ): VehicleInstance {
    const colour = options.colour ?? def.colours[0];
    const sim: VehicleSim =
      def.kind === 'boat'
        ? new BoatSim(this.physics, def, this.water, x, y, z, yaw)
        : new RaycastVehicle(this.physics, def, x, y, z, yaw, this.water, this.road);
    sim.engineOn = options.engineOn ?? false;
    if (!sim.engineOn) parkedControls(sim.controls);
    const view = new VehicleView(buildVehicleModel(def), def, this.materials, colour, this.nextId);
    this.scene.add(view.root);
    const entity = this.world.create();
    this.world.add(entity, Transform);
    const half = yaw / 2;
    teleport(this.transforms, entity, x, y, z, 0, Math.sin(half), 0, Math.cos(half));
    this.world.set(entity, RigidBodyRef, sim.body);
    const instance: VehicleInstance = {
      id: this.nextId++,
      def,
      sim,
      view,
      entity,
      colour,
      locked: options.locked ?? false,
      driver: 'none',
      engineHealth: def.durability,
      harm: createHarm(),
      frailty: 1,
      onFire: false,
      fireTime: 0,
      wrecked: false,
      siren: false,
      persistent: false,
      spot: options.spot ?? -1,
      restTime: 0,
      occupant: null,
      spawnGrace: 1.5,
      owner: options.owner ?? 'free',
      aiDriven: false,
      held: false,
      attitude: 'wheels',
      overturned: 0,
      stuck: 0,
      heldAt: { x, z, asked: 0 },
      righting: null,
      indicator: 0,
      hazard: false,
    };
    this.vehicles.push(instance);
    this.byBodyHandle.set(sim.body.handle, instance);
    this.byIdentity.set(instance.id, instance);
    const thing = new Thing('vehicle', instance.id, 'metal', def.mass);
    for (let i = 0; i < sim.body.numColliders(); i++) {
      const collider = sim.body.collider(i);
      this.byColliderHandle.set(collider.handle, instance);
      this.physics.contacts.register(thing, collider, i === 0 ? 'body' : 'cabin');
    }
    view.setTransform(x, y, z, 0, Math.sin(half), 0, Math.cos(half));
    for (const listener of this.listeners.spawned) listener(instance);
    return instance;
  }

  remove(v: VehicleInstance): void {
    const i = this.vehicles.indexOf(v);
    if (i < 0) return;
    this.vehicles.splice(i, 1);
    this.byBodyHandle.delete(v.sim.body.handle);
    this.byIdentity.delete(v.id);
    for (let c = 0; c < v.sim.body.numColliders(); c++)
      this.byColliderHandle.delete(v.sim.body.collider(c).handle);
    for (const listener of this.listeners.removed) listener(v);
    // Unlink the body before freeing it: the rigid-body sync must never touch a removed body.
    this.world.destroy(v.entity);
    v.view.dispose();
    v.sim.dispose();
  }

  /** Draws headlight beams and road pools at night, for vehicles near `viewer` (the camera). */
  enableHeadlights(viewer: THREE.Object3D): Headlights {
    if (!this.headlights) {
      this.headlights = new Headlights();
      this.scene.add(this.headlights.cones, this.headlights.pools);
    }
    this.viewer = viewer;
    return this.headlights;
  }

  /** Repaints a vehicle (and knocks the dents out). */
  repaint(v: VehicleInstance, colour: number): void {
    if (v.wrecked) return;
    v.view.repaint(colour);
    v.colour = colour;
  }

  byCollider(handle: number): VehicleInstance | undefined {
    return this.byColliderHandle.get(handle);
  }

  /**
   * Vehicles that touch, or stand on each other, fall asleep in the same step. One that is asleep beside one that
   * is not would be woken by it at once, and without its suspension for a step it drops a little, which wakes the
   * others again.
   */
  private fallAsleep(v: VehicleInstance): void {
    const { group } = this;
    group.length = 0;
    group.push(v);
    for (let i = 0; i < group.length; i++) {
      const member = group[i];
      if (this.isRestless(member)) return;
      for (const collider of member.sim.colliders)
        this.physics.world.contactPairsWith(collider, this.onNeighbour);
      // Wheels touch nothing as far as the physics engine knows.
      for (const other of this.vehicles)
        if (other !== member && (standsOn(member, other) || standsOn(other, member))) this.join(other);
    }
    for (const member of group) {
      member.sim.body.sleep();
      member.restTime = 0;
    }
  }

  private readonly onNeighbour = (collider: Collider): void => {
    const other = this.byColliderHandle.get(collider.handle);
    if (other) this.join(other);
  };

  private join(v: VehicleInstance): void {
    if (!this.group.includes(v)) this.group.push(v);
  }

  private isRestless(v: VehicleInstance): boolean {
    return v.restTime <= SLEEP_AFTER && !v.sim.body.isSleeping();
  }

  byId(id: number): VehicleInstance | undefined {
    return this.byIdentity.get(id);
  }

  byBody(handle: number): VehicleInstance | undefined {
    return this.byBodyHandle.get(handle);
  }

  /** Nearest vehicle whose centre is within `radius` of (x, z) (optionally matching a filter). */
  nearest(
    x: number,
    y: number,
    z: number,
    radius: number,
    filter?: (v: VehicleInstance) => boolean,
  ): VehicleInstance | null {
    let best: VehicleInstance | null = null;
    let bestD = radius * radius;
    for (const v of this.vehicles) {
      if (filter && !filter(v)) continue;
      const t = v.sim.body.translation();
      const d = (t.x - x) ** 2 + (t.z - z) ** 2 + ((t.y - y) * 0.5) ** 2;
      if (d < bestD) {
        bestD = d;
        best = v;
      }
    }
    return best;
  }

  /** First in each step: what the wheels look like now, for the pictures between this step and the next. */
  createSnapshotSystem(): FixedSystem {
    return {
      name: 'vehicleSnapshot',
      phase: 'input',
      fixedUpdate: (): void => {
        for (const { sim } of this.vehicles) if (sim instanceof RaycastVehicle) sim.remember();
      },
    };
  }

  /** Fixed step: every vehicle simulation (driverless ones hold their brakes). */
  createFixedSystem(): FixedSystem {
    return {
      name: 'vehicles',
      phase: 'prePhysics',
      fixedUpdate: (ctx): void => {
        for (const v of this.vehicles) {
          if (v.spawnGrace > 0) v.spawnGrace -= ctx.dt;
          // Without a driver (or an AI writing the controls) the brakes hold the vehicle.
          if ((v.driver !== 'player' && !v.aiDriven) || v.wrecked) {
            if (v.sim.speed < 1.5 || v.wrecked) parkedControls(v.sim.controls);
            else {
              // Driverless but rolling (bailed out): coast to a stop (never reverse: in reverse
              // gear the brake would drive it on backwards).
              v.sim.controls.throttle = 0;
              v.sim.controls.brake = 0.15;
              v.sim.controls.handbrake = false;
              v.sim.controls.allowReverse = false;
            }
          }
          const water = v.sim.water;
          if (water.drowned) {
            // Flooded electrics: no siren, no flashers.
            v.siren = false;
            v.hazard = false;
            v.indicator = 0;
          }
          if (v.sim instanceof RaycastVehicle) v.sim.glassBroken = v.view.glass !== 'intact';
          // Parked and settled: let Rapier sleep the body (it wakes on contact), so idle
          // vehicles cost nothing per tick. Checked before this tick's suspension impulses,
          // which momentarily add ~g·dt of vertical speed. Not while it floats and fills with
          // water (asleep, it would hang in the water forever).
          const body = v.sim.body;
          // Something that touches it wakes the body inside Rapier, which still calls it asleep: it would
          // drop until it sits on the road, without its suspension.
          if (body.isSleeping() && (body.linvel(drift).y !== 0 || hasLostFooting(v))) body.wakeUp();
          const afloat = water.submerged > 0 && water.flooded < 0.99 && v.def.kind !== 'boat';
          if (v.driver === 'none' && !v.righting && !v.onFire && !afloat && !body.isSleeping()) {
            const lv = body.linvel();
            const av = body.angvel();
            const still =
              lv.x * lv.x + lv.y * lv.y + lv.z * lv.z < 0.01 &&
              av.x * av.x + av.y * av.y + av.z * av.z < 0.01;
            v.restTime = still ? v.restTime + ctx.dt : 0;
          }
        }
        for (const v of this.vehicles)
          if (v.restTime > SLEEP_AFTER && !v.sim.body.isSleeping()) this.fallAsleep(v);
        // Far traffic is kinematic (its pose comes from the traffic system), and so is a vehicle being put back
        // on its wheels.
        for (const v of this.vehicles) if (!v.sim.kinematic) v.sim.step(ctx.dt);
      },
    };
  }

  /** Render: interpolated placement, wheels, doors, lights. */
  createRenderSystem(): RenderSystem {
    return {
      name: 'vehicleViews',
      // Before character animation: seated riders read this frame's vehicle pose.
      phase: 'interpolate',
      renderUpdate: (ctx: RenderContext): void => {
        this.barPhase = (this.barPhase + ctx.frameSeconds * 2.2) % 1;
        const beams = this.headlights !== null && this.viewer !== null && this.night > 0.05;
        const head = 0.35 + 0.65 * this.night;
        if (beams) this.headlights!.begin();
        const shadowViewer = this.shadowViewer;
        const shadowR2 = this.shadowCastDistance * this.shadowCastDistance;
        // 10 % hysteresis so a vehicle at the edge does not flicker between levels.
        const nearIn2 = (this.detailDistance * 0.95) ** 2;
        const nearOut2 = (this.detailDistance * 1.05) ** 2;
        this.dented.length = 0;
        for (const v of this.vehicles) {
          if (v.view.dented) this.dented.push(v);
          interpolatePose(this.transforms, v.entity, ctx.alpha, pose);
          v.view.setTransform(pose.x, pose.y, pose.z, pose.qx, pose.qy, pose.qz, pose.qw);
          if (shadowViewer) {
            const d2 = (pose.x - shadowViewer.position.x) ** 2 + (pose.z - shadowViewer.position.z) ** 2;
            v.view.shadowCaster.castShadow = d2 < shadowR2 && !v.view.fading;
            v.view.setDetail(d2 < (v.view.near ? nearOut2 : nearIn2));
          } else v.view.setDetail(true);
          if (v.sim instanceof RaycastVehicle) {
            v.view.updateWheels(v.sim.wheels, ctx.alpha);
            if (v.def.kind === 'bike') v.view.setLean(lerp(v.sim.wasLean, v.sim.lean, ctx.alpha));
          }
          v.view.update(ctx.frameSeconds);
          const t = v.sim.telemetry;
          const driven = v.driver !== 'none' && v.sim.engineOn;
          if (beams && v.sim.engineOn && !v.wrecked && v.def.kind !== 'boat') this.addBeams(v);
          v.view.setLights(
            v.sim.engineOn ? head : 0,
            driven && t.gear >= 0 && v.sim.controls.brake > 0.1 && t.forwardSpeed > 0.3,
            driven && t.gear < 0,
            v.onFire || v.hazard || v.indicator < 0,
            v.onFire || v.hazard || v.indicator > 0,
            v.siren,
            this.barPhase,
          );
        }
        this.shareShapes();
        if (this.headlights) this.headlights.end(beams ? this.night : 0);
      },
    };
  }

  /** Meshes of their own for the nearest dented vehicles; new dents are pressed in, one mesh a frame. */
  private shareShapes(): void {
    const { dented } = this;
    if (dented.length > DENTED.most && this.shadowViewer) dented.sort(this.byDistance);
    let left: number = DENTED.perFrame;
    for (let i = 0; i < dented.length; i++) {
      const { view } = dented[i];
      view.setShaped(i < DENTED.most);
      if (left === 0 || !view.shapeDue) continue;
      view.refreshShape();
      left--;
    }
  }

  private readonly byDistance = (a: VehicleInstance, b: VehicleInstance): number =>
    this.distanceForShape(a.view) - this.distanceForShape(b.view);

  /** One that has its own meshes keeps them until another is clearly nearer. */
  private distanceForShape({ root, hasOwnShape }: VehicleView): number {
    return root.position.distanceToSquared(this.shadowViewer!.position) * (hasOwnShape ? 0.8 : 1);
  }

  private addBeams(v: VehicleInstance): void {
    const viewer = this.viewer!.position;
    const dx = pose.x - viewer.x;
    const dz = pose.z - viewer.z;
    if (dx * dx + dz * dz > BEAM_RANGE * BEAM_RANGE) return;
    lampPos.set(pose.x, pose.y, pose.z);
    lampRot.set(pose.qx, pose.qy, pose.qz, pose.qw);
    lampPose.compose(lampPos, lampRot, lampScale);
    const d = v.def;
    const [left, right] = v.harm.lamps;
    this.headlights!.add(
      lampPose,
      d.length,
      d.width,
      d.clearance + 0.42,
      d.kind === 'bike',
      left === 0,
      right === 0,
    );
  }

  dispose(): void {
    while (this.vehicles.length > 0) this.remove(this.vehicles[0]);
    if (this.headlights) {
      this.scene.remove(this.headlights.cones, this.headlights.pools);
      this.headlights.dispose();
      this.headlights = null;
    }
  }
}
