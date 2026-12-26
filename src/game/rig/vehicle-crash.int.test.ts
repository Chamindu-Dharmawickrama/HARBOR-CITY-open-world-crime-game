import { beforeAll, describe, expect, it } from 'vitest';
import { ALL_VEHICLES } from '../../content/vehicles';
import { given } from '../../core/testing/known-bug';
import { loadRapier, type Rapier } from '../../physics/rapier';
import { RaycastVehicle } from '../../vehicles/sim/raycast-vehicle';
import type { PropType } from '../../world/gen/types';
import { CollisionRig, vehicleModel } from './collision-rig';
import { crash, dentOf, drop, KMH, noseOf, stateOf, type CrashReport } from './scenarios';

let rapier: Rapier;
beforeAll(async () => {
  rapier = await loadRapier();
});

const ROAD = ALL_VEHICLES.filter((v) => v.kind !== 'boat');

/** The same wall crash is read by several tests. */
const wallCrashes = new Map<string, CrashReport>();
function wall(kmh: number, model = 'meridian'): CrashReport {
  const key = `${model}:${kmh}`;
  let r = wallCrashes.get(key);
  if (!r) {
    r = crash(rapier, { model, speed: kmh * KMH, into: { kind: 'wall' } });
    given(r.felt, `${model} reaches the wall at ${kmh} km/h`);
    wallCrashes.set(key, r);
  }
  return r;
}

describe('REG-K01: one impact per crash, with direction', () => {
  it('a frontal crash into a wall is one impact at any speed', () => {
    // At 120 km/h the front wheels come off as well: that one also hits them and the ground.
    for (const kmh of [20, 50, 80, 120]) {
      const met = wall(kmh).eventsOf('vehicle:impact');
      expect(met.filter((e) => e.data.other === 'structure')).toHaveLength(1);
      if (kmh < 100) expect(met, `${kmh} km/h`).toHaveLength(1);
    }
  });

  it('the impact tells the direction and the speed of approach', () => {
    const r = wall(50);
    // The wall pushes back toward −Z.
    expect(r.eventsOf('vehicle:impact')[0].data).toMatchObject({
      nx: expect.closeTo(0, 1) as number,
      nz: expect.closeTo(-1, 1) as number,
      speed: expect.closeTo(r.before.speed, 0) as number,
    });
  });

  it('for every road vehicle and angle: one impact, its normal within 10° and its speed within 5 %', () => {
    const angled = [70, 45, 30].map((angle) => ({ id: 'meridian', angle }));
    for (const { id, angle } of [...ROAD.map(({ id }) => ({ id, angle: 90 })), ...angled]) {
      const r = crash(rapier, { model: id, speed: 50 * KMH, into: { kind: 'wall', angle } });
      const what = `${id} at ${angle}°`;
      const impacts = r.eventsOf('vehicle:impact');
      expect(impacts, what).toHaveLength(1);
      const { nx, ny, nz, speed, dv } = impacts[0].data;
      const face = (angle * Math.PI) / 180;
      const along = Math.abs(nx * Math.cos(face)) + Math.abs(nz * Math.sin(face));
      expect(Math.acos(Math.min(1, along)) * (180 / Math.PI), what).toBeLessThan(10);
      expect(Math.abs(ny), what).toBeLessThan(0.1);
      const approach = r.before.speed * Math.sin(face);
      expect(Math.abs(speed / approach - 1), what).toBeLessThan(0.05);
      // Head-on into a wall the vehicle loses what it had.
      if (angle === 90) expect(Math.abs(dv / approach - 1), what).toBeLessThan(0.15);
    }
  });

  it('sliding along a wall at 20° is one impact and a scrape as long as the contact', () => {
    const r = crash(rapier, { speed: 50 * KMH, into: { kind: 'wall', angle: 20 }, seconds: 2 });
    given(r.felt, 'the car touches the wall');
    expect(r.eventsOf('vehicle:impact')).toHaveLength(1);
    const scrapes = r.eventsOf('vehicle:scrape');
    expect(scrapes.map((s) => s.data.on)).toEqual([true, false]);
    expect(scrapes[1].data.seconds).toBeGreaterThan(0.3);
  });

  it('REG-K11: a flat wall does not catch a car that slides along it', () => {
    for (const kmh of [40, 60])
      for (let angle = 10; angle <= 34; angle += 3) {
        const r = crash(rapier, { speed: kmh * KMH, into: { kind: 'wall', angle }, seconds: 3 });
        const face = (angle * Math.PI) / 180;
        for (const { data } of r.eventsOf('vehicle:impact')) {
          const square = Math.abs(data.nx * Math.cos(face) + data.nz * Math.sin(face));
          const off = Math.acos(Math.min(1, square)) * (180 / Math.PI);
          const what = `${kmh} km/h at ${angle}°: direction of a push of ${data.dv.toFixed(1)} m/s`;
          expect(off, what).toBeLessThan(3);
        }
      }
  });

  it('in a pile-up of ten cars no car reports the same neighbour twice', () => {
    const rig = new CollisionRig(rapier);
    const { length } = vehicleModel('meridian');
    const cars = Array.from({ length: 10 }, (_, i) =>
      i === 0
        ? rig.roll('meridian', { x: 0, z: -12 }, 70 * KMH)
        : rig.park('meridian', { x: 0, z: (i - 1) * (length + 0.6) }),
    );
    rig.run(4);
    const impacts = rig.eventsOf('vehicle:impact');
    given(stateOf(cars[5]).position.z > 4 * (length + 0.6) + 0.1, 'the push reaches the sixth car');
    cars.forEach((car, i) => {
      const met = impacts.filter((e) => e.data.vehicle === car.id).map((e) => e.data.otherId);
      expect(met, `neighbours of car ${i + 1}`).toEqual([...new Set(met)]);
    });
  });
});

describe('REG-K02: street furniture gives way', () => {
  const loose: readonly PropType[] = ['bin', 'bench', 'lamp', 'trafficLight', 'hydrant'];
  for (const type of loose) {
    it(`a sedan drives through a ${type} at 50 and 80 km/h`, () => {
      for (const kmh of [50, 80]) {
        const r = crash(rapier, { speed: kmh * KMH, into: { kind: 'prop', type }, seconds: 0.5 });
        const lost = 1 - r.after.speed / r.before.speed;
        expect(lost, `share of the speed lost at ${kmh} km/h`).toBeLessThan(type === 'bin' ? 0.1 : 0.12);
        expect(r.end.engine).toBeGreaterThan(0.9);
        const [prop] = r.rig.looseProps();
        given(prop !== undefined, `the ${type} came loose`);
        const v = prop.linvel();
        expect(Math.hypot(v.x, v.y, v.z), 'speed of the prop').toBeGreaterThan(2);
      }
    });
  }

  it('a car that creeps up to a lamp or a hydrant stands in front of it', () => {
    for (const type of ['lamp', 'hydrant'] as const) {
      const r = crash(rapier, { speed: 4 * KMH, into: { kind: 'prop', type } });
      expect(r.after.speed, type).toBeLessThan(0.3);
      expect(r.rig.looseProps(), type).toHaveLength(0);
    }
  });

  it('a lamp costs a slow car more of its speed than a fast one', () => {
    const lost = [15, 30, 80].map((kmh) => {
      const r = crash(rapier, { speed: kmh * KMH, into: { kind: 'prop', type: 'lamp' } });
      return 1 - r.after.speed / r.before.speed;
    });
    expect(lost[0]).toBeGreaterThan(0.25);
    expect(lost[0]).toBeGreaterThan(lost[1]);
    expect(lost[1]).toBeGreaterThan(lost[2]);
  });

  it('passing at 0.3 m knocks nothing over', () => {
    for (const type of loose) {
      const offset = vehicleModel('meridian').width / 2 + 0.85 + 0.3;
      const r = crash(rapier, { speed: 80 * KMH, into: { kind: 'prop', type }, offset, seconds: 0.5 });
      expect(r.felt, type).toBe(false);
      expect(r.rig.looseProps(), type).toHaveLength(0);
    }
  });

  it('trees and bollards stop the car', () => {
    for (const type of ['tree', 'bollard'] as const) {
      const r = crash(rapier, { speed: 50 * KMH, into: { kind: 'prop', type } });
      expect(r.felt, type).toBe(true);
      expect(r.after.speed, type).toBeLessThan(0.3 * r.before.speed);
    }
  });
});

describe('REG-V01: a hard hit on a corner takes a wheel off', () => {
  const corner = (kmh: number): CrashReport =>
    crash(rapier, { speed: kmh * KMH, into: { kind: 'wall', overlap: 0.3 }, seconds: 3 });

  it('not at 30 km/h', () => {
    expect(corner(30).end.wheelsLost).toBe(0);
  });

  it('at 80 km/h', () => {
    const r = corner(80);
    given(r.felt, 'the corner touches the wall');
    expect(r.end.wheelsLost).toBe(1);
    expect(r.rig.vehicles.damage.looseWheelCount).toBe(1);
  });

  it('a wall across the whole front takes none at 80 km/h, both front wheels at 140', () => {
    expect(wall(80).end.wheelsLost).toBe(0);
    const { sim } = wall(140).vehicle;
    given(sim instanceof RaycastVehicle, 'it has wheels');
    expect(sim.wheels.map((w) => w.detached)).toEqual([true, true, false, false]);
  });

  it('whichever wheel is missing, a car still drives, stops and stands', () => {
    for (const lost of [0, 1, 2, 3])
      for (const { id } of [vehicleModel('meridian'), vehicleModel('brisa'), vehicleModel('haul')]) {
        const what = `${id} without wheel ${lost}`;
        const rig = new CollisionRig(rapier);
        const v = rig.roll(id, { x: 0, z: 0 }, 5);
        const { sim } = v;
        given(sim instanceof RaycastVehicle, 'it has wheels');
        sim.wheels[lost].detached = true;
        sim.controls.throttle = 0.6;
        rig.run(4);
        expect(stateOf(v).up, what).toBeGreaterThan(0.9);
        expect(stateOf(v).speed, what).toBeGreaterThan(3);
        sim.controls.throttle = 0;
        sim.controls.brake = 1;
        rig.run(5);
        expect(stateOf(v).speed, what).toBeLessThan(0.1);
      }
  });
});

describe('REG-V02: damage grows with speed', () => {
  it('no broken glass below 10 km/h', () => {
    for (const kmh of [5, 8]) expect(wall(kmh).end.glass, `${kmh} km/h`).toBe('intact');
  });

  it('glass only cracks at 20 km/h', () => {
    expect(wall(20).end.glass).toBe('cracked');
  });

  it('glass shatters at 50 km/h', () => {
    expect(wall(50).end.glass).toBe('shattered');
  });

  it('engine damage grows up to 120 km/h', () => {
    const left = [30, 60, 90, 120].map((kmh) => wall(kmh).end.engine);
    for (let i = 1; i < left.length; i++)
      expect(left[i], `${30 * (i + 1)} km/h`).toBeLessThan(left[i - 1] - 0.05);
  });

  it('for every road vehicle a tap at 8 km/h leaves the glass whole', () => {
    for (const { id } of ROAD) expect(wall(8, id).end.glass, id).toBe('intact');
  });

  it('for every road vehicle 100 km/h does at least as much damage as 40', () => {
    for (const { id } of ROAD)
      expect(wall(100, id).end.engine, id).toBeLessThanOrEqual(wall(40, id).end.engine + 1e-6);
  });

  it('between two cars both take damage at 80 km/h, and the glass stays whole at 8', () => {
    const at = (kmh: number): CrashReport =>
      crash(rapier, { speed: kmh * KMH, into: { kind: 'car', model: 'meridian' } });
    const fast = at(80);
    given(fast.felt, 'the cars touch');
    expect(fast.end.engine).toBeLessThan(1);
    expect(fast.otherEnd?.engine).toBeLessThan(1);
    const slow = at(8);
    expect([slow.end.glass, slow.otherEnd?.glass]).toEqual(['intact', 'intact']);
  });
});

describe('REG-V03: landing on the roof does damage', () => {
  it('from 2, 5 and 10 m: an impact, a dent, broken glass, more damage from higher up', () => {
    const drops = [2, 5, 10].map((height) => drop(rapier, { model: 'meridian', height, onto: 'roof' }));
    for (const d of drops) {
      given(d.impactSpeed > 5 && d.end.up < 0, 'the car lands on its roof');
      expect(d.rig.eventsOf('vehicle:impact').length).toBeGreaterThan(0);
      expect(d.end.dented).toBe(true);
      expect(d.end.glass).not.toBe('intact');
    }
    const [low, middle, high] = drops.map((d) => d.end.engine);
    expect(middle).toBeLessThan(low);
    expect(high).toBeLessThan(middle);
  });
});

describe('REG-V06: the dent is where the car was hit', () => {
  it('within 10 cm at 30 m/s', () => {
    // The car slides sideways and forward into a post that meets its left side.
    const along = 0.5;
    const half = vehicleModel('meridian').width / 2;
    const rig = new CollisionRig(rapier, { solids: [{ at: [0, 1.5, 0], half: [0.12, 1.5, 0.12] }] });
    const [vx, vz] = [21, 21];
    const lead = 0.4;
    const car = rig.roll('meridian', { x: -half - 0.12 - vx * lead, z: -along - vz * lead }, vz);
    car.sim.body.setLinvel({ x: vx, y: 0, z: vz }, true);
    // Where along the car the post is before and after the step of the crash: it slides past meanwhile.
    let before = -car.sim.body.translation().z;
    const contact: number[] = [];
    rig.run(0.8, () => {
      const now = -car.sim.body.translation().z;
      if (contact.length === 0 && rig.eventsOf('vehicle:impact').length > 0) contact.push(now, before);
      before = now;
    });
    given(contact.length > 0, 'the car hits the post');
    const [from, to] = contact;
    const dent = dentOf(car);
    given(dent !== null, 'the crash leaves a dent');
    expect(dent.z).toBeGreaterThan(from - 0.1);
    expect(dent.z).toBeLessThan(to + 0.1);
  });

  it('a hit across the whole front dents both corners', () => {
    const r = wall(80);
    given(dentOf(r.vehicle) !== null, 'the crash leaves a dent');
    const now = r.vehicle.view.dentedGeometry().getAttribute('position').array;
    const was = r.vehicle.view.model.geometry.getAttribute('position').array;
    const nose = noseOf('meridian');
    const deepest = { left: 0, right: 0 };
    for (let i = 0; i < was.length; i += 3) {
      if (was[i + 2] < nose - 0.5 || Math.abs(was[i]) < 0.5) continue;
      const depth = Math.hypot(now[i] - was[i], now[i + 1] - was[i + 1], now[i + 2] - was[i + 2]);
      const side = was[i] > 0 ? 'left' : 'right';
      deepest[side] = Math.max(deepest[side], depth);
    }
    expect(Math.min(deepest.left, deepest.right)).toBeGreaterThan(0.05);
  });
});

describe('REG-A04: a crash that breaks the windows says so', () => {
  it('one event for the glass', () => {
    const r = wall(80);
    given(r.end.glass === 'shattered', 'the windows break');
    expect(r.events.filter((e) => /glass|window/i.test(e.type))).toHaveLength(1);
  });
});
