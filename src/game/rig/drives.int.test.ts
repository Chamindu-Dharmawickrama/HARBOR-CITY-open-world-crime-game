import { beforeAll, describe, expect, it } from 'vitest';
import { bodyForward } from '../../ai/traffic/physics-driver';
import { SURFACES } from '../../content/surfaces';
import { Rng } from '../../core/rng';
import { given } from '../../core/testing/known-bug';
import { courierRound } from '../../missions/activities/courier';
import type { JobPlan } from '../../missions/activities/job-city';
import { taxiFare } from '../../missions/activities/taxi';
import type { MissionPlace } from '../../missions/mission-world';
import { Group, interactionGroups } from '../../physics/collision-groups';
import { createRayHit } from '../../physics/physics-world';
import { loadRapier, type Rapier } from '../../physics/rapier';
import { emptyOrders, PursuitDriver } from '../../police/pursuit-driver';
import type { RaycastVehicle } from '../../vehicles/sim/raycast-vehicle';
import { gripOn } from '../../world/surface-def';
import { CollisionRig } from './collision-rig';
import { testCity, type TestCity } from './test-city';

let rapier: Rapier;
let city: TestCity;
beforeAll(async () => {
  rapier = await loadRapier();
  city = testCity();
});

/** Where a new game starts. */
const HOME = { x: 560, z: 430 };
const SOLID = interactionGroups(0xffff, Group.WORLD | Group.PROP);

/** One drive of a job against the clock. */
interface Leg {
  readonly name: string;
  readonly from: MissionPlace;
  readonly to: MissionPlace;
  /** Metres from the goal at which the car may stop. */
  readonly radius: number;
  /** Seconds. */
  readonly limit: number;
}

/** The timed drives of a job, each from the stop before it. */
function timedLegs(plan: JobPlan): Leg[] {
  const places = new Map(plan.places.map((p) => [p.id, p]));
  const legs: Leg[] = [];
  let from: MissionPlace | undefined;
  for (const step of plan.def.steps) {
    if (step.kind !== 'goTo' || step.place === undefined) continue;
    const to = places.get(step.place);
    given(to !== undefined, `the place ${step.place} exists`);
    if (from && step.time !== undefined)
      legs.push({ name: `${plan.def.id}: ${step.id}`, from, to, radius: step.radius, limit: step.time });
    from = to;
  }
  return legs;
}

/** Drives a leg through empty streets with real physics, `wetness` 0 (dry) … 1. Returns the seconds it took. */
function driveLeg(leg: Leg, model: string, wetness: number): number {
  const { from, to } = leg;
  const rig = new CollisionRig(rapier, { ground: { kind: 'city', x: from.x, z: from.z }, wetness });
  const car = rig.roll(model, from, 0);
  const sim = car.sim as RaycastVehicle;
  const hit = createRayHit();
  const heading = { x: 0, z: 1 };
  let straight = false;
  const { physics, gfx } = rig.engine;
  const driver = new PursuitDriver(sim, city.jobs.router, (x, y, z, dx, dz, half, max) => {
    let free = max;
    for (const side of [-half, half])
      if (physics.castRay(x + dz * side, y + 0.75, z - dx * side, dx, 0, dz, free, hit, SOLID, sim.body))
        free = Math.min(free, hit.distance);
    return free;
  });
  const orders = emptyOrders();
  orders.x = to.x;
  orders.z = to.z;
  // Brisk, but no racing. The stop is at the kerb, not on a lane: with the goal ahead the car leaves the
  // lane and drives straight to it.
  orders.maxSpeed = 25;
  orders.visible = true;
  orders.stopDistance = 1;
  const start = rig.step;
  const { body } = sim;
  // Cars far from the camera are cleared away.
  gfx.camera.position.set(from.x, from.y + 3, from.z);
  rig.runUntil(leg.limit * 1.5, () => {
    const p = body.translation();
    gfx.camera.position.set(p.x, p.y + 3, p.z);
    if ((rig.step - start) % 30 === 0) rig.city?.around(p.x, p.z, 120);
    const distance = Math.hypot(p.x - to.x, p.z - to.z);
    const near = distance < leg.radius;
    bodyForward(body.rotation(), heading);
    const ahead = heading.x * (to.x - p.x) + heading.z * (to.z - p.z) > 0.9 * distance;
    straight = distance < 30 / gripOn(SURFACES.asphalt, wetness) && (straight || ahead);
    orders.kind = near ? 'stop' : straight ? 'chase' : 'goto';
    driver.drive(1 / 60, orders);
    return near && sim.speed < 2;
  });
  rig.dispose();
  return (rig.step - start) / 60;
}

/** Drives all timed legs of a job. Each must be won; returns the share of all the time that is left. */
function timeLeft(plan: JobPlan, model: string, wetness = 0): number {
  let limit = 0;
  let taken = 0;
  for (const leg of timedLegs(plan)) {
    const seconds = driveLeg(leg, model, wetness);
    expect(seconds, `${leg.name}, limit ${leg.limit} s`).toBeLessThan(leg.limit);
    limit += leg.limit;
    taken += seconds;
  }
  given(limit > 0, 'the job is timed');
  return 1 - taken / limit;
}

/** The AI driver takes no shortcuts, but there is no traffic either. */
describe('timed drives can be won with real physics', () => {
  it('taxi fares', () => {
    const rng = new Rng('drive:taxi');
    for (let n = 1; n <= 4; n++) {
      const fare = taxiFare(city.jobs, rng, HOME.x, HOME.z, n);
      given(fare !== null, 'there is a fare');
      expect(timeLeft(fare, 'cab')).toBeGreaterThan(0.25);
    }
  });

  const delivery = (level: number, spare: number, wetness?: number) => (): void => {
    const plan = courierRound(city.jobs, new Rng(`drive:courier:${level}`), HOME.x, HOME.z, level);
    given(plan !== null, 'there is a round');
    expect(timeLeft(plan, 'courier', wetness)).toBeGreaterThan(spare);
  };

  // REG-K02: the van runs wide in a bend and touches a bin, which has to give way.
  it('deliveries of level 1', delivery(1, 0.25));
  it('deliveries of level 4', delivery(4, 0.25));
  // The limits get tighter with each level: at the highest one a tenth has to be enough.
  it('deliveries of level 8', delivery(8, 0.1));

  // V-07: drivers plan bends and braking with the grip there is, or they end on somebody's lawn.
  it('deliveries of level 1 in the rain', delivery(1, 0.2, 1));
  it('deliveries of level 4 in the rain', delivery(4, 0.2, 1));
  it('deliveries of level 8 in the rain', delivery(8, 0.05, 1));
});
