import { beforeAll, describe, expect, it } from 'vitest';
import { VEHICLES } from '../content/vehicles';
import { PhysicsWorld } from '../physics/physics-world';
import { loadRapier, type Rapier } from '../physics/rapier';
import { RaycastVehicle } from '../vehicles/sim/raycast-vehicle';
import type { VehicleDef } from '../vehicles/vehicle-def';
import { emptyOrders, PursuitDriver } from './pursuit-driver';
import { SpikeStrips } from './spike-strips';

const DT = 1 / 60;
let rapier: Rapier;

beforeAll(async () => {
  rapier = await loadRapier();
});

function def(id: string): VehicleDef {
  const d = VEHICLES.find((v) => v.id === id);
  if (!d) throw new Error(id);
  return d;
}

function pad(): PhysicsWorld {
  const physics = new PhysicsWorld(rapier);
  physics.createFixedBox({ halfExtents: [3000, 1, 3000], position: [0, -1, 0], friction: 1 });
  physics.world.step();
  return physics;
}

function heading(v: RaycastVehicle): number {
  const q = v.body.rotation();
  return Math.atan2(2 * (q.x * q.z + q.w * q.y), 1 - 2 * (q.x * q.x + q.y * q.y));
}

/** A scripted driver: straight ahead holding `speed` m/s. */
function cruise(v: RaycastVehicle, speed: number): void {
  const c = v.controls;
  const err = speed - v.telemetry.forwardSpeed;
  c.steer = 0;
  c.handbrake = false;
  c.throttle = err > 0 ? Math.min(1, err * 0.4 + 0.15) : 0;
  c.brake = err < -1 ? 0.3 : 0;
}

describe('spike strips (Rapier)', () => {
  it('a car driving over a strip gets four flat tyres and slows far faster than one without', () => {
    const physics = pad();
    const spiked = new RaycastVehicle(physics, def('meridian'), 0, 0.05, -60, 0);
    const clean = new RaycastVehicle(physics, def('meridian'), 12, 0.05, -60, 0);
    spiked.engineOn = true;
    clean.engineOn = true;
    const strips = new SpikeStrips(null);
    const strip = strips.add(0, 0, 0, 1, 0, 6);
    const burst: number[] = [];
    let total = 0;
    // Up to speed and over the strip.
    for (let t = 0; t < 7; t += DT) {
      cruise(spiked, 18);
      cruise(clean, 18);
      spiked.step(DT);
      clean.step(DT);
      physics.step();
      total += strips.check(spiked, burst);
      strips.check(clean, burst);
    }
    expect(total).toBe(4);
    expect(strip.bursts).toBe(4);
    expect(spiked.wheels.every((w) => w.flat)).toBe(true);
    expect(clean.wheels.some((w) => w.flat)).toBe(false);
    // Coasting: the flat tyres drag it down much sooner.
    const v0s = spiked.telemetry.forwardSpeed;
    const v0c = clean.telemetry.forwardSpeed;
    for (let t = 0; t < 4; t += DT) {
      for (const car of [spiked, clean]) {
        car.controls.throttle = 0;
        car.controls.brake = 0;
        car.controls.steer = 0;
        car.step(DT);
      }
      physics.step();
    }
    const lostSpiked = v0s - spiked.telemetry.forwardSpeed;
    const lostClean = v0c - clean.telemetry.forwardSpeed;
    expect(lostSpiked).toBeGreaterThan(lostClean * 1.8);
    expect(Number.isFinite(spiked.body.translation().y)).toBe(true);
  });
});

describe('pursuit driver (Rapier)', () => {
  it('a cruiser catches a car driving away and spins it with a PIT', () => {
    const physics = pad();
    const target = new RaycastVehicle(physics, def('meridian'), 0, 0.05, 0, 0);
    target.engineOn = true;
    const cop = new RaycastVehicle(physics, def('interceptor'), -3, 0.05, -45, 0);
    cop.engineOn = true;
    const driver = new PursuitDriver(cop, null, (_x, _y, _z, _dx, _dz, _h, max) => max);
    const o = emptyOrders();
    const start = heading(target);
    let closest = Infinity;
    let spun = false;
    let maxYawRate = 0;
    for (let t = 0; t < 25 && !spun; t += DT) {
      cruise(target, 19);
      const p = target.body.translation();
      const lv = target.body.linvel();
      const h = heading(target);
      o.kind = 'chase';
      o.x = p.x;
      o.z = p.z;
      o.vx = lv.x;
      o.vz = lv.z;
      o.fx = Math.sin(h);
      o.fz = Math.cos(h);
      o.inVehicle = true;
      o.length = target.def.length;
      o.width = target.def.width;
      o.visible = true;
      o.pit = true;
      o.boxRole = 0;
      o.ram = false;
      o.stopDistance = 6;
      o.maxSpeed = 46;
      driver.drive(DT, o);
      target.step(DT);
      cop.step(DT);
      physics.step();
      const c = cop.body.translation();
      closest = Math.min(closest, Math.hypot(c.x - p.x, c.z - p.z));
      maxYawRate = Math.max(maxYawRate, Math.abs(target.body.angvel().y));
      const turned = Math.abs(
        Math.atan2(Math.sin(heading(target) - start), Math.cos(heading(target) - start)),
      );
      if (turned > 1) spun = true;
    }
    expect(closest).toBeLessThan(6);
    expect(driver.pits).toBeGreaterThan(0);
    expect(spun).toBe(true);
    expect(maxYawRate).toBeGreaterThan(0.5);
  });

  it('backs up when told to, then goes on with its orders', () => {
    const physics = pad();
    const v = new RaycastVehicle(physics, def('interceptor'), 0, 0.05, 0, 0);
    v.engineOn = true;
    const driver = new PursuitDriver(v, null, () => Infinity);
    const orders = emptyOrders();
    orders.kind = 'goto';
    orders.x = 0;
    orders.z = 200;
    orders.maxSpeed = 15;
    const run = (seconds: number): void => {
      for (let t = 0; t < seconds; t += DT) {
        driver.drive(DT, orders);
        v.step(DT);
        physics.step();
      }
    };
    driver.backUp(1.4);
    run(1.4);
    expect(v.body.translation().z).toBeLessThan(-0.8);
    expect(Math.abs(v.body.translation().x)).toBeLessThan(0.3);
    run(6);
    expect(v.telemetry.forwardSpeed).toBeGreaterThan(8);
  });

  it('pulls up short of a target standing on foot', () => {
    const physics = pad();
    const cop = new RaycastVehicle(physics, def('interceptor'), 0, 0.05, -80, 0);
    cop.engineOn = true;
    const driver = new PursuitDriver(cop, null, (_x, _y, _z, _dx, _dz, _h, max) => max);
    const o = emptyOrders();
    o.kind = 'chase';
    o.x = 0;
    o.z = 0;
    o.visible = true;
    o.inVehicle = false;
    o.stopDistance = 9;
    o.maxSpeed = 30;
    for (let t = 0; t < 20; t += DT) {
      driver.drive(DT, o);
      cop.step(DT);
      physics.step();
    }
    const c = cop.body.translation();
    const d = Math.hypot(c.x, c.z);
    expect(d).toBeGreaterThan(4);
    expect(d).toBeLessThan(14);
    expect(cop.speed).toBeLessThan(1);
  });
});
