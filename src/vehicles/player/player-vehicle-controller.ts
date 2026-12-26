import * as THREE from 'three';
import type { PlayerCharacter } from '../../characters/player/player-character';
import type { SeatOverride } from '../../characters/anim/seat';
import type { PlayerCameraSystem, PlayerPresentation } from '../../characters/player/player-systems';
import type { EventBus, GameEvents } from '../../core/events';
import type { Vec2Out } from '../../core/input/deadzone';
import type { InputSystem } from '../../core/input/input-system';
import { pictureTime, type FixedContext, type RenderContext } from '../../ecs/scheduler';
import type { CameraShake } from '../../rendering/camera/camera-shake';
import { ChaseCamera, type ChaseTarget } from '../../rendering/camera/chase-camera';
import type { CameraCollision } from '../../rendering/camera/orbit-camera';
import type { CrashInjuries } from '../../save/settings-store';
import { CrashBlows, dazedFor, injuryFrom, PLAYER_INJURIES } from '../damage/occupant-injury';
import { createExitSpot, type ExitSpots } from '../recovery/exit-spots';
import { RECOVERY, rightable, troubleOf, type VehicleRecovery } from '../recovery/vehicle-recovery';
import { RaycastVehicle } from '../sim/raycast-vehicle';
import { parkedControls } from '../sim/vehicle-controls';
import type { VehicleInstance, VehicleManager } from '../vehicle-manager';
import { DriveInputShaper, type DriveInputRaw } from './drive-input';

export type DrivePhase =
  | 'foot'
  | 'approach'
  /** On foot beside an overturned vehicle: walking up to it and heaving it back onto its wheels. */
  | 'righting'
  | 'smash'
  | 'opening'
  | 'jackPull'
  | 'entering'
  | 'hotwire'
  | 'driving'
  | 'exiting';

export const DRIVE = {
  /** How close a vehicle must be to be entered (to its centre / to a boat's hull). */
  enterRange: 6,
  /** Close enough to the door to start getting in. */
  doorReach: 0.55,
  approachTimeout: 3.5,
  /** Close enough to an overturned vehicle to push it over (m). */
  pushReach: 0.5,
  openTime: 0.35,
  enterTime: 0.55,
  exitTime: 0.5,
  jackTime: 0.6,
  smashTime: 0.5,
  hotwireTime: 2.5,
  /** Above this speed (m/s) getting out means bailing out. */
  bailSpeed: 4,
  /** A hit that changes a motorbike's speed by this much throws its rider off (m/s). */
  bikeThrow: 2,
  /** Share of the hull under water above which getting out is never a bail-out (no speed left). */
  wetExit: 0.25,
  /** A motorbike this far under water no longer carries its rider (they swim). */
  bikeSwim: 0.3,
  /** Eye above the seat point: car (at least so far below the roof), motorbike (m). */
  eyeCar: 1.08,
  eyeUnder: 0.13,
  eyeBike: 1.45,
} as const;

/** Killed by one of these, the player stays in the seat. */
const STAYS_IN_SEAT: ReadonlySet<string> = new Set(['drowned', 'crash']);
/** Dazed at least this long (s). */
const SHORTEST_DAZE = 0.8;

const tmpV = new THREE.Vector3();
const tmpQ = new THREE.Quaternion();

/**
 * The player and vehicles: walk to the door, smash a locked car's window, pull an NPC driver
 * out, climb in, hotwire, drive (inputs → vehicle controls), and get out — or bail out at speed /
 * get thrown off a bike. Owns the chase camera while driving.
 */
export class PlayerVehicleController {
  phase: DrivePhase = 'foot';
  vehicle: VehicleInstance | null = null;
  /** Door index being used (−1 for bikes/boats). */
  door = -1;
  timer = 0;
  /** 0..1 while hotwiring (HUD progress bar). */
  hotwire = 0;
  private needsHotwire = false;
  private jacking = false;
  readonly chase: ChaseCamera;
  private readonly seat: SeatOverride = {
    anchor: new THREE.Object3D(),
    body: null,
    seat: new THREE.Vector3(),
    door: new THREE.Vector3(),
    blend: 0,
    clip: 'sitDrive',
    room: null,
    steer: 0,
    hidden: false,
  };
  private readonly look: Vec2Out = { x: 0, y: 0 };
  private readonly target: ChaseTarget = {
    position: new THREE.Vector3(),
    quaternion: new THREE.Quaternion(),
    speed: 0,
    length: 4,
    height: 1.5,
    eye: new THREE.Vector3(),
  };
  /** Entered vehicles count (stats/tests). */
  entries = 0;
  /** Manual gearbox for cars and bikes the player drives (E/Q shift). */
  manualGearbox = false;
  /** How badly crashes hurt the player (a setting). */
  crashInjuries: CrashInjuries = 'mild';
  /** Shakes the picture after a blow. */
  shake: CameraShake | null = null;
  private readonly blows = new CrashBlows(() => this.player.simulated);
  /** Keyboard/stick → smooth steering, throttle and brake. */
  readonly driveInput = new DriveInputShaper();
  private readonly rawDrive: DriveInputRaw = { steer: 0, throttle: 0, brake: 0 };

  constructor(
    private readonly player: PlayerCharacter,
    private readonly presentation: PlayerPresentation,
    private readonly onFootCamera: PlayerCameraSystem,
    private readonly vehicles: VehicleManager,
    private readonly recovery: VehicleRecovery,
    private readonly exits: ExitSpots,
    private readonly input: InputSystem,
    private readonly bus: EventBus<GameEvents>,
    private readonly camera: THREE.PerspectiveCamera,
    private readonly collision: CameraCollision,
  ) {
    this.chase = new ChaseCamera(camera, collision);
    bus.on('vehicle:impact', (e) => this.onImpact(e));
    vehicles.listeners.removed.push((v) => {
      if (v === this.vehicle) this.leave(false, true);
    });
  }

  private seatedPhase(): boolean {
    return (
      this.phase === 'entering' ||
      this.phase === 'hotwire' ||
      this.phase === 'driving' ||
      this.phase === 'exiting'
    );
  }

  get driving(): boolean {
    return this.phase === 'driving' || this.phase === 'hotwire';
  }

  /** Inside or getting in/out: the on-foot controls and camera are off. */
  get busy(): boolean {
    return this.phase !== 'foot';
  }

  /** Puts the player straight into the driver's seat (spawn commands, tests of driving). */
  enterImmediately(v: VehicleInstance): void {
    if (this.vehicle) this.leave(false, true);
    this.vehicle = v;
    this.door = v.view.model.doors.length > 0 ? 0 : -1;
    this.prepareSeat(v);
    this.seat.blend = 1;
    this.player.sit();
    this.presentation.seat = this.seat;
    v.driver = 'player';
    v.persistent = true;
    v.sim.engineOn = !v.wrecked;
    this.phase = 'driving';
    this.beginDriving(false);
  }

  /** Pulled out at once (arrests, scripted exits): the player stands beside the vehicle. */
  forceExit(): void {
    if (this.phase === 'foot') return;
    this.leave(false, true);
  }

  fixedUpdate(ctx: FixedContext): void {
    const dt = ctx.dt;
    const player = this.player;
    const input = this.input;
    if (player.dead && this.vehicle) {
      // Drowned or killed in a crash at the wheel: stays in the seat, slumped, until the respawn takes over.
      if (player.seated && STAYS_IN_SEAT.has(player.deathCause)) this.handsOff();
      else this.leave(false, true);
      return;
    }
    // Moved out of the seat by something else (a teleport): let go of the vehicle.
    if (this.vehicle && !player.seated && this.seatedPhase()) {
      this.leave(false, true);
      return;
    }
    switch (this.phase) {
      case 'foot':
        if (input.pressed('interact') && player.alive && !player.placing && player.controlsEnabled)
          this.tryStart();
        return;
      case 'approach':
        this.stepApproach(dt);
        return;
      case 'righting':
        this.stepRighting(dt);
        return;
      case 'smash':
        this.timer -= dt;
        if (this.timer <= 0) {
          const v = this.current();
          v.view.setGlass('cracked');
          const p = v.sim.body.translation();
          this.bus.emit('vehicle:windowSmashed', { vehicle: v.id, x: p.x, y: p.y + 1, z: p.z });
          this.needsHotwire = true;
          v.locked = false;
          this.openDoor();
        }
        return;
      case 'opening':
        this.timer -= dt;
        if (this.timer <= 0) {
          if (this.jacking && this.current().occupant) {
            this.phase = 'jackPull';
            this.timer = DRIVE.jackTime;
          } else this.startEntering();
        }
        return;
      case 'jackPull': {
        const v = this.current();
        const npc = v.occupant;
        this.timer -= dt;
        if (npc?.seat) npc.seat.blend = Math.max(0, this.timer / DRIVE.jackTime);
        if (this.timer <= 0) {
          if (npc) {
            // Past the player at the door — or wherever there is room, should it have been knocked over.
            const at = v.attitude === 'wheels' ? this.doorWorld(v, 0.9) : this.exitPoint(v);
            const p = player.motor.position;
            npc.ejectAndFlee(at.x, at.y + 0.05, at.z, Math.atan2(at.x - p.x, at.z - p.z), p.x, p.z);
            v.occupant = null;
          }
          this.startEntering();
        }
        return;
      }
      case 'entering':
        this.seat.blend = Math.min(1, this.seat.blend + dt / DRIVE.enterTime);
        this.keepPlayerAtSeat();
        if (this.seat.blend >= 1) {
          this.closeDoor();
          const v = this.current();
          v.driver = 'player';
          v.persistent = true;
          if (this.needsHotwire && !v.sim.engineOn) {
            this.phase = 'hotwire';
            this.hotwire = 0;
          } else {
            v.sim.engineOn = !v.wrecked;
            this.phase = 'driving';
          }
          this.beginDriving(this.jacking);
        }
        return;
      case 'hotwire': {
        this.keepPlayerAtSeat();
        const v = this.current();
        this.hotwire = Math.min(1, this.hotwire + dt / DRIVE.hotwireTime);
        if (this.hotwire >= 1) {
          v.sim.engineOn = !v.wrecked;
          this.phase = 'driving';
          this.bus.emit('vehicle:hotwired', { vehicle: v.id });
        }
        if (input.pressed('interact')) this.startExit();
        return;
      }
      case 'driving':
        this.stepDriving(dt);
        return;
      case 'exiting':
        this.seat.blend = Math.max(0, this.seat.blend - dt / DRIVE.exitTime);
        this.keepPlayerAtSeat();
        if (this.seat.blend <= 0) this.leave(false, false);
        return;
    }
  }

  /** Render: chase camera, steering hands, interior visibility. */
  renderUpdate(ctx: RenderContext): void {
    const v = this.vehicle;
    if (
      !v ||
      (this.phase !== 'driving' &&
        this.phase !== 'hotwire' &&
        this.phase !== 'entering' &&
        this.phase !== 'exiting')
    )
      return;
    const input = this.input;
    if (this.phase === 'driving' && input.pressedThisFrame('cameraMode')) this.chase.cycleMode();
    this.input.readLook(ctx.frameSeconds, this.look);
    const root = v.view.root;
    const t = this.target;
    t.position.copy(root.position);
    t.quaternion.copy(root.quaternion);
    t.speed = v.sim.speed;
    t.length = v.def.length;
    t.height = v.def.kind === 'bike' ? 1.2 : v.def.height;
    t.eye.copy(v.view.model.seat).add(tmpV.set(0, eyeLift(v), 0.05));
    this.seat.steer = v.sim.controls.steer;
    this.seat.hidden = this.chase.mode === 'interior' && this.phase === 'driving' && v.def.kind !== 'bike';
    this.chase.update(t, this.look.x, this.look.y, ctx.frameSeconds);
    this.shake?.apply(this.camera, pictureTime(ctx));
  }

  // ---- getting in --------------------------------------------------------------------------------

  private tryStart(): void {
    const p = this.player.motor.position;
    const v = this.vehicles.nearest(p.x, p.y, p.z, DRIVE.enterRange + 3, enterable);
    if (!v) return;
    // Within reach of its hull (big vehicles count from their surface, not their centre).
    const t = v.sim.body.translation();
    const reach = Math.hypot(p.x - t.x, p.z - t.z) - Math.max(v.def.length, v.def.width) / 2;
    if (reach > DRIVE.enterRange - 2) return;
    if (v.attitude !== 'wheels') {
      // Back onto its wheels first, once it lies still; then in.
      if (v.overturned < RECOVERY.readyAfter) return;
      this.vehicle = v;
      v.held = true;
      this.phase = 'righting';
      this.timer = DRIVE.approachTimeout;
      this.pushing = false;
      this.exits.find(v, null, p.x, p.z, this.pushFrom);
      return;
    }
    this.vehicle = v;
    // An AI driver stops and waits while the player gets in (or pulls them out).
    v.held = true;
    this.beginApproach(v);
  }

  private beginApproach(v: VehicleInstance): void {
    this.prepareSeat(v);
    this.door = this.chooseDoor(v);
    this.jacking = v.occupant !== null;
    this.needsHotwire = false;
    this.phase = 'approach';
    this.timer = DRIVE.approachTimeout;
  }

  private readonly pushFrom = createExitSpot();
  /** Heaving at it (the vehicle is on its way over). */
  private pushing = false;

  /** Walks up to an overturned vehicle, heaves it back onto its wheels and goes on to get in. */
  private stepRighting(dt: number): void {
    const v = this.current();
    const player = this.player;
    const p = player.motor.position;
    const t = v.sim.body.translation();
    const facing = Math.atan2(t.x - p.x, t.z - p.z);
    const cancelled =
      Math.hypot(this.input.axis('moveX'), this.input.axis('moveY')) > 0.6 &&
      this.timer < DRIVE.approachTimeout - 0.3;
    this.timer -= dt;
    if (this.pushing) {
      player.autoMove = { x: 0, z: 0, speed: 'walk', faceYaw: facing };
      if (v.righting) return;
      player.autoMove = null;
      if (cancelled || !enterable(v)) this.letGo(v);
      else if (Math.hypot(t.x - p.x, t.z - p.z) > DRIVE.enterRange + v.def.length / 2) {
        // It had to be moved to the road: the player comes with it.
        this.letGo(v);
        this.enterImmediately(v);
      } else this.beginApproach(v);
      return;
    }
    const to = this.pushFrom;
    const dx = to.x - p.x;
    const dz = to.z - p.z;
    const dist = Math.hypot(dx, dz);
    if (dist <= DRIVE.pushReach || (this.timer <= 0 && dist < 2.5)) {
      // Somebody's locked car is not moved to the road for the player (one a mission needs is).
      const far = !v.locked || v.owner === 'mission';
      if (this.recovery.right(v, { pusher: p, far }) === null) {
        this.letGo(v);
        return;
      }
      this.pushing = true;
      this.timer = 0;
      this.presentation.animator.playAction('heave', v.righting?.length ?? 1);
      player.autoMove = { x: 0, z: 0, speed: 'walk', faceYaw: facing };
      return;
    }
    if (this.timer <= 0 || cancelled || this.input.pressed('interact') || !rightable(v)) {
      this.letGo(v);
      return;
    }
    player.autoMove = { x: dx / dist, z: dz / dist, speed: dist > 2.5 ? 'run' : 'walk', faceYaw: null };
  }

  /** Changed their mind (or it cannot be done): back to walking about. */
  private letGo(v: VehicleInstance): void {
    this.player.autoMove = null;
    this.phase = 'foot';
    this.pushing = false;
    v.held = false;
    this.vehicle = null;
  }

  private chooseDoor(v: VehicleInstance): number {
    const doors = v.view.model.doors;
    if (doors.length === 0) return -1;
    const p = this.player.motor.position;
    let best = 0;
    let bestD = Infinity;
    doors.forEach((d, i) => {
      const w = this.localToWorld(v, d.stand, this.scratchWorld);
      // Front doors preferred (the driver's door most of all).
      const dist = Math.hypot(w.x - p.x, w.z - p.z) + (d.front ? 0 : 1.5) + (d.side > 0 ? 0 : 0.5);
      if (dist < bestD) {
        bestD = dist;
        best = i;
      }
    });
    // A carjack always goes for the driver (left front).
    if (v.occupant)
      best = Math.max(
        0,
        doors.findIndex((d) => d.front && d.side > 0),
      );
    return best;
  }

  private stepApproach(dt: number): void {
    const v = this.current();
    const player = this.player;
    const p = player.motor.position;
    const target = this.doorWorld(v, 0);
    const dx = target.x - p.x;
    const dz = target.z - p.z;
    const dist = Math.hypot(dx, dz);
    this.timer -= dt;
    // Moving the stick / keys away cancels.
    const moving =
      Math.hypot(this.input.axis('moveX'), this.input.axis('moveY')) > 0.6 &&
      this.timer < DRIVE.approachTimeout - 0.3;
    const reach = v.def.kind === 'boat' ? 3 : v.def.kind === 'bike' ? 0.9 : DRIVE.doorReach;
    if (dist <= reach || (this.timer <= 0 && dist < 2.5)) {
      player.autoMove = null;
      // Start the blend from exactly where the player stands.
      this.worldToLocal(v, p.x, p.y, p.z, this.seat.door);
      if (v.locked && v.view.model.doors.length > 0) {
        this.phase = 'smash';
        this.timer = DRIVE.smashTime;
        this.presentation.animator.punch();
        player.motor.yaw = Math.atan2(v.sim.body.translation().x - p.x, v.sim.body.translation().z - p.z);
      } else this.openDoor();
      return;
    }
    if (this.timer <= 0 || moving || this.input.pressed('interact')) {
      this.letGo(v);
      return;
    }
    const speed = dist > 2.5 ? 'run' : 'walk';
    player.autoMove = { x: dx / dist, z: dz / dist, speed, faceYaw: null };
  }

  private openDoor(): void {
    const v = this.current();
    if (this.door >= 0) v.view.doorTarget[this.door] = 1;
    this.phase = 'opening';
    this.timer = this.door >= 0 ? DRIVE.openTime : 0;
  }

  private closeDoor(): void {
    const v = this.current();
    if (this.door >= 0) v.view.doorTarget[this.door] = 0;
  }

  private startEntering(): void {
    const v = this.current();
    this.player.sit();
    this.presentation.seat = this.seat;
    this.seat.blend = 0;
    this.phase = 'entering';
    // A carjacked car keeps running; unlocked parked cars have their keys.
    if (!this.needsHotwire && !v.wrecked) v.sim.engineOn = true;
  }

  private cameraTaken = false;

  private beginDriving(jacked: boolean): void {
    const v = this.current();
    if (v.sim instanceof RaycastVehicle) {
      v.sim.drivetrain.automatic = !this.manualGearbox;
      // A rider holds a motorbike up again (it was let go of when the last one was thrown off).
      v.sim.balanced = true;
    }
    v.stuck = 0;
    this.driveInput.reset();
    this.onFootCamera.enabled = false;
    this.cameraTaken = true;
    this.chase.snap();
    this.collision.ignore = v.sim.body;
    this.entries++;
    this.bus.emit('vehicle:entered', { vehicle: v.id, model: v.def.id, jacked });
  }

  // ---- driving -----------------------------------------------------------------------------------

  private stepDriving(dt: number): void {
    const v = this.current();
    const input = this.input;
    if (this.player.dazed > 0) {
      this.handsOff();
      return;
    }
    this.keepPlayerAtSeat();
    const c = v.sim.controls;
    if (v.righting) {
      // On its way back onto its wheels: hands off for a second.
      this.driveInput.reset();
      parkedControls(c);
      return;
    }
    // Overturned or stranded: a key puts it right, and an overturned car rolls back by itself in the end.
    const trouble = troubleOf(v);
    if (
      (trouble && this.player.controlsEnabled && input.pressed('recover')) ||
      (trouble === 'over' && v.overturned >= RECOVERY.autoAfter)
    ) {
      this.recovery.right(v);
      return;
    }
    if (v.wrecked || !this.player.controlsEnabled) {
      this.driveInput.reset();
      c.throttle = 0;
      c.brake = v.wrecked ? 1 : 0;
      c.steer = 0;
      c.handbrake = false;
      c.allowReverse = false;
    } else {
      // The player's pedals: holding the brake at a standstill reverses (held vehicles turn it off).
      c.allowReverse = true;
      const raw = this.rawDrive;
      raw.throttle = Math.max(0, input.axis('throttle'));
      raw.brake = Math.max(0, input.axis('brake'));
      raw.steer = input.axis('steer');
      const shaped = this.driveInput;
      shaped.update(raw, input.activeDevice === 'gamepad', v.sim.telemetry.forwardSpeed, dt);
      c.throttle = shaped.throttle;
      c.brake = shaped.brake;
      c.steer = shaped.steer;
      c.handbrake = input.down('handbrake');
    }
    if (v.sim instanceof RaycastVehicle && !v.sim.drivetrain.automatic && this.player.controlsEnabled) {
      const box = v.sim.drivetrain;
      if (input.pressed('gearUp')) box.shiftTo(box.gear + 1);
      if (input.pressed('gearDown')) box.shiftTo(box.gear - 1);
    }
    if (this.player.controlsEnabled && input.pressed('horn')) {
      if (v.def.lightBar) v.siren = !v.siren;
      this.bus.emit('vehicle:horn', { vehicle: v.id, siren: v.siren });
    }
    if (v.def.kind === 'bike' && v.sim.water.submerged > DRIVE.bikeSwim) {
      this.swimOff(v);
      return;
    }
    if (this.player.controlsEnabled && input.pressed('interact')) {
      // In the water there is no road to tumble onto: getting out is climbing out.
      const wet = v.sim.water.submerged >= DRIVE.wetExit;
      if (v.sim.speed > DRIVE.bailSpeed && v.def.kind !== 'boat' && !wet) this.bail();
      else this.startExit();
    }
  }

  /** The motorbike sinks under its rider, who floats off it and swims. */
  private swimOff(v: VehicleInstance): void {
    if (v.sim instanceof RaycastVehicle) v.sim.balanced = false;
    const lv = v.sim.body.linvel();
    const at = this.localToWorld(v, this.scratchLocal.set(0, 0.6, 0), new THREE.Vector3());
    this.leave(true, true, at, lv.x * 0.3, 0, lv.z * 0.3);
  }

  /** Dead or dazed in the seat: the vehicle rolls on by itself. */
  private handsOff(): void {
    const v = this.current();
    const c = v.sim.controls;
    c.throttle = 0;
    c.brake = 0;
    c.steer = 0;
    c.handbrake = false;
    this.driveInput.reset();
    this.seat.steer = 0;
    this.keepPlayerAtSeat();
  }

  private startExit(): void {
    const v = this.current();
    this.phase = 'exiting';
    this.seat.door.copy(this.exitPointLocal(v));
    v.stuck = 0;
    if (this.door >= 0) v.view.doorTarget[this.door] = 1;
    // Held while the player climbs out (also when it was left in reverse gear).
    parkedControls(v.sim.controls);
  }

  /** Jumps out of a moving vehicle: tumbles with part of its speed and takes a knock. */
  private bail(): void {
    const v = this.current();
    const lv = v.sim.body.linvel();
    // Out of the door — or, sliding along on its roof, onto whatever ground is clear beside it.
    const side =
      v.attitude === 'wheels'
        ? this.localToWorld(v, this.scratchLocal.set(v.def.width / 2 + 0.9, 0.3, 0), new THREE.Vector3())
        : this.exitPoint(v);
    const t = v.sim.body.translation();
    const sx = (side.x - t.x) / Math.max(0.01, Math.hypot(side.x - t.x, side.z - t.z));
    const sz = (side.z - t.z) / Math.max(0.01, Math.hypot(side.x - t.x, side.z - t.z));
    const speed = v.sim.speed;
    this.leave(true, true, side, lv.x * 0.6 + sx * 3, 2.5, lv.z * 0.6 + sz * 3);
    this.player.damage(Math.min(45, speed * 1.3), 'bail', false);
  }

  /** A crash hurts whoever sits in the vehicle; a motorbike throws them off as well. */
  private onImpact({ vehicle, dv, nx, ny, nz }: GameEvents['vehicle:impact']): void {
    const v = this.vehicle;
    if (!v || v.id !== vehicle || !this.player.seated) return;
    const thrown = v.def.kind === 'bike' && this.phase === 'driving' && dv >= DRIVE.bikeThrow;
    if (thrown) this.throwOff(v);
    const { scale, most, daze } = PLAYER_INJURIES[this.crashInjuries];
    const { x, y, z, w } = v.sim.body.rotation();
    tmpV.set(nx, ny, nz).applyQuaternion(tmpQ.set(-x, -y, -z, w));
    const injury = scale * injuryFrom(v.def, v.harm, dv * 3.6, tmpV.x, tmpV.y, tmpV.z, this.seat.seat.x);
    const share = this.blows.add(0, Math.min(most, injury));
    if (share <= 0) return;
    this.player.damage(share * this.player.vitals.maxHealth, thrown ? 'thrown' : 'crash', true);
    this.player.daze(dazedFor(share, SHORTEST_DAZE, daze));
  }

  /** Over the bars. */
  private throwOff(v: VehicleInstance): void {
    const lv = v.sim.body.linvel();
    const front = this.localToWorld(v, this.scratchLocal.set(0, 1.4, 1.2), new THREE.Vector3());
    if (v.sim instanceof RaycastVehicle) v.sim.balanced = false;
    this.leave(true, true, front, lv.x * 0.8, 4, lv.z * 0.8);
  }

  /**
   * Leaves the vehicle: at its exit point (or `at`), optionally flung with a velocity. `instant`
   * skips the door (bail-outs, death, the vehicle disappearing).
   */
  private leave(bailed: boolean, instant: boolean, at?: THREE.Vector3, vx = 0, vy = 0, vz = 0): void {
    const v = this.vehicle;
    const player = this.player;
    player.autoMove = null;
    if (v) {
      v.held = false;
      if (this.door >= 0 && !instant) v.view.doorTarget[this.door] = 0;
      if (instant && this.door >= 0) v.view.doorTarget[this.door] = 0;
      v.driver = 'none';
      v.sim.controls.throttle = 0;
      v.sim.controls.steer = 0;
      if (
        this.phase === 'driving' ||
        this.phase === 'hotwire' ||
        this.phase === 'exiting' ||
        this.phase === 'entering' ||
        this.phase === 'jackPull'
      ) {
        const point = at ?? this.exitPoint(v);
        const t = v.sim.body.translation();
        const yaw = Math.atan2(point.x - t.x, point.z - t.z);
        if (player.seated) player.stand(point.x, point.y, point.z, yaw, vx, vy, vz);
        this.bus.emit('vehicle:exited', { vehicle: v.id, bailed });
      }
    }
    this.presentation.seat = null;
    this.collision.ignore = null;
    if (this.cameraTaken) {
      this.cameraTaken = false;
      this.onFootCamera.enabled = true;
      this.onFootCamera.snapBehind();
    }
    this.vehicle = null;
    this.door = -1;
    this.phase = 'foot';
    this.hotwire = 0;
  }

  // ---- geometry helpers --------------------------------------------------------------------------

  private current(): VehicleInstance {
    if (!this.vehicle) throw new Error('PlayerVehicleController: no vehicle');
    return this.vehicle;
  }

  private prepareSeat(v: VehicleInstance): void {
    const seat = this.seat;
    seat.anchor = v.view.mesh;
    seat.body = v.sim.body;
    seat.seat.copy(v.view.model.seat);
    seat.clip = v.def.kind === 'bike' ? 'sitRide' : 'sitDrive';
    seat.room = v.view.model.room;
    seat.blend = 0;
    seat.door.copy(this.exitPointLocal(v));
  }

  /** Local stand point for getting in/out: the chosen door, a bike's side, or a boat's beam. */
  private standLocal(v: VehicleInstance, outward: number, out: THREE.Vector3): THREE.Vector3 {
    const door = this.door >= 0 ? v.view.model.doors[this.door] : undefined;
    if (door) return out.set(door.stand.x + door.side * outward, door.stand.y, door.stand.z);
    if (v.def.kind === 'bike') return out.set(0.85 + outward, 0, -0.15);
    return out.set(v.def.width / 2 + 0.8 + outward, v.def.height * 0.55, -0.5);
  }

  /**
   * Where the player gets out, in the world: the chosen door, another one, behind the vehicle — or,
   * when it lies overturned, the nearest clear ground on the driver's side.
   */
  private exitPoint(v: VehicleInstance): THREE.Vector3 {
    const stand = this.standLocal(v, 0, this.scratchLocal);
    const spot = this.exits.fromSeat(v, v.view.model.seat, stand, this.exitScratch);
    return new THREE.Vector3(spot.x, spot.y, spot.z);
  }

  /** The same in the vehicle's frame (the seat animation runs there). */
  private exitPointLocal(v: VehicleInstance): THREE.Vector3 {
    const p = this.exitPoint(v);
    return this.worldToLocal(v, p.x, p.y, p.z, new THREE.Vector3());
  }

  private readonly exitScratch = createExitSpot();

  private doorWorld(v: VehicleInstance, outward: number): THREE.Vector3 {
    return this.localToWorld(v, this.standLocal(v, outward, this.scratchLocal), this.scratchDoor);
  }

  private readonly scratchWorld = new THREE.Vector3();
  private readonly scratchLocal = new THREE.Vector3();
  private readonly scratchDoor = new THREE.Vector3();
  private readonly scratchSeat = new THREE.Vector3();

  private localToWorld(v: VehicleInstance, local: THREE.Vector3, out: THREE.Vector3): THREE.Vector3 {
    const t = v.sim.body.translation();
    const r = v.sim.body.rotation();
    tmpQ.set(r.x, r.y, r.z, r.w);
    return out
      .copy(local)
      .applyQuaternion(tmpQ)
      .add(tmpV.set(t.x, t.y, t.z));
  }

  private worldToLocal(
    v: VehicleInstance,
    x: number,
    y: number,
    z: number,
    out: THREE.Vector3,
  ): THREE.Vector3 {
    const t = v.sim.body.translation();
    const r = v.sim.body.rotation();
    tmpQ.set(r.x, r.y, r.z, r.w).invert();
    return out.set(x - t.x, y - t.y, z - t.z).applyQuaternion(tmpQ);
  }

  /**
   * The seated motor follows the seat so probes, streaming and AI see the player in the car; and
   * the head is checked against the water (a flooded cabin drowns whoever is still inside).
   */
  private keepPlayerAtSeat(): void {
    const v = this.vehicle;
    if (!v || !this.player.seated) return;
    const w = this.localToWorld(v, this.seat.seat, this.scratchSeat);
    this.player.motor.teleport(w.x, w.y, w.z);
    const water = this.vehicles.water;
    let under = false;
    if (v.def.kind !== 'boat' && v.sim.water.submerged > 0) {
      this.scratchLocal.copy(this.seat.seat);
      this.scratchLocal.y += eyeLift(v);
      this.scratchLocal.z += 0.05;
      const eye = this.localToWorld(v, this.scratchLocal, this.scratchSeat);
      under = eye.y < water.waterLevel && water.isWater(eye.x, eye.z);
    }
    this.player.seatSubmerged = under;
  }
}

/** Height of the driver's eyes above the seat point; under a low roof they sit lower. */
function eyeLift({ def, view }: VehicleInstance): number {
  const roof = view.model.room?.roof ?? Infinity;
  return def.kind === 'bike' ? DRIVE.eyeBike : Math.min(DRIVE.eyeCar, roof - DRIVE.eyeUnder);
}

/**
 * Vehicles the player can get into: not burnt out, not already theirs, not drowned (a flooded
 * engine never starts again, and a sunken car is no place to sit), and not overturned for good (an
 * overturned one is put back on its wheels first, unless it burns or lies in the water).
 */
export function enterable(c: VehicleInstance): boolean {
  if (c.wrecked || c.driver === 'player' || c.sim.water.drowned || c.righting) return false;
  return c.attitude === 'wheels' || rightable(c);
}
