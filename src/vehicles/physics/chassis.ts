/** Suspension, anti-roll, brakes/assists, steering and aerodynamics — small pure functions. */

export interface SuspensionSpec {
  /** Spring travel above the rest position plus droop below, metres. */
  restLength: number;
  /** Compression at which the floor is almost on the road, per axle. */
  travelFront: number;
  travelRear: number;
  /** Spring rate front/rear, N/m. */
  stiffnessFront: number;
  stiffnessRear: number;
  /** Damping N·s/m for compression (bump) and extension (rebound). */
  bump: number;
  rebound: number;
  /** Anti-roll bar rate per axle, N per metre of left/right compression difference. */
  antiRollFront: number;
  antiRollRear: number;
  /** Rubber stop: over the last so many metres of the travel it adds up to so much (N), soft at first, then hard. */
  stopLength: number;
  stopForce: number;
  /**
   * Height above the road at which the side forces of the tyres push the body (m). The farther below the centre
   * of mass, the more the body leans.
   */
  rollCentre: number;
}

/**
 * Suspension normal force for a wheel: spring on compression plus direction-dependent damping, and the rubber stop
 * at the end of the travel (P3-02: its own strength; it used to go by the spring). Never pulls the wheel down (≥ 0).
 */
export function suspensionForce(
  compression: number,
  compressionSpeed: number,
  stiffness: number,
  bump: number,
  rebound: number,
  travel: number,
  stopLength: number,
  stopForce: number,
): number {
  const damping = compressionSpeed > 0 ? bump : rebound;
  let force = stiffness * compression + damping * compressionSpeed;
  const pressed = compression - (travel - stopLength);
  if (pressed > 0) force += stopForce * (pressed / stopLength) ** 2;
  return Math.max(0, force);
}

/** Anti-roll bar: extra force on the more compressed side (+) and relief on the other (−). */
export function antiRollForce(compressionLeft: number, compressionRight: number, rate: number): number {
  return (compressionLeft - compressionRight) * rate;
}

export interface BrakeSpec {
  /** Total brake torque at full pedal, N·m (all wheels). */
  maxTorque: number;
  /** Fraction to the front axle. */
  frontBias: number;
  /** Rear handbrake torque per wheel, N·m. */
  handbrakeTorque: number;
}

export interface AssistSpec {
  abs: boolean;
  tcs: boolean;
  /**
   * 0..1 steering assist: counter-steers into a slide, and at speed eases the lock while the car
   * rotates faster than the steady turn (the overshoot after a quick turn-in). 0 = off.
   */
  yawAssist: number;
  /**
   * 0..1 stability control: brakes single wheels and trims the throttle when the car yaws more
   * than the driver steers for (a slide starting), so lifting, braking or a quick lane change at
   * speed does not spin it. 0 = off (bikes, which are held upright by the simulation).
   */
  stability: number;
}

/** ABS: eases the brake off a wheel whose slip ratio is beyond the locking threshold. */
export function absModulate(brakeTorque: number, slipRatio: number, speed: number): number {
  if (speed < 2.5 || brakeTorque <= 0) return brakeTorque;
  const lock = -slipRatio;
  if (lock <= 0.12) return brakeTorque;
  return brakeTorque * Math.max(0.15, 1 - (lock - 0.12) * 6);
}

/** Share of a rear tyre's braking grip the brake-force distribution allows (fronts lock first). */
export const REAR_BRAKE_SHARE = 0.72;
/** A cornering rear wheel keeps at least this much of its straight-line braking grip. */
const CORNER_BRAKE_FLOOR = 0.3;

/**
 * ABS with brake-force distribution: the most brake torque one wheel may receive. `friction` is the
 * torque its tyre can turn into braking force going straight; `cornering` (0..1+) how much of its
 * grip the tyre is using sideways (slip angle over the peak slip angle). Front wheels may use all
 * of it (a car braked hard in a bend runs a little wide — the safe way out). Rear wheels get
 * `rearShare` of what the friction circle leaves beside their cornering (never less than
 * CORNER_BRAKE_FLOOR): the rear tyres keep their side grip under braking, so the car does not spin.
 */
export function brakeTorqueLimit(
  friction: number,
  cornering: number,
  rear: boolean,
  rearShare: number,
): number {
  if (!rear) return friction;
  const side = Math.min(1, Math.abs(cornering));
  return friction * rearShare * Math.max(CORNER_BRAKE_FLOOR, Math.sqrt(1 - side * side));
}

/** Output of `stabilityControl` (reused; no allocation per step). */
export interface StabilityOutput {
  /** Extra brake torque per wheel, N·m (front-left, front-right, rear-left, rear-right). */
  brake: [number, number, number, number];
  /** Multiplier 0..1 on the driver's brake per wheel (released to make a turning moment). */
  release: [number, number, number, number];
  /** Throttle multiplier 0..1. */
  throttle: number;
  /** How hard the system is working, 0..1 (dashboard lamp, telemetry). */
  active: number;
}

export function createStabilityOutput(): StabilityOutput {
  return { brake: [0, 0, 0, 0], release: [1, 1, 1, 1], throttle: 1, active: 0 };
}

/** Yaw-rate error (rad/s) the stability control lets pass before it acts, and the error for full effect. */
const ESC_DEADBAND = 0.06;
const ESC_FULL = 0.35;
/** Understeer (turning slower than asked for): deadband and error for full effect (rad/s), strength. */
const ESC_UNDER_DEADBAND = 0.05;
const ESC_UNDER_FULL = 0.25;
const ESC_UNDER_GAIN = 0.5;

/**
 * Electronic stability control for a four-wheeled car. Compares the measured yaw rate with the
 * one the driver asks for (bicycle model: v·tan δ / wheelbase, capped at what the tyres can hold,
 * `gripAccel` / v) and the sideslip; when the car rotates more than asked for (oversteer) it
 * brakes the outer front wheel, which turns the nose back and slows the car, eases the driver's
 * brake on the other wheels (under full braking that difference is the turning moment, and free
 * rear tyres regain side grip) and trims the throttle. When it turns clearly less than asked for
 * with the rear in line (understeer) it brakes the inside rear wheel gently, so a turn at speed
 * neither overshoots nor washes out. `wheelBrake` is one wheel's full brake torque. Writes `out`.
 */
export function stabilityControl(
  strength: number,
  forwardSpeed: number,
  yawRate: number,
  requestedAngle: number,
  sideslip: number,
  wheelbase: number,
  gripAccel: number,
  wheelBrake: number,
  out: StabilityOutput,
): StabilityOutput {
  for (let i = 0; i < 4; i++) {
    out.brake[i] = 0;
    out.release[i] = 1;
  }
  out.throttle = 1;
  out.active = 0;
  if (strength <= 0 || forwardSpeed < 5) return out;
  const maxRate = (gripAccel / forwardSpeed) * 1.05;
  const wanted = Math.max(-maxRate, Math.min(maxRate, (forwardSpeed * Math.tan(requestedAngle)) / wheelbase));
  // Rotating faster than asked for, in the direction of the rotation (+ = yaw to the left).
  let excess = 0;
  if (yawRate > 0 && yawRate > wanted) excess = yawRate - Math.max(0, wanted);
  else if (yawRate < 0 && yawRate < wanted) excess = yawRate - Math.min(0, wanted);
  // A sideslip beyond normal cornering is a slide even before the yaw rate shows it.
  const slide = Math.max(0, Math.abs(sideslip) - 0.07) * 4;
  const magnitude = Math.max(0, Math.abs(excess) - ESC_DEADBAND) / (ESC_FULL - ESC_DEADBAND) + slide;
  if (magnitude <= 0) {
    // Understeer with the rear in line (the turn washing out after the turn-in, or pushing on at
    // the limit): brake the inside rear wheel a little, which turns the car into the bend.
    const deficit =
      wanted > 0 ? wanted - Math.max(0, yawRate) : wanted < 0 ? Math.min(0, yawRate) - wanted : 0;
    if (Math.abs(sideslip) > 0.06 || deficit <= ESC_UNDER_DEADBAND) return out;
    const u =
      Math.min(1, (deficit - ESC_UNDER_DEADBAND) / (ESC_UNDER_FULL - ESC_UNDER_DEADBAND)) *
      ESC_UNDER_GAIN *
      strength;
    out.brake[wanted > 0 ? 2 : 3] = wheelBrake * u;
    out.active = u;
    return out;
  }
  const k = Math.min(1, magnitude) * strength;
  // Yawing left too much: brake the right front (index 1); yawing right: the left front (index 0).
  // With no clear yaw error, the slide direction decides (rear stepping out to the right yaws left).
  const direction = excess !== 0 ? Math.sign(excess) : -Math.sign(sideslip);
  const outer = direction > 0 ? 1 : 0;
  out.brake[outer] = wheelBrake * k;
  out.release[1 - outer] = 1 - 0.7 * k;
  out.release[2] = 1 - 0.85 * k;
  out.release[3] = 1 - 0.85 * k;
  out.throttle = 1 - 0.8 * k;
  out.active = k;
  return out;
}

/** Traction control: throttle multiplier from the worst driven-wheel slip ratio. */
export function tcsThrottle(throttle: number, maxDrivenSlip: number, speed: number): number {
  // Hold driven slip near the tire's peak (≈ 0.1) so some side grip is always left over.
  const limit = speed < 4 ? 0.22 : 0.12;
  if (maxDrivenSlip <= limit) return throttle;
  return throttle * Math.max(0.12, 1 - (maxDrivenSlip - limit) * 9);
}

export interface SteeringSpec {
  /** Maximum road-wheel angle (full lock at walking pace), radians. */
  maxAngle: number;
  /**
   * Front-tyre slip angle (rad) full lock asks for on top of the turn geometry at speed — about the
   * tyre's peak, so more lock never just scrubs the front tyres (that is understeer, not turning).
   */
  slipAngle: number;
  /**
   * Wheelbase × the lateral acceleration the tyres can hold on a dry road (m²/s²): the geometric angle
   * of the tightest turn the tyres allow at speed v is atan(turnReach / v²).
   */
  turnReach: number;
  /** How fast the wheels turn, rad/s. */
  rate: number;
}

/**
 * Available steering lock at `speed` (speed-sensitive steering): the angle of the tightest turn
 * the tyres can hold plus the front tyres' peak slip angle, never more than the full lock. Full
 * input therefore turns the car as hard as its grip allows at every speed and on every road (`grip`: 1 on
 * dry asphalt).
 */
export function steeringLimit(spec: SteeringSpec, speed: number, grip = 1): number {
  const v2 = speed * speed;
  const geometric = v2 > 1e-6 ? Math.atan((spec.turnReach * grip) / v2) : Math.PI / 2;
  return Math.min(spec.maxAngle, spec.slipAngle + geometric);
}

/** Moves the current wheel angle toward the requested one at the steering rate. */
export function steerToward(current: number, target: number, spec: SteeringSpec, dt: number): number {
  const max = spec.rate * dt;
  return current + Math.max(-max, Math.min(max, target - current));
}

export interface AeroSpec {
  /** Drag coefficient × frontal area, m². */
  dragArea: number;
  /** Downforce coefficient × area, m² (0 for most road cars). */
  liftArea: number;
  /** Rolling resistance coefficient. */
  rollingResistance: number;
}

export const AIR_DENSITY = 1.225;

export function dragForce(spec: AeroSpec, speed: number): number {
  return 0.5 * AIR_DENSITY * spec.dragArea * speed * speed;
}

export function downForce(spec: AeroSpec, speed: number): number {
  return 0.5 * AIR_DENSITY * spec.liftArea * speed * speed;
}
