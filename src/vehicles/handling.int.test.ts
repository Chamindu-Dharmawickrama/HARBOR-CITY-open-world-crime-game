import { beforeAll, describe, expect, it } from 'vitest';
import { BOATS, VEHICLES } from '../content/vehicles';
import { loadRapier, type Rapier } from '../physics/rapier';
import {
  brake100To0,
  brakeInTurn,
  driftRecovery,
  highSpeedStability,
  jTurn,
  laneChange,
  mountKerb,
  skidpad,
  stepSteer,
  topSpeed,
  tunnelling,
  zeroTo100,
} from './handling-harness';
import { peakPower } from './physics/drivetrain';

let rapier: Rapier;

beforeAll(async () => {
  rapier = await loadRapier();
});

function within(value: number, range: readonly [number, number]): void {
  expect(value).toBeGreaterThanOrEqual(range[0]);
  expect(value).toBeLessThanOrEqual(range[1]);
}

describe('vehicle catalogue', () => {
  it('has unique ids, sane numbers and every planned class', () => {
    const all = [...VEHICLES, ...BOATS];
    expect(new Set(all.map((v) => v.id)).size).toBe(all.length);
    const classes = new Set(all.map((v) => v.class));
    for (const c of [
      'compact',
      'sedan',
      'taxi',
      'sports',
      'muscle',
      'pickup',
      'van',
      'bus',
      'motorbike',
      'police',
      'ambulance',
      'swat',
      'armored',
      'speedboat',
      'policeBoat',
    ] as const) {
      expect(classes.has(c), c).toBe(true);
    }
    for (const v of VEHICLES) {
      expect(v.mass).toBeGreaterThan(150);
      expect(v.comHeight).toBeLessThan(v.height);
      expect(v.wheelbase).toBeLessThan(v.length);
      expect(v.gearbox.ratios.length).toBeGreaterThanOrEqual(5);
      for (let i = 1; i < v.gearbox.ratios.length; i++) {
        expect(v.gearbox.ratios[i], `${v.id} gear ${i + 1}`).toBeLessThan(v.gearbox.ratios[i - 1]);
      }
      expect(peakPower(v.engine) / 1000).toBeGreaterThan(40);
    }
  });
});

/**
 * The handling harness: every road vehicle is measured on a flat test pad and must land inside
 * its class targets (PLAN.md §7, M3).
 */
describe.each(VEHICLES.map((v) => [v.id, v] as const))('handling: %s', (_id, def) => {
  it('0–100 km/h, top speed, 100–0 braking and skidpad are on target', () => {
    within(zeroTo100(rapier, def), def.targets.zeroTo100);
    within(topSpeed(rapier, def), def.targets.topSpeedKmh);
    within(brake100To0(rapier, def), def.targets.brake100To0);
    within(skidpad(rapier, def), def.targets.skidpadG);
  });

  it('survives a J-turn, recovers from a handbrake slide, and is stable flat out', () => {
    const j = jTurn(rapier, def);
    expect(j.minUp).toBeGreaterThan(0.5);
    expect(j.recovered).toBe(true);
    const drift = driftRecovery(rapier, def);
    expect(drift.upright).toBe(true);
    expect(drift.settle).toBeLessThan(4);
    const top = def.targets.topSpeedKmh[0];
    const stability = highSpeedStability(rapier, def, top);
    expect(stability.upright).toBe(true);
    expect(stability.maxYawRate).toBeLessThan(0.5);
  });

  it('turns in, changes lane and brakes in a bend at speed without spinning', () => {
    // Fast for the class, but within reach of everything: 140 km/h or 85 % of top speed.
    const kmh = Math.min(140, def.targets.topSpeedKmh[0] * 0.85);
    const step = stepSteer(rapier, def, kmh);
    expect(step.lateralG, 'step steer: grip at speed').toBeGreaterThan(0.6);
    expect(step.yawOvershoot, 'step steer: yaw overshoot').toBeLessThan(1.35);
    expect(step.maxSideslip, 'step steer: no slide').toBeLessThan(0.2);
    const lane = laneChange(rapier, def, kmh);
    expect(lane.maxSideslip, 'lane change: no slide').toBeLessThan(0.2);
    expect(Math.abs(lane.heading), 'lane change: straight after').toBeLessThan(0.25);
    expect(lane.offset, 'lane change: moved over').toBeGreaterThan(2);
    const bend = brakeInTurn(rapier, def, kmh);
    expect(bend.maxSideslip, 'brake in a bend: no spin').toBeLessThan(0.4);
    expect(bend.decelG, 'brake in a bend: still stops hard').toBeGreaterThan(0.4);
  });

  it('drives up a kerb without getting caught on its bumper, slowly or at an angle', () => {
    for (const [kmh, angle] of [
      [8, 0],
      [25, 0],
      [25, 1],
    ] as const)
      expect(mountKerb(rapier, def, kmh, angle), `${kmh} km/h at ${angle} rad`).toBeGreaterThan(0.6);
  });

  it('does not tunnel through a thin wall at top speed', () => {
    expect(tunnelling(rapier, def, def.targets.topSpeedKmh[1])).toBeLessThan(0.3);
  });
});
