import { beforeAll, describe, expect, it } from 'vitest';
import { ALL_VEHICLES } from '../../content/vehicles';
import { WEAPONS } from '../../content/weapons';
import { emptyShotRequest } from '../../combat/gunfire';
import { headingOf } from '../../core/attitude';
import { given } from '../../core/testing/known-bug';
import { loadRapier, type Rapier } from '../../physics/rapier';
import { RaycastVehicle } from '../../vehicles/sim/raycast-vehicle';
import type { VehicleInstance } from '../../vehicles/vehicle-manager';
import { CollisionRig } from './collision-rig';
import { crash, KMH, stateOf, type CrashReport, type CrashSpec } from './scenarios';

let rapier: Rapier;
beforeAll(async () => {
  rapier = await loadRapier();
});

const CARS = ALL_VEHICLES.filter((v) => v.kind === 'car');

function wheelsOf(v: VehicleInstance): RaycastVehicle {
  given(v.sim instanceof RaycastVehicle, 'it has wheels');
  return v.sim;
}

/** A crash with something firm; + `offset`: it stands to the left of the car's middle. */
function hit(kmh: number, into: CrashSpec['into'], more: Partial<CrashSpec> = {}): CrashReport {
  const r = crash(rapier, { speed: kmh * KMH, into, ...more });
  given(r.felt, 'the car is hit');
  return r;
}

/** Runs until `done` holds, with the camera beside the vehicle: far from it cars are held or cleared away. */
function follow(rig: CollisionRig, v: VehicleInstance, limit: number, done: () => boolean): boolean {
  const { camera } = rig.engine.gfx;
  return rig.runUntil(limit, () => {
    const p = v.sim.body.translation();
    camera.position.set(p.x, p.y + 3, p.z);
    return done();
  });
}

/** Puts a vehicle on a free piece of road, standing still, with somebody at the pedals. */
function toOpenRoad(rig: CollisionRig, v: VehicleInstance): void {
  rig.engine.gfx.camera.position.set(-120, 3, -300);
  v.persistent = true;
  v.sim.teleport(-120, 0.05, -300, 0);
  v.driver = 'npc';
  v.aiDriven = true;
  v.sim.engineOn = true;
  const c = v.sim.controls;
  c.throttle = c.brake = c.steer = 0;
  c.handbrake = false;
  c.allowReverse = false;
  rig.run(1);
}

/** Drives 100 m at about 50 km/h with the hands off the wheel. How far it ends to the left of a straight line (m). */
function drift(rig: CollisionRig, v: VehicleInstance): number {
  toOpenRoad(rig, v);
  const start = { ...v.sim.body.translation() };
  const c = v.sim.controls;
  const there = follow(rig, v, 40, () => {
    const p = v.sim.body.translation();
    const gone = Math.hypot(p.x - start.x, p.z - start.z);
    c.throttle = v.sim.telemetry.forwardSpeed < 50 * KMH ? 0.7 : 0.1;
    return gone > 100;
  });
  given(there, 'the car drives 100 m');
  return v.sim.body.translation().x - start.x;
}

/**
 * Keeps the car on a straight line at `kmh` for five seconds, as a driver does. The steering this takes in the mean
 * (+ = right), and how far it gets beside the line (m).
 */
function holdStraight(rig: CollisionRig, v: VehicleInstance, kmh: number): { steer: number; beside: number } {
  toOpenRoad(rig, v);
  const { x } = v.sim.body.translation();
  const c = v.sim.controls;
  let steps = 0;
  let sum = 0;
  let beside = 0;
  let held = 0;
  const there = follow(rig, v, 60, () => {
    const p = v.sim.body.translation();
    const speed = v.sim.telemetry.forwardSpeed;
    c.throttle = speed < kmh * KMH ? 0.9 : 0.1;
    const off = p.x - x;
    held = Math.max(-1, Math.min(1, held + off * 0.002));
    c.steer = Math.max(-1, Math.min(1, held + off * 0.15 + headingOf(v.sim.body.rotation()) * 3));
    if (speed < kmh * KMH * 0.95 && steps === 0) return false;
    steps++;
    if (steps <= 180) return false;
    sum += c.steer;
    beside = Math.max(beside, Math.abs(off));
    return steps >= 480;
  });
  given(there, `it drives at ${kmh} km/h`);
  return { steer: sum / 300, beside };
}

/** Seconds from standstill to `kmh` at full throttle (Infinity: not within `limit`). Steers straight ahead. */
function seconds(rig: CollisionRig, v: VehicleInstance, kmh: number, limit = 60): number {
  toOpenRoad(rig, v);
  const start = rig.step;
  const c = v.sim.controls;
  c.throttle = 1;
  const done = follow(rig, v, limit, () => {
    c.steer = Math.max(-1, Math.min(1, headingOf(v.sim.body.rotation()) * 4));
    return v.sim.telemetry.forwardSpeed >= kmh * KMH;
  });
  return done ? (rig.step - start) / 60 : Infinity;
}

describe('REG-V04: where a vehicle is hit decides what is wrong with it', () => {
  it('a hit on one front corner pulls the car to that side, a hit across the front does not', () => {
    const left = hit(45, { kind: 'prop', type: 'tree' }, { offset: 0.65 });
    const right = hit(45, { kind: 'prop', type: 'tree' }, { offset: -0.65 });
    const whole = hit(45, { kind: 'wall' });
    const rig = new CollisionRig(rapier);
    const sound = Math.abs(drift(rig, rig.park('meridian', { x: 0, z: 0 })));
    expect(sound, 'a sound car goes straight').toBeLessThan(0.5);
    expect(drift(left.rig, left.vehicle), 'hit on the left').toBeGreaterThan(3);
    expect(drift(right.rig, right.vehicle), 'hit on the right').toBeLessThan(-3);
    expect(Math.abs(drift(whole.rig, whole.vehicle)), 'hit across the front').toBeLessThan(1.5);
  });

  it('less than half of the steering keeps it on a straight line, in town and on the ring road', () => {
    const { rig, vehicle } = hit(45, { kind: 'prop', type: 'tree' }, { offset: 0.65 });
    for (const kmh of [50, 100]) {
      const { steer, beside } = holdStraight(rig, vehicle, kmh);
      // It pulls to the left: the driver holds against it, to the right.
      expect(steer, `at ${kmh} km/h`).toBeGreaterThan(0.02);
      expect(steer, `at ${kmh} km/h`).toBeLessThan(0.45);
      expect(beside, `at ${kmh} km/h`).toBeLessThan(0.6);
    }
  });

  it('after a crash with the front the engine boils after a while and loses power; one with the rear leaves it alone', () => {
    const front = hit(60, { kind: 'wall' });
    const before = seconds(front.rig, front.vehicle, 60);
    // Backwards into the wall.
    const rear = new CollisionRig(rapier, { solids: [{ at: [0, 2, 40], half: [30, 2, 0.5] }] });
    const car = rear.roll('meridian', { x: 0, z: 20, yaw: Math.PI }, 0);
    car.sim.body.setLinvel({ x: 0, y: 0, z: 60 * KMH }, true);
    rear.run(3);
    given(rear.eventsOf('vehicle:impact').length > 0, 'its rear hits the wall');
    const sound = seconds(rear, car, 60);
    for (const [rig, v] of [
      [front.rig, front.vehicle],
      [rear, car],
    ] as const) {
      toOpenRoad(rig, v);
      v.sim.controls.brake = 1;
      rig.run(90);
    }
    const boiled = seconds(front.rig, front.vehicle, 60);
    expect(boiled).toBeGreaterThan(before * 1.3);
    expect(seconds(rear, car, 60)).toBeLessThan(sound * 1.1);
  });

  it('a hard hit on the rear lets the fuel run out: enough for two minutes, then the engine stops', () => {
    const rig = new CollisionRig(rapier, { solids: [{ at: [0, 2, 40], half: [30, 2, 0.5] }] });
    const v = rig.roll('meridian', { x: 0, z: 10, yaw: Math.PI }, 0);
    v.sim.body.setLinvel({ x: 0, y: 0, z: 90 * KMH }, true);
    rig.run(3);
    toOpenRoad(rig, v);
    v.sim.controls.brake = 1;
    rig.run(110);
    expect(v.sim.engineOn).toBe(true);
    rig.run(240);
    expect(v.sim.engineOn).toBe(false);
    // Turning the key does not help.
    v.sim.engineOn = true;
    rig.run(0.1);
    expect(v.sim.engineOn).toBe(false);
  });

  it('a corner that is hit loses its own lamps only, and shows it', () => {
    const shown = (v: VehicleInstance): number[] => v.view.lights.uBroken.value.toArray();
    expect(shown(new CollisionRig(rapier).park('meridian', { x: 0, z: 0 })), 'a new car').toEqual([
      0, 0, 0, 0,
    ]);
    const { vehicle } = hit(45, { kind: 'prop', type: 'tree' }, { offset: 0.65 });
    expect([...vehicle.harm.lamps]).toEqual([1, 0, 0, 0]);
    expect(shown(vehicle)).toEqual([1, 0, 0, 0]);
    expect([...hit(45, { kind: 'wall' }).vehicle.harm.lamps]).toEqual([1, 1, 0, 0]);
    expect([...hit(8, { kind: 'wall' }).vehicle.harm.lamps]).toEqual([0, 0, 0, 0]);
  });

  it('a flat tyre drags: the car rolls to a stop much sooner', () => {
    const roll = (flat: boolean): number => {
      const rig = new CollisionRig(rapier);
      const v = rig.roll('meridian', { x: 0, z: -300 }, 60 * KMH);
      v.persistent = true;
      wheelsOf(v).wheels[2].flat = flat;
      const from = v.sim.body.translation().z;
      rig.engine.gfx.camera.position.set(0, 3, from);
      rig.run(0.1);
      follow(rig, v, 120, () => v.sim.speed < 1);
      return v.sim.body.translation().z - from;
    };
    expect(roll(true)).toBeLessThan(roll(false) * 0.75);
  });

  it('after any one crash at 50 km/h every car still reaches 60 km/h, with a boiling engine as well', () => {
    for (const { id } of CARS)
      for (const [where, into, offset] of [
        ['front', { kind: 'wall' }, 0],
        ['corner', { kind: 'prop', type: 'tree' }, 0.65],
      ] as const) {
        const { rig, vehicle } = hit(50, into, { model: id, offset });
        expect(stateOf(vehicle).wheelsLost, `${id}, ${where}`).toBe(0);
        toOpenRoad(rig, vehicle);
        vehicle.sim.controls.brake = 1;
        rig.run(60);
        expect(seconds(rig, vehicle, 60, 60), `${id}, ${where}`).toBeLessThan(60);
        rig.dispose();
      }
  });

  it('the cars of a story keep cooling, fuel and tyres', () => {
    const rig = new CollisionRig(rapier, { solids: [{ at: [0, 2, 40], half: [30, 2, 0.5] }] });
    const v = rig.roll('meridian', { x: 0, z: 10 }, 70 * KMH);
    v.owner = 'mission';
    rig.run(3);
    given(rig.eventsOf('vehicle:impact').length > 0, 'it hits the wall');
    toOpenRoad(rig, v);
    v.sim.controls.brake = 1;
    rig.run(120);
    expect(v.harm.coolant).toBe(1);
    expect(v.harm.fuel).toBe(1);
    expect(wheelsOf(v).wheels.some((w) => w.flat || w.detached)).toBe(false);
  });

  it('a repair makes it as good as new', () => {
    const { rig, vehicle } = hit(45, { kind: 'prop', type: 'tree' }, { offset: 0.65 });
    rig.vehicles.damage.repair(vehicle);
    expect(Math.abs(drift(rig, vehicle))).toBeLessThan(0.5);
    expect([...vehicle.harm.lamps]).toEqual([0, 0, 0, 0]);
    expect(vehicle.harm.front).toBe(0);
  });
});

describe('REG-F05: tyres can be shot', () => {
  /** One shot from (x, y, z) at a point. */
  const shoot = (
    rig: CollisionRig,
    from: readonly number[],
    at: readonly number[],
    weapon = 'pistol',
  ): void => {
    const def = WEAPONS.find((w) => w.id === weapon);
    given(def !== undefined, `there is a ${weapon}`);
    const shot = emptyShotRequest(def);
    const way = from.map((f, i) => at[i] - f);
    const length = Math.hypot(...way);
    [shot.ox, shot.oy, shot.oz] = from;
    [shot.mx, shot.my, shot.mz] = from;
    [shot.dx, shot.dy, shot.dz] = way.map((w) => w / length);
    rig.combat.world.gunfire.fire(shot);
    rig.run(1 / 60);
  };
  const flat = (v: VehicleInstance): boolean[] => wheelsOf(v).wheels.map((w) => w.flat);

  it('a hit on a wheel flattens that tyre, whichever it is, and says so', () => {
    for (const model of ['meridian', 'haul', 'sprint']) {
      const count = model === 'sprint' ? 2 : 4;
      for (let i = 0; i < count; i++) {
        const rig = new CollisionRig(rapier);
        const v = rig.park(model, { x: 0, z: 0 });
        rig.run(1);
        const w = wheelsOf(v).wheels[i];
        const side = w.hx < 0 ? -1 : 1;
        shoot(rig, [side * 9, 1.4, w.hz + 1], [w.hx, v.def.wheelRadius, w.hz]);
        const what = `${model}, wheel ${i}`;
        expect(flat(v), what).toEqual(Array.from({ length: count }, (_, k) => k === i));
        expect(
          rig.eventsOf('vehicle:tyreBurst').map((e) => e.data),
          what,
        ).toEqual([{ vehicle: v.id, wheel: i, byPlayer: true }]);
      }
    }
  });

  it('a hit on door, window or bumper flattens none', () => {
    const rig = new CollisionRig(rapier);
    const v = rig.park('meridian', { x: 0, z: 0 });
    rig.run(1);
    shoot(rig, [9, 1.4, 0], [0.9, 0.5, 0]);
    shoot(rig, [9, 1.4, 0], [0.7, 1.2, 0]);
    shoot(rig, [0, 1.4, 12], [0, 0.5, 2.3]);
    expect(flat(v)).toEqual([false, false, false, false]);
    expect(v.engineHealth).toBeLessThan(v.def.durability);
  });

  it('the armoured trucks need several hits', () => {
    const rig = new CollisionRig(rapier);
    const v = rig.park('bulwark', { x: 0, z: 0 });
    rig.run(1);
    const w = wheelsOf(v).wheels[0];
    const fire = (): void => shoot(rig, [9, 1.4, w.hz], [w.hx, v.def.wheelRadius, w.hz]);
    fire();
    expect(flat(v)[0]).toBe(false);
    for (let i = 0; i < 9; i++) fire();
    expect(flat(v)[0]).toBe(true);
  });

  it('nobody but the player can shoot the tyres of a story car', () => {
    const rig = new CollisionRig(rapier);
    const v = rig.park('meridian', { x: 0, z: 0 });
    v.owner = 'mission';
    rig.run(1);
    const w = wheelsOf(v).wheels[0];
    const def = WEAPONS.find((x) => x.id === 'rifle');
    given(def !== undefined, 'there is a rifle');
    const shot = emptyShotRequest(def);
    shot.faction = 'enemy';
    [shot.ox, shot.oy, shot.oz] = [9, v.def.wheelRadius, w.hz];
    [shot.dx, shot.dy, shot.dz] = [-1, 0, 0];
    rig.combat.world.gunfire.fire(shot);
    expect(flat(v)[0]).toBe(false);
    shot.faction = 'player';
    rig.combat.world.gunfire.fire(shot);
    expect(flat(v)[0]).toBe(true);
  });
});
