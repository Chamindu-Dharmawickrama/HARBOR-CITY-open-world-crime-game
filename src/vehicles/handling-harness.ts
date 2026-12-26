import { PhysicsWorld } from '../physics/physics-world';
import type { Rapier } from '../physics/rapier';
import { steeringLimit } from './physics/chassis';
import { RaycastVehicle } from './sim/raycast-vehicle';
import { PLAIN_ROAD, type Road } from './sim/road';
import type { VehicleDef } from './vehicle-def';

/**
 * Objective handling measurements on a flat test pad (used by the handling integration tests
 * and for tuning). Every measurement builds its own physics world.
 */
const DT = 1 / 60;
const KMH = 3.6;
const DEG = 180 / Math.PI;

export interface Pad {
  physics: PhysicsWorld;
  vehicle: RaycastVehicle;
  step(seconds?: number): void;
  /** Heading of the vehicle (rad, 0 = +Z, + = turned left). */
  heading(): number;
  upY(): number;
}

export function createPad(
  rapier: Rapier,
  def: VehicleDef,
  extra?: (physics: PhysicsWorld) => void,
  road: Road = PLAIN_ROAD,
): Pad {
  const physics = new PhysicsWorld(rapier);
  physics.createFixedBox({ halfExtents: [3000, 1, 3000], position: [0, -1, 0], friction: 1 });
  extra?.(physics);
  physics.world.step();
  const vehicle = new RaycastVehicle(physics, def, 0, 0.05, -2500, 0, null, road);
  vehicle.engineOn = true;
  const step = (seconds = DT): void => {
    const n = Math.max(1, Math.round(seconds / DT));
    for (let i = 0; i < n; i++) {
      vehicle.step(DT);
      physics.step();
    }
  };
  const heading = (): number => {
    const q = vehicle.body.rotation();
    // Forward (+Z) rotated: x = 2(xz + wy), z = 1 − 2(x² + y²)
    const fx = 2 * (q.x * q.z + q.w * q.y);
    const fz = 1 - 2 * (q.x * q.x + q.y * q.y);
    return Math.atan2(fx, fz);
  };
  const upY = (): number => {
    const q = vehicle.body.rotation();
    return 1 - 2 * (q.x * q.x + q.z * q.z);
  };
  step(1); // settle on the suspension
  return { physics, vehicle, step, heading, upY };
}

function forward(p: Pad): number {
  return p.vehicle.telemetry.forwardSpeed;
}

/** Seconds from standstill to 100 km/h at full throttle (Infinity if never reached in 40 s). */
export function zeroTo100(rapier: Rapier, def: VehicleDef): number {
  const p = createPad(rapier, def);
  const c = p.vehicle.controls;
  c.throttle = 1;
  for (let t = 0; t < 40; t += DT) {
    p.step();
    if (forward(p) >= 100 / KMH) return t + DT;
  }
  return Infinity;
}

/** Maximum speed (km/h) reached with full throttle on a long straight. */
export function topSpeed(rapier: Rapier, def: VehicleDef, seconds = 90): number {
  const p = createPad(rapier, def);
  p.vehicle.controls.throttle = 1;
  let best = 0;
  let lastGain = 0;
  for (let t = 0; t < seconds; t += DT) {
    p.step();
    const v = forward(p);
    if (v > best + 0.01) {
      best = v;
      lastGain = t;
    }
    if (t - lastGain > 6) break; // plateau
  }
  return best * KMH;
}

/** Rolling at `kmh` from one step to the next: for grounds on which some never get that fast. */
export function launch(p: Pad, kmh: number): void {
  const v = p.vehicle;
  v.body.setLinvel({ x: 0, y: 0, z: kmh / KMH }, true);
  for (const w of v.wheels) w.omega = kmh / KMH / v.def.wheelRadius;
  v.drivetrain.matchGear(kmh / KMH / v.def.wheelRadius);
  p.step(0.25);
}

/** Stopping distance (m) from 100 km/h with full brakes. */
export function brake100To0(rapier: Rapier, def: VehicleDef, road?: Road): number {
  const p = createPad(rapier, def, undefined, road);
  const c = p.vehicle.controls;
  if (road) launch(p, 100);
  else {
    c.throttle = 1;
    for (let t = 0; t < 40 && forward(p) < 100 / KMH; t += DT) p.step();
  }
  c.throttle = 0;
  c.brake = 1;
  const start = p.vehicle.body.translation();
  const sx = start.x;
  const sz = start.z;
  for (let t = 0; t < 20; t += DT) {
    p.step();
    if (forward(p) < 0.3) break;
  }
  const end = p.vehicle.body.translation();
  return Math.hypot(end.x - sx, end.z - sz);
}

/**
 * Skidpad: follows a 40 m circle while slowly raising the target speed; returns the highest
 * lateral acceleration (g) held for at least a second within 2 m of the line.
 */
export function skidpad(rapier: Rapier, def: VehicleDef, radius = 40): number {
  const p = createPad(rapier, def);
  const v = p.vehicle;
  const c = v.controls;
  // Centre of the circle to the vehicle's left.
  const start = v.body.translation();
  const cx = start.x + radius;
  const cz = start.z;
  let target = 6;
  let held = 0;
  let best = 0;
  let window = 0;
  let windowMin = Infinity;
  for (let t = 0; t < 150; t += DT) {
    const pos = v.body.translation();
    const dx = pos.x - cx;
    const dz = pos.z - cz;
    const dist = Math.hypot(dx, dz);
    const err = dist - radius; // + = outside the circle
    // Tangent direction for counter-clockwise travel (turning left).
    const tx = dz / dist;
    const tz = -dx / dist;
    const heading = p.heading();
    const fx = Math.sin(heading);
    const fz = Math.cos(heading);
    const headingErr = Math.atan2(fz * tx - fx * tz, fx * tx + fz * tz); // + = pointing right of the tangent
    const speed = forward(p);
    // Steering input maps to an angle that narrows with speed: aim in angles, then convert.
    const lock = Math.max(0.05, steeringLimit(def.steering, speed));
    const angle = Math.atan(def.wheelbase / radius) + (err * 0.25 + headingErr * 1.2) * def.steering.maxAngle;
    c.steer = Math.max(-1, Math.min(1, -angle / lock));
    c.throttle = Math.max(0, Math.min(1, (target - speed) * 0.6 + 0.15));
    c.brake = speed > target + 2 ? 0.3 : 0;
    p.step();
    if (Math.abs(err) < 2 && speed > 3) {
      const g = (speed * speed) / radius / 9.81;
      window += DT;
      windowMin = Math.min(windowMin, g);
      if (window >= 1) {
        best = Math.max(best, windowMin);
        window = 0;
        windowMin = Infinity;
      }
      held += DT;
      if (held > 1.2) target += 0.004;
    } else {
      held = 0;
      window = 0;
      windowMin = Infinity;
      target = Math.max(4, target - 0.03);
    }
    if (p.upY() < 0.3) break;
  }
  return best;
}

/** J-turn at 70 km/h: full lock + handbrake. Returns the lowest body up.y (rollover if < 0.3). */
export function jTurn(rapier: Rapier, def: VehicleDef, road?: Road): { minUp: number; recovered: boolean } {
  const p = createPad(rapier, def, undefined, road);
  const c = p.vehicle.controls;
  c.throttle = 1;
  if (road) launch(p, 70);
  else for (let t = 0; t < 30 && forward(p) < 70 / KMH; t += DT) p.step();
  c.throttle = 0;
  c.steer = -1;
  c.handbrake = true;
  let minUp = 1;
  for (let t = 0; t < 0.7; t += DT) {
    p.step();
    minUp = Math.min(minUp, p.upY());
  }
  c.handbrake = false;
  c.steer = 0;
  c.brake = 1;
  let stopped = false;
  for (let t = 0; t < (road ? 10 : 5) && !stopped; t += DT) {
    p.step();
    minUp = Math.min(minUp, p.upY());
    if (p.vehicle.speed < 1) stopped = true;
  }
  const recovered = stopped && p.upY() > 0.9;
  return { minUp, recovered };
}

/**
 * Drift recovery: handbrake turn at 60 km/h to start a slide, then throttle off and straight
 * steering. Returns seconds until the yaw rate settles (< 0.15 rad/s) and whether it stayed upright.
 */
export function driftRecovery(rapier: Rapier, def: VehicleDef): { settle: number; upright: boolean } {
  const p = createPad(rapier, def);
  const c = p.vehicle.controls;
  c.throttle = 1;
  for (let t = 0; t < 30 && forward(p) < 60 / KMH; t += DT) p.step();
  c.steer = -0.8;
  c.handbrake = true;
  p.step(0.5);
  c.handbrake = false;
  c.steer = 0;
  c.throttle = 0;
  let upright = true;
  for (let t = 0; t < 6; t += DT) {
    p.step();
    if (p.upY() < 0.5) upright = false;
    const yawRate = Math.abs(p.vehicle.body.angvel().y);
    if (yawRate < 0.15 && t > 0.3) return { settle: t, upright };
  }
  return { settle: Infinity, upright };
}

/** At 90 % of top speed, a gentle steering sine: the heading must follow without spinning. */
export function highSpeedStability(
  rapier: Rapier,
  def: VehicleDef,
  topKmh: number,
): { maxYawRate: number; upright: boolean } {
  const p = createPad(rapier, def);
  const c = p.vehicle.controls;
  c.throttle = 1;
  const target = (topKmh * 0.9) / KMH;
  for (let t = 0; t < 90 && forward(p) < target; t += DT) p.step();
  let maxYaw = 0;
  let upright = true;
  for (let t = 0; t < 6; t += DT) {
    c.steer = Math.sin(t * 2) * 0.15;
    p.step();
    maxYaw = Math.max(maxYaw, Math.abs(p.vehicle.body.angvel().y));
    if (p.upY() < 0.8) upright = false;
  }
  return { maxYawRate: maxYaw, upright };
}

/** Sideslip at the centre of mass (rad); 0 below 6 m/s, where any creep reads as a large angle. */
function sideslip(p: Pad): number {
  const v = p.vehicle.body.linvel();
  if (Math.hypot(v.x, v.z) < 6) return 0;
  const h = p.heading();
  const fx = Math.sin(h);
  const fz = Math.cos(h);
  return Math.atan2(v.x * fz - v.z * fx, Math.abs(v.x * fx + v.z * fz));
}

/** Accelerates to `kmh` (on a given road: starts at that speed), then lifts off. */
function reach(p: Pad, kmh: number, road?: Road): void {
  const c = p.vehicle.controls;
  if (road) return launch(p, kmh);
  c.throttle = 1;
  for (let t = 0; t < 60 && forward(p) < kmh / KMH; t += DT) p.step();
  c.throttle = 0;
}

/** Throttle that holds roughly `kmh`. */
function holdSpeed(p: Pad, kmh: number): void {
  p.vehicle.controls.throttle = Math.max(0, Math.min(1, (kmh / KMH - forward(p)) * 0.5 + 0.3));
}

/**
 * Step steer at `kmh`: the input ramps to `input` of full lock over `ramp` seconds (a driver's
 * quick turn-in, as in the ISO step-steer test) and is held for 2 s. `lateralG` is the mean over
 * the last 0.8 s; `yawOvershoot` the peak yaw rate ÷ that steady rate.
 */
export function stepSteer(
  rapier: Rapier,
  def: VehicleDef,
  kmh: number,
  input = 1,
  ramp = 0.2,
  road?: Road,
): { lateralG: number; yawOvershoot: number; maxSideslip: number } {
  const p = createPad(rapier, def, undefined, road);
  reach(p, kmh, road);
  let peak = 0;
  let yawSum = 0;
  let latSum = 0;
  let n = 0;
  let maxSideslip = 0;
  for (let t = 0; t < 2; t += DT) {
    p.vehicle.controls.steer = input * Math.min(1, t / ramp);
    holdSpeed(p, kmh);
    p.step();
    const yaw = Math.abs(p.vehicle.body.angvel().y);
    peak = Math.max(peak, yaw);
    maxSideslip = Math.max(maxSideslip, Math.abs(sideslip(p)));
    if (t > 1.2) {
      yawSum += yaw;
      latSum += Math.abs(p.vehicle.telemetry.lateralG);
      n++;
    }
  }
  return { lateralG: latSum / n, yawOvershoot: peak / (yawSum / n), maxSideslip };
}

/**
 * Lane change at `kmh` with digital steering (full right 0.45 s, full left 0.45 s, straight):
 * the car must change lane and carry on straight, not spin. Heading change in rad and offset (m) at the
 * end; `farthest`: the greatest offset on the way.
 */
export function laneChange(
  rapier: Rapier,
  def: VehicleDef,
  kmh: number,
  road?: Road,
): { maxSideslip: number; heading: number; offset: number; farthest: number } {
  const p = createPad(rapier, def, undefined, road);
  reach(p, kmh, road);
  const h0 = p.heading();
  const x0 = p.vehicle.body.translation().x;
  let maxSideslip = 0;
  let farthest = 0;
  for (let t = 0; t < 3.4; t += DT) {
    p.vehicle.controls.steer = t < 0.45 ? 1 : t < 0.9 ? -1 : 0;
    holdSpeed(p, kmh);
    p.step();
    maxSideslip = Math.max(maxSideslip, Math.abs(sideslip(p)));
    farthest = Math.max(farthest, Math.abs(p.vehicle.body.translation().x - x0));
  }
  const dh = p.heading() - h0;
  return {
    maxSideslip,
    heading: Math.atan2(Math.sin(dh), Math.cos(dh)),
    offset: Math.abs(p.vehicle.body.translation().x - x0),
    farthest,
  };
}

/**
 * Braking in a bend: half steering for 1.5 s at `kmh`, then the brake floored with the steering
 * held. The car must stop without spinning; `decelG` is the mean deceleration to a stop.
 */
export function brakeInTurn(
  rapier: Rapier,
  def: VehicleDef,
  kmh: number,
  road?: Road,
): { maxSideslip: number; decelG: number } {
  const p = createPad(rapier, def, undefined, road);
  reach(p, kmh, road);
  const c = p.vehicle.controls;
  for (let t = 0; t < 1.5; t += DT) {
    c.steer = 0.5;
    holdSpeed(p, kmh);
    p.step();
  }
  c.throttle = 0;
  c.brake = 1;
  const v0 = forward(p);
  let maxSideslip = 0;
  let t = 0;
  for (; t < 8 && p.vehicle.speed > 1; t += DT) {
    p.step();
    maxSideslip = Math.max(maxSideslip, Math.abs(sideslip(p)));
  }
  return { maxSideslip, decelG: v0 / t / 9.81 };
}

/** Lean of the body in degrees (+: to the right), of a motorbike with the lean its rider sees. */
function rollOf(p: Pad): number {
  const { x, y, z, w } = p.vehicle.body.rotation();
  return (Math.asin(2 * (x * y + w * z)) - p.vehicle.lean) * DEG;
}

/** How far the nose is down, in degrees. */
function diveOf(p: Pad): number {
  const { x, y, z, w } = p.vehicle.body.rotation();
  return Math.asin(2 * (w * x - y * z)) * DEG;
}

/**
 * How the body moves on its springs: lean in a steady bend at 50 km/h and half the grip, and the dip of the nose
 * under full braking from 80 km/h, both in degrees per g; `sway`: the greatest lean on the way into the bend ÷
 * the steady one; `calm`: seconds after the bend until it leans less than a tenth of that.
 */
export function bodyMotion(
  rapier: Rapier,
  def: VehicleDef,
): { rollPerG: number; divePerG: number; sway: number; calm: number } {
  const p = createPad(rapier, def);
  const c = p.vehicle.controls;
  launch(p, 50);
  let peak = 0;
  let roll = 0;
  let g = 0;
  let n = 0;
  for (let t = 0; t < 4; t += DT) {
    c.steer = -0.45 * Math.min(1, t / 0.3);
    holdSpeed(p, 50);
    p.step();
    peak = Math.max(peak, Math.abs(rollOf(p)));
    if (t < 2.5) continue;
    roll += Math.abs(rollOf(p));
    g += Math.abs(p.vehicle.telemetry.lateralG);
    n++;
  }
  let calm = 0;
  for (let t = 0; t < 4; t += DT) {
    c.steer = -0.45 * Math.max(0, 1 - t / 0.3);
    p.step();
    if (Math.abs(rollOf(p)) > (0.1 * roll) / n) calm = t;
  }
  const b = createPad(rapier, def);
  launch(b, 80);
  b.vehicle.controls.brake = 1;
  b.step(0.7);
  let dive = 0;
  let slowing = 0;
  for (let t = 0; t < 0.7; t += DT) {
    b.step();
    dive += diveOf(b);
    slowing -= b.vehicle.telemetry.longitudinalG;
  }
  return { rollPerG: roll / g, divePerG: dive / slowing, sway: (peak * n) / roll, calm };
}

/** Full lock from side to side at `kmh`, as around obstacles: the lowest body up.y on the way. */
export function swerve(rapier: Rapier, def: VehicleDef, kmh: number): number {
  const p = createPad(rapier, def);
  launch(p, kmh);
  let minUp = 1;
  for (let t = 0; t < 6; t += DT) {
    p.vehicle.controls.steer = t > 4 ? 0 : Math.floor(t / 0.7) % 2 === 0 ? 1 : -1;
    holdSpeed(p, kmh);
    p.step();
    minUp = Math.min(minUp, p.upY());
  }
  return minUp;
}

/** Drives at top speed into a 0.3 m wall: returns how far past the wall face the car got (≤ ~0 = no tunnelling). */
export function tunnelling(rapier: Rapier, def: VehicleDef, kmh: number): number {
  const wallZ = 200;
  const p = createPad(rapier, def, (physics) => {
    physics.createFixedBox({ halfExtents: [20, 3, 0.15], position: [0, 3, wallZ] });
  });
  const v = p.vehicle;
  v.teleport(0, 0.05, wallZ - 60, 0);
  p.step(0.5);
  v.body.setLinvel({ x: 0, y: 0, z: kmh / KMH }, true);
  for (const w of v.wheels) w.omega = kmh / KMH / def.wheelRadius;
  v.controls.throttle = 1;
  let maxZ = -Infinity;
  for (let t = 0; t < 3; t += DT) {
    p.step();
    maxZ = Math.max(maxZ, v.body.translation().z + def.length / 2 - def.rearOverhang - def.wheelbase / 2);
  }
  return maxZ - (wallZ - 0.15);
}

/**
 * Drives over a kerb (a sidewalk's height, square edge) at a steady speed, meeting it `angle`
 * radians off straight on: the share of the speed kept once the whole car is up (0: it got stuck).
 */
export function mountKerb(rapier: Rapier, def: VehicleDef, kmh: number, angle: number): number {
  const kerbZ = 200;
  const p = createPad(rapier, def, (physics) => {
    physics.createFixedBox({
      halfExtents: [60, 0.5, 40],
      position: [0, 0.15 - 0.5, kerbZ + 40],
      friction: 1,
    });
  });
  const v = p.vehicle;
  const v0 = kmh / KMH;
  const back = def.length + 1;
  v.teleport(-Math.sin(angle) * back, 0.05, kerbZ - Math.cos(angle) * back, angle);
  p.step(0.5);
  v.body.setLinvel({ x: Math.sin(angle) * v0, y: 0, z: Math.cos(angle) * v0 }, true);
  for (const w of v.wheels) w.omega = v0 / def.wheelRadius;
  const limit = 4 + (3 * back) / v0;
  for (let t = 0; t < limit; t += DT) {
    v.controls.throttle = v.telemetry.forwardSpeed < v0 ? 0.5 : 0;
    p.step();
    if (v.body.translation().z > kerbZ + def.length * 0.6) return v.telemetry.forwardSpeed / v0;
  }
  return 0;
}
