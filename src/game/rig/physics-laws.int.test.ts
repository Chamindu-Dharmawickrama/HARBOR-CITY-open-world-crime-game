import * as THREE from 'three';
import { beforeAll, describe, expect, it } from 'vitest';
import { ALL_VEHICLES } from '../../content/vehicles';
import { given } from '../../core/testing/known-bug';
import { loadRapier, type Rapier } from '../../physics/rapier';
import { effectiveMu } from '../../vehicles/physics/tire';
import type { VehicleInstance } from '../../vehicles/vehicle-manager';
import { CollisionRig, vehicleModel, type RigOptions } from './collision-rig';
import { crash, dentOf, KMH, noseOf, type CrashReport, type VehicleState } from './scenarios';

let rapier: Rapier;
beforeAll(async () => {
  rapier = await loadRapier();
});

const spin = new THREE.Vector3();
const turn = new THREE.Quaternion();
const axes = new THREE.Quaternion();

/** Energy of movement and rotation (J). */
function energy(v: VehicleInstance): number {
  const { body } = v.sim;
  const l = body.linvel();
  const w = body.angvel();
  const q = body.rotation();
  const f = body.principalInertiaLocalFrame();
  const i = body.principalInertia();
  spin.set(w.x, w.y, w.z);
  spin.applyQuaternion(turn.set(q.x, q.y, q.z, q.w).conjugate());
  spin.applyQuaternion(axes.set(f.x, f.y, f.z, f.w).conjugate());
  return (
    (body.mass() * (l.x ** 2 + l.y ** 2 + l.z ** 2) +
      i.x * spin.x ** 2 +
      i.y * spin.y ** 2 +
      i.z * spin.z ** 2) /
    2
  );
}

/** Two vehicles that roll into each other; `each` is called after every step. */
function meet(
  a: { model: string; speed: number },
  b: { model: string; speed: number; yaw: number; x?: number },
  options: RigOptions & { seconds?: number; each?: (a: VehicleInstance, b: VehicleInstance) => void } = {},
): { rig: CollisionRig; a: VehicleInstance; b: VehicleInstance } {
  const rig = new CollisionRig(rapier, options);
  const first = rig.roll(a.model, { x: 0, z: -noseOf(a.model) - 4 }, a.speed);
  const reach = Math.max(vehicleModel(b.model).length, vehicleModel(b.model).width) / 2;
  const back = 4 * (b.speed / Math.max(a.speed, 1));
  const second = rig.roll(
    b.model,
    { x: (b.x ?? 0) - Math.sin(b.yaw) * back, z: reach - Math.cos(b.yaw) * back, yaw: b.yaw },
    b.speed,
  );
  rig.run(options.seconds ?? 1.5, () => options.each?.(first, second));
  return { rig, a: first, b: second };
}

describe('laws of physics that every crash obeys', () => {
  it('PV-2: a collision never adds energy', () => {
    for (const [name, yaw, x] of [
      ['head-on', Math.PI, 0],
      ['head-on, half overlap', Math.PI, 0.9],
      ['from the side', Math.PI / 2, 0],
      ['at an angle', 2.3, 0.4],
    ] as const) {
      let before = 0;
      let highest = 0;
      meet(
        { model: 'meridian', speed: 18 },
        { model: 'brisa', speed: 12, yaw, x },
        {
          each: (a, b) => {
            const sum = energy(a) + energy(b);
            before ||= sum;
            highest = Math.max(highest, sum);
          },
        },
      );
      expect(highest / before, name).toBeLessThanOrEqual(1.02);
    }
  });

  it('PV-3: a crash mirrored left to right ends in the mirrored result', () => {
    for (const [name, offset, yaw] of [
      ['half overlap', 0.9, 180],
      ['into the side', 0.8, 90],
    ] as const) {
      const run = (side: 1 | -1): VehicleState => {
        const r = crash(rapier, {
          speed: 15,
          offset: side * offset,
          into: { kind: 'car', model: 'meridian', yaw: side * yaw },
          seconds: 1,
        });
        given(r.felt, `${name}: the cars touch`);
        return r.after;
      };
      const left = run(1);
      const right = run(-1);
      const { velocity: a } = left;
      const { velocity: b } = right;
      expect(Math.hypot(a.x + b.x, a.y - b.y, a.z - b.z), name).toBeLessThan(0.05 * 15);
      expect(left.engine, name).toBeCloseTo(right.engine, 1);
      expect(left.glass, name).toBe(right.glass);
    }
  });

  describe('PV-4: more speed never means less damage', () => {
    const SPEEDS = [5, 10, 15, 20, 30, 40, 50, 65, 80, 100, 120, 140, 160];
    const wall = (kmh: number): CrashReport => crash(rapier, { speed: kmh * KMH, into: { kind: 'wall' } });

    it('to the engine and the glass', () => {
      const GLASS = ['intact', 'cracked', 'shattered'];
      let engine = 1;
      let glass = 0;
      for (const kmh of SPEEDS) {
        const { end } = wall(kmh);
        expect(end.engine, `engine at ${kmh} km/h`).toBeLessThanOrEqual(engine + 0.02);
        expect(GLASS.indexOf(end.glass), `glass at ${kmh} km/h`).toBeGreaterThanOrEqual(glass);
        engine = end.engine;
        glass = GLASS.indexOf(end.glass);
      }
    });

    it('to the body', () => {
      let depth = 0;
      for (const kmh of SPEEDS) {
        const now = dentOf(wall(kmh).vehicle)?.depth ?? 0;
        expect(now, `dent at ${kmh} km/h`).toBeGreaterThanOrEqual(depth - 0.02);
        depth = now;
      }
    });
  });

  it('PV-5: the lighter vehicle changes its speed more, by the ratio of the masses', () => {
    for (const [heavy, light] of [
      ['meridian', 'brisa'],
      ['meridian', 'meridian'],
    ] as const) {
      const speeds: [number, number][] = [];
      const { a, b } = meet(
        { model: heavy, speed: 14 },
        { model: light, speed: 8, yaw: Math.PI },
        { seconds: 1, each: (one, two) => speeds.push([one.sim.body.linvel().z, two.sim.body.linvel().z]) },
      );
      const at = speeds.findIndex((s, i) => i > 0 && Math.abs(s[1] - speeds[i - 1][1]) > 1);
      given(at > 0, 'the cars touch');
      const [before, after] = [speeds[at - 1], speeds[at + 2]];
      const share = -(after[1] - before[1]) / (after[0] - before[0]);
      const expected = a.sim.body.mass() / b.sim.body.mass();
      expect(share / expected, `${heavy} against ${light}`).toBeGreaterThan(0.9);
      expect(share / expected, `${heavy} against ${light}`).toBeLessThan(1.1);
    }
  });

  it('PV-6: wrecks and street furniture come to rest', () => {
    const rig = new CollisionRig(rapier, {
      props: [
        { type: 'bin', x: -0.5, z: 6 },
        { type: 'hydrant', x: 0.7, z: 6.4 },
        { type: 'lamp', x: 1.2, z: 7 },
      ],
    });
    const cars = [
      rig.roll('meridian', { x: 0, z: 0 }, 20),
      rig.park('brisa', { x: 0.4, z: 12 }),
      rig.park('meridian', { x: -0.4, z: 18, yaw: 1 }),
    ];
    // One more falls on the pile.
    const top = rig.park('brisa', { x: 0.2, z: 12.5, y: 3 });
    rig.run(3);
    // Nobody is at the wheel any more.
    for (const v of cars) {
      v.driver = 'none';
      v.aiDriven = false;
      v.sim.engineOn = false;
    }
    rig.run(10);
    const bodies = [...[...cars, top].map((v) => v.sim.body), ...rig.looseProps()];
    const places = bodies.map((b) => ({ ...b.translation() }));
    expect(bodies.filter((b) => !b.isSleeping()).length, 'bodies awake after 10 s').toBe(0);
    rig.run(10);
    bodies.forEach((b, i) => {
      const p = b.translation();
      const q = places[i];
      expect(Math.hypot(p.x - q.x, p.y - q.y, p.z - q.z), `body ${i}`).toBeLessThan(0.05);
    });
  });

  it('PV-6: a parked van does not drop while someone tumbles on its roof', () => {
    const rig = new CollisionRig(rapier);
    const van = rig.park('courier', { x: 0, z: 0 });
    const who = rig.person({ x: 0, y: 3, z: 0.5 });
    rig.vehicles.npcs.knockDown(who, 0, 0, 0);
    let lowest = 0;
    rig.run(8, () => {
      lowest = Math.min(lowest, van.sim.body.translation().y);
      // Never quite still: the van falls asleep under them again and again.
      who.ragdoll?.pushPart('head', 0, 0.3, 0);
    });
    given(who.ragdoll !== null, 'they keep moving');
    expect(lowest).toBeGreaterThan(-0.03);
  });

  it('PV-8: braking distance follows speed and grip', () => {
    for (const def of ALL_VEHICLES.filter((v) => v.kind === 'car')) {
      // The rear brakes are held back, which costs vehicles with much weight at the rear more.
      const most = def.mass > 3000 ? 1.2 : 1.15;
      for (const speed of [50 * KMH, 90 * KMH]) {
        const rig = new CollisionRig(rapier);
        const v = rig.roll(def.id, { x: 0, z: 0 }, speed);
        rig.run(0.2);
        const { body, controls } = v.sim;
        const from = body.translation().z;
        const v0 = body.linvel().z;
        controls.brake = 1;
        given(
          rig.runUntil(12, () => body.linvel().z < 0.1),
          `${def.id} stops`,
        );
        const load = (def.mass * 9.81) / 4;
        const grip = (effectiveMu(def.tire, load) * (def.frontGrip + def.rearGrip)) / 2;
        const share = (body.translation().z - from) / (v0 ** 2 / (2 * grip * 9.81));
        expect(share, `${def.id} from ${Math.round(speed / KMH)} km/h`).toBeGreaterThan(0.85);
        expect(share, `${def.id} from ${Math.round(speed / KMH)} km/h`).toBeLessThan(most);
      }
    }
  });
});
