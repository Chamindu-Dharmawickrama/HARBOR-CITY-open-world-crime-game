import type { Collider, RigidBody, Rotation, Vector } from '@dimforge/rapier3d-compat';
import { Group, interactionGroups, membershipOf } from '../../physics/collision-groups';
import { createRayHit, type PhysicsWorld, type RayHit } from '../../physics/physics-world';
import { gripOn, type SurfaceDef } from '../../world/surface-def';
import {
  absModulate,
  antiRollForce,
  brakeTorqueLimit,
  createStabilityOutput,
  downForce,
  dragForce,
  REAR_BRAKE_SHARE,
  stabilityControl,
  steeringLimit,
  steerToward,
  suspensionForce,
  tcsThrottle,
} from '../physics/chassis';
import { Drivetrain, RAD_S_TO_RPM, splitAxleTorque } from '../physics/drivetrain';
import { computeTireForces, createTireForces, effectiveMu } from '../physics/tire';
import type { VehicleDef } from '../vehicle-def';
import { HullWater, type HullShape } from './hull-water';
import { PLAIN, PLAIN_ROAD, type Road } from './road';
import { emptyControls, type VehicleControls } from './vehicle-controls';
import {
  createTelemetry,
  createWaterContact,
  FELT,
  type VehicleSim,
  type VehicleTelemetry,
  type WaterContact,
  type WaterQuery,
} from './vehicle-sim';

export const GRAVITY = 9.81;
/**
 * What is left at a hub without its wheel: a brake disc (`size` relative to the wheel) that carries the car
 * and slides over the road; no brake turns it, it stands still (`lock`, N·m).
 */
const BARE_HUB = { size: 0.6, grip: 0.3, lock: 1e5 } as const;
/**
 * A wheel whose suspension is bent as far as it goes: turned so that the car pulls to its side (rad), pushed up (m),
 * less grip, and drag as a share of its load.
 */
const BENT = { turn: 0.02, sunk: 0.045, grip: 0.3, drag: 0.03 } as const;
const SUBSTEPS = 4;
/**
 * The hull keeps this far from what it touches (m). Once a convex hull is a hair's breadth inside a wall, Rapier
 * can get the direction of the contact wrong, by up to 20°: a car sliding along a flat wall was then stopped by it.
 */
const HULL_SKIN = 0.005;

/** How a car's underside is cut away: up by `lift` over the overhangs and the sills (m). */
const UNDERCUT = { lift: 0.2, overhang: 0.75, sill: 0.2 } as const;
/** Below this forward speed the slip ratio uses a fixed denominator (keeps wheel spin stable). */
const SLIP_SPEED_FLOOR = 4;
/** Forward speed (m/s) below which the arcade gear logic treats the vehicle as stopped. */
const STANDSTILL = 0.6;
/**
 * Seconds the brake must be held at a standstill before reverse engages, so braking to a stop
 * stops (and a brake held through the stop then reverses).
 */
const REVERSE_DELAY = 0.25;
/** Sideslip (rad) where the counter-steer assist starts, and the further slide over which it reaches full strength. */
const SLIDE_START = 0.1;
const SLIDE_FULL = 0.25;
/** Turn-in damping: speed it starts at and ramps over (m/s), steer eased per rad/s of overshoot, cap. */
const TURN_DAMP_FROM = 14;
const TURN_DAMP_RAMP = 14;
const TURN_DAMP_GAIN = 1.0;
const TURN_DAMP_GRIP = 0.9;
const TURN_DAMP_MAX = 0.7;
/**
 * A yaw-rate change per step (rad/s) the car's own tyres did not cause marks an outside knock (a
 * PIT, a shunt): the driving aids then stand back for a while, as a real system is overwhelmed.
 */
const KNOCK_YAW = 0.03;
const KNOCK_HOLD = 1.5;
/** A wheel looks at the ground again after this way (m). */
const LOOK_AGAIN = 0.8;
/** How fast steering and driving aids get used to the grip of the road (1/s). */
const GRIP_FELT = 8;

/** Yaw inertia of the body: a solid box, slightly reduced (mass sits low and central). */
function yawInertiaOf(d: VehicleDef): number {
  return (d.mass / 12) * (d.width * d.width + d.length * d.length) * 0.9;
}
/** Vehicle hull: collides with everything except hitboxes/triggers. */
export const VEHICLE_GROUPS = interactionGroups(
  Group.VEHICLE,
  Group.WORLD |
    Group.PROP |
    Group.VEHICLE |
    Group.CHARACTER |
    Group.DEBRIS |
    Group.RAGDOLL |
    Group.PROJECTILE |
    Group.SEABED,
);
/** What may lie under a wheel: bodies, street furniture, parts of cars. (People on their feet are another matter.) */
const LOOSE = Group.PROP | Group.RAGDOLL | Group.DEBRIS;
const GROUND = Group.WORLD | Group.VEHICLE | Group.SEABED;
const WHEEL_GROUND = interactionGroups(Group.VEHICLE, GROUND);
const WHEEL_ANYTHING = interactionGroups(Group.VEHICLE, GROUND | LOOSE);
/**
 * Wheels over loose things: only up what is flatter than this (normal) and not higher than this share of the wheel
 * (else it is beside the wheel); the tyre gives, so the wheel rises no faster than this (m/s); and it speeds a
 * thing up by at most this much per step (m/s), however light it is.
 */
const OVER = { flat: 0.5, height: 0.9, rise: 3, push: 3 } as const;

/** Per-wheel state (read by rendering, audio and telemetry). */
export interface WheelState {
  /** Local hardpoint (top of suspension travel). */
  readonly hx: number;
  /** Set by the suspension (`refit`). */
  hy: number;
  readonly hz: number;
  readonly front: boolean;
  readonly left: boolean;
  readonly driven: boolean;
  grounded: boolean;
  /** Suspension compression (m), its rate (m/s) and the distance from hardpoint to wheel centre. */
  compression: number;
  compressionSpeed: number;
  suspensionLength: number;
  /** Steering angle, radians (+ = left). */
  steer: number;
  /** Spin rate (rad/s) and accumulated rotation (rad) for rendering. */
  omega: number;
  rotation: number;
  /** What the picture shows of it, as it was before the last step (it shows a blend of both). */
  readonly was: { suspensionLength: number; steer: number; rotation: number };
  /** Normal load (N), slip ratio, slip angle (rad), combined slip, tire forces (N). */
  load: number;
  slipRatio: number;
  slipAngle: number;
  slip: number;
  /** Speed at which the tyre slides over the ground (m/s). */
  slide: number;
  fx: number;
  fy: number;
  /** Where it touches the ground (in the air: last touched it), and the normal there (world). */
  readonly at: Vector;
  nx: number;
  ny: number;
  nz: number;
  /** The body it stands on, which feels its weight: another vehicle, something loose (null: the ground, nothing). */
  on: RigidBody | null;
  /** What it stands on (in the air: last stood on), its grip (1: dry asphalt) and where it last looked. */
  surface: SurfaceDef;
  roadGrip: number;
  lookedX: number;
  lookedZ: number;
  /** Detached wheels no longer touch the road. */
  detached: boolean;
  /** Flat tire (lower grip, lower radius) — from damage or spike strips. */
  flat: boolean;
  /** How far its suspension is bent, 0 … 1 (`BENT`). */
  bend: number;
}

const tmpTire = createTireForces();
const axle = { left: 0, right: 0 };

/** Rotates v by quaternion q, writing into out. */
function rotate(q: Rotation, x: number, y: number, z: number, out: Vector): Vector {
  const { x: qx, y: qy, z: qz, w: qw } = q;
  const tx = 2 * (qy * z - qz * y);
  const ty = 2 * (qz * x - qx * z);
  const tz = 2 * (qx * y - qy * x);
  out.x = x + qw * tx + (qy * tz - qz * ty);
  out.y = y + qw * ty + (qz * tx - qx * tz);
  out.z = z + qw * tz + (qx * ty - qy * tx);
  return out;
}

function vec(): Vector {
  return { x: 0, y: 0, z: 0 };
}

/**
 * Raycast vehicle on a Rapier rigid body (cars and motorbikes): per-wheel suspension rays,
 * Pacejka-lite tires with combined slip, implicit wheel-spin integration (stable at 60 Hz),
 * engine/gearbox/differential, ABS/TCS, speed-sensitive steering with Ackermann geometry,
 * handbrake drifts, aero drag/downforce, and a lean controller for two-wheelers.
 */
export class RaycastVehicle implements VehicleSim {
  readonly body: RigidBody;
  readonly colliders: Collider[] = [];
  /** It has all its wheels. */
  complete = true;
  /** Flat tyres. */
  flats = 0;
  readonly wheels: WheelState[];
  readonly drivetrain: Drivetrain;
  readonly controls: VehicleControls = emptyControls();
  readonly telemetry: VehicleTelemetry = createTelemetry();
  readonly water: WaterContact = createWaterContact();
  /** Buoyancy, flooding and drag in open water (null: no water in this world). */
  readonly hull: HullWater | null;
  /** Broken windows let water into the cabin faster (set by the damage system). */
  glassBroken = false;
  /** The engine runs (hotwired / driven). A stopped engine gives no drive torque. */
  engineOn = false;
  /** Multiplies engine torque (damage reduces it). */
  enginePower = 1;
  /** Steering angle of the front axle (centre), radians. */
  steerAngle = 0;
  /** Grip of the road under the whole vehicle (1: dry asphalt), as driver and driving aids feel it. */
  roadGrip = 1;
  /** Two-wheeler visual lean angle (rad, + = left) for the renderer. */
  lean = 0;
  /** The lean before the last step (see `WheelState.was`). */
  wasLean = 0;
  /** When false (rider thrown off, wreck) a two-wheeler is no longer held upright. */
  balanced = true;
  private readonly hit: RayHit = createRayHit();
  private readonly pos = vec();
  private readonly linvel = vec();
  private readonly angvel = vec();
  private readonly up = vec();
  private readonly fwd = vec();
  private readonly left = vec();
  private readonly com = vec();
  private readonly tmp = vec();
  private readonly impulse = vec();
  private readonly point = vec();
  /** Speed of what a wheel stands on, and the push that thing gets. */
  private readonly under = vec();
  private readonly back = vec();
  private readonly wheelInertia: number;
  private readonly staticGain: number;
  /** Two-wheelers: smoothed wheelie / stoppie control factors (1 = no intervention). */
  private wheelieCut = 1;
  private tcsFactor = 1;
  private stoppieCut = 1;
  private prevForward = 0;
  /** Seconds the brake has been held at a standstill (arcade reverse). */
  private reverseHold = 0;
  private readonly esc = createStabilityOutput();
  private readonly yawInertia: number;
  private readonly angularDamping: number;
  /** Yaw rate at the start of the last step, the yaw impulse it applied, and its physics step. */
  private yawPrev = 0;
  private yawOwn = 0;
  private yawStep = -2;
  /** Seconds left with the driving aids backed off after an outside knock. */
  assistHold = 0;
  /** Angular damping added by the water (applied when it changes). */
  private waterDamping = 0;

  constructor(
    private readonly physics: PhysicsWorld,
    readonly def: VehicleDef,
    x: number,
    y: number,
    z: number,
    yaw: number,
    water: WaterQuery | null = null,
    readonly road: Road = PLAIN_ROAD,
  ) {
    const { rapier, world } = physics;
    const half = yaw / 2;
    this.angularDamping = def.kind === 'bike' ? 1.2 : 0.4;
    this.yawInertia = yawInertiaOf(def);
    this.body = world.createRigidBody(
      rapier.RigidBodyDesc.dynamic()
        .setTranslation(x, y, z)
        .setRotation({ x: 0, y: Math.sin(half), z: 0, w: Math.cos(half) })
        .setCcdEnabled(true)
        // No linear damping: air drag and rolling resistance are modelled explicitly.
        .setAngularDamping(this.angularDamping),
    );
    const shape = hullShapeOf(def);
    this.createColliders(shape);
    this.hull = water ? new HullWater(def, water, shape, this.water) : null;
    this.drivetrain = new Drivetrain(def.engine, def.gearbox);
    this.wheelInertia = def.kind === 'bike' ? 0.7 : Math.max(1, def.wheelRadius * def.wheelRadius * 12);
    this.staticGain = def.mass / (def.kind === 'bike' ? 2 : 4);
    this.wheels = this.createWheels();
  }

  get speed(): number {
    return this.telemetry.speed;
  }

  /** At the beginning of each step, whether the vehicle is simulated, moved by poses or asleep. */
  remember(): void {
    this.wasLean = this.lean;
    for (const { was, suspensionLength, steer, rotation } of this.wheels) {
      was.suspensionLength = suspensionLength;
      was.steer = steer;
      was.rotation = rotation;
    }
  }

  /** Puts the wheels where the suspension of the model wants them, after it was changed. */
  refit(): void {
    this.sag = null;
    const fresh = this.createWheels();
    for (let i = 0; i < fresh.length; i++) {
      const w = this.wheels[i];
      w.hy = fresh[i].hy;
      w.compression = fresh[i].compression;
      w.suspensionLength = w.was.suspensionLength = fresh[i].suspensionLength;
    }
  }

  /** Hardpoint height so that each axle sits at the road surface under static load. */
  private createWheels(): WheelState[] {
    const d = this.def;
    const s = d.suspension;
    const frontShare = (d.wheelbase / 2 + d.comForward) / d.wheelbase;
    const perFront = d.kind === 'bike' ? 1 : 2;
    const loadFront = (d.mass * GRAVITY * frontShare) / perFront;
    const loadRear = (d.mass * GRAVITY * (1 - frontShare)) / perFront;
    const sagFront = Math.min(s.restLength * 0.8, loadFront / s.stiffnessFront);
    const sagRear = Math.min(s.restLength * 0.8, loadRear / s.stiffnessRear);
    const make = (front: boolean, side: number): WheelState => {
      const sag = front ? sagFront : sagRear;
      const driven =
        d.drive.layout === 'AWD' ||
        (d.drive.layout === 'FWD' && front) ||
        (d.drive.layout === 'RWD' && !front);
      return {
        hx: (side * d.track) / 2,
        hy: d.wheelRadius + s.restLength - sag,
        hz: front ? d.wheelbase / 2 : -d.wheelbase / 2,
        front,
        left: side > 0,
        driven,
        grounded: false,
        compression: sag,
        compressionSpeed: 0,
        suspensionLength: s.restLength - sag,
        steer: 0,
        omega: 0,
        rotation: 0,
        was: { suspensionLength: s.restLength - sag, steer: 0, rotation: 0 },
        load: 0,
        slipRatio: 0,
        slipAngle: 0,
        slip: 0,
        slide: 0,
        at: vec(),
        fx: 0,
        fy: 0,
        nx: 0,
        ny: 1,
        nz: 0,
        on: null,
        surface: PLAIN,
        roadGrip: 1,
        lookedX: Infinity,
        lookedZ: Infinity,
        detached: false,
        flat: false,
        bend: 0,
      };
    };
    if (d.kind === 'bike') return [make(true, 0), make(false, 0)];
    return [make(true, 1), make(true, -1), make(false, 1), make(false, -1)];
  }

  /**
   * Hull: a lower body plus a cabin box; mass properties set explicitly (low CoM). The body's underside
   * is cut away toward its ends and sills, like a real bumper: the wheels reach a kerb before it does.
   */
  private createColliders(shape: HullShape): void {
    const d = this.def;
    const { rapier, world } = this.physics;
    const { bodyHeight, centreZ, halfWidth } = shape;
    // A bike's middle is high enough already (and its box lets it come to rest on its side).
    const cut =
      d.kind === 'bike' ? null : rapier.ColliderDesc.convexHull(bodyHull(halfWidth, bodyHeight, d.length));
    const main = (cut ?? rapier.ColliderDesc.cuboid(halfWidth, bodyHeight / 2, d.length / 2))
      .setTranslation(0, d.clearance + bodyHeight / 2, centreZ)
      .setContactSkin(HULL_SKIN)
      .setCollisionGroups(VEHICLE_GROUPS)
      .setFriction(0.45)
      .setRestitution(0.15)
      .setActiveEvents(rapier.ActiveEvents.CONTACT_FORCE_EVENTS)
      .setContactForceEventThreshold(d.mass * FELT);
    // Inertia of a solid box, slightly reduced (mass is concentrated low and central).
    const ix = (d.mass / 12) * (d.height * d.height + d.length * d.length) * 0.8;
    const iy = yawInertiaOf(d);
    const iz = (d.mass / 12) * (d.width * d.width + d.height * d.height) * 0.8;
    // Rapier takes the centre of mass in the COLLIDER's frame: subtract the collider offset.
    const colliderY = d.clearance + bodyHeight / 2;
    main.setMassProperties(
      d.mass,
      { x: 0, y: d.comHeight - colliderY, z: d.comForward - centreZ },
      { x: ix, y: iy, z: iz },
      { x: 0, y: 0, z: 0, w: 1 },
    );
    this.colliders.push(world.createCollider(main, this.body));
    const { cabinHeight, cabinLength, cabinCentre } = shape;
    if (cabinHeight > 0) {
      const cabin = rapier.ColliderDesc.cuboid(d.width * 0.42, cabinHeight / 2, cabinLength / 2)
        .setTranslation(0, d.clearance + bodyHeight + cabinHeight / 2, cabinCentre)
        .setCollisionGroups(VEHICLE_GROUPS)
        .setFriction(0.45)
        .setRestitution(0.15)
        .setDensity(0)
        .setActiveEvents(rapier.ActiveEvents.CONTACT_FORCE_EVENTS)
        .setContactForceEventThreshold(d.mass * FELT);
      this.colliders.push(world.createCollider(cabin, this.body));
    }
  }

  dispose(): void {
    this.physics.removeBody(this.body);
  }

  /**
   * Compares this step's yaw rate with what the last step's own impulses should have made of it
   * (Rapier's angular damping included). A larger change came from outside — a shunt, a PIT, a
   * wall — and backs the driving aids off for `KNOCK_HOLD`.
   */
  private detectKnock(yawRate: number, dt: number): void {
    const step = this.physics.stepCount;
    if (this.yawStep === step - 1) {
      const predicted = (this.yawPrev + this.yawOwn / this.yawInertia) / (1 + dt * this.angularDamping);
      if (Math.abs(yawRate - predicted) > KNOCK_YAW) this.assistHold = KNOCK_HOLD;
    }
    this.assistHold = Math.max(0, this.assistHold - dt);
    this.yawPrev = yawRate;
    this.yawOwn = 0;
    this.yawStep = step;
  }

  /** Yaw component (about `up`) of the moment of `impulse` applied at a world point, about the CoM. */
  private yawMoment(x: number, y: number, z: number): number {
    const rx = x - this.com.x;
    const ry = y - this.com.y;
    const rz = z - this.com.z;
    const j = this.impulse;
    const u = this.up;
    return u.x * (ry * j.z - rz * j.y) + u.y * (rz * j.x - rx * j.z) + u.z * (rx * j.y - ry * j.x);
  }

  /** Looks for what is under a wheel, from its hardpoint down (`worldDown`) or along its suspension. */
  private probe(x: number, y: number, z: number, worldDown: boolean, reach: number, groups: number): boolean {
    const { x: ux, y: uy, z: uz } = this.up;
    return worldDown
      ? this.physics.castRay(x, y, z, 0, -1, 0, reach, this.hit, groups, this.body)
      : this.physics.castRay(x, y, z, -ux, -uy, -uz, reach, this.hit, groups, this.body);
  }

  /** Was it something loose? (The ground has no body.) */
  private overLoose(): boolean {
    const { hit, collider } = this.hit;
    return hit && collider !== null && (membershipOf(collider.collisionGroups()) & LOOSE) !== 0;
  }

  /** What carries a wheel gets the opposite push (`back`). */
  private pressOn(on: RigidBody, x: number, y: number, z: number): void {
    const { back } = this;
    const most = on.mass() * OVER.push;
    const push = Math.hypot(back.x, back.y, back.z);
    if (push > most) {
      const k = most / push;
      back.x *= k;
      back.y *= k;
      back.z *= k;
    }
    this.point.x = x;
    this.point.y = y;
    this.point.z = z;
    on.applyImpulseAtPoint(back, this.point, true);
  }

  /** Advances one fixed step: reads the body state, applies suspension/tire/aero impulses. */
  step(dt: number): void {
    const body = this.body;
    if (body.isSleeping()) {
      if (
        this.controls.throttle === 0 &&
        this.controls.steer === 0 &&
        this.controls.brake >= 0 &&
        !this.engineOn
      )
        return;
      body.wakeUp();
    }
    const d = this.def;
    const rot = body.rotation();
    const t = body.translation();
    this.pos.x = t.x;
    this.pos.y = t.y;
    this.pos.z = t.z;
    const lv = body.linvel();
    const av = body.angvel();
    this.linvel.x = lv.x;
    this.linvel.y = lv.y;
    this.linvel.z = lv.z;
    this.angvel.x = av.x;
    this.angvel.y = av.y;
    this.angvel.z = av.z;
    rotate(rot, 0, 1, 0, this.up);
    rotate(rot, 0, 0, 1, this.fwd);
    rotate(rot, 1, 0, 0, this.left);
    rotate(rot, 0, d.comHeight, d.comForward, this.com);
    this.com.x += this.pos.x;
    this.com.y += this.pos.y;
    this.com.z += this.pos.z;

    // ---- water: buoyancy, flooding, drag; a drowned engine stays off --------------------------------
    if (this.hull) {
      const damping = this.hull.step(
        body,
        this.pos,
        rot,
        this.linvel,
        this.angvel,
        this.com,
        this.glassBroken,
        dt,
      );
      if (Math.abs(damping - this.waterDamping) > 0.05 || (damping === 0 && this.waterDamping !== 0)) {
        this.waterDamping = damping;
        body.setAngularDamping(this.angularDamping + damping);
      }
      if (this.water.drowned) this.engineOn = false;
    }

    const forwardSpeed = this.linvel.x * this.fwd.x + this.linvel.y * this.fwd.y + this.linvel.z * this.fwd.z;
    const speed = Math.hypot(this.linvel.x, this.linvel.y, this.linvel.z);
    const lateralSpeed =
      this.linvel.x * this.left.x + this.linvel.y * this.left.y + this.linvel.z * this.left.z;
    // Sideslip at the centre of mass (+ = sliding toward the left of the heading).
    const sideslip = speed > 1 ? Math.atan2(lateralSpeed, Math.abs(forwardSpeed)) : 0;
    const yawRate = this.angvel.x * this.up.x + this.angvel.y * this.up.y + this.angvel.z * this.up.z;
    this.detectKnock(yawRate, dt);

    // ---- driver intent: forward/reverse logic, steering -----------------------------------------
    const c = this.controls;
    const dt0 = this.drivetrain;
    let drive: number;
    let brake: number;
    if (!dt0.automatic) {
      // Manual box: throttle drives in whatever gear is selected (reverse included).
      drive = c.throttle;
      brake = c.brake;
      this.reverseHold = 0;
    } else if (dt0.gear >= 0) {
      drive = c.throttle;
      brake = c.brake;
      if (dt0.gear === 0) dt0.shiftTo(1);
      // Arcade reverse: the brake held at a standstill (engine running) engages reverse after a
      // moment. While the car moves — forwards, sideways or backwards after a spin — the brake
      // only brakes, so it always stops the car first.
      const wantsReverse = c.allowReverse && this.engineOn && c.brake > 0.1 && c.throttle < 0.1;
      if (wantsReverse && speed < STANDSTILL * 2 && Math.abs(forwardSpeed) < STANDSTILL) {
        this.reverseHold += dt;
        if (this.reverseHold >= REVERSE_DELAY) {
          dt0.shiftTo(-1);
          brake = 0;
          this.reverseHold = 0;
        }
      } else this.reverseHold = 0;
    } else if (!c.allowReverse) {
      // In reverse with nobody allowed to reverse (held after the player stepped out mid-reverse, an
      // AI driver done reversing): back to first, and the brake pedal brakes instead of driving.
      dt0.shiftTo(1);
      drive = c.throttle;
      brake = c.brake;
      this.reverseHold = 0;
    } else {
      drive = c.brake;
      brake = c.throttle;
      this.reverseHold = 0;
      // Throttle in reverse: brakes a backward roll, then drives forward — at once when the car
      // is not rolling backwards (stopped, or pushed forwards).
      if (c.throttle > 0.1 && c.brake < 0.1 && forwardSpeed > -STANDSTILL) {
        dt0.shiftTo(1);
        brake = 0;
      }
    }
    if (!this.engineOn) drive = 0;

    const limit = steeringLimit(d.steering, forwardSpeed, this.roadGrip);
    const requested = -c.steer * limit;
    let target = requested;
    if (d.assists.yawAssist > 0 && speed > 5 && !c.handbrake && this.assistHold === 0) {
      // Counter-steer: once the car slides (sideslip beyond normal cornering), the front wheels turn
      // toward the way the front axle is travelling — the further it slides, the more — which
      // takes the side force off the front tyres that is rotating the car.
      const toFront = d.wheelbase / 2 - d.comForward;
      const frontTravel = Math.atan2(lateralSpeed + yawRate * toFront, Math.abs(forwardSpeed));
      const slide =
        Math.min(1, Math.max(0, (Math.abs(sideslip) - SLIDE_START) / SLIDE_FULL)) *
        Math.min(1, d.assists.yawAssist * 2.5);
      if (slide > 0) {
        target += (frontTravel - target) * slide;
        target = Math.max(-d.steering.maxAngle, Math.min(d.steering.maxAngle, target));
      } else if (requested !== 0) {
        // Turn-in damping at speed: while the vehicle rotates faster than the steady turn for this
        // steering angle (the overshoot after a quick turn-in), the wheels ease off a little.
        const v = Math.abs(forwardSpeed);
        const steady = Math.min(
          (v * Math.abs(Math.tan(requested))) / d.wheelbase,
          ((d.steering.turnReach * this.roadGrip) / d.wheelbase / v) * TURN_DAMP_GRIP,
        );
        const excess = Math.sign(requested) * yawRate - steady;
        const fade = Math.min(1, Math.max(0, (v - TURN_DAMP_FROM) / TURN_DAMP_RAMP));
        if (excess > 0 && fade > 0) {
          const ease = Math.min(TURN_DAMP_MAX, (TURN_DAMP_GAIN * excess * fade) / Math.abs(requested));
          target = requested * (1 - ease);
        }
      }
    }
    this.steerAngle = steerToward(this.steerAngle, target, d.steering, dt);

    // ---- wheels ------------------------------------------------------------------------------------
    const s = d.suspension;
    const rayLength = s.restLength + d.wheelRadius;
    let grounded = 0;
    let gripSum = 0;
    let maxDrivenSlip = 0;
    this.complete = true;
    this.flats = 0;
    for (const w of this.wheels) {
      if (w.detached) this.complete = false;
      else if (w.flat) this.flats++;
      rotate(rot, w.hx, w.hy, w.hz, this.point);
      const hx = this.point.x + this.pos.x;
      const hy = this.point.y + this.pos.y;
      const hz = this.point.z + this.pos.z;
      const radius = this.radiusOf(w);
      // Cars: along the suspension axis. Bikes: straight down (they lean far over), with the
      // distance converted back to the suspension axis.
      const worldDown = d.kind === 'bike';
      const axisScale = worldDown ? Math.max(0.5, this.up.y) : 1;
      const reach = rayLength * axisScale;
      let hitGround = this.probe(hx, hy, hz, worldDown, reach, WHEEL_ANYTHING);
      let loose = this.overLoose();
      if (loose && (this.hit.ny < OVER.flat || this.hit.distance < rayLength - d.wheelRadius * OVER.height)) {
        loose = false;
        hitGround = this.probe(hx, hy, hz, worldDown, reach, WHEEL_GROUND);
      }
      if (worldDown) this.hit.distance /= axisScale;
      const prev = w.compression;
      w.on = null;
      if (hitGround && this.hit.ny > 0.2) {
        const carrier = this.hit.collider?.parent();
        if (carrier?.isDynamic()) w.on = carrier;
        w.grounded = true;
        grounded++;
        w.nx = this.hit.nx;
        w.ny = this.hit.ny;
        w.nz = this.hit.nz;
        this.look(w);
        gripSum += w.roadGrip;
        const bump = w.surface.bumps * bumpAt(this.hit.x, this.hit.z);
        w.compression = Math.max(
          0,
          Math.min(s.restLength, rayLength - this.hit.distance + bump - (d.wheelRadius - radius) - sunkOf(w)),
        );
        if (loose) w.compression = Math.min(w.compression, prev + OVER.rise * dt);
      } else {
        w.grounded = false;
        w.compression = 0;
      }
      w.suspensionLength = s.restLength - w.compression - sunkOf(w);
      w.compressionSpeed = (w.compression - prev) / dt;
      if (w.driven && !w.detached) maxDrivenSlip = Math.max(maxDrivenSlip, w.slipRatio);
    }
    this.telemetry.groundedWheels = grounded;
    if (grounded > 0) this.roadGrip += (gripSum / grounded - this.roadGrip) * Math.min(1, GRIP_FELT * dt);

    // Stability control (cars on their wheels, driving forwards, not drifting on the handbrake).
    const bike = d.kind === 'bike';
    const esc = stabilityControl(
      bike || !this.complete || c.handbrake || grounded < 3 || dt0.gear < 0 || this.assistHold > 0
        ? 0
        : d.assists.stability,
      forwardSpeed,
      yawRate,
      requested + this.pull,
      sideslip,
      d.wheelbase,
      (d.steering.turnReach * this.roadGrip) / d.wheelbase,
      (d.brakes.maxTorque * d.brakes.frontBias) / 2,
      this.esc,
    );

    // Engine → wheels.
    // Traction control, smoothed (cuts fast, restores gradually) so it does not chatter.
    const tcsTarget = d.assists.tcs && drive > 0 ? tcsThrottle(1, maxDrivenSlip, speed) : 1;
    this.tcsFactor += (tcsTarget - this.tcsFactor) * Math.min(1, dt * (tcsTarget < this.tcsFactor ? 25 : 6));
    let throttle = drive * this.tcsFactor * esc.throttle;
    if (d.kind === 'bike') {
      // Wheelie control: back off the throttle as the front wheel unloads; stoppie control eases
      // the front brake as the rear lifts.
      const front = this.wheels[0];
      const rear = this.wheels[1];
      const staticLoad = (d.mass * GRAVITY) / 2;
      const frontShare = front.grounded
        ? front.compression / Math.max(1e-3, front.compression + rear.compression)
        : 0;
      const rearShare = rear.grounded ? 1 - frontShare : 0;
      const wantWheelie = Math.max(0.1, Math.min(1, (frontShare - 0.03) / 0.1));
      const wantStoppie = Math.max(0.15, Math.min(1, (rearShare - 0.03) / 0.1));
      this.wheelieCut +=
        (wantWheelie - this.wheelieCut) * Math.min(1, dt * (wantWheelie < this.wheelieCut ? 30 : 4));
      this.stoppieCut +=
        (wantStoppie - this.stoppieCut) * Math.min(1, dt * (wantStoppie < this.stoppieCut ? 30 : 4));
      throttle *= this.wheelieCut;
      void staticLoad;
    }
    let drivenOmega = 0;
    let drivenCount = 0;
    for (const w of this.wheels) {
      if (w.driven && !w.detached) {
        drivenOmega += w.omega;
        drivenCount++;
      }
    }
    drivenOmega = drivenCount > 0 ? drivenOmega / drivenCount : 0;
    const totalTorque = dt0.update(drivenOmega, throttle, dt) * this.enginePower;

    // Ackermann: inner wheel turns more than the outer one.
    const ackL = this.ackermann(this.steerAngle, true);
    const ackR = this.ackermann(this.steerAngle, false);

    const frontAxleTorque =
      d.drive.layout === 'AWD'
        ? totalTorque * d.drive.frontSplit
        : d.drive.layout === 'FWD'
          ? totalTorque
          : 0;
    const rearAxleTorque = totalTorque - frontAxleTorque;
    const brakeFront =
      ((d.brakes.maxTorque * d.brakes.frontBias * brake) / (bike ? 1 : 2)) * (bike ? this.stoppieCut : 1);
    const brakeRear = (d.brakes.maxTorque * (1 - d.brakes.frontBias) * brake) / (bike ? 1 : 2);

    for (let i = 0; i < this.wheels.length; i++) {
      const w = this.wheels[i];
      w.steer = (w.front ? (bike ? this.steerAngle : w.left ? ackL : ackR) : 0) + this.bentBy(w);
      if (w.detached) w.omega = 0;
      if (!w.grounded) {
        w.load = 0;
        w.fx = 0;
        w.fy = 0;
        w.slip = w.slide = 0;
        // Free wheel: brakes and drive still act on the spin.
        const freeTorque = this.wheelDriveTorque(w, frontAxleTorque, rearAxleTorque, i);
        w.omega += (freeTorque / this.wheelInertia) * dt;
        w.omega *= Math.exp(-dt * (brake > 0 || (c.handbrake && !w.front) ? 12 : 0.3));
        w.rotation += w.omega * dt;
        continue;
      }
      const front = w.front;
      // Suspension load (with anti-roll from the opposite wheel on the same axle).
      const k = front ? s.stiffnessFront : s.stiffnessRear;
      let load = suspensionForce(
        w.compression,
        w.compressionSpeed,
        k,
        s.bump,
        s.rebound,
        front ? s.travelFront : s.travelRear,
        s.stopLength,
        s.stopForce,
      );
      if (!bike) {
        const other = this.wheels[i ^ 1];
        load += antiRollForce(
          w.compression,
          other.grounded ? other.compression : 0,
          front ? s.antiRollFront : s.antiRollRear,
        );
      }
      load = Math.max(0, load);
      w.load = load;

      // Contact frame on the ground plane.
      const radius = this.radiusOf(w);
      rotate(rot, w.hx, w.hy - w.suspensionLength - radius, w.hz, this.point);
      const px = this.point.x + this.pos.x;
      const py = this.point.y + this.pos.y;
      const pz = this.point.z + this.pos.z;
      const nx = w.nx;
      const ny = w.ny;
      const nz = w.nz;
      // Wheel heading: body forward rotated by steer about body up, projected on the ground.
      const cs = Math.cos(w.steer);
      const sn = Math.sin(w.steer);
      let fx = this.fwd.x * cs + this.left.x * sn;
      let fy = this.fwd.y * cs + this.left.y * sn;
      let fz = this.fwd.z * cs + this.left.z * sn;
      const dn = fx * nx + fy * ny + fz * nz;
      fx -= nx * dn;
      fy -= ny * dn;
      fz -= nz * dn;
      const fl = Math.hypot(fx, fy, fz) || 1;
      fx /= fl;
      fy /= fl;
      fz /= fl;
      // left = n × forward
      const lx = ny * fz - nz * fy;
      const ly = nz * fx - nx * fz;
      const lz = nx * fy - ny * fx;
      // Contact point velocity.
      const rx = px - this.com.x;
      const ry = py - this.com.y;
      const rz = pz - this.com.z;
      let vx = this.linvel.x + (this.angvel.y * rz - this.angvel.z * ry);
      let vy = this.linvel.y + (this.angvel.z * rx - this.angvel.x * rz);
      let vz = this.linvel.z + (this.angvel.x * ry - this.angvel.y * rx);
      if (w.on) {
        // Over what it stands on, which may move as well.
        this.point.x = px;
        this.point.y = py;
        this.point.z = pz;
        w.on.velocityAtPoint(this.point, this.under);
        vx -= this.under.x;
        vy -= this.under.y;
        vz -= this.under.z;
      }
      const vLong = vx * fx + vy * fy + vz * fz;
      const vLat = vx * lx + vy * ly + vz * lz;
      const slipAngle = Math.atan2(vLat, Math.max(Math.abs(vLong), 0.5));
      w.slipAngle = slipAngle;

      let grip =
        (front ? d.frontGrip : d.rearGrip) *
        w.roadGrip *
        (w.detached ? BARE_HUB.grip : (w.flat ? 0.45 : 1) * (1 - BENT.grip * w.bend));
      if (c.handbrake && !front) grip *= 0.62;
      const driveTorque = this.wheelDriveTorque(w, frontAxleTorque, rearAxleTorque, i);
      let brakeTorque = (front ? brakeFront : brakeRear) * (bike ? 1 : esc.release[i]);
      if (c.handbrake && !front) brakeTorque += d.brakes.handbrakeTorque;
      const escBrake = bike ? 0 : esc.brake[i];
      // Soft ground holds the wheel back by itself.
      const sink = w.surface.drag * load * radius;
      if (d.assists.abs && !(c.handbrake && !front) && Math.abs(vLong) > 2.5) {
        // ABS + brake-force distribution: never ask for more torque than the tire can turn into
        // braking force (the rears less, beside the side grip they use), then trim on slip. The
        // stability control's brake comes on top, up to the tyre's grip.
        const frictionTorque = Math.max(0, effectiveMu(d.tire, load) * load * grip * radius * 0.98 - sink);
        const cornering = Math.tan(Math.min(1.45, Math.abs(slipAngle))) / Math.tan(d.tire.peakSlipAngle);
        const allowed = brakeTorqueLimit(frictionTorque, cornering, !front, REAR_BRAKE_SHARE);
        brakeTorque = Math.min(frictionTorque, Math.min(brakeTorque, allowed) + escBrake);
        brakeTorque = absModulate(brakeTorque, w.slipRatio, Math.abs(vLong));
      } else brakeTorque += escBrake;
      if (w.detached) brakeTorque = BARE_HUB.lock;
      // A flat tyre drags like a brake on the rim (spike strips stop a car within a few hundred metres).
      const rolling =
        (d.aero.rollingResistance * (w.flat ? 9 : 1) + BENT.drag * w.bend) * load * radius + sink;

      // Implicit wheel-spin substeps.
      const h = dt / SUBSTEPS;
      const denom = Math.max(Math.abs(vLong), SLIP_SPEED_FLOOR);
      let accFx = 0;
      let accFy = 0;
      let omega = w.omega;
      for (let sub = 0; sub < SUBSTEPS; sub++) {
        const kappa = (omega * radius - vLong) / denom;
        computeTireForces(d.tire, load, kappa, slipAngle, grip, tmpTire);
        const fx0 = tmpTire.fx;
        computeTireForces(d.tire, load, kappa + 1e-3, slipAngle, grip, tmpTire);
        const slope = Math.max(0, (tmpTire.fx - fx0) / 1e-3) * (radius / denom); // dFx/dω
        // Brakes and rolling resistance oppose the spin (or the road speed when the wheel is still).
        const spinSign = Math.abs(omega) > 1e-3 ? Math.sign(omega) : Math.sign(vLong);
        const resist = (brakeTorque + rolling) * spinSign;
        // Implicit step (stable for stiff tires and huge brake torques):
        // ω1 = (ω0 + h/I (T_drive − T_resist − r·Fx0 + r·slope·ω0)) / (1 + h r slope / I)
        const inertia = this.wheelInertia;
        const next =
          (omega + (h / inertia) * (driveTorque - resist - radius * fx0 + radius * slope * omega)) /
          (1 + (h * radius * slope) / inertia);
        // Resistive torque can stop the wheel but never spin it backwards.
        omega =
          spinSign !== 0 && Math.sign(next) !== spinSign && Math.abs(driveTorque) < Math.abs(resist)
            ? 0
            : next;
        const kappa1 = (omega * radius - vLong) / denom;
        computeTireForces(d.tire, load, kappa1, slipAngle, grip, tmpTire);
        accFx += tmpTire.fx;
        accFy += tmpTire.fy;
      }
      w.omega = omega;
      w.rotation += omega * dt;
      w.slipRatio = (omega * radius - vLong) / denom;
      w.slide = Math.hypot(omega * radius - vLong, vLat);
      // (Nothing that could squeal is left without a tyre.)
      w.slip = w.detached ? 0 : tmpTire.slip;
      let tireFx = accFx / SUBSTEPS;
      let tireFy = accFy / SUBSTEPS;

      // Low speed: blend toward a static-friction model so parked/stopped cars do not creep or jitter.
      const blend = Math.min(1, Math.abs(vLong) / 2.5);
      if (blend < 1) {
        const limitF = effectiveMu(d.tire, load) * load * grip;
        const staticLat = Math.max(-limitF, Math.min(limitF, ((-vLat * this.staticGain) / dt) * 0.5));
        tireFy = tireFy * blend + staticLat * (1 - blend);
        if (brakeTorque > 0 && Math.abs(driveTorque) < 1 && Math.abs(vLong) < 1.5) {
          const staticLong = Math.max(-limitF, Math.min(limitF, ((-vLong * this.staticGain) / dt) * 0.5));
          tireFx = tireFx * blend + staticLong * (1 - blend);
          w.omega = 0;
        }
      }
      w.fx = tireFx;
      w.fy = tireFy;

      // Apply: suspension along the contact normal at the contact point; tire forces a little
      // above the ground, at the roll centre.
      const ax = px + this.up.x * s.rollCentre;
      const ay = py + this.up.y * s.rollCentre;
      const az = pz + this.up.z * s.rollCentre;
      this.impulse.x = nx * load * dt;
      this.impulse.y = ny * load * dt;
      this.impulse.z = nz * load * dt;
      this.point.x = px;
      this.point.y = py;
      this.point.z = pz;
      // Drive/brake forces at the contact patch (full squat and dive → real traction transfer);
      // side forces at the roll centre.
      this.body.applyImpulseAtPoint(this.impulse, this.point, true);
      this.impulse.x = fx * tireFx * dt;
      this.impulse.y = fy * tireFx * dt;
      this.impulse.z = fz * tireFx * dt;
      this.body.applyImpulseAtPoint(this.impulse, this.point, true);
      this.yawOwn += this.yawMoment(px, py, pz);
      this.impulse.x = lx * tireFy * dt;
      this.impulse.y = ly * tireFy * dt;
      this.impulse.z = lz * tireFy * dt;
      this.point.x = ax;
      this.point.y = ay;
      this.point.z = az;
      this.body.applyImpulseAtPoint(this.impulse, this.point, true);
      this.yawOwn += this.yawMoment(ax, ay, az);
      if (w.on) {
        this.back.x = -(nx * load + fx * tireFx + lx * tireFy) * dt;
        this.back.y = -(ny * load + fy * tireFx + ly * tireFy) * dt;
        this.back.z = -(nz * load + fz * tireFx + lz * tireFy) * dt;
        this.pressOn(w.on, px, py, pz);
      }
    }

    // ---- aero --------------------------------------------------------------------------------------
    if (speed > 0.5) {
      const drag = dragForce(d.aero, speed) * dt;
      this.impulse.x = (-this.linvel.x / speed) * drag;
      this.impulse.y = (-this.linvel.y / speed) * drag;
      this.impulse.z = (-this.linvel.z / speed) * drag;
      this.body.applyImpulse(this.impulse, true);
      const down = downForce(d.aero, speed) * dt;
      if (down > 0 && grounded > 0) {
        this.impulse.x = -this.up.x * down;
        this.impulse.y = -this.up.y * down;
        this.impulse.z = -this.up.z * down;
        this.body.applyImpulse(this.impulse, true);
      }
    }

    // In the water nothing holds a two-wheeler up any more.
    if (bike && this.balanced && this.water.submerged < 0.2) this.balance(dt, forwardSpeed, grounded);

    // ---- telemetry ---------------------------------------------------------------------------------
    const tel = this.telemetry;
    tel.speed = speed;
    tel.forwardSpeed = forwardSpeed;
    tel.rpm = dt0.rpm;
    tel.gear = dt0.gear;
    tel.throttle = throttle;
    tel.brake = brake;
    tel.steer = this.steerAngle;
    tel.longitudinalG = (forwardSpeed - this.prevForward) / dt / GRAVITY;
    // Centripetal acceleration = yaw rate × forward speed (+ = toward the left).
    tel.lateralG = (this.angvel.y * forwardSpeed) / GRAVITY;
    tel.stability = esc.active;
    tel.traction = drive > 0 ? 1 - this.tcsFactor : 0;
    this.prevForward = forwardSpeed;
  }

  /** What the wheel stands on (the ray just hit it), and how much grip that has in this weather. */
  private look(w: WheelState): void {
    const { x, y, z, collider } = this.hit;
    w.at.x = x;
    w.at.y = y;
    w.at.z = z;
    if ((x - w.lookedX) ** 2 + (z - w.lookedZ) ** 2 > LOOK_AGAIN * LOOK_AGAIN) {
      w.lookedX = x;
      w.lookedZ = z;
      w.surface = this.road.under(x, y, z, collider);
    }
    w.roadGrip = gripOn(w.surface, this.road.wetness);
  }

  /** Angle by which a bent wheel is turned out of its place (rad, + = left): it draws the car to its own side. */
  private bentBy(w: WheelState): number {
    if (w.bend === 0 || w.hx === 0) return 0;
    return (w.left === w.front ? 1 : -1) * BENT.turn * w.bend;
  }

  /** How far bent wheels steer the whole car (rad, + = left). */
  private get pull(): number {
    let sum = 0;
    for (const w of this.wheels) sum += w.front ? this.bentBy(w) : -this.bentBy(w);
    return sum / 2;
  }

  /** Radius of what rolls (or slides) at a hub. */
  private radiusOf(w: WheelState): number {
    return this.def.wheelRadius * (w.detached ? BARE_HUB.size : w.flat ? 0.82 : 1);
  }

  private wheelDriveTorque(w: WheelState, frontAxle: number, rearAxle: number, index: number): number {
    if (!w.driven || w.detached) return 0;
    const d = this.def;
    const axleTorque = w.front ? frontAxle : rearAxle;
    if (d.kind === 'bike') return axleTorque;
    const leftWheel = this.wheels[index & ~1];
    const rightWheel = this.wheels[(index & ~1) + 1];
    splitAxleTorque(axleTorque, leftWheel.omega, rightWheel.omega, d.drive.limitedSlip, axle);
    return w.left ? axle.left : axle.right;
  }

  private ackermann(angle: number, leftWheel: boolean): number {
    if (Math.abs(angle) < 1e-4) return angle;
    const d = this.def;
    const radius = d.wheelbase / Math.tan(Math.abs(angle));
    // Turning left (angle > 0): the left wheel is on the inside.
    const inside = angle > 0 === leftWheel;
    const r = radius + (inside ? -d.track / 2 : d.track / 2);
    return Math.sign(angle) * Math.atan(d.wheelbase / Math.max(0.5, r));
  }

  /**
   * Two-wheeler balance. The physics body is held upright by a stiff roll controller (a leaning
   * rigid body slides its contact patches sideways and weaves at speed); the lean you see is
   * visual: `lean` follows atan(v·yawRate / g) and is applied by the renderer about the tire
   * contact line. Pitch is damped so hard braking cannot flip the bike.
   */
  private balance(dt: number, forwardSpeed: number, grounded: number): void {
    // Visual only (the body stays upright), so the measured turn rate can drive it safely.
    const yawRate = this.angvel.x * this.up.x + this.angvel.y * this.up.y + this.angvel.z * this.up.z;
    const turn = (forwardSpeed * yawRate) / GRAVITY;
    const visualTarget = grounded > 0 ? Math.max(-0.7, Math.min(0.7, Math.atan(turn))) : 0;
    this.lean += (visualTarget - this.lean) * Math.min(1, dt * 6);
    // Roll of the body (+ = top toward the left) and its rate.
    const roll = -Math.asin(Math.max(-1, Math.min(1, this.left.y)));
    const rollRate = -(this.angvel.x * this.fwd.x + this.angvel.y * this.fwd.y + this.angvel.z * this.fwd.z);
    const pitchRate = this.angvel.x * this.left.x + this.angvel.y * this.left.y + this.angvel.z * this.left.z;
    // Gains well above the gravity toppling stiffness (m·g·h ≈ 1.8 kN·m/rad), close to critical damping.
    const scale = (this.def.mass / 250) * (grounded > 0 ? 1 : 0.35);
    const rollAccel = -roll * 6000 - rollRate * 1500;
    const aboutForward = -rollAccel * scale;
    const aboutLeft = -pitchRate * 600 * scale;
    // Yaw limiter: the bike turns no faster than its steering and grip ask for, and its heading is
    // turned back toward its direction of travel once it slides. (Braking hard in a bend unloads
    // the rear tyre: nothing would stop the front tyre slewing the bike round.)
    let aboutUp = 0;
    if (grounded > 0 && forwardSpeed > 3) {
      const d = this.def;
      const maxRate = (((d.steering.turnReach * this.roadGrip) / d.wheelbase) * 1.1) / forwardSpeed;
      const wanted = Math.max(
        -maxRate,
        Math.min(maxRate, (forwardSpeed * Math.tan(this.steerAngle)) / d.wheelbase),
      );
      const excess = yawRate - wanted;
      const over = Math.sign(excess) * Math.max(0, Math.abs(excess) - 0.06);
      const lateral = this.linvel.x * this.left.x + this.linvel.y * this.left.y + this.linvel.z * this.left.z;
      const sideslip = Math.atan2(lateral, forwardSpeed);
      const slide = Math.sign(sideslip) * Math.max(0, Math.abs(sideslip) - 0.06);
      // ≈ 0.75 of the yaw excess per 60 Hz step for the reference bike: firm, never overshooting.
      aboutUp = (-over * 4000 + slide * 3000) * scale;
    }
    this.yawOwn += aboutUp * dt;
    this.tmp.x = (this.fwd.x * aboutForward + this.left.x * aboutLeft + this.up.x * aboutUp) * dt;
    this.tmp.y = (this.fwd.y * aboutForward + this.left.y * aboutLeft + this.up.y * aboutUp) * dt;
    this.tmp.z = (this.fwd.z * aboutForward + this.left.z * aboutLeft + this.up.z * aboutUp) * dt;
    this.body.applyTorqueImpulse(this.tmp, true);
  }

  /** Engine speed for audio/HUD. */
  get rpm(): number {
    return this.drivetrain.rpm;
  }

  /**
   * Far traffic: the body becomes kinematic and follows poses given by `driveKinematic` (no
   * suspension or tire work, no ground collider needed). `false` hands it back to the simulation.
   */
  kinematic = false;

  setKinematic(on: boolean): void {
    if (on === this.kinematic) return;
    this.kinematic = on;
    this.yawStep = -2;
    const types = this.physics.rapier.RigidBodyType;
    this.body.setBodyType(on ? types.KinematicPositionBased : types.Dynamic, true);
    if (on) {
      this.body.setLinvel(this.zero, false);
      this.body.setAngvel(this.zero, false);
    }
  }

  /**
   * Kinematic mode: moves the body to its next pose (yaw about +Y, then pitch, + = nose up) and
   * keeps the wheels, steering and telemetry looking driven at `speed` m/s.
   */
  driveKinematic(
    x: number,
    y: number,
    z: number,
    yaw: number,
    pitch: number,
    speed: number,
    steer: number,
    dt: number,
  ): void {
    const q = yawPitch(yaw, pitch, this.rotationScratch);
    this.posScratch.x = x;
    this.posScratch.y = y;
    this.posScratch.z = z;
    this.body.setNextKinematicTranslation(this.posScratch);
    this.body.setNextKinematicRotation(q);
    this.steerAngle = steer;
    const d = this.def;
    const sin = Math.sin(yaw);
    const cos = Math.cos(yaw);
    for (let i = 0; i < this.wheels.length; i++) {
      const w = this.wheels[i];
      if (w.detached) continue;
      w.grounded = true;
      w.compression = this.restCompression[i];
      w.suspensionLength = d.suspension.restLength - w.compression - sunkOf(w);
      w.steer = (w.front ? steer : 0) + this.bentBy(w);
      w.omega = speed / d.wheelRadius;
      w.rotation += w.omega * dt;
      w.slip = w.slide = 0;
      w.at.x = x + w.hx * cos + w.hz * sin;
      w.at.y = y + w.hz * pitch;
      w.at.z = z - w.hx * sin + w.hz * cos;
    }
    const tel = this.telemetry;
    tel.longitudinalG = (speed - this.prevForward) / Math.max(dt, 1e-3) / GRAVITY;
    tel.speed = Math.abs(speed);
    tel.forwardSpeed = speed;
    tel.groundedWheels = this.wheels.length;
    tel.steer = steer;
    tel.lateralG = 0;
    this.prevForward = speed;
    this.drivetrain.matchGear(speed / d.wheelRadius);
    tel.gear = this.drivetrain.gear;
    tel.rpm = this.drivetrain.rpm;
  }

  /** Leaves kinematic mode moving forward at `speed` from the given pose. */
  resume(x: number, y: number, z: number, yaw: number, pitch: number, speed: number): void {
    this.setKinematic(false);
    this.posScratch.x = x;
    this.posScratch.y = y;
    this.posScratch.z = z;
    this.body.setTranslation(this.posScratch, true);
    this.body.setRotation(yawPitch(yaw, pitch, this.rotationScratch), true);
    const fx = Math.sin(yaw) * Math.cos(pitch);
    const fz = Math.cos(yaw) * Math.cos(pitch);
    this.posScratch.x = fx * speed;
    this.posScratch.y = Math.sin(pitch) * speed;
    this.posScratch.z = fz * speed;
    this.body.setLinvel(this.posScratch, true);
    this.body.setAngvel(this.zero, true);
    for (let i = 0; i < this.wheels.length; i++) {
      const w = this.wheels[i];
      w.omega = speed / this.def.wheelRadius;
      w.compression = this.restCompression[i];
    }
    this.drivetrain.matchGear(speed / this.def.wheelRadius);
    this.prevForward = speed;
  }

  settle(): void {
    this.yawStep = -2;
    this.assistHold = 0;
    this.body.setLinvel(this.zero, true);
    this.body.setAngvel(this.zero, true);
    for (let i = 0; i < this.wheels.length; i++) {
      this.wheels[i].omega = 0;
      this.wheels[i].compression = this.restCompression[i];
    }
    this.drivetrain.shiftTo(1);
    this.reverseHold = 0;
    this.steerAngle = 0;
    this.lean = 0;
    this.prevForward = 0;
    this.telemetry.speed = 0;
    this.telemetry.forwardSpeed = 0;
  }

  private readonly zero = { x: 0, y: 0, z: 0 };
  private readonly posScratch = { x: 0, y: 0, z: 0 };
  private readonly rotationScratch = { x: 0, y: 0, z: 0, w: 1 };
  /** Static-load suspension compression per wheel (the hardpoints were placed for it). */
  private get restCompression(): number[] {
    if (!this.sag)
      this.sag = this.wheels.map((w) => this.def.wheelRadius + this.def.suspension.restLength - w.hy);
    return this.sag;
  }
  private sag: number[] | null = null;

  /** Teleports the vehicle (spawns, resets) and clears its motion. */
  teleport(x: number, y: number, z: number, yaw: number): void {
    const half = yaw / 2;
    this.yawStep = -2;
    this.assistHold = 0;
    this.body.setTranslation({ x, y, z }, true);
    this.body.setRotation({ x: 0, y: Math.sin(half), z: 0, w: Math.cos(half) }, true);
    this.body.setLinvel({ x: 0, y: 0, z: 0 }, true);
    this.body.setAngvel({ x: 0, y: 0, z: 0 }, true);
    for (const w of this.wheels) {
      w.omega = 0;
      w.compression = 0;
    }
    this.drivetrain.shiftTo(1);
    this.steerAngle = 0;
    this.hull?.reset();
  }

  /** Revolutions per minute of a wheel (telemetry). */
  wheelRpm(index: number): number {
    return ((this.wheels[index]?.omega ?? 0) * RAD_S_TO_RPM) | 0;
  }
}

/**
 * Corners of a car's lower body around its middle: straight sides, the underside cut away by
 * `UNDERCUT` at the nose, the tail and the sills.
 */
function bodyHull(halfWidth: number, height: number, length: number): Float32Array {
  const h = height / 2;
  const l = length / 2;
  const lift = Math.min(UNDERCUT.lift, height * 0.4);
  const inW = halfWidth - Math.min(UNDERCUT.sill, halfWidth * 0.5);
  const inL = l - Math.min(UNDERCUT.overhang, l * 0.5);
  const points: number[] = [];
  for (const x of [-1, 1])
    for (const z of [-1, 1]) {
      points.push(x * inW, -h, z * inL);
      points.push(x * halfWidth, -h + lift, z * l);
      points.push(x * halfWidth, h, z * l);
    }
  return new Float32Array(points);
}

/** How much higher a bent wheel sits in its arch (m). */
const sunkOf = (w: WheelState): number => BENT.sunk * w.bend;

/** The unevenness of soft ground, −1..1: hollows and tufts one to three metres apart, always the same. */
export function bumpAt(x: number, z: number): number {
  return (
    0.5 * Math.sin(x * 2.3 + z * 1.1) + 0.3 * Math.sin(z * 3.7 - x * 1.9) + 0.2 * Math.sin(x * 5.3 + z * 4.1)
  );
}

/** Quaternion for a heading (yaw about +Y, 0 = +Z) and a pitch (+ = nose up). */
export function yawPitch(
  yaw: number,
  pitch: number,
  out: { x: number; y: number; z: number; w: number },
): { x: number; y: number; z: number; w: number } {
  // q = q_yaw · q_pitch, with nose-up pitch = rotation about +X by −pitch.
  const hy = yaw / 2;
  const hp = -pitch / 2;
  const cy = Math.cos(hy);
  const sy = Math.sin(hy);
  const cp = Math.cos(hp);
  const sp = Math.sin(hp);
  out.x = cy * sp;
  out.y = sy * cp;
  out.z = -sy * sp;
  out.w = cy * cp;
  return out;
}

/** Body and cabin boxes of the hull (its colliders and its buoyancy). */
export function hullShapeOf(d: VehicleDef): HullShape {
  const bike = d.style === 'bike';
  const bodyHeight = Math.max(0.2, (d.height - d.clearance) * (bike ? 0.75 : 0.5));
  const cabinHeight = d.height - d.clearance - bodyHeight;
  const cabin = cabinHeight > 0.15 && !bike;
  return {
    bodyHeight,
    centreZ: d.length / 2 - (d.rearOverhang + d.wheelbase / 2),
    // Bikes: a slim hull so it never scrapes the road when leaned over.
    halfWidth: bike ? Math.min(d.width / 2, 0.16) : d.width / 2,
    cabinLength: cabin ? cabinLengthFor(d) : 0,
    cabinCentre: cabin ? cabinCentreFor(d) : 0,
    cabinHeight: cabin ? cabinHeight : 0,
  };
}

/** Cabin length/centre used by the hull collider and the body mesh. */
export function cabinLengthFor(d: VehicleDef): number {
  switch (d.style) {
    case 'van':
    case 'bus':
    case 'truck':
      return d.length * 0.92;
    case 'pickup':
      return d.length * 0.32;
    case 'hatch':
      return d.length * 0.52;
    case 'coupe':
    case 'muscle':
      return d.length * 0.38;
    case 'sedan':
    case 'bike':
    case 'boat':
      return d.length * 0.44;
  }
}

export function cabinCentreFor(d: VehicleDef): number {
  const centre = d.length / 2 - (d.rearOverhang + d.wheelbase / 2);
  switch (d.style) {
    case 'van':
    case 'bus':
    case 'truck':
      return centre;
    case 'pickup':
      return centre + d.length * 0.12;
    case 'hatch':
      return centre - d.length * 0.08;
    case 'sedan':
    case 'coupe':
    case 'muscle':
    case 'bike':
    case 'boat':
      return centre - d.length * 0.05;
  }
}
