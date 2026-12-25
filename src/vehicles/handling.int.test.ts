import { beforeAll, describe, expect, it } from 'vitest';
import { SURFACES } from '../content/surfaces';
import { BOATS, otherSuspension, VEHICLES } from '../content/vehicles';
import { loadRapier, type Rapier } from '../physics/rapier';
import {
  bodyMotion,
  brake100To0,
  brakeInTurn,
  createPad,
  driftRecovery,
  highSpeedStability,
  jTurn,
  laneChange,
  launch,
  mountKerb,
  skidpad,
  stepSteer,
  swerve,
  topSpeed,
  tunnelling,
  zeroTo100,
} from './handling-harness';
import type { SurfaceTable } from '../world/surface-def';
import { peakPower } from './physics/drivetrain';
import type { Road } from './sim/road';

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

  it('REG-V08: the body leans, dives and comes to rest as its class should, and stays on its wheels', () => {
    const motion = bodyMotion(rapier, def);
    within(motion.rollPerG, def.targets.rollPerG);
    within(motion.divePerG, def.targets.divePerG);
    expect(motion.sway, 'lean into the bend ÷ steady lean').toBeLessThan(1.4);
    expect(motion.calm, 'seconds until it is level again').toBeLessThan(1.6);
    // A swerve from side to side: at most 14° from upright.
    expect(swerve(rapier, def, 70)).toBeGreaterThan(0.97);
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

/** The test pad covered with one kind of ground. */
function covered(surface: keyof SurfaceTable, wetness = 0): Road {
  return { wetness, under: () => SURFACES[surface] };
}

const GROUNDS = [
  ['wet asphalt', covered('asphalt', 1)],
  ['grass', covered('grass')],
  ['wet grass', covered('grass', 1)],
  ['gravel', covered('gravel')],
] as const;

describe('REG-V08: every class moves in its own way', () => {
  it('another suspension can be fitted while driving (console: bodymotion)', () => {
    for (const id of ['meridian', 'linewalker', 'sprint']) {
      const def = { ...VEHICLES.find((v) => v.id === id)! };
      const fitted = def.suspension;
      const p = createPad(rapier, def);
      launch(p, 80);
      const height = p.vehicle.body.translation().y;
      for (const next of [otherSuspension(id, 'old')!, otherSuspension(id, 6) ?? fitted, fitted]) {
        def.suspension = next;
        p.vehicle.refit();
        for (let t = 0; t < 1; t += 1 / 60) {
          p.step();
          expect(Math.abs(p.vehicle.body.translation().y - height), `${id}: no jump`).toBeLessThan(0.05);
          expect(p.upY()).toBeGreaterThan(0.99);
        }
      }
    }
  });

  it('all lean 2 to 6° per g, a sedan 3 to 4°; bus and vans sway, the sports car stays flat', () => {
    const roll = new Map(VEHICLES.map((v) => [v.class, v.targets.rollPerG]));
    for (const [cls, [least, most]] of roll) {
      if (cls === 'motorbike') continue;
      expect(least, cls).toBeGreaterThanOrEqual(2);
      expect(most, cls).toBeLessThanOrEqual(6);
    }
    expect(roll.get('sedan')).toEqual([3, 4]);
    for (const tall of ['bus', 'van', 'ambulance', 'pickup'] as const)
      expect(roll.get(tall)![0], tall).toBeGreaterThan(roll.get('police')![1]);
    expect(roll.get('sports')![1]).toBeLessThan(roll.get('sedan')![0]);
  });
});

describe('REG-V07: grip depends on the road', () => {
  it('a sedan from 100 km/h needs 35 % more on wet asphalt and 80 % more on grass', () => {
    const def = VEHICLES.find((v) => v.id === 'meridian')!;
    const dry = brake100To0(rapier, def, covered('asphalt'));
    within(dry, def.targets.brake100To0);
    const longer = (road: Road): number => brake100To0(rapier, def, road) / dry - 1;
    within(longer(covered('asphalt', 1)), [0.25, 0.45]);
    within(longer(covered('grass')), [0.6, 1]);
    within(longer(covered('gravel')), [0.4, 0.8]);
    // Rain makes grass worse still, and half as much water is half as bad.
    expect(longer(covered('grass', 1))).toBeGreaterThan(longer(covered('grass')) + 0.2);
    within(longer(covered('asphalt', 0.5)), [0.1, 0.22]);
  });

  describe.each(VEHICLES.map((v) => [v.id, v] as const))('%s', (_id, def) => {
    it.each(GROUNDS)(
      'on %s: brakes, changes lane and turns with less grip, without spinning',
      (_name, road) => {
        const kmh = Math.min(100, def.targets.topSpeedKmh[0] * 0.7);
        // Longer than on a dry road, also for the heavy ones, whose brakes are the limit there.
        expect(brake100To0(rapier, def, road)).toBeGreaterThan(
          brake100To0(rapier, def, covered('asphalt')) * 1.08,
        );
        const j = jTurn(rapier, def, road);
        expect(j.minUp, 'J-turn: stays on its wheels').toBeGreaterThan(0.5);
        expect(j.recovered, 'J-turn: stops upright').toBe(true);
        const step = stepSteer(rapier, def, kmh, 1, 0.2, road);
        expect(step.lateralG, 'step steer: less grip').toBeLessThan(
          stepSteer(rapier, def, kmh, 1, 0.2, covered('asphalt')).lateralG * 0.95,
        );
        expect(step.lateralG, 'step steer: it still turns').toBeGreaterThan(0.25);
        expect(step.maxSideslip, 'step steer: no slide').toBeLessThan(0.3);
        const lane = laneChange(rapier, def, kmh, road);
        expect(lane.maxSideslip, 'lane change: no slide').toBeLessThan(0.3);
        expect(lane.farthest, 'lane change: moved over').toBeGreaterThan(0.6);
        expect(brakeInTurn(rapier, def, kmh, road).maxSideslip, 'brake in a bend: no spin').toBeLessThan(0.5);
      },
    );
  });

  it('every wheel has its own ground: braking with two wheels on the grass does not spin the car', () => {
    const def = VEHICLES.find((v) => v.id === 'meridian')!;
    const verge: Road = { wetness: 0, under: (x) => SURFACES[x > 0 ? 'grass' : 'asphalt'] };
    const p = createPad(rapier, def, undefined, verge);
    launch(p, 80);
    expect(p.vehicle.wheels.map((w) => w.surface.sound)).toEqual(['grass', 'hard', 'grass', 'hard']);
    p.vehicle.controls.brake = 1;
    let turned = 0;
    for (let t = 0; t < 10 && p.vehicle.speed > 1; t += 1 / 60) {
      p.step();
      turned = Math.max(turned, Math.abs(p.heading()));
    }
    // The side with grip brakes harder: it pulls, and the driver notices.
    expect(turned).toBeGreaterThan(0.02);
    expect(turned).toBeLessThan(0.6);
  });
});
