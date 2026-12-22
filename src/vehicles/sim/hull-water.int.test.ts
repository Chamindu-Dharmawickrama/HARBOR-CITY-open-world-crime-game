import type { Rotation } from '@dimforge/rapier3d-compat';
import { beforeAll, describe, expect, it } from 'vitest';
import { ALL_VEHICLES } from '../../content/vehicles';
import { GROUPS_SEABED } from '../../physics/collision-groups';
import { PhysicsWorld } from '../../physics/physics-world';
import { loadRapier, type Rapier } from '../../physics/rapier';
import { SEA_FLOOR } from '../../world/gen/islands';
import type { VehicleDef } from '../vehicle-def';
import { RaycastVehicle } from './raycast-vehicle';

const DT = 1 / 60;
let rapier: Rapier;
beforeAll(async () => {
  rapier = await loadRapier();
});

const ROAD = ALL_VEHICLES.filter((d) => d.kind !== 'boat');

function byId(id: string): VehicleDef {
  const def = ALL_VEHICLES.find((d) => d.id === id);
  if (!def) throw new Error(`no vehicle ${id}`);
  return def;
}

/** Y of the vehicle's local up and forward axes. */
function upY(q: Rotation): number {
  return 1 - 2 * (q.x * q.x + q.z * q.z);
}
function noseY(q: Rotation): number {
  return 2 * (q.y * q.z - q.w * q.x);
}

/** Open water everywhere over a flat bed at the harbour's depth (or `floor`). */
function harbour(def: VehicleDef, y = 2, vz = 6, floor = SEA_FLOOR) {
  const physics = new PhysicsWorld(rapier);
  // As in the game: the bed has its own group (wheels and hulls must still land on it).
  physics.createFixedBox({
    halfExtents: [400, 1, 400],
    position: [0, floor - 1, 0],
    friction: 0.9,
    groups: GROUPS_SEABED,
  });
  physics.world.step();
  const car = new RaycastVehicle(physics, def, 0, y, 0, 0, { waterLevel: 0, isWater: () => true });
  car.body.setLinvel({ x: 0, y: 0, z: vz }, true);
  const step = (): void => {
    car.step(DT);
    physics.step();
  };
  return { physics, car, step };
}

describe('HullWater (Rapier)', () => {
  it('a saloon floats nose down while it floods, sinks and settles on its wheels on the bed', () => {
    const { car, step } = harbour(byId('meridian'));
    let underAt = -1;
    let minNose = 0;
    let maxDepth = 0;
    for (let i = 0; i < 60 * 40; i++) {
      step();
      const t = i * DT;
      const q = car.body.rotation();
      if (underAt < 0) minNose = Math.min(minNose, noseY(q));
      if (underAt < 0 && car.water.cabinUnder > 0) underAt = t;
      maxDepth = Math.max(maxDepth, -car.body.translation().y);
    }
    // Floats for a while (the sealed cabin), engine end first, and is gone in under 15 s.
    expect(underAt).toBeGreaterThan(6);
    expect(underAt).toBeLessThan(15);
    expect(minNose).toBeLessThan(-0.3);
    // On the bed, wheels down, still, flooded and drowned: never deeper than the bed.
    const p = car.body.translation();
    const v = car.body.linvel();
    expect(p.y).toBeCloseTo(SEA_FLOOR, 0);
    expect(maxDepth).toBeLessThan(-SEA_FLOOR + 0.6);
    expect(upY(car.body.rotation())).toBeGreaterThan(0.95);
    expect(Math.hypot(v.x, v.y, v.z)).toBeLessThan(0.15);
    expect(car.water.flooded).toBeGreaterThan(0.99);
    expect(car.water.drowned).toBe(true);
    expect(car.engineOn).toBe(false);
    expect(car.water.entries).toBe(1);
  });

  it('every road vehicle floats, then sinks and comes to rest upright on the bed', () => {
    for (const def of ROAD) {
      const { car, step } = harbour(def);
      let underAt = -1;
      let goneAt = -1;
      let resurfaced = false;
      for (let i = 0; i < 60 * 60; i++) {
        step();
        if (underAt < 0 && car.water.cabinUnder > 0.5) underAt = i * DT;
        // Once all of it is under, it does not pop back up.
        if (goneAt < 0 && car.water.submerged > 0.999) goneAt = i * DT;
        if (goneAt >= 0 && car.water.submerged < 0.95) resurfaced = true;
      }
      const p = car.body.translation();
      expect(Number.isFinite(p.y), def.id).toBe(true);
      if (def.kind === 'car') expect(underAt, def.id).toBeGreaterThan(4);
      expect(resurfaced, def.id).toBe(false);
      expect(p.y, def.id).toBeGreaterThan(SEA_FLOOR - 0.5);
      expect(p.y, def.id).toBeLessThan(SEA_FLOOR + 0.8);
      // Wheels down (a bike may lie on its side), not balanced on a bumper.
      const up = upY(car.body.rotation());
      if (def.kind === 'car') expect(up, def.id).toBeGreaterThan(0.9);
      else expect(Math.abs(noseY(car.body.rotation())), def.id).toBeLessThan(0.5);
      expect(car.water.drowned, def.id).toBe(true);
    }
  });

  it('hitting the water at speed stops the car hard, with one splash and no skipping', () => {
    for (const id of ['brisa', 'linewalker', 'sprint']) {
      const { car, step } = harbour(byId(id), 3, 30);
      let enteredAt = -1;
      let dryAfter = false;
      for (let i = 0; i < 60 * 4; i++) {
        step();
        const p = car.body.translation();
        expect(Number.isFinite(p.x + p.y + p.z)).toBe(true);
        if (enteredAt < 0 && car.water.entries > 0) enteredAt = i * DT;
        if (enteredAt >= 0 && i * DT > enteredAt + 0.3 && car.water.submerged === 0) dryAfter = true;
      }
      expect(car.water.entries, id).toBe(1);
      expect(car.water.entrySpeed, id).toBeGreaterThan(28);
      expect(dryAfter, id).toBe(false);
      const v = car.body.linvel();
      expect(Math.hypot(v.x, v.z), id).toBeLessThan(5);
    }
  });

  it('broken glass floods the cabin faster', () => {
    const time = (broken: boolean): number => {
      const { car, step } = harbour(byId('cab'));
      car.glassBroken = broken;
      for (let i = 0; i < 60 * 40; i++) {
        step();
        if (car.water.cabinUnder > 0) return i * DT;
      }
      return Infinity;
    };
    expect(time(true)).toBeLessThan(time(false) * 0.75);
  });

  it('a car standing in shallow water rests on its wheels and keeps its engine', () => {
    const { car, step } = harbour(byId('meridian'), 0.2, 0, -0.35);
    car.engineOn = true;
    for (let i = 0; i < 60 * 7; i++) step();
    const y0 = car.body.translation().y;
    for (let i = 0; i < 60; i++) step();
    // Settled on the suspension: no bobbing (buoyancy only lightens the springs).
    expect(Math.abs(car.body.translation().y - y0)).toBeLessThan(0.01);
    expect(upY(car.body.rotation())).toBeGreaterThan(0.99);
    expect(car.water.submerged).toBeGreaterThan(0);
    expect(car.water.drowned).toBe(false);
    expect(car.engineOn).toBe(true);
  });

  it('a teleport out of the water dries the hull out', () => {
    const { car, step } = harbour(byId('brisa'));
    for (let i = 0; i < 60 * 20; i++) step();
    expect(car.water.drowned).toBe(true);
    car.teleport(0, 30, 0, 0);
    expect(car.water.drowned).toBe(false);
    expect(car.water.flooded).toBe(0);
    expect(car.hull?.floatRatio).toBeGreaterThan(1);
  });
});
