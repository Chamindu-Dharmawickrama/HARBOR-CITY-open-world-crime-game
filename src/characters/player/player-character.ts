import type { EventBus, GameEvents } from '../../core/events';
import type { InputSystem } from '../../core/input/input-system';
import { wrapAngle } from '../../core/math';
import { Group, interactionGroups } from '../../physics/collision-groups';
import { Thing } from '../../physics/contacts';
import { createRayHit, type PhysicsWorld } from '../../physics/physics-world';
import { LYING_PELVIS, LyingBody } from '../ragdoll/lying-body';
import { BODY_MASS, Ragdoll } from '../ragdoll/ragdoll';
import { restAfterFall, toneOf } from '../ragdoll/tone';
import type { CharacterView } from '../rig/character-view';
import { PLAYER_COVER, PlayerCover, type CoverSpot } from './player-cover';
import {
  CharacterMotor,
  emptyCommand,
  MOTOR,
  type MotorCommand,
  type MotorEnvironment,
  type MoveSpeed,
} from '../controller/character-motor';
import {
  applyDamage,
  BREATH,
  canSprint,
  createVitals,
  fallDamage,
  revive,
  updateBreath,
  updateStamina,
  type Vitals,
} from '../stats/vitals';

export const PLAYER = {
  /** Stamina drained per second while sprinting / fast swimming. */
  sprintDrain: 13,
  swimDrain: 9,
  /** Seconds on the FLATLINED screen before respawning. */
  respawnDelay: 4.5,
  /** Below this height the player has fallen out of the world. */
  killPlaneY: -60,
  /** Waiting for streamed ground colliders before the player is released (seconds). */
  placementTimeout: 12,
  /**
   * Minimum wait before deciding "no ground here, it is open water": colliders created since the
   * last physics step are not visible to ray casts until the next one.
   */
  placementSettle: 0.1,
  /** Getting up (s). */
  getUpTime: 1.1,
  /** Looks again for room to stand up after this long (s). */
  roomRetry: 0.3,
  /** Getting out (bailing, thrown off a bike) faster than this tumbles as a ragdoll (m/s). */
  ragdollExitSpeed: 7,
  /** Eye height above the feet standing, and above the pelvis of a body lying in the water (m). */
  eyeHeight: 1.62,
  lyingEyeHeight: 0.25,
} as const;

/** Knocked down: tumbling (ragdoll) → lying still → getting up. */
export type PlayerDownState = 'none' | 'ragdoll' | 'down' | 'getUp';

/** Movement input in camera space → world-space direction on the ground plane. */
export function cameraRelativeMove(
  moveX: number,
  moveY: number,
  cameraYaw: number,
  out: { x: number; z: number },
): void {
  // Camera forward (yaw 0 = −Z) and right on the ground plane.
  const fx = -Math.sin(cameraYaw);
  const fz = -Math.cos(cameraYaw);
  const rx = Math.cos(cameraYaw);
  const rz = -Math.sin(cameraYaw);
  out.x = rx * moveX + fx * moveY;
  out.z = rz * moveX + fz * moveY;
}

/** Character yaw (0 = facing +Z) that faces along the camera's view direction. */
export function yawFacingCamera(cameraYaw: number): number {
  return wrapAngle(cameraYaw + Math.PI);
}

export interface PlayerView {
  /** Camera yaw/pitch (radians), read when building movement commands. */
  readonly yaw: number;
  readonly pitch: number;
}

interface Placement {
  x: number;
  z: number;
  /** Ray start height (searching downward) — the target surface must be below it. */
  fromY: number;
  yaw: number | null;
  waited: number;
}

const GROUND_GROUPS = interactionGroups(0xffff, Group.WORLD | Group.PROP | Group.VEHICLE);

/**
 * The player on foot: turns input into motor commands relative to the camera, runs stamina,
 * applies fall damage, handles death (FLATLINED) and respawn, and places the player safely on
 * streamed ground after spawns and teleports.
 */
export class PlayerCharacter {
  readonly motor: CharacterMotor;
  readonly vitals: Vitals = createVitals();
  /** Disabled while the debug fly camera or a menu has control. */
  controlsEnabled = true;
  aiming = false;
  dead = false;
  /** Seconds since death. */
  deadTime = 0;
  deathCause = '';
  deaths = 0;
  /** True until the pending placement found ground. */
  placing = false;
  /**
   * Seated in a vehicle: the motor's collider is off and it does not move by itself (the vehicle
   * system keeps it at the seat). Survival rules (death, respawn) still apply.
   */
  seated = false;
  /**
   * Seated with the head under water (a flooded cabin): set every step by the vehicle layer, which
   * knows where the seat is. The air runs out in `BREATH.trappedSeconds`.
   */
  seatSubmerged = false;
  /** Dazed by a crash for so long (s): hands off the wheel, no getting out. */
  dazed = 0;
  /** The head is under water this step (seated or not). */
  headUnderwater = false;
  /**
   * Scripted walking (e.g. to a car door): replaces player movement input while set. World-space
   * direction × magnitude, speed, and an optional facing.
   */
  autoMove: { x: number; z: number; speed: MoveSpeed; faceYaw: number | null } | null = null;
  /** Tumbling after a bail-out or being thrown off a bike: no control until it lands. */
  stunned = 0;
  /** Knockdown / death body state. */
  downState: PlayerDownState = 'none';
  ragdoll: Ragdoll | null = null;
  /** Seconds simulated so far (the animation follows them). */
  simulated = 0;
  /** Lying on the ground, and the way back onto the feet. */
  readonly lying: LyingBody;
  /** Where the player stood when the ragdoll started. */
  private readonly fallen = { x: 0, y: 0, z: 0 };
  private ragdollGroundY = 0;
  /** Increments each time getting up starts (the presentation blends from the lying pose). */
  getUps = 0;
  knockdowns = 0;
  /** Face the camera this step even without aiming (firing from the hip, melee, throws). */
  faceCamera = false;
  /** Takes no damage (developer / test fixture). */
  invulnerable = false;
  /** Arrested (CUFFED): stands still with hands raised until released at the station. */
  cuffed = false;
  /** The wall the player is in cover at (or moving to), and whether it has been reached. */
  cover: CoverSpot | null = null;
  coverReached = false;
  /** Stepped out past a high cover edge to shoot (−1 left, +1 right, 0 not). */
  coverPeek = 0;
  coverEntries = 0;
  private coverTimer = 0;
  /** How long there has been nothing left to hide behind (s). */
  private goneTimer = 0;
  private leaveTimer = 0;
  private readonly coverProbe: PlayerCover;
  private readonly coverSpot: CoverSpot = { x: 0, y: 0, z: 0, nx: 0, nz: 1, low: true };
  private downTimer = 0;
  private visual: { view: CharacterView; height: number; thing: Thing; poseNow: () => void } | null = null;
  private readonly pelvisTmp = { x: 0, y: 0, z: 0 };
  private placement: Placement | null = null;
  private lastLandings = 0;
  private lastWaterEntries = 0;
  private readonly cmd: MotorCommand = emptyCommand();
  private readonly move = { x: 0, z: 0 };
  private readonly hit = createRayHit();

  constructor(
    private readonly physics: PhysicsWorld,
    private readonly env: MotorEnvironment,
    private readonly input: InputSystem,
    private readonly bus: EventBus<GameEvents>,
    private readonly view: PlayerView,
    x: number,
    y: number,
    z: number,
    private readonly respawnPoint: () => { x: number; y: number; z: number; yaw: number },
  ) {
    this.motor = new CharacterMotor(physics, env, x, y, z);
    this.motor.weighty = true;
    this.coverProbe = new PlayerCover(physics);
    this.lying = new LyingBody(physics, env);
  }

  get alive(): boolean {
    return !this.dead;
  }

  /** Where the player is in the simulation: the feet, or what is below the hips after a fall. */
  get feet(): Readonly<{ x: number; y: number; z: number }> {
    if (this.ragdoll) {
      this.ragdoll.pelvis(this.fallen);
      this.fallen.y -= LYING_PELVIS;
      return this.fallen;
    }
    // In a vehicle the motor follows the seat.
    return this.motor.position;
  }

  /** On the ground or tumbling (no control). */
  get knockedDown(): boolean {
    return this.downState !== 'none';
  }

  /** A heavy non-lethal hit: a shove along (dx, dz) and a moment without control. */
  stagger(dx: number, dz: number, strength: number): void {
    if (this.seated || this.knockedDown || this.dead || this.placing) return;
    const len = Math.hypot(dx, dz) || 1;
    this.motor.velocity.x += (dx / len) * 2.5 * strength;
    this.motor.velocity.z += (dz / len) * 2.5 * strength;
    this.stunned = Math.max(this.stunned, 0.22 * strength);
  }

  /** Connects the visible body. A ragdoll starts from its pose, which `poseNow` brings to the present first. */
  attachBody(view: CharacterView, height: number, entity: number, poseNow: () => void): void {
    const thing = new Thing('person', entity, 'flesh', BODY_MASS);
    this.visual = { view, height, thing, poseNow };
    this.physics.contacts.register(thing, this.motor.collider);
  }

  /**
   * Knocks the player over as a ragdoll with the given velocity (explosions, cars, heavy hits).
   * Returns false where that cannot happen (seated, swimming, being placed).
   */
  knockdown(vx: number, vy: number, vz: number): boolean {
    if (this.seated || this.placing) return false;
    if (this.ragdoll) {
      this.ragdoll.push(vx, vy, vz);
      return true;
    }
    if (this.dead && this.downState !== 'none') return false;
    return this.startRagdoll(vx, vy, vz);
  }

  /**
   * Moves the player to (x, z) on the first surface below `fromY` once its collider exists
   * (streaming may still be loading it). Open water counts as a surface.
   */
  placeAt(x: number, z: number, fromY: number, yaw: number | null = null): void {
    // Teleporting out of a vehicle: leave the seat first (the vehicle layer notices).
    if (this.seated) this.stand(x, fromY, z, yaw ?? this.motor.yaw);
    this.placement = { x, z, fromY, yaw, waited: 0 };
    this.placing = true;
    this.motor.teleport(x, fromY, z);
  }

  damage(amount: number, cause: string, bypassArmor = false): void {
    if (this.dead || amount <= 0 || this.invulnerable) return;
    const result = applyDamage(this.vitals, amount, bypassArmor);
    if (result.dealt + result.absorbed <= 0) return;
    this.bus.emit('player:damaged', {
      amount: result.dealt + result.absorbed,
      health: this.vitals.health,
      armor: this.vitals.armor,
      cause,
    });
    if (result.died) this.kill(cause);
  }

  /** Kills the player; the body falls as a ragdoll thrown with (vx, vy, vz) where possible. */
  kill(cause: string, vx = 0, vy = 0, vz = 0): void {
    if (this.dead) return;
    this.vitals.health = 0;
    this.dead = true;
    this.deadTime = 0;
    this.deathCause = cause;
    this.deaths++;
    this.aiming = false;
    this.motor.kill();
    if (!this.seated && !this.placing && this.motor.mode !== 'swim') {
      if (this.ragdoll) this.ragdoll.push(vx, vy, vz);
      else this.startRagdoll(vx, vy + 0.3, vz);
    }
    const p = this.motor.position;
    this.bus.emit('player:died', { cause, x: p.x, y: p.y, z: p.z });
  }

  /** Stunned by a crash for a moment (only in a seat). */
  daze(seconds: number): void {
    if (this.seated && !this.dead && !this.invulnerable) this.dazed = Math.max(this.dazed, seconds);
  }

  /** Climbs into a vehicle seat (collider off, no self-movement). */
  sit(): void {
    this.leaveCover();
    this.seated = true;
    this.aiming = false;
    this.autoMove = null;
    this.motor.collider.setEnabled(false);
    this.motor.velocity.x = 0;
    this.motor.velocity.y = 0;
    this.motor.velocity.z = 0;
  }

  /** Gets out at (x, y, z) facing yaw, optionally flung with a velocity (bail-out, crash). */
  stand(x: number, y: number, z: number, yaw: number, vx = 0, vy = 0, vz = 0): void {
    this.seated = false;
    this.seatSubmerged = false;
    this.dazed = 0;
    this.motor.collider.setEnabled(true);
    this.motor.teleport(x, y, z);
    this.motor.yaw = yaw;
    this.motor.velocity.x = vx;
    this.motor.velocity.y = vy;
    this.motor.velocity.z = vz;
    this.lastLandings = this.motor.landings;
    if (this.env.isWater(x, z) && y < this.env.waterLevel - MOTOR.floatDepth + 0.15) {
      // Out of a sinking vehicle: straight to swimming (no tumble through the water, no splash).
      if (this.motor.mode !== 'dead') this.motor.mode = 'swim';
      this.motor.velocity.y = 0;
      return;
    }
    const speed2 = vx * vx + vz * vz;
    if (speed2 > PLAYER.ragdollExitSpeed ** 2 && this.startRagdoll(vx, vy, vz)) return;
    if (speed2 > 9) {
      this.motor.mode = 'air';
      this.stunned = 0.6;
    }
  }

  /** Arrested: no more control until `respawn` (the police take over). */
  cuff(): void {
    if (this.dead || this.cuffed) return;
    this.leaveCover();
    this.cuffed = true;
    this.aiming = false;
    this.autoMove = null;
  }

  /** Back on the street at `at` (default: the respawn point) with full health. */
  respawn(at?: { x: number; y: number; z: number; yaw: number }): void {
    if (this.seated) this.stand(0, 0, 0, 0);
    this.endRagdoll();
    this.downState = 'none';
    this.cuffed = false;
    this.motor.collider.setEnabled(true);
    at ??= this.respawnPoint();
    revive(this.vitals);
    this.dead = false;
    this.deadTime = 0;
    this.motor.revive();
    this.placeAt(at.x, at.z, at.y + 2, at.yaw);
    this.bus.emit('player:respawned', { x: at.x, y: at.y, z: at.z });
  }

  /** One fixed step. */
  step(dt: number): void {
    this.simulated += dt;
    if (this.placing) {
      this.tryPlace(dt);
      if (this.placing) return;
    }
    if (this.downState !== 'none' && !this.seated) {
      this.stepDown(dt);
      return;
    }
    if (this.seated) {
      // The vehicle carries us; only the death timer and the breath run here.
      if (this.dead) {
        this.deadTime += dt;
        if (this.deadTime >= PLAYER.respawnDelay) this.respawn();
      }
      // Cold water wakes anybody.
      this.dazed = this.seatSubmerged || this.dead ? 0 : Math.max(0, this.dazed - dt);
      updateStamina(this.vitals, dt, 0);
      this.breathe(dt, this.seatSubmerged, BREATH.trappedSeconds);
      return;
    }
    const motor = this.motor;
    const cmd = this.cmd;
    const input = this.input;
    cmd.moveX = 0;
    cmd.moveZ = 0;
    cmd.jump = false;
    cmd.crouchToggle = false;
    cmd.faceYaw = null;
    cmd.speed = 'run';

    if (this.dead) {
      this.deadTime += dt;
      if (this.deadTime >= PLAYER.respawnDelay) {
        this.respawn();
        return;
      }
    } else if (this.cuffed) {
      this.aiming = false;
    } else if (this.autoMove) {
      const a = this.autoMove;
      cmd.moveX = a.x;
      cmd.moveZ = a.z;
      cmd.speed = a.speed;
      cmd.faceYaw = a.faceYaw;
      this.aiming = false;
    } else if (this.stunned > 0) {
      this.stunned = this.motor.grounded ? this.stunned - dt : this.stunned;
      this.aiming = false;
    } else if (this.controlsEnabled && (this.cover || input.pressed('cover')) && this.stepCover(dt)) {
      // Cover movement filled the command.
    } else if (this.controlsEnabled) {
      cameraRelativeMove(input.axis('moveX'), input.axis('moveY'), this.view.yaw, this.move);
      cmd.moveX = this.move.x;
      cmd.moveZ = this.move.z;
      cmd.jump = input.pressed('jump');
      cmd.crouchToggle = input.pressed('crouch');
      this.aiming = input.down('aim') && motor.mode === 'ground';
      if (this.aiming || this.faceCamera) cmd.faceYaw = yawFacingCamera(this.view.yaw);
      cmd.speed = this.chooseSpeed(input.down('sprint'), input.down('walk'));
    } else {
      this.aiming = false;
    }

    motor.step(cmd, dt);
    this.updateStamina(cmd.speed, dt);
    this.checkLanding();
    if (motor.waterEntries !== this.lastWaterEntries) {
      this.lastWaterEntries = motor.waterEntries;
      const p = motor.position;
      this.bus.emit('player:enteredWater', { x: p.x, z: p.z });
    }
    const p = motor.position;
    this.breathe(dt, this.eyeUnder(p.x, p.y + motor.height * 0.9, p.z), BREATH.freeSeconds);
    if (!this.dead && motor.position.y < PLAYER.killPlaneY) this.kill('fell');
  }

  /** Under water the air runs out in `holdSeconds`; when it does, the player drowns. */
  private breathe(dt: number, under: boolean, holdSeconds: number): void {
    this.headUnderwater = under;
    if (this.dead) return;
    if (updateBreath(this.vitals, dt, under ? holdSeconds : 0) && !this.invulnerable) this.kill('drowned');
  }

  private eyeUnder(x: number, y: number, z: number): boolean {
    return y < this.env.waterLevel && this.env.isWater(x, z);
  }

  /** Leaves cover (standing up if there is room). */
  leaveCover(): void {
    if (!this.cover) return;
    this.cover = null;
    this.coverReached = false;
    this.coverPeek = 0;
    this.motor.setCrouch(false);
  }

  /**
   * Cover mode. Pressing cover near a wall snaps to it; then the player slides along it (stopping
   * at its ends), crouches behind low cover, stands (low) or steps out past an edge (high) to aim,
   * and leaves by pressing cover again, jumping, sprinting or pulling away from the wall.
   * Returns false when cover does not apply this step (normal movement runs instead).
   */
  private stepCover(dt: number): boolean {
    const input = this.input;
    const motor = this.motor;
    const cmd = this.cmd;
    const p = motor.position;
    if (input.pressed('cover')) {
      if (this.cover) {
        this.leaveCover();
        return false;
      }
      if (
        motor.mode !== 'ground' ||
        !this.coverProbe.find(p.x, p.y, p.z, yawFacingCamera(this.view.yaw), this.coverSpot)
      )
        return false;
      this.cover = this.coverSpot;
      this.coverReached = false;
      this.coverPeek = 0;
      this.coverTimer = 0;
      this.leaveTimer = 0;
      this.goneTimer = 0;
      this.coverEntries++;
    }
    const c = this.cover;
    if (!c) return false;
    if (motor.mode !== 'ground' || input.pressed('jump') || (input.down('sprint') && !this.coverReached)) {
      this.leaveCover();
      return false;
    }
    cameraRelativeMove(input.axis('moveX'), input.axis('moveY'), this.view.yaw, this.move);
    const wallYaw = Math.atan2(-c.nx, -c.nz);
    cmd.speed = 'walk';
    this.coverTimer += dt;
    if (!this.coverReached) {
      // Get to the wall.
      const dx = c.x - p.x;
      const dz = c.z - p.z;
      const d = Math.hypot(dx, dz);
      if (d < 0.14 || this.coverTimer > 1.6) this.coverReached = true;
      else {
        cmd.moveX = dx / d;
        cmd.moveZ = dz / d;
        cmd.speed = 'run';
        cmd.faceYaw = wallYaw;
        this.aiming = false;
        return true;
      }
    }
    this.goneTimer = this.coverProbe.stands(c) ? 0 : this.goneTimer + dt;
    if (this.goneTimer > PLAYER_COVER.gone) {
      this.leaveCover();
      return false;
    }
    // Along the wall: the right of facing it.
    const tx = -c.nz;
    const tz = c.nx;
    const along = this.move.x * tx + this.move.z * tz;
    const away = this.move.x * c.nx + this.move.z * c.nz;
    this.leaveTimer = away > 0.6 ? this.leaveTimer + dt : 0;
    if (this.leaveTimer > 0.25 || (input.down('sprint') && Math.abs(along) > 0.3)) {
      this.leaveCover();
      return false;
    }
    this.aiming = input.down('aim');
    if (this.aiming || this.faceCamera) cmd.faceYaw = yawFacingCamera(this.view.yaw);
    else cmd.faceYaw = wallYaw;
    if (c.low) {
      motor.setCrouch(!this.aiming);
      this.coverPeek = 0;
    } else {
      motor.setCrouch(false);
      // High cover: aiming at an edge steps out past it.
      if (this.aiming && this.coverPeek === 0) {
        if (!this.coverProbe.wallAt(c, c.x, c.y, c.z, 0.5)) this.coverPeek = 1;
        else if (!this.coverProbe.wallAt(c, c.x, c.y, c.z, -0.5)) this.coverPeek = -1;
      } else if (!this.aiming) this.coverPeek = 0;
    }
    let goX = c.x;
    let goZ = c.z;
    if (this.coverPeek !== 0) {
      goX += tx * this.coverPeek * PLAYER_COVER.peek;
      goZ += tz * this.coverPeek * PLAYER_COVER.peek;
    } else if (Math.abs(along) > 0.2 && this.coverProbe.wallAt(c, p.x, p.y, p.z, Math.sign(along) * 0.45)) {
      // Slide along while the wall goes on.
      goX = p.x + tx * along;
      goZ = p.z + tz * along;
      // Stay against the wall.
      c.x = p.x;
      c.z = p.z;
    }
    const dx = goX - p.x;
    const dz = goZ - p.z;
    const d = Math.hypot(dx, dz);
    if (d > 0.06) {
      const k = Math.min(1, d / 0.3);
      cmd.moveX = (dx / d) * k;
      cmd.moveZ = (dz / d) * k;
    }
    return true;
  }

  private startRagdoll(vx: number, vy: number, vz: number): boolean {
    const visual = this.visual;
    if (!visual || this.seated || this.motor.mode === 'swim') return false;
    this.ragdollGroundY = this.motor.position.y;
    visual.poseNow();
    this.ragdoll = new Ragdoll(this.physics, visual.view, visual.height, vx, vy, vz, visual.thing);
    this.ragdoll.water = this.env;
    this.downState = 'ragdoll';
    this.knockdowns++;
    this.cover = null;
    this.autoMove = null;
    this.aiming = false;
    this.stunned = 0;
    this.motor.collider.setEnabled(false);
    return true;
  }

  get liesStill(): boolean {
    return this.downState === 'down' && !this.ragdoll;
  }

  /** Lying still, they can be moved again: something comes over them. */
  loosen(): void {
    if (this.liesStill) this.startRagdoll(0, 0, 0);
  }

  private endRagdoll(): void {
    this.ragdoll?.dispose();
    this.ragdoll = null;
  }

  /** Ragdoll → lying still → getting up (alive) or lying until the respawn (dead). */
  private stepDown(dt: number): void {
    const motor = this.motor;
    if (this.dead) {
      this.deadTime += dt;
      if (this.deadTime >= PLAYER.respawnDelay) {
        this.respawn();
        return;
      }
    }
    updateStamina(this.vitals, dt, 0);
    const at = motor.position;
    this.breathe(dt, this.eyeUnder(at.x, at.y + PLAYER.lyingEyeHeight, at.z), BREATH.freeSeconds);
    const r = this.ragdoll;
    if (r) {
      r.tone = toneOf(this.vitals.health);
      r.step(dt);
      r.pelvis(this.pelvisTmp);
      // The camera and AI follow the body.
      const { x, y, z } = this.pelvisTmp;
      motor.teleport(x, Math.min(this.lying.groundBelow(x, y, z, this.ragdollGroundY), y - 0.2), z);
      if (this.pelvisTmp.y < PLAYER.killPlaneY && !this.dead) this.kill('fell');
      if (r.settled) {
        this.lying.lay(r, 'here', this.ragdollGroundY);
        const { root } = this.lying;
        this.endRagdoll();
        this.downState = 'down';
        this.downTimer = restAfterFall(toneOf(this.vitals.health));
        motor.teleport(root.x, root.y, root.z);
        motor.yaw = root.yaw;
      }
      return;
    }
    this.downTimer -= dt;
    if (this.downState === 'down') {
      const v = this.pelvisTmp;
      if (this.lying.isCarriedOff(v)) this.startRagdoll(v.x, v.y, v.z);
      else if (!this.dead && this.downTimer <= 0 && !this.lying.findPlace())
        this.downTimer = PLAYER.roomRetry;
      else if (!this.dead && this.downTimer <= 0) {
        this.downState = 'getUp';
        this.downTimer = PLAYER.getUpTime;
        this.getUps++;
        motor.collider.setEnabled(true);
        motor.revive();
      }
      return;
    }
    this.lying.rise(1 - Math.max(0, this.downTimer) / PLAYER.getUpTime);
    const { root } = this.lying;
    motor.teleport(root.x, root.y, root.z);
    if (this.downTimer <= 0) {
      this.downState = 'none';
      this.lastLandings = motor.landings;
    }
  }

  private chooseSpeed(sprintHeld: boolean, walkHeld: boolean): MoveSpeed {
    if (this.aiming || walkHeld) return 'walk';
    if (sprintHeld && canSprint(this.vitals) && (this.motor.mode === 'ground' || this.motor.mode === 'swim'))
      return 'sprint';
    return 'run';
  }

  private updateStamina(speed: MoveSpeed, dt: number): void {
    const motor = this.motor;
    let drain = 0;
    if (speed === 'sprint' && motor.speed > 1)
      drain = motor.mode === 'swim' ? PLAYER.swimDrain : PLAYER.sprintDrain;
    updateStamina(this.vitals, dt, drain);
  }

  private checkLanding(): void {
    const motor = this.motor;
    if (motor.landings === this.lastLandings) return;
    this.lastLandings = motor.landings;
    const damage = fallDamage(motor.lastImpactSpeed, MOTOR.gravity);
    this.bus.emit('player:landed', { impactSpeed: motor.lastImpactSpeed, damage });
    // Armour does not soften falls (a lethal height must stay lethal).
    if (damage > 0) this.damage(damage, 'fall', true);
  }

  private tryPlace(dt: number): void {
    const p = this.placement;
    if (!p) {
      this.placing = false;
      return;
    }
    p.waited += dt;
    const range = p.fromY - this.env.waterLevel + 40;
    const floatY = this.env.waterLevel - MOTOR.floatDepth;
    const settled = p.waited >= PLAYER.placementSettle;
    const hit = this.physics.castRay(
      p.x,
      p.fromY,
      p.z,
      0,
      -1,
      0,
      range,
      this.hit,
      GROUND_GROUPS,
      this.motor.body,
    );
    let y: number | null = null;
    if (hit && this.hit.y >= floatY)
      y = this.hit.y; // dry ground (or a deck) above the water
    else if (settled && this.env.isWater(p.x, p.z))
      y = floatY; // open water (maybe over the sea floor)
    else if (settled && hit)
      y = this.hit.y; // below sea level but dry (tunnel)
    else if (p.waited > PLAYER.placementTimeout) y = floatY;
    if (y === null) {
      this.motor.teleport(p.x, p.fromY, p.z);
      return;
    }
    this.motor.teleport(p.x, y + 0.02, p.z);
    if (p.yaw !== null) this.motor.yaw = p.yaw;
    this.placement = null;
    this.placing = false;
    this.lastLandings = this.motor.landings;
  }
}
