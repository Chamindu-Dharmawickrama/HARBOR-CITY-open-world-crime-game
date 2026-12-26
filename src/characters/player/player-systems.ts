import * as THREE from 'three';
import { headingOf } from '../../core/attitude';
import type { Vec2Out } from '../../core/input/deadzone';
import { FIXED_STEP_SECONDS } from '../../core/loop';
import type { InputSystem } from '../../core/input/input-system';
import { clamp, dampAngle, wrapAngle } from '../../core/math';
import type { Entity } from '../../ecs/entity';
import { pictureTime, type FixedSystem, type RenderContext, type RenderSystem } from '../../ecs/scheduler';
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
import type { CameraShake } from '../../rendering/camera/camera-shake';
import { ORBIT, OrbitCamera, type OrbitTarget } from '../../rendering/camera/orbit-camera';
import { Animator, courseOf, emptyAnimatorInput, type AimStyle, type CarryStyle } from '../anim/animator';
import type { ClipLibrary } from '../anim/clip';
import { NEUTRAL_STYLE, type MotionStyle } from '../anim/motion-style';
import { Pose } from '../anim/pose';
import { fitToSeat, placeInSeat, SITS_FROM, type SeatOverride } from '../anim/seat';
import { slumpToward } from '../anim/seated-slump';
import type { CharacterView, GroundQuery } from '../rig/character-view';
import {
  CameraClip,
  createCameraClipCheck,
  createCameraCollision,
  createGroundQuery,
} from './physics-queries';
import { PLAYER, yawFacingCamera, type PlayerCharacter } from './player-character';

/** The player character's carriage: upright, a full arm swing, arms at the sides when idle. */
const PLAYER_STYLE: MotionStyle = {
  ...NEUTRAL_STYLE,
  armSwing: 1.05,
  shoulders: -2,
  stoop: -0.5,
  seed: 0.37,
};

/** Fixed step: player logic + motor, then publishes the pose to the entity's Transform. */
export function createPlayerFixedSystem(player: PlayerCharacter, world: World, entity: Entity): FixedSystem {
  const transforms = world.soa(Transform);
  return {
    name: 'player',
    phase: 'prePhysics',
    critical: true,
    fixedUpdate(ctx): void {
      // Being placed (spawn, respawn, teleport) is a jump, not a movement: blended with the old pose,
      // the first frame showed a facing in between, and the camera snaps behind the player just then.
      const publish = player.placing ? teleport : setPose;
      player.step(ctx.dt);
      const p = player.motor.position;
      const half = player.motor.yaw / 2;
      publish(transforms, entity, p.x, p.y, p.z, 0, Math.sin(half), 0, Math.cos(half));
    },
  };
}

const seatWorld = new THREE.Vector3();
const seatQuat = new THREE.Quaternion();

/** Yaw (0 = +Z) from an interpolated rotation about Y. */
function yawOf(pose: PoseOut): number {
  return 2 * Math.atan2(pose.qy, pose.qw);
}

/**
 * Render rate: interpolated placement, animation state machine, pose → bones, foot IK.
 * Hidden when the camera is inside the character (tight spaces).
 */
export class PlayerPresentation implements RenderSystem {
  readonly name = 'playerAnimation';
  readonly phase = 'animation' as const;
  readonly animator: Animator;
  readonly pose = new Pose();
  /** Interpolated feet position and yaw this frame (read by the camera). */
  readonly interpolated: PoseOut = { x: 0, y: 0, z: 0, qx: 0, qy: 0, qz: 0, qw: 1 };
  yaw = 0;
  /** Up to when the player is animated (s, see `PlayerCharacter.simulated`). */
  private animated = 0;
  private readonly input = emptyAnimatorInput();
  private readonly ground: GroundQuery;
  private readonly transforms: TransformStore;
  private lastLandings = 0;
  private lastDamaged = 0;
  private headYaw = 0;
  /** Set by the camera system: hide the body when the camera is pressed into it. */
  cameraTooClose = false;
  /** Set by the vehicle layer while getting in / riding / getting out. */
  seat: SeatOverride | null = null;
  /** Weapon presentation (set by the combat layer): aim pose, carry pose, raised while firing. */
  aimStyle: AimStyle = 'unarmed';
  carry: CarryStyle = 'none';
  raiseWeapon = false;
  /** Hands up (CUFFED). */
  handsUp = false;
  private lastGetUps = 0;
  /** How far they have sunk forward in the seat (dazed or dead), 0 … 1. */
  private slumped = 0;
  private readonly pelvis = { x: 0, y: 0, z: 0 };

  constructor(
    private readonly player: PlayerCharacter,
    readonly view: CharacterView,
    world: World,
    private readonly entity: Entity,
    physics: PhysicsWorld,
    clips: ClipLibrary,
    private readonly camera: { yaw: number; pitch: number },
  ) {
    this.animator = new Animator(clips, { scale: view.scale, style: PLAYER_STYLE });
    this.ground = createGroundQuery(physics);
    this.transforms = world.soa(Transform);
  }

  /** Called when the player takes damage (additive flinch). */
  flinch(amount: number): void {
    this.lastDamaged = amount;
    this.animator.flinch(clamp(amount / 30, 0.35, 1));
  }

  renderUpdate(ctx: RenderContext): void {
    this.show(ctx.alpha, false);
  }

  /** Brings the skeleton to the moment of the simulation, whatever was drawn last (see `NpcCharacter.poseNow`). */
  poseNow(): void {
    this.show(1, true);
  }

  private show(alpha: number, now: boolean): void {
    const player = this.player;
    const motor = player.motor;
    // In simulated time: slow motion slows the movements as well, a pause stops them.
    const time = player.simulated - (1 - alpha) * FIXED_STEP_SECONDS;
    const dt = Math.max(0, time - this.animated);
    this.animated = Math.max(this.animated, time);
    interpolatePose(this.transforms, this.entity, alpha, this.interpolated);
    const pose = this.interpolated;
    const seat = this.seat;
    if (seat) {
      // In the vehicle's frame (includes a bike's lean).
      placeInSeat(seat, now, seatWorld, seatQuat);
      this.view.setTransformQuat(seatWorld.x, seatWorld.y, seatWorld.z, seatQuat);
      this.yaw = headingOf(seatQuat);
      pose.x = seatWorld.x;
      pose.y = seatWorld.y;
      pose.z = seatWorld.z;
      this.view.setVisible(!seat.hidden);
      const input = this.input;
      input.seatedClip = seat.blend > SITS_FROM ? seat.clip : null;
      input.steer = seat.steer;
      input.mode = 'ground';
      input.speed = 0;
      input.aiming = false;
      input.lookYaw = 0;
      this.animator.update(input, dt, this.pose);
      fitToSeat(seat, this.pose, this.view.scale);
      this.slumped = slumpToward(this.slumped, player.dead || player.dazed > 0, dt, this.pose);
      this.view.applyPose(this.pose);
      return;
    }
    this.slumped = 0;
    this.input.seatedClip = null;
    // Knocked down: the ragdoll drives the skeleton, then the lying pose, then a blend back up.
    const ragdoll = player.ragdoll;
    if (ragdoll) {
      ragdoll.pelvis(this.pelvis, alpha);
      this.yaw = ragdoll.heading(alpha);
      // Under the pelvis, so that the bounds of the view follow the body wherever it falls.
      const y = this.pelvis.y - 0.8 * this.view.scale;
      ragdoll.writePose(this.pose, this.pelvis.x, y, this.pelvis.z, this.yaw, alpha);
      this.view.setTransform(this.pelvis.x, y, this.pelvis.z, this.yaw);
      this.view.setVisible(!this.cameraTooClose);
      this.view.applyPose(this.pose);
      return;
    }
    if (player.downState === 'down') {
      const r = player.lying.root;
      this.yaw = r.yaw;
      this.view.setTransform(r.x, r.y, r.z, r.yaw);
      this.view.setVisible(!this.cameraTooClose);
      this.view.applyPose(player.lying.pose);
      return;
    }
    if (player.getUps !== this.lastGetUps) {
      this.lastGetUps = player.getUps;
      this.animator.snapFrom(player.lying.pose, PLAYER.getUpTime);
    }
    this.yaw = yawOf(pose);
    this.view.setTransform(pose.x, pose.y, pose.z, this.yaw);
    this.view.setVisible(!player.placing && !this.cameraTooClose);

    if (motor.landings !== this.lastLandings) {
      this.lastLandings = motor.landings;
      this.animator.land(motor.lastImpactSpeed);
    }
    const input = this.input;
    input.mode = motor.mode;
    input.speed = motor.speed;
    input.course = courseOf(motor.velocity.x, motor.velocity.z, this.yaw);
    input.x = pose.x;
    input.z = pose.z;
    input.crouched = motor.crouched;
    input.verticalSpeed = motor.velocity.y;
    input.climbProgress = motor.climbProgress;
    input.aiming = (player.aiming || this.raiseWeapon) && player.downState === 'none';
    input.aimPitch = this.camera.pitch;
    input.aimStyle = this.aimStyle;
    input.carry = this.carry;
    input.handsUp = this.handsUp;
    input.heading = this.yaw;
    // Idle head look toward where the camera points (never over the shoulder).
    const rel = wrapAngle(yawFacingCamera(this.camera.yaw) - this.yaw);
    const lookTarget = !player.aiming && Math.abs(rel) < 1.9 && motor.speed < 3 ? clamp(rel, -1.1, 1.1) : 0;
    this.headYaw = dampAngle(this.headYaw, lookTarget, 5, dt);
    input.lookYaw = this.headYaw;
    this.animator.update(input, dt, this.pose);
    this.view.applyPose(this.pose);
    this.view.plantFeet(this.ground, motor.grounded ? this.animator.footPlanting : 0, dt);
  }

  get damagedAmount(): number {
    return this.lastDamaged;
  }
}

/**
 * Render rate: third-person camera around the player (follow / aim, shoulder swap, distance
 * modes, collision) and a per-frame clipping audit used by tests.
 */
export class PlayerCameraSystem implements RenderSystem {
  readonly name = 'playerCamera';
  readonly phase = 'camera' as const;
  enabled = true;
  readonly orbit: OrbitCamera;
  /** Frames audited and frames in which the camera clipped into geometry. */
  auditedFrames = 0;
  clippedFrames = 0;
  lastClipped = false;
  /** Details of the first clipped frame since the last reset (for diagnosis). */
  firstClip: {
    reason: number;
    cam: number[];
    pivot: number[];
    head: number[];
    distance: number;
    yaw: number;
    pitch: number;
  } | null = null;
  private readonly look: Vec2Out = { x: 0, y: 0 };
  private readonly target: OrbitTarget = { x: 0, y: 0, z: 0, height: 1.8, heading: 0, speed: 0 };
  /** Look sensitivity multiplier for this frame (soft aim-assist friction). */
  lookScale = 1;
  /** World point the camera turns toward (gamepad lock-on), or null. */
  lookTarget: { x: number; y: number; z: number } | null = null;
  /** How quickly the camera turns to the look target (1/s). */
  lookTargetRate = 14;
  /** Extra look deltas each frame (weapon recoil), radians: + pitch = up, + yaw = right. */
  lookOffset: ((dt: number, out: { pitch: number; yaw: number }) => void) | null = null;
  /** Shakes the picture after a blow. */
  shake: CameraShake | null = null;
  private readonly offset = { pitch: 0, yaw: 0 };
  private readonly clipCheck: ReturnType<typeof createCameraClipCheck>;
  private snapNext = true;

  constructor(
    private readonly camera: THREE.PerspectiveCamera,
    physics: PhysicsWorld,
    private readonly input: InputSystem,
    private readonly player: PlayerCharacter,
    private readonly presentation: PlayerPresentation,
  ) {
    this.orbit = new OrbitCamera(camera, createCameraCollision(physics));
    this.clipCheck = createCameraClipCheck(physics);
  }

  get yaw(): number {
    return this.orbit.yaw;
  }

  get pitch(): number {
    return this.orbit.pitch;
  }

  /** Snap behind the player on the next frame (spawn, respawn, teleport). */
  snapBehind(): void {
    this.snapNext = true;
  }

  resetAudit(): void {
    this.auditedFrames = 0;
    this.clippedFrames = 0;
    this.firstClip = null;
  }

  renderUpdate(ctx: RenderContext): void {
    if (!this.enabled) return;
    const input = this.input;
    input.readLook(ctx.frameSeconds, this.look);
    const player = this.player;
    const motor = player.motor;
    const p = this.presentation.interpolated;
    const t = this.target;
    t.x = p.x;
    t.y = p.y;
    t.z = p.z;
    t.height = motor.height;
    t.heading = this.presentation.yaw;
    t.speed = motor.speed;
    if (this.snapNext && !player.placing) {
      this.orbit.snap(t);
      this.snapNext = false;
    }
    if (player.controlsEnabled && player.alive) {
      if (input.pressedThisFrame('swapShoulder')) this.orbit.swapShoulder();
      if (input.pressedThisFrame('cameraMode')) this.orbit.cycleDistance();
    }
    this.orbit.aiming = player.aiming && player.downState === 'none';
    const lookEnabled = player.controlsEnabled;
    let lx = lookEnabled ? this.look.x * this.lookScale : 0;
    let ly = lookEnabled ? this.look.y * this.lookScale : 0;
    const lt = this.lookTarget;
    if (lt && lookEnabled) {
      // Turn the view so the crosshair (camera forward) passes through the target.
      const c = this.orbit.position;
      const dx = lt.x - c.x;
      const dy = lt.y - c.y;
      const dz = lt.z - c.z;
      const yaw = Math.atan2(-dx, -dz);
      const pitch = Math.atan2(dy, Math.hypot(dx, dz));
      const k = 1 - Math.exp(-this.lookTargetRate * ctx.frameSeconds);
      lx = -wrapAngle(yaw - this.orbit.yaw) * k;
      ly = (pitch - this.orbit.pitch) * k;
    }
    if (this.lookOffset) {
      this.lookOffset(ctx.frameSeconds, this.offset);
      lx += this.offset.yaw;
      ly += this.offset.pitch;
    }
    this.orbit.update(t, lx, ly, ctx.frameSeconds);
    this.shake?.apply(this.camera, pictureTime(ctx));
    this.presentation.cameraTooClose = this.orbit.distance < 0.7;

    // Audit: camera sphere clear of geometry and clear sight lines to the player.
    if (!player.placing) {
      const cam = this.orbit.position;
      const pv = this.orbit.pivot;
      const headY = p.y + t.height * 0.85;
      const reason = this.clipCheck(
        cam.x,
        cam.y,
        cam.z,
        pv.x,
        pv.y,
        pv.z,
        p.x,
        headY,
        p.z,
        ORBIT.radius * 0.85,
      );
      this.lastClipped = reason !== CameraClip.none;
      this.auditedFrames++;
      if (this.lastClipped) {
        this.clippedFrames++;
        this.firstClip ??= {
          reason,
          cam: [cam.x, cam.y, cam.z],
          pivot: [pv.x, pv.y, pv.z],
          head: [p.x, headY, p.z],
          distance: this.orbit.distance,
          yaw: this.orbit.yaw,
          pitch: this.orbit.pitch,
        };
      }
    }
  }
}
