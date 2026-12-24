import * as THREE from 'three';
import { FIXED_STEP_SECONDS } from '../../core/loop';
import { smoothstep, wrapAngle } from '../../core/math';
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
import { Group, interactionGroups } from '../../physics/collision-groups';
import { Thing } from '../../physics/contacts';
import { createRayHit, type PhysicsWorld } from '../../physics/physics-world';
import {
  Animator,
  courseOf,
  emptyAnimatorInput,
  type AimStyle,
  type CarryStyle,
  type HitReactZone,
} from '../anim/animator';
import type { ClipLibrary } from '../anim/clip';
import { motionStyleFor } from '../anim/motion-style';
import { Pose } from '../anim/pose';
import { placeInSeat, type SeatOverride } from '../anim/seat';
import { slumpSeated } from '../anim/seated-slump';
import {
  CharacterMotor,
  emptyCommand,
  type MotorCommand,
  type MotorEnvironment,
} from '../controller/character-motor';
import { LYING_PELVIS, LyingBody, type LayDown } from '../ragdoll/lying-body';
import { BODY_MASS, Ragdoll } from '../ragdoll/ragdoll';
import { restAfterFall, toneOf } from '../ragdoll/tone';
import type { CharacterAppearance } from '../rig/appearance';
import { buildCharacter, buildNearDetail, disposeCharacter } from '../rig/character-mesh';
import { CharacterView } from '../rig/character-view';
import type { BoneName } from '../rig/skeleton-def';

/**
 * idle / walk (moved by the crowd AI) / seated (in a vehicle) / stumble → flee (own motor, after
 * being pulled out of a car) / ragdoll (physics) → down (lying, alive) → getUp, or dead. Killed on
 * their feet by a shot or a blow: dying (reacts and crumples) → ragdoll → dead.
 */
export type NpcState =
  | 'idle'
  | 'walk'
  | 'seated'
  | 'stumble'
  | 'flee'
  | 'combat'
  | 'dying'
  | 'ragdoll'
  | 'down'
  | 'dead'
  | 'getUp';

/**
 * Who decides what a person does next. One at a time: whoever takes somebody over with `handTo` ends the control of
 * the one before.
 */
export type PersonOwner = 'nobody' | 'crowd' | 'traffic' | 'fight' | 'police' | 'mission' | 'script';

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
/** Looks again for room to stand up after this long (s). */
const ROOM_RETRY = 0.5;
/**
 * Seconds a person killed on their feet takes to crumple before the ragdoll takes the fall, by
 * where the blow landed (a head shot drops them at once, a leg gives way more slowly).
 */
const DYING_TIME: Record<HitReactZone, readonly [number, number]> = {
  head: [0.1, 0.18],
  torso: [0.42, 0.65],
  pelvis: [0.38, 0.55],
  armL: [0.5, 0.75],
  armR: [0.5, 0.75],
  legL: [0.55, 0.8],
  legR: [0.55, 0.8],
};
/** A stagger along the killing blow (m/s per m/s of push, at most DYING_DRIFT_MAX), dying away. */
const DYING_DRIFT = 0.45;
const DYING_DRIFT_MAX = 1.1;
/** The ragdoll takes over with this share of the blow's push (the body is already sinking). */
const DYING_PUSH = 0.45;
/**
 * Knocked over while no ragdoll is free, somebody sinks down by animation (s) and gets the first one that is,
 * with a rest of the push.
 */
const SINK_TIME = 0.5;
const SINK_PUSH = 0.25;
/** A dead driver pulled out of the seat falls away from the car at this speed (m/s). */
const PULLED_OUT = 1.5;
/** Pelvis this far below where it stood (m) with nothing under it: fell through unstreamed ground. */
const RESCUE_DROP = 2.5;
const WORLD_ONLY = interactionGroups(0xffff, Group.WORLD);
const SUPPORTS = interactionGroups(
  0xffff,
  Group.WORLD | Group.PROP | Group.VEHICLE | Group.DEBRIS | Group.SEABED,
);
/** Which ragdoll ends early when one more is needed. */
const BUDGET = {
  /** One that has lain still for this long (s). */
  still: 0.1,
  /** One the camera does not see: outside this angle (cosine) or farther away than this (m). */
  viewCos: 0.45,
  farAway: 70,
  /** Restless ones end after nine seconds, but not in the air (support within `support` m), unless it takes this long (s). */
  support: 0.6,
  patience: 20,
} as const;
const rescueHit = createRayHit();

/** The reaction zone of a bone (where on the body a blow landed). */
export function reactionZone(bone: BoneName): HitReactZone {
  switch (bone) {
    case 'head':
    case 'neck':
      return 'head';
    case 'hips':
      return 'pelvis';
    case 'clavicleL':
    case 'upperArmL':
    case 'lowerArmL':
    case 'handL':
      return 'armL';
    case 'clavicleR':
    case 'upperArmR':
    case 'lowerArmR':
    case 'handR':
      return 'armR';
    case 'upperLegL':
    case 'lowerLegL':
    case 'footL':
    case 'toesL':
      return 'legL';
    case 'upperLegR':
    case 'lowerLegR':
    case 'footR':
    case 'toesR':
      return 'legR';
    case 'root':
    case 'spine':
    case 'chest':
      return 'torso';
  }
}

/**
 * A non-player character: motor + skinned view + animator. Drivers sit in vehicles, get pulled
 * out and run (their own motor); pedestrians are moved along sidewalk paths by the crowd AI
 * (`moveTo`, no character-controller sweep). Blows jolt the part they hit (`react`). Hit hard,
 * an NPC becomes a ragdoll, then lies still (frozen pose) and gets up again — or stays down when it
 * has no health left. Killed on its feet, it first reacts and crumples (`die`), then falls.
 */
export class NpcCharacter {
  readonly motor: CharacterMotor;
  readonly view: CharacterView;
  readonly animator: Animator;
  readonly entity: Entity;
  /** What physics knows it by (its capsule and, thrown, its limbs). */
  private readonly thing: Thing;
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
  /** Hits never take the health below this (someone the story still needs). */
  healthFloor = 0;
  /** Body armour: soaks two thirds of incoming damage while it lasts. */
  armor = 0;
  /** Vehicle id while seated (−1 on foot). */
  vehicleId = -1;
  /** Kept in the world regardless of distance (combat AI owns it). */
  pinned = false;
  /** Motor driver in the 'combat' state. */
  controller: NpcController | null = null;
  readonly aim: NpcAim = { aiming: false, style: 'unarmed', carry: 'none', pitch: 0, handsUp: false };
  /** What they lay on drove off: they fall with this speed as soon as the manager has a ragdoll for them. */
  pendingKnock: { vx: number; vy: number; vz: number } | null = null;
  private owner: PersonOwner = 'nobody';
  private letGo: (() => void) | null = null;
  private staggerTime = 0;
  private readonly staggerDir = { x: 0, z: 0 };
  /** Owned by the crowd AI (moved with `moveTo`). */
  driven = false;
  ragdoll: Ragdoll | null = null;
  /** Animate every Nth rendered frame (distance LOD set by the owner); 0 = not at all. */
  animStride = 1;
  /** Seconds simulated so far, and up to when they are animated (never, at first). */
  private simulated = 0;
  private animated = -Infinity;
  /** Where the lying pose is anchored (also where the NPC stands up). */
  readonly downRoot: LyingBody['root'];
  /** Times this NPC was knocked down (tests / stats). */
  knockdowns = 0;
  private readonly lying: LyingBody;
  private readonly cmd: MotorCommand = emptyCommand();
  private readonly input = emptyAnimatorInput();
  private animCounter = 0;
  // Glances at someone nearby (the player): head yaw, seconds left looking, until the next chance.
  private headYaw = 0;
  /** What they look at, until when (simulated s). */
  private readonly sight = { x: 0, z: 0, until: -1 };
  private gazeHold = 0;
  private gazeWait = 0;
  private readonly curiosity: number;
  private readonly gazeRng: Rng;
  private groundY = 0;
  private readonly pelvis = { x: 0, y: 0, z: 0 };
  private readonly place = { x: 0, y: 0, z: 0 };
  private readonly transforms: TransformStore;
  /** Height of the root last placed (standing: the feet). */
  private rootY = 0;
  // Dying: the slump's length, the stagger along the blow, the push and part the ragdoll gets.
  private dyingTime = 0;
  private readonly dyingDrift = { x: 0, z: 0, speed: 0 };
  readonly deathPush = { x: 0, y: 0, z: 0 };
  deathBone: BoneName = 'spine';
  private readonly reactRng: Rng;

  constructor(
    physics: PhysicsWorld,
    private readonly env: MotorEnvironment,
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
    this.lying = new LyingBody(physics, env);
    this.downRoot = this.lying.root;
    this.view = new CharacterView(buildCharacter(appearance, material, { lazyNear }), appearance.body);
    const style = motionStyleFor(appearance);
    this.animator = new Animator(clips, { scale: this.view.scale, style });
    this.curiosity = style.curiosity;
    this.gazeRng = new Rng(`gaze:${Math.round(style.seed * 0xffffffff)}`);
    this.gazeWait = this.gazeRng.range(1, 6);
    this.reactRng = new Rng(`react:${Math.round(style.seed * 0xffffffff)}`);
    this.rootY = y;
    this.entity = world.create();
    world.add(this.entity, Transform);
    this.transforms = world.soa(Transform);
    teleport(this.transforms, this.entity, x, y, z);
    this.thing = new Thing('person', this.entity, 'flesh', BODY_MASS);
    physics.contacts.register(this.thing, this.motor.collider);
  }

  /** Head turned toward someone (a glance), rad; 0 = looking ahead. */
  get gazeYaw(): number {
    return this.headYaw;
  }

  get controlledBy(): PersonOwner {
    return this.owner;
  }

  /** `owner` decides from now on. Whoever did before is told (`letGo`) and must leave the person alone. */
  handTo(owner: PersonOwner, letGo: (() => void) | null = null): void {
    const before = this.letGo;
    this.letGo = null;
    this.owner = owner;
    before?.();
    this.letGo = letGo;
  }

  /** Turns the head toward (x, z) for a while, as far as it goes. */
  lookAt(x: number, z: number, seconds: number): void {
    this.sight.x = x;
    this.sight.z = z;
    this.sight.until = this.simulated + seconds;
  }

  /** The way they look (rad, world): where the head is turned, else ahead. */
  get gaze(): number {
    const { yaw } = this.motor;
    return this.sight.until > this.simulated ? yaw + this.headTurn(this.motor.position, yaw) : yaw;
  }

  /** Turn of the head toward what they look at (rad). */
  private headTurn(from: { x: number; z: number }, yaw: number): number {
    const rel = wrapAngle(Math.atan2(this.sight.x - from.x, this.sight.z - from.z) - yaw);
    return Math.max(-HEAD_TURN, Math.min(HEAD_TURN, rel));
  }

  get alive(): boolean {
    return this.health > 0;
  }

  /** Going down, lying on the ground or flying through the air. */
  get knockedDown(): boolean {
    return (
      this.state === 'ragdoll' ||
      this.state === 'down' ||
      this.state === 'dead' ||
      this.state === 'getUp' ||
      this.state === 'dying'
    );
  }

  /**
   * Where they are in the simulation: the feet of someone standing, what is below the hips of someone lying
   * or tumbling, the seat of someone in a vehicle. The picture (`view`) shows a moment before that.
   */
  get feet(): Readonly<{ x: number; y: number; z: number }> {
    const { place, seat, ragdoll } = this;
    if (seat) {
      placeInSeat(seat, true, local, quat);
      place.x = local.x;
      place.y = local.y;
      place.z = local.z;
      return place;
    }
    if (ragdoll) {
      ragdoll.pelvis(place);
      place.y -= LYING_PELVIS;
      return place;
    }
    return this.knockedDown ? this.downRoot : this.motor.position;
  }

  /** Height the ragdoll started from (where the NPC stood). */
  get standY(): number {
    return this.groundY;
  }

  /**
   * Reacts to a blow at `bone` travelling along (dx, dz) (world) with `strength` 0..1: the part
   * that was hit jolts along the blow (see `Animator.hitReact`).
   */
  react(bone: BoneName, dx: number, dz: number, strength: number): void {
    const { yaw } = this.motor;
    const fx = Math.sin(yaw);
    const fz = Math.cos(yaw);
    // Body frame: forward (sin, cos), left (cos, −sin). A blow from the front pushes back.
    const back = -(dx * fx + dz * fz);
    const left = dx * fz - dz * fx;
    this.animator.hitReact(reactionZone(bone), back, left, strength);
  }

  /**
   * Killed on its feet by a blow at `bone` travelling along (dx, dz) with `push` (m/s): reacts,
   * staggers a little along the blow and crumples; the manager then lets the ragdoll take the fall
   * (`deathPush` at `deathBone`).
   */
  die(bone: BoneName, dx: number, dz: number, push: number): void {
    this.react(bone, dx, dz, 1);
    const [lo, hi] = DYING_TIME[reactionZone(bone)];
    // Harder blows (a shotgun at close range) drop them sooner.
    const time = this.reactRng.range(lo, hi) / Math.max(1, push / 2.5);
    const len = Math.hypot(dx, dz) || 1;
    this.state = 'dying';
    this.timer = time;
    this.dyingTime = time;
    this.staggerTime = 0;
    this.deathBone = bone;
    this.deathPush.x = (dx / len) * push;
    this.deathPush.y = 0;
    this.deathPush.z = (dz / len) * push;
    this.dyingDrift.x = dx / len;
    this.dyingDrift.z = dz / len;
    this.dyingDrift.speed = Math.min(DYING_DRIFT_MAX, push * DYING_DRIFT);
    const p = this.motor.position;
    const r = this.downRoot;
    r.x = p.x;
    r.y = this.rootY;
    r.z = p.z;
    r.yaw = this.motor.yaw;
    // Shot from behind, the body folds forward.
    const yaw = r.yaw;
    this.animator.collapseForward = dx * Math.sin(yaw) + dz * Math.cos(yaw) > 0.3 ? 1 : 0;
    this.animator.collapse = 0;
  }

  /**
   * Knocked over with (vx, vz), but no ragdoll is free: sinks to the ground on the spot. The manager gives
   * them the next free one.
   */
  sinkDown(vx: number, vz: number): void {
    if (this.knockedDown) return;
    this.seat = null;
    this.vehicleId = -1;
    const push = Math.hypot(vx, vz);
    this.die('spine', vx, vz, push * SINK_PUSH);
    this.timer = this.dyingTime = SINK_TIME;
  }

  /** A blow to someone already dying: a jolt, and they go down at once. */
  hurryDeath(bone: BoneName, dx: number, dz: number, push: number): void {
    if (this.state !== 'dying') return;
    this.react(bone, dx, dz, 1);
    const len = Math.hypot(dx, dz) || 1;
    this.deathBone = bone;
    this.deathPush.x += (dx / len) * push;
    this.deathPush.z += (dz / len) * push;
    this.timer = Math.min(this.timer, 0.06);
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
    this.handTo('nobody');
    if (!this.alive) {
      this.motor.teleport(x, y, z);
      this.motor.yaw = yaw;
      this.rootY = y;
      this.view.setTransform(x, y, z, yaw);
      this.die('spine', Math.sin(yaw), Math.cos(yaw), PULLED_OUT / DYING_PUSH);
      this.timer = this.dyingTime = 0;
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
    this.rootY = y;
    const half = yaw / 2;
    setPose(transforms, this.entity, x, y, z, 0, Math.sin(half), 0, Math.cos(half));
  }

  /**
   * Puts them somewhere else at once (a cutscene mark). Moving there with `moveTo` would sweep the
   * capsule across everything in between in one step, and fling away a parked car on the line.
   */
  placeAt(x: number, y: number, z: number, yaw: number, transforms: TransformStore): void {
    this.motor.teleport(x, y, z);
    this.motor.yaw = yaw;
    this.rootY = y;
    const half = yaw / 2;
    teleport(transforms, this.entity, x, y, z, 0, Math.sin(half), 0, Math.cos(half));
  }

  /** Thrown as a ragdoll with the given velocity (the motor's capsule is switched off). */
  startRagdoll(physics: PhysicsWorld, vx: number, vy: number, vz: number): void {
    if (this.ragdoll) {
      this.ragdoll.push(vx, vy, vz);
      return;
    }
    this.poseNow();
    this.groundY = this.state === 'dying' ? this.downRoot.y : this.motor.position.y;
    this.seat = null;
    this.vehicleId = -1;
    this.pendingKnock = null;
    this.motor.collider.setEnabled(false);
    this.ragdoll = new Ragdoll(physics, this.view, this.appearance.body.height, vx, vy, vz, this.thing);
    this.ragdoll.water = this.env;
    this.state = 'ragdoll';
    this.knockdowns++;
  }

  /** Ends the ragdoll: keeps its last pose and lies there (or is dead). */
  freeze(how: LayDown = 'here'): void {
    const r = this.ragdoll;
    if (!r) return;
    this.lying.lay(r, how, this.groundY);
    r.dispose();
    this.ragdoll = null;
    this.state = this.alive ? 'down' : 'dead';
    this.timer = this.alive ? restAfterFall(toneOf(this.health)) : 0;
    const root = this.downRoot;
    this.motor.teleport(root.x, root.y, root.z);
    this.motor.yaw = root.yaw;
  }

  /** Stands up from the lying pose (blends into the idle stance), where there is room for it. */
  getUp(): void {
    if (this.state !== 'down' || this.pendingKnock) return;
    if (!this.lying.findPlace()) {
      this.timer = ROOM_RETRY;
      return;
    }
    this.state = 'getUp';
    this.timer = GET_UP_TIME;
    this.animator.collapse = 0;
    this.animator.snapFrom(this.lying.pose, GET_UP_TIME);
    this.motor.collider.setEnabled(true);
  }

  step(dt: number, transforms: TransformStore): void {
    this.simulated += dt;
    const cmd = this.cmd;
    cmd.moveX = 0;
    cmd.moveZ = 0;
    cmd.jump = false;
    cmd.crouchToggle = false;
    cmd.faceYaw = null;
    cmd.speed = 'run';
    if (this.state === 'seated') return;
    if (this.ragdoll) {
      this.ragdoll.tone = toneOf(this.health);
      this.ragdoll.step(dt);
      return;
    }
    this.timer -= dt;
    if (this.state === 'dying') {
      this.stepDying(dt, transforms);
      return;
    }
    if (this.state === 'down' || this.state === 'dead') {
      const v = this.pelvis;
      if (this.lying.isCarriedOff(v)) this.pendingKnock = { vx: v.x, vy: v.y, vz: v.z };
      return;
    }
    if (this.state === 'getUp') {
      this.lying.rise(1 - Math.max(0, this.timer) / GET_UP_TIME);
      const r = this.downRoot;
      this.motor.teleport(r.x, r.y, r.z);
      if (this.timer > 0) return;
      this.state = 'idle';
      const half = r.yaw / 2;
      teleport(transforms, this.entity, r.x, r.y, r.z, 0, Math.sin(half), 0, Math.cos(half));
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
    this.rootY = p.y;
    const half = this.motor.yaw / 2;
    setPose(transforms, this.entity, p.x, p.y, p.z, 0, Math.sin(half), 0, Math.cos(half));
  }

  /** Crumpling: a stagger along the blow that dies away as the knees give. */
  private stepDying(dt: number, transforms: TransformStore): void {
    const r = this.downRoot;
    const u = this.dyingTime > 0 ? 1 - Math.max(0, this.timer) / this.dyingTime : 1;
    const d = this.dyingDrift;
    const v = d.speed * (1 - u);
    r.x += d.x * v * dt;
    r.z += d.z * v * dt;
    this.motor.placeKinematic(r.x, r.y, r.z, r.yaw, v, dt);
    const half = r.yaw / 2;
    setPose(transforms, this.entity, r.x, r.y, r.z, 0, Math.sin(half), 0, Math.cos(half));
    // The jolt first, then the slump.
    this.animator.collapse = smoothstep(0.1, 1, u);
  }

  /** The picture, `ctx.alpha` of the way between the last two steps. */
  render(ctx: RenderContext): void {
    this.show(ctx.alpha, false);
  }

  /**
   * Brings the skeleton to the moment of the simulation, whatever was drawn last: hits and falls must not
   * depend on the display. The next picture moves it back.
   */
  poseNow(): void {
    this.show(1, true);
  }

  private show(alpha: number, now: boolean): void {
    const seat = this.seat;
    const input = this.input;
    // In simulated time: slow motion slows the movements as well, a pause stops them.
    const time = this.simulated - (1 - alpha) * FIXED_STEP_SECONDS;
    const due = this.animated === -Infinity ? 0 : time - this.animated;
    if (this.ragdoll) {
      // Physics drives the skeleton. The root goes under the pelvis, so the view's bounds follow
      // the body wherever it falls (bounds are centred 0.8 × scale above the root).
      this.ragdoll.pelvis(this.pelvis, alpha);
      const yaw = this.ragdoll.heading(alpha);
      const y = this.pelvis.y - 0.8 * this.view.scale;
      this.ragdoll.writePose(this.pose, this.pelvis.x, y, this.pelvis.z, yaw, alpha);
      this.view.setTransform(this.pelvis.x, y, this.pelvis.z, yaw);
      this.view.applyPose(this.pose);
      this.animated = time;
      return;
    }
    if (this.state === 'down' || this.state === 'dead') {
      const r = this.downRoot;
      this.view.setTransform(r.x, r.y, r.z, r.yaw);
      this.view.applyPose(this.lying.pose);
      this.animated = time;
      return;
    }
    if (seat) {
      placeInSeat(seat, now, local, quat);
      this.view.setTransformQuat(local.x, local.y, local.z, quat);
      input.seatedClip = seat.blend > 0.2 ? seat.clip : null;
      input.steer = seat.steer;
      if (!this.alive) {
        // Killed at the wheel: slumped, no more animation.
        this.view.applyPose(this.pose);
        this.animated = time;
        return;
      }
    } else if (this.state === 'getUp' || this.state === 'dying') {
      const r = this.downRoot;
      this.view.setTransform(r.x, r.y, r.z, r.yaw);
      input.seatedClip = null;
    } else {
      interpolatePose(this.transforms, this.entity, alpha, this.interpolated);
      const pose = this.interpolated;
      this.view.setTransform(pose.x, pose.y, pose.z, 2 * Math.atan2(pose.qy, pose.qw));
      input.seatedClip = null;
    }
    // Distance LOD: far characters animate every few frames.
    if (!now && (this.animStride <= 0 || ++this.animCounter < this.animStride)) return;
    this.animCounter = 0;
    if (due < 0) return;
    this.animated = time;
    const motor = this.motor;
    input.mode = seat || this.state === 'getUp' ? 'ground' : motor.mode;
    input.speed = seat || this.state === 'getUp' ? 0 : motor.speed;
    input.course = courseOf(motor.velocity.x, motor.velocity.z, this.view.heading);
    input.x = this.view.root.position.x;
    input.z = this.view.root.position.z;
    this.animator.footwork = this.animStride === 1;
    input.crouched = this.state === 'combat' && motor.crouched;
    input.verticalSpeed = motor.velocity.y;
    const aim = this.aim;
    // The dead (and dying) hold nothing up any more.
    const able = !seat && this.alive;
    input.aiming = aim.aiming && able;
    input.aimStyle = aim.style;
    input.carry = able ? aim.carry : 'none';
    input.aimPitch = aim.pitch;
    input.handsUp = aim.handsUp && able;
    input.heading = this.view.heading;
    input.lookYaw = this.headYaw;
    this.animator.update(input, due, this.pose);
    this.view.applyPose(this.pose);
    if (this.view.near && !seat) this.plantFeet(due);
  }

  /** Close by, the feet lie on the slope that the last look at the ground found. */
  private plantFeet(dt: number): void {
    const { slope, grounded } = this.motor;
    const level = Math.abs(slope.x) + Math.abs(slope.z) < LEVEL_GROUND;
    if (level && !this.view.planted) return;
    hillside.root = this.view.root.position;
    hillside.slope = slope;
    this.view.plantFeet(hillside, grounded ? this.animator.footPlanting : 0, dt);
  }

  /**
   * Now and then a calm NPC glances at someone close by in front of it (the player): the head
   * turns for a second or three, then back. `target` null = nobody to look at.
   */
  updateGaze(dt: number, target: { x: number; z: number } | null): void {
    let want = 0;
    if (this.sight.until > this.simulated && !this.knockedDown) {
      this.gazeHold = 0;
      want = this.headTurn(this.view.root.position, this.view.heading);
      this.headYaw += (want - this.headYaw) * Math.min(1, dt * 7);
      return;
    }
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
    slumpSeated(this.pose);
  }
}

/** Rise per metre below which feet need no help. */
const LEVEL_GROUND = 0.01;
/** The ground near somebody, taken as a plane. */
const hillside = {
  root: { x: 0, y: 0, z: 0 },
  slope: { x: 0, z: 0 },
  groundHeight(x: number, _fromY: number, z: number, _maxDrop: number, normal: THREE.Vector3): number {
    const { root, slope } = this;
    normal.set(-slope.x, 1, -slope.z).normalize();
    return root.y + slope.x * (x - root.x) + slope.z * (z - root.z);
  },
};
const local = new THREE.Vector3();
const quat = new THREE.Quaternion();
const toBody = new THREE.Vector3();
const looking = new THREE.Vector3();
/** So far the head turns to either side (rad). */
const HEAD_TURN = 1.1;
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
  /** At most this many ragdolls simulate at once (`makeRoom` when one more is needed). */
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
  private readonly transforms: TransformStore;
  private readonly ragdolls: NpcCharacter[] = [];
  private readonly probe = { x: 0, y: 0, z: 0 };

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

  /**
   * With somebody watching, a person starts with the far mesh. The near one takes several milliseconds, so the
   * render system builds one per frame, for the nearest who comes within `detailDistance` without it.
   */
  spawn(appearance: CharacterAppearance, x: number, y: number, z: number): NpcCharacter {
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
      this.shadowViewer !== null,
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
    npc.handTo('nobody');
    for (const listener of this.listeners.removed) listener(npc);
    npc.view.root.removeFromParent();
    disposeCharacter(npc.view.rig);
    npc.motor.dispose();
    this.world.destroyDeferred(npc.entity);
  }

  /** Knocks an NPC over as a ragdoll with the given velocity; over the budget they sink down until one is free. */
  knockDown(npc: NpcCharacter, vx: number, vy: number, vz: number): void {
    if (npc.ragdoll) {
      npc.ragdoll.push(vx, vy, vz);
      return;
    }
    if (this.ragdolls.length >= this.maxRagdolls && !this.makeRoom()) {
      npc.sinkDown(vx, vz);
      return;
    }
    npc.startRagdoll(this.physics, vx, vy, vz);
    this.ragdolls.push(npc);
  }

  /** Ends one ragdoll early: the one that has lain still for longest, else the farthest one nobody sees. */
  private makeRoom(): boolean {
    let best = -1;
    let most: number = BUDGET.still;
    this.ragdolls.forEach(({ ragdoll }, i) => {
      if (!ragdoll || ragdoll.stillTime <= most) return;
      best = i;
      most = ragdoll.stillTime;
    });
    const still = best >= 0;
    if (!still) {
      most = 0;
      this.ragdolls.forEach(({ ragdoll }, i) => {
        const d = ragdoll ? this.distanceUnseen(ragdoll.pelvis(this.probe)) : 0;
        if (d <= most) return;
        best = i;
        most = d;
      });
    }
    if (best < 0) return false;
    this.ragdolls[best].freeze(still ? 'here' : 'ground');
    this.ragdolls.splice(best, 1);
    return true;
  }

  /** Distance from the camera if it does not look there, else 0. */
  private distanceUnseen(p: { x: number; y: number; z: number }): number {
    const camera = this.shadowViewer;
    if (!camera) return 0;
    toBody.set(p.x, p.y, p.z).sub(camera.position);
    const d = toBody.length();
    const ahead = toBody.dot(looking.set(0, 0, -1).applyQuaternion(camera.quaternion));
    return ahead < d * BUDGET.viewCos || d > BUDGET.farAway ? d : 0;
  }

  /** Nothing below that could carry it: it is still in the air, or rides on something that throws it about. */
  private isFalling(npc: NpcCharacter): boolean {
    const r = npc.ragdoll;
    if (!r || r.landed || r.age > BUDGET.patience) return false;
    const p = r.pelvis(this.probe);
    return !this.physics.castRay(p.x, p.y, p.z, 0, -1, 0, BUDGET.support, rescueHit, SUPPORTS);
  }

  /**
   * A ragdoll far below where it stood with no ground under it (none streamed there, or it slipped
   * through): it would fall forever, out of sight. Bodies that sank in the water are left alone.
   */
  private fellThrough(npc: NpcCharacter): boolean {
    const r = npc.ragdoll;
    if (!r) return false;
    const p = r.pelvis(this.probe);
    if (p.y > npc.standY - RESCUE_DROP || this.env.isWater(p.x, p.z)) return false;
    return !this.physics.castRay(p.x, p.y + 0.5, p.z, 0, -1, 0, 60, rescueHit, WORLD_ONLY);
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
            if (!npc.ragdoll) npc.pendingKnock = k;
          }
          npc.step(ctx.dt, this.transforms);
          // Crumpled: the ragdoll takes the fall, the blow pushing the part it hit.
          if (npc.state === 'dying' && npc.timer <= 0) {
            const k = npc.deathPush;
            this.knockDown(npc, k.x * DYING_PUSH, 0.2, k.z * DYING_PUSH);
            npc.ragdoll?.pushPart(npc.deathBone, k.x * DYING_PUSH, 0, k.z * DYING_PUSH);
          }
        }
        // Settled ragdolls freeze into a lying pose; one that fell through the world lies where it stood.
        for (let i = this.ragdolls.length - 1; i >= 0; i--) {
          const npc = this.ragdolls[i];
          const fell = this.fellThrough(npc);
          if (fell || ((npc.ragdoll?.settled ?? true) && !this.isFalling(npc))) {
            npc.freeze(fell ? 'stand' : 'here');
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
        for (const npc of this.npcs) npc.render(ctx);
        const viewer = this.shadowViewer;
        if (!viewer) return;
        const r2 = this.shadowCastDistance * this.shadowCastDistance;
        const near2 = this.detailDistance * this.detailDistance;
        const vx = viewer.position.x;
        const vy = viewer.position.y;
        const vz = viewer.position.z;
        let next: NpcCharacter | null = null;
        let nextD2 = near2;
        for (const npc of this.npcs) {
          const p = npc.view.root.position;
          const d2 = (p.x - vx) ** 2 + (p.z - vz) ** 2;
          npc.view.setCastShadow(d2 < r2);
          const away2 = d2 + (p.y - vy) ** 2;
          const near = away2 < near2;
          if (away2 < nextD2 && !npc.view.rig.nearBuilt) {
            next = npc;
            nextD2 = away2;
          }
          npc.view.setDetail(near);
          npc.updateGaze(ctx.frameSeconds, near ? this.attention : null);
        }
        if (next) {
          buildNearDetail(next.view.rig);
          next.view.setDetail(true);
        }
      },
    };
  }
}
