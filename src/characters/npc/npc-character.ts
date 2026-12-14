import * as THREE from 'three';
import { wrapAngle } from '../../core/math';
import { Rng } from '../../core/rng';
import type { Entity } from '../../ecs/entity';
import type { FixedSystem, RenderContext, RenderSystem } from '../../ecs/scheduler';
import {
  interpolatePose,
  setPose,
  teleport,
  Transform,
  type PoseOut,
  type TransformStore,
} from '../../ecs/transform';
import type { World } from '../../ecs/world';
import type { PhysicsWorld } from '../../physics/physics-world';
import { Animator, emptyAnimatorInput, type AimStyle, type CarryStyle } from '../anim/animator';
import type { ClipLibrary } from '../anim/clip';
import { motionStyleFor } from '../anim/motion-style';
import { Pose } from '../anim/pose';
import {
  CharacterMotor,
  emptyCommand,
  type MotorCommand,
  type MotorEnvironment,
} from '../controller/character-motor';
import type { SeatOverride } from '../player/player-systems';
import { Ragdoll } from '../ragdoll/ragdoll';
import type { CharacterAppearance } from '../rig/appearance';
import { buildCharacter, buildNearDetail, disposeCharacter } from '../rig/character-mesh';
import { CharacterView } from '../rig/character-view';
import { BONE_INDEX } from '../rig/skeleton-def';

/**
 * idle / walk (moved by the crowd AI) / seated (in a vehicle) / stumble → flee (own motor, after
 * being pulled out of a car) / ragdoll (physics) → down (lying, alive) → getUp, or dead.
 */
export type NpcState =
  'idle' | 'walk' | 'seated' | 'stumble' | 'flee' | 'combat' | 'ragdoll' | 'down' | 'dead' | 'getUp';

/** Drives an NPC's own motor while it is in the 'combat' state (the combat AI). */
export interface NpcController {
  /** Fills the motor command for this step. */
  command(npc: NpcCharacter, dt: number, cmd: MotorCommand): void;
}

/** Upper-body weapon presentation (written by whoever arms the NPC). */
export interface NpcAim {
  aiming: boolean;
  style: AimStyle;
  carry: CarryStyle;
  /** Aim pitch (rad, + = up). */
  pitch: number;
  handsUp: boolean;
}

const GET_UP_TIME = 1.1;

/**
 * A non-player character: motor + skinned view + animator. Drivers sit in vehicles, get pulled
 * out and run (their own motor); pedestrians are moved along sidewalk paths by the crowd AI
 * (`moveTo`, no character-controller sweep). Hit hard, an NPC becomes a ragdoll, then lies
 * still (frozen pose) and gets up again — or stays down when it has no health left.
 */
export class NpcCharacter {
  readonly motor: CharacterMotor;
  readonly view: CharacterView;
  readonly animator: Animator;
  readonly entity: Entity;
  state: NpcState = 'idle';
  /** Seated in / being pulled out of a vehicle. */
  seat: SeatOverride | null = null;
  /** Seconds left in the current behaviour (stumble / flee / get up). */
  timer = 0;
  /** Point to run away from while fleeing. */
  readonly threat = { x: 0, z: 0 };
  readonly pose = new Pose();
  readonly interpolated: PoseOut = { x: 0, y: 0, z: 0, qx: 0, qy: 0, qz: 0, qw: 1 };
  health = 100;
  maxHealth = 100;
  /** Body armour: soaks two thirds of incoming damage while it lasts. */
  armor = 0;
  /** Vehicle id while seated (−1 on foot). */
  vehicleId = -1;
  /** Kept in the world regardless of distance (combat AI owns it). */
  pinned = false;
  /** Motor driver in the 'combat' state. */
  controller: NpcController | null = null;
  readonly aim: NpcAim = { aiming: false, style: 'unarmed', carry: 'none', pitch: 0, handsUp: false };
  /** A knock-down requested where no physics is at hand (processed by the manager within its budget). */
  pendingKnock: { vx: number; vy: number; vz: number } | null = null;
  private staggerTime = 0;
  private readonly staggerDir = { x: 0, z: 0 };
  /** Owned by the crowd AI (moved with `moveTo`). */
  driven = false;
  ragdoll: Ragdoll | null = null;
  /** Animate every Nth rendered frame (distance LOD set by the owner); 0 = not at all. */
  animStride = 1;
  /** Where the lying pose is anchored (also where the NPC stands up). */
  readonly downRoot = { x: 0, y: 0, z: 0, yaw: 0 };
  /** Times this NPC was knocked down (tests / stats). */
  knockdowns = 0;
  private readonly downPose = new Pose();
  private readonly cmd: MotorCommand = emptyCommand();
  private readonly input = emptyAnimatorInput();
  private animCounter = 0;
  private animDt = 0;
  // Glances at someone nearby (the player): head yaw, seconds left looking, until the next chance.
  private headYaw = 0;
  private gazeHold = 0;
  private gazeWait = 0;
  private readonly curiosity: number;
  private readonly gazeRng: Rng;
  private groundY = 0;
  private readonly pelvis = { x: 0, y: 0, z: 0 };

  constructor(
    physics: PhysicsWorld,
    env: MotorEnvironment,
    world: World,
    clips: ClipLibrary,
    readonly appearance: CharacterAppearance,
    material: THREE.Material,
    x: number,
    y: number,
    z: number,
    lazyNear = false,
  ) {
    this.motor = new CharacterMotor(physics, env, x, y, z);
    this.view = new CharacterView(buildCharacter(appearance, material, { lazyNear }), appearance.body);
    const style = motionStyleFor(appearance);
    this.animator = new Animator(clips, { scale: this.view.scale, style });
    this.curiosity = style.curiosity;
    this.gazeRng = new Rng(`gaze:${Math.round(style.seed * 0xffffffff)}`);
    this.gazeWait = this.gazeRng.range(1, 6);
    this.entity = world.create();
    world.add(this.entity, Transform);
    teleport(world.soa(Transform), this.entity, x, y, z);
  }

  /** Head turned toward someone (a glance), rad; 0 = looking ahead. */
  get gazeYaw(): number {
    return this.headYaw;
  }

  get alive(): boolean {
    return this.health > 0;
  }

  /** Lying on the ground or flying through the air. */
  get knockedDown(): boolean {
    return (
      this.state === 'ragdoll' || this.state === 'down' || this.state === 'dead' || this.state === 'getUp'
    );
  }

  /** Sits in a vehicle seat (collider off). */
  sit(seat: SeatOverride, vehicleId = -1): void {
    this.seat = seat;
    this.state = 'seated';
    this.driven = false;
    this.vehicleId = vehicleId;
    this.motor.collider.setEnabled(false);
  }

  /** Gets out calmly and stands at (x, y, z) facing `yaw` (a passenger at the end of a ride). */
  standUp(x: number, y: number, z: number, yaw: number): void {
    this.seat = null;
    this.driven = false;
    this.vehicleId = -1;
    this.state = 'idle';
    this.motor.collider.setEnabled(true);
    this.motor.teleport(x, y, z);
    this.motor.yaw = yaw;
    this.view.setTransform(x, y, z, yaw);
  }

  /**
   * Leaves the seat at (x, y, z) facing `yaw`, staggering for a moment, then flees from the threat.
   * A dead occupant is pulled out instead and falls as a ragdoll.
   */
  ejectAndFlee(x: number, y: number, z: number, yaw: number, threatX: number, threatZ: number): void {
    this.seat = null;
    this.driven = false;
    this.vehicleId = -1;
    if (!this.alive) {
      this.motor.teleport(x, y, z);
      this.motor.yaw = yaw;
      this.view.setTransform(x, y, z, yaw);
      this.state = 'dead';
      this.pendingKnock = { vx: Math.sin(yaw) * 1.5, vy: 0.5, vz: Math.cos(yaw) * 1.5 };
      return;
    }
    this.motor.collider.setEnabled(true);
    this.motor.teleport(x, y, z);
    this.motor.yaw = yaw;
    this.threat.x = threatX;
    this.threat.z = threatZ;
    this.state = 'stumble';
    this.timer = 0.9;
    this.animator.flinch(1);
  }

  /** Crowd locomotion: place at (x, y, z) facing `yaw`, moving at `speed` (for the animation). */
  moveTo(
    x: number,
    y: number,
    z: number,
    yaw: number,
    speed: number,
    dt: number,
    transforms: TransformStore,
  ): void {
    this.motor.placeKinematic(x, y, z, yaw, speed, dt);
    const half = yaw / 2;
    setPose(transforms, this.entity, x, y, z, 0, Math.sin(half), 0, Math.cos(half));
  }

  /** Thrown as a ragdoll with the given velocity (the motor's capsule is switched off). */
  startRagdoll(physics: PhysicsWorld, vx: number, vy: number, vz: number): void {
    if (this.ragdoll) {
      this.ragdoll.push(vx, vy, vz);
      return;
    }
    this.groundY = this.motor.position.y;
    this.seat = null;
    this.vehicleId = -1;
    this.pendingKnock = null;
    this.motor.collider.setEnabled(false);
    this.ragdoll = new Ragdoll(physics, this.view, this.appearance.body.height, vx, vy, vz);
    this.state = 'ragdoll';
    this.knockdowns++;
  }

  /** Ends the ragdoll: keeps its last pose and lies there (or is dead). */
  freeze(): void {
    const r = this.ragdoll;
    if (!r) return;
    r.pelvis(this.pelvis);
    const yaw = r.heading();
    const root = this.downRoot;
    root.x = this.pelvis.x;
    root.z = this.pelvis.z;
    root.y = Math.min(this.groundY, this.pelvis.y - 0.1);
    root.yaw = yaw;
    r.writePose(this.downPose, root.x, root.y, root.z, root.yaw);
    r.dispose();
    this.ragdoll = null;
    this.state = this.alive ? 'down' : 'dead';
    this.timer = this.alive ? 1.2 : 0;
    this.motor.teleport(root.x, root.y, root.z);
    this.motor.yaw = yaw;
  }

  /** Stands up from the lying pose (blends into the idle stance). */
  getUp(): void {
    if (this.state !== 'down') return;
    this.state = 'getUp';
    this.timer = GET_UP_TIME;
    this.animator.snapFrom(this.downPose, GET_UP_TIME);
    this.motor.collider.setEnabled(true);
  }

  step(dt: number, transforms: TransformStore): void {
    const cmd = this.cmd;
    cmd.moveX = 0;
    cmd.moveZ = 0;
    cmd.jump = false;
    cmd.crouchToggle = false;
    cmd.faceYaw = null;
    cmd.speed = 'run';
    if (this.state === 'seated') return;
    if (this.ragdoll) {
      this.ragdoll.step(dt);
      return;
    }
    this.timer -= dt;
    if (this.state === 'down' || this.state === 'dead') return;
    if (this.state === 'getUp') {
      if (this.timer <= 0) this.state = 'idle';
      return;
    }
    if (this.driven) return;
    const p = this.motor.position;
    if (this.staggerTime > 0) {
      // Rocked back by a heavy hit: a few steps along the blow, facing the same way.
      this.staggerTime -= dt;
      cmd.moveX = this.staggerDir.x;
      cmd.moveZ = this.staggerDir.z;
      cmd.speed = 'walk';
      cmd.faceYaw = this.motor.yaw;
    } else if (this.state === 'combat' && this.controller) {
      this.controller.command(this, dt, cmd);
    } else if (this.state === 'stumble') {
      if (this.timer <= 0) {
        this.state = 'flee';
        this.timer = 12;
      }
    } else if (this.state === 'flee') {
      const dx = p.x - this.threat.x;
      const dz = p.z - this.threat.z;
      const len = Math.hypot(dx, dz) || 1;
      cmd.moveX = dx / len;
      cmd.moveZ = dz / len;
      cmd.speed = 'sprint';
      if (this.timer <= 0) this.state = 'idle';
    }
    this.motor.step(cmd, dt);
    const half = this.motor.yaw / 2;
    setPose(transforms, this.entity, p.x, p.y, p.z, 0, Math.sin(half), 0, Math.cos(half));
  }

  render(ctx: RenderContext, transforms: TransformStore): void {
    const seat = this.seat;
    const input = this.input;
    if (this.ragdoll) {
      // Physics drives the skeleton; the root sits under the pelvis.
      this.ragdoll.pelvis(this.pelvis);
      const yaw = this.ragdoll.heading();
      this.ragdoll.writePose(this.pose, this.pelvis.x, this.groundY, this.pelvis.z, yaw);
      this.view.setTransform(this.pelvis.x, this.groundY, this.pelvis.z, yaw);
      this.view.applyPose(this.pose);
      return;
    }
    if (this.state === 'down' || this.state === 'dead') {
      const r = this.downRoot;
      this.view.setTransform(r.x, r.y, r.z, r.yaw);
      this.view.applyPose(this.downPose);
      return;
    }
    if (seat) {
      seat.anchor.updateWorldMatrix(true, false);
      local.lerpVectors(seat.door, seat.seat, seat.blend).applyMatrix4(seat.anchor.matrixWorld);
      seat.anchor.getWorldQuaternion(quat);
      this.view.setTransformQuat(local.x, local.y, local.z, quat);
      input.seatedClip = seat.blend > 0.2 ? seat.clip : null;
      input.steer = seat.steer;
      if (!this.alive) {
        // Killed at the wheel: slumped, no more animation.
        this.view.applyPose(this.pose);
        return;
      }
    } else if (this.state === 'getUp') {
      const r = this.downRoot;
      this.view.setTransform(r.x, r.y, r.z, r.yaw);
      input.seatedClip = null;
    } else {
      interpolatePose(transforms, this.entity, ctx.alpha, this.interpolated);
      const pose = this.interpolated;
      this.view.setTransform(pose.x, pose.y, pose.z, 2 * Math.atan2(pose.qy, pose.qw));
      input.seatedClip = null;
    }
    // Distance LOD: far characters animate every few frames (with the accumulated time).
    this.animDt += ctx.frameSeconds;
    if (this.animStride <= 0) return;
    if (++this.animCounter < this.animStride) return;
    this.animCounter = 0;
    const motor = this.motor;
    input.mode = seat || this.state === 'getUp' ? 'ground' : motor.mode;
    input.speed = seat || this.state === 'getUp' ? 0 : motor.speed;
    input.crouched = this.state === 'combat' && motor.crouched;
    input.verticalSpeed = motor.velocity.y;
    const aim = this.aim;
    input.aiming = aim.aiming && !seat;
    input.aimStyle = aim.style;
    input.carry = seat ? 'none' : aim.carry;
    input.aimPitch = aim.pitch;
    input.handsUp = aim.handsUp && !seat;
    input.heading = this.view.heading;
    input.lookYaw = this.headYaw;
    this.animator.update(input, this.animDt, this.pose);
    this.animDt = 0;
    this.view.applyPose(this.pose);
  }

  /**
   * Now and then a calm NPC glances at someone close by in front of it (the player): the head
   * turns for a second or three, then back. `target` null = nobody to look at.
   */
  updateGaze(dt: number, target: { x: number; z: number } | null): void {
    let want = 0;
    const calm = (this.state === 'idle' || this.state === 'walk') && !this.seat && !this.aim.aiming;
    if (target && calm) {
      const p = this.view.root.position;
      const dx = target.x - p.x;
      const dz = target.z - p.z;
      const d2 = dx * dx + dz * dz;
      // Body yaw 0 faces +Z; the head turns left (+) toward +X.
      const rel = wrapAngle(Math.atan2(dx, dz) - this.view.heading);
      const inView = d2 < GAZE_RANGE * GAZE_RANGE && d2 > 0.25 && Math.abs(rel) < 1.9;
      if (this.gazeHold > 0) {
        this.gazeHold -= dt;
        if (inView) want = Math.max(-1.1, Math.min(1.1, rel));
        else this.gazeHold = 0;
      } else {
        this.gazeWait -= dt;
        if (this.gazeWait <= 0) {
          this.gazeWait = this.gazeRng.range(3, 10);
          if (inView && this.gazeRng.chance(0.25 + 0.6 * this.curiosity))
            this.gazeHold = this.gazeRng.range(1.2, 3.5);
        }
      }
    } else this.gazeHold = 0;
    this.headYaw += (want - this.headYaw) * Math.min(1, dt * 4);
  }

  /** A heavy non-lethal hit rocks an NPC on its own feet back along (dx, dz) for a moment. */
  stagger(dx: number, dz: number, seconds: number): void {
    if (this.driven || this.seat || this.knockedDown) return;
    const len = Math.hypot(dx, dz) || 1;
    this.staggerDir.x = dx / len;
    this.staggerDir.z = dz / len;
    this.staggerTime = seconds;
    this.animator.flinch(1);
  }

  /** Slumps the seated pose (killed at the wheel). */
  slump(): void {
    const p = this.pose;
    p.addEuler(BONE_INDEX.spine, 22, 0, 0);
    p.addEuler(BONE_INDEX.chest, 16, 0, 0);
    p.addEuler(BONE_INDEX.neck, 24, 0, 0);
    p.addEuler(BONE_INDEX.head, 18, 18, 0);
    p.addEuler(BONE_INDEX.upperArmL, 30, 0, 10);
    p.addEuler(BONE_INDEX.upperArmR, 30, 0, -10);
  }
}

const local = new THREE.Vector3();
const quat = new THREE.Quaternion();
/** NPCs glance at the player within this distance (m). */
const GAZE_RANGE = 8;

/** Owns NPCs: steps and renders them, removes the ones that wandered off, budgets ragdolls. */
export class NpcManager {
  readonly npcs: NpcCharacter[] = [];
  readonly listeners: { spawned: ((npc: NpcCharacter) => void)[]; removed: ((npc: NpcCharacter) => void)[] } =
    {
      spawned: [],
      removed: [],
    };
  /** At most this many ragdolls simulate at once (the oldest is frozen when a new one starts). */
  maxRagdolls = 8;
  /**
   * Characters farther than `shadowCastDistance` from `shadowViewer` (the camera) cast no shadow:
   * at that range it is a few texels of the far cascade, and each caster costs a draw per cascade.
   */
  shadowViewer: THREE.Object3D | null = null;
  shadowCastDistance = Infinity;
  /** Beyond this distance from `shadowViewer` NPCs draw their far (simplified) mesh. */
  detailDistance = 24;
  /** Someone NPCs glance at when close (the player), or null. */
  attention: { x: number; z: number } | null = null;
  /**
   * NPCs spawned beyond `detailDistance` build their near mesh only when they first come within
   * it, at most this many per frame (a near build takes a few milliseconds).
   */
  nearBuildsPerFrame = 1;
  private readonly transforms: TransformStore;
  private readonly ragdolls: NpcCharacter[] = [];

  constructor(
    private readonly physics: PhysicsWorld,
    private readonly env: MotorEnvironment,
    private readonly world: World,
    private readonly scene: THREE.Scene,
    private readonly clips: ClipLibrary,
    /** Shared by every NPC (the scene links it to the city's lamp and weather uniforms). */
    readonly material: THREE.Material,
  ) {
    this.transforms = world.soa(Transform);
  }

  get transformStore(): TransformStore {
    return this.transforms;
  }

  get activeRagdolls(): number {
    return this.ragdolls.length;
  }

  spawn(appearance: CharacterAppearance, x: number, y: number, z: number): NpcCharacter {
    const viewer = this.shadowViewer;
    const lazy =
      viewer !== null &&
      (x - viewer.position.x) ** 2 + (y - viewer.position.y) ** 2 + (z - viewer.position.z) ** 2 >
        this.detailDistance * this.detailDistance;
    const npc = new NpcCharacter(
      this.physics,
      this.env,
      this.world,
      this.clips,
      appearance,
      this.material,
      x,
      y,
      z,
      lazy,
    );
    this.scene.add(npc.view.root);
    this.npcs.push(npc);
    for (const listener of this.listeners.spawned) listener(npc);
    return npc;
  }

  remove(npc: NpcCharacter): void {
    const i = this.npcs.indexOf(npc);
    if (i < 0) return;
    this.npcs.splice(i, 1);
    const r = this.ragdolls.indexOf(npc);
    if (r >= 0) this.ragdolls.splice(r, 1);
    npc.ragdoll?.dispose();
    npc.ragdoll = null;
    for (const listener of this.listeners.removed) listener(npc);
    npc.view.root.removeFromParent();
    disposeCharacter(npc.view.rig);
    npc.motor.dispose();
    this.world.destroyDeferred(npc.entity);
  }

  /** Knocks an NPC over as a ragdoll with the given velocity (within the ragdoll budget). */
  knockDown(npc: NpcCharacter, vx: number, vy: number, vz: number): void {
    if (npc.ragdoll) {
      npc.ragdoll.push(vx, vy, vz);
      return;
    }
    while (this.ragdolls.length >= this.maxRagdolls) this.ragdolls.shift()?.freeze();
    npc.startRagdoll(this.physics, vx, vy, vz);
    this.ragdolls.push(npc);
  }

  /** Removes NPCs farther than `radius` from (x, z) that nobody else manages. */
  cull(x: number, z: number, radius: number): void {
    for (let i = this.npcs.length - 1; i >= 0; i--) {
      const npc = this.npcs[i];
      if (npc.state === 'seated' || npc.driven || npc.pinned) continue;
      const p = npc.motor.position;
      if ((p.x - x) ** 2 + (p.z - z) ** 2 > radius * radius) this.remove(npc);
    }
  }

  createFixedSystem(): FixedSystem {
    return {
      name: 'npcs',
      phase: 'prePhysics',
      fixedUpdate: (ctx): void => {
        for (const npc of this.npcs) {
          const k = npc.pendingKnock;
          if (k) {
            npc.pendingKnock = null;
            this.knockDown(npc, k.vx, k.vy, k.vz);
          }
          npc.step(ctx.dt, this.transforms);
        }
        // Settled ragdolls freeze into a lying pose.
        for (let i = this.ragdolls.length - 1; i >= 0; i--) {
          const npc = this.ragdolls[i];
          if (npc.ragdoll?.settled ?? true) {
            npc.freeze();
            this.ragdolls.splice(i, 1);
          }
        }
      },
    };
  }

  createRenderSystem(): RenderSystem {
    return {
      name: 'npcViews',
      phase: 'animation',
      renderUpdate: (ctx): void => {
        for (const npc of this.npcs) npc.render(ctx, this.transforms);
        const viewer = this.shadowViewer;
        if (!viewer) return;
        const r2 = this.shadowCastDistance * this.shadowCastDistance;
        const near2 = this.detailDistance * this.detailDistance;
        const vx = viewer.position.x;
        const vy = viewer.position.y;
        const vz = viewer.position.z;
        let builds = this.nearBuildsPerFrame;
        for (const npc of this.npcs) {
          const p = npc.view.root.position;
          const d2 = (p.x - vx) ** 2 + (p.z - vz) ** 2;
          npc.view.setCastShadow(d2 < r2);
          const near = d2 + (p.y - vy) ** 2 < near2;
          if (near && !npc.view.rig.nearBuilt && builds > 0) {
            builds--;
            buildNearDetail(npc.view.rig);
          }
          npc.view.setDetail(near);
          npc.updateGaze(ctx.frameSeconds, near ? this.attention : null);
        }
      },
    };
  }
}
