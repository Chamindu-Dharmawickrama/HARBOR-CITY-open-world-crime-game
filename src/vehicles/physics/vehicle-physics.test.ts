import { describe, expect, it } from 'vitest';
import {
  absModulate,
  antiRollForce,
  brakeTorqueLimit,
  createStabilityOutput,
  dragForce,
  REAR_BRAKE_SHARE,
  stabilityControl,
  steeringLimit,
  steerToward,
  suspensionForce,
  tcsThrottle,
} from './chassis';
import {
  Drivetrain,
  engineTorque,
  peakPower,
  splitAxleTorque,
  type EngineSpec,
  type GearboxSpec,
} from './drivetrain';
import { computeTireForces, createTireForces, effectiveMu, slipCurve, type TireParams } from './tire';

const TIRE: TireParams = {
  mu: 1,
  loadSensitivity: 0.1,
  nominalLoad: 4000,
  peakSlipRatio: 0.1,
  peakSlipAngle: 0.14,
  shape: 1.5,
  lateralFactor: 0.95,
};

describe('tire model', () => {
  it('the normalised curve peaks at 1 and falls to sin(C·π/2) when sliding', () => {
    expect(slipCurve(1, 1.5)).toBeCloseTo(1, 6);
    expect(slipCurve(0.5, 1.5)).toBeLessThan(1);
    expect(slipCurve(1000, 1.5)).toBeCloseTo(Math.sin((1.5 * Math.PI) / 2), 2);
  });

  it('peak force ≈ μ·Fz at the peak slip ratio; braking reverses the sign', () => {
    const out = createTireForces();
    computeTireForces(TIRE, 4000, 0.1, 0, 1, out);
    expect(out.fx).toBeCloseTo(4000, 0);
    expect(out.fy).toBeCloseTo(0, 6);
    computeTireForces(TIRE, 4000, -0.1, 0, 1, out);
    expect(out.fx).toBeCloseTo(-4000, 0);
  });

  it('side force opposes the slip angle', () => {
    const out = createTireForces();
    computeTireForces(TIRE, 4000, 0, 0.14, 1, out);
    expect(out.fy).toBeCloseTo(-4000 * 0.95, -1);
    computeTireForces(TIRE, 4000, 0, -0.05, 1, out);
    expect(out.fy).toBeGreaterThan(0);
  });

  it('combined slip: a locked wheel loses most of its side grip', () => {
    const out = createTireForces();
    computeTireForces(TIRE, 4000, 0, 0.1, 1, out);
    const free = Math.abs(out.fy);
    computeTireForces(TIRE, 4000, -1, 0.1, 1, out);
    expect(Math.abs(out.fy)).toBeLessThan(free * 0.2);
  });

  it('load sensitivity lowers μ under load; no load → no force', () => {
    expect(effectiveMu(TIRE, 8000)).toBeLessThan(effectiveMu(TIRE, 4000));
    const out = createTireForces();
    computeTireForces(TIRE, 0, 0.5, 0.2, 1, out);
    expect(out.fx).toBe(0);
    expect(out.fy).toBe(0);
  });
});

const ENGINE: EngineSpec = {
  idleRpm: 800,
  redlineRpm: 6000,
  torqueCurve: [
    [800, 150],
    [3000, 220],
    [5000, 210],
    [6000, 180],
  ],
  engineBraking: 50,
};
const BOX: GearboxSpec = {
  ratios: [3.5, 2.1, 1.4, 1.0, 0.8],
  reverse: 3.4,
  finalDrive: 3.7,
  shiftTime: 0.2,
  upshift: 0.97,
  downshift: 0.5,
  efficiency: 0.9,
};

describe('drivetrain', () => {
  it('interpolates the torque curve and cuts off past the limiter', () => {
    expect(engineTorque(ENGINE, 3000)).toBe(220);
    expect(engineTorque(ENGINE, 4000)).toBeCloseTo(215);
    expect(engineTorque(ENGINE, 6500)).toBe(0);
    expect(peakPower(ENGINE)).toBeGreaterThan(110_000);
  });

  it('launches with clutch slip, then shifts up through the gears without hunting', () => {
    const d = new Drivetrain(ENGINE, BOX);
    const torque = d.update(0, 1, 1 / 60);
    expect(torque).toBeGreaterThan(0);
    expect(d.clutch).toBeLessThan(1);
    // Ramp wheel speed: gears must only increase.
    let last = d.gear;
    for (let i = 0; i < 60 * 30; i++) {
      const wheelOmega = (i / (60 * 30)) * 200;
      d.update(wheelOmega, 1, 1 / 60);
      expect(d.gear).toBeGreaterThanOrEqual(last);
      last = d.gear;
    }
    expect(d.gear).toBe(5);
  });

  it('no drive torque while shifting or in neutral; reverse drives backwards', () => {
    const d = new Drivetrain(ENGINE, BOX);
    d.shiftTo(2);
    expect(d.update(30, 1, 1 / 60)).toBe(0);
    d.shiftTo(-1);
    for (let i = 0; i < 30; i++) d.update(0, 1, 1 / 60);
    expect(d.update(0, 1, 1 / 60)).toBeLessThan(0);
  });

  it('a limited-slip differential sends torque to the slower wheel', () => {
    const out = { left: 0, right: 0 };
    splitAxleTorque(1000, 50, 50, 0.5, out);
    expect(out.left).toBeCloseTo(500);
    splitAxleTorque(1000, 80, 20, 0.5, out);
    expect(out.right).toBeGreaterThan(out.left);
    expect(out.left + out.right).toBeCloseTo(1000);
  });
});

describe('chassis helpers', () => {
  it('suspension pushes on compression, damps by direction, never pulls', () => {
    expect(suspensionForce(0.05, 0, 30000, 2000, 3000, 0.2, 0.02, 7200)).toBeCloseTo(1500);
    expect(suspensionForce(0.05, 1, 30000, 2000, 3000, 0.2, 0.02, 7200)).toBeCloseTo(3500);
    expect(suspensionForce(0.05, -1, 30000, 2000, 3000, 0.2, 0.02, 7200)).toBe(0);
    expect(suspensionForce(0.19, 0, 30000, 2000, 3000, 0.2, 0.02, 7200)).toBeCloseTo(30000 * 0.19 + 1800);
    expect(antiRollForce(0.1, 0.05, 20000)).toBeCloseTo(1000);
  });

  it('ABS eases a locking wheel; TCS trims a spinning one', () => {
    expect(absModulate(1000, -0.05, 20)).toBe(1000);
    expect(absModulate(1000, -0.5, 20)).toBeLessThan(500);
    expect(absModulate(1000, -0.5, 1)).toBe(1000);
    expect(tcsThrottle(1, 0.05, 20)).toBe(1);
    expect(tcsThrottle(1, 0.4, 20)).toBeLessThan(0.5);
  });

  it('speed-sensitive steering follows the grip, and a steering rate limit', () => {
    // 2.8 m wheelbase on tyres holding 1 g, peak slip angle 0.15 rad.
    const spec = { maxAngle: 0.6, slipAngle: 0.15, turnReach: 2.8 * 9.81, rate: 2 };
    expect(steeringLimit(spec, 0)).toBeCloseTo(0.6);
    expect(steeringLimit(spec, 5)).toBeCloseTo(0.6);
    // At speed: the tightest turn the tyres hold (radius v²/g) plus the slip angle.
    for (const v of [15, 30, 50]) {
      expect(steeringLimit(spec, v)).toBeCloseTo(0.15 + Math.atan((2.8 * 9.81) / (v * v)), 6);
      expect(steeringLimit(spec, -v)).toBeCloseTo(steeringLimit(spec, v), 6);
    }
    // Never below the slip angle, so there is always enough lock to use the tyres at any speed.
    expect(steeringLimit(spec, 90)).toBeGreaterThan(0.15);
    expect(steeringLimit(spec, 30)).toBeLessThan(steeringLimit(spec, 15));
    expect(steerToward(0, 1, spec, 0.1)).toBeCloseTo(0.2);
  });

  it('brake distribution: fronts use all their grip, cornering rears keep side grip', () => {
    expect(brakeTorqueLimit(1000, 0, false, REAR_BRAKE_SHARE)).toBe(1000);
    expect(brakeTorqueLimit(1000, 1, false, REAR_BRAKE_SHARE)).toBe(1000);
    expect(brakeTorqueLimit(1000, 0, true, REAR_BRAKE_SHARE)).toBeCloseTo(1000 * REAR_BRAKE_SHARE);
    const half = brakeTorqueLimit(1000, 0.5, true, REAR_BRAKE_SHARE);
    expect(half).toBeLessThan(1000 * REAR_BRAKE_SHARE);
    expect(brakeTorqueLimit(1000, 1, true, REAR_BRAKE_SHARE)).toBeLessThan(half);
    // Never released completely: a rear wheel always helps stop the car.
    expect(brakeTorqueLimit(1000, 3, true, REAR_BRAKE_SHARE)).toBeGreaterThan(0);
  });

  it('stability control brakes the outer front when the car rotates more than steered, the inside rear when less', () => {
    const out = createStabilityOutput();
    const L = 2.8;
    const grip = 9.81;
    // Turning left at 25 m/s exactly as steered: nothing to do.
    const angle = 0.04;
    const yaw = (25 * Math.tan(angle)) / L;
    stabilityControl(1, 25, yaw, angle, 0.02, L, grip, 2000, out);
    expect(out.active).toBe(0);
    expect(out.brake).toEqual([0, 0, 0, 0]);
    expect(out.throttle).toBe(1);
    // Rotating left far faster than steered (the rear stepping out): brake the right front, ease the
    // other brakes and the throttle.
    stabilityControl(1, 25, yaw + 0.5, angle, 0.02, L, grip, 2000, out);
    expect(out.active).toBeGreaterThan(0.9);
    expect(out.brake[1]).toBeGreaterThan(1500);
    expect(out.brake[0]).toBe(0);
    expect(out.release[0]).toBeLessThan(1);
    expect(out.release[2]).toBeLessThan(1);
    expect(out.throttle).toBeLessThan(0.5);
    // Mirror: rotating right too fast brakes the left front.
    stabilityControl(1, 25, -yaw - 0.5, -angle, -0.02, L, grip, 2000, out);
    expect(out.brake[0]).toBeGreaterThan(1500);
    expect(out.brake[1]).toBe(0);
    // A slide shows in the sideslip before the yaw rate: the rear out to the right (sliding
    // right of the heading) is caught by braking the right front.
    stabilityControl(1, 25, 0, 0, -0.3, L, grip, 2000, out);
    expect(out.brake[1]).toBeGreaterThan(0);
    // Understeer (turning left far slower than steered, rear in line): a gentle brake on the
    // inside rear (left, index 2) turns the car in; the throttle is left alone.
    stabilityControl(1, 25, 0.1, 0.06, 0.01, L, grip, 2000, out);
    expect(out.brake[2]).toBeGreaterThan(0);
    expect(out.brake[2]).toBeLessThanOrEqual(1000);
    expect(out.brake[0] + out.brake[1] + out.brake[3]).toBe(0);
    expect(out.throttle).toBe(1);
    stabilityControl(1, 25, -0.1, -0.06, -0.01, L, grip, 2000, out);
    expect(out.brake[3]).toBeGreaterThan(0);
    // Not while the car slides: that is the oversteer case's job.
    stabilityControl(1, 25, 0.1, 0.06, 0.2, L, grip, 2000, out);
    expect(out.brake[2]).toBe(0);
    // Off when slow, switched off, or with no strength.
    stabilityControl(1, 3, yaw + 0.5, angle, 0.3, L, grip, 2000, out);
    expect(out.active).toBe(0);
    stabilityControl(0, 25, yaw + 0.5, angle, 0.3, L, grip, 2000, out);
    expect(out.active).toBe(0);
    expect(out.release).toEqual([1, 1, 1, 1]);
  });

  it('aero drag grows with the square of speed', () => {
    const aero = { dragArea: 0.7, liftArea: 0, rollingResistance: 0.012 };
    expect(dragForce(aero, 20) / dragForce(aero, 10)).toBeCloseTo(4);
  });
});
