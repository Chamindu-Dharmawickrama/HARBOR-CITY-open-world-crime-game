import * as THREE from 'three';
import { beforeAll, describe, expect, it } from 'vitest';
import { given } from '../../core/testing/known-bug';
import { loadRapier, type Rapier } from '../../physics/rapier';
import { RaycastVehicle } from '../../vehicles/sim/raycast-vehicle';
import type { VehicleInstance } from '../../vehicles/vehicle-manager';
import { CollisionRig } from './collision-rig';
import { crash, drop, KMH, noseOf, type CrashSpec } from './scenarios';

let rapier: Rapier;
beforeAll(async () => {
  rapier = await loadRapier();
});

/** A car after a crash with something firm. */
function wreck(kmh: number, into: CrashSpec['into'], more: Partial<CrashSpec> = {}): VehicleInstance {
  const r = crash(rapier, { speed: kmh * KMH, into, ...more });
  given(r.felt, 'the car is hit');
  return r.vehicle;
}

/** Crashes that push in the front, a corner and the roof. */
const CRASHES: readonly (readonly [string, () => VehicleInstance])[] = [
  ['front against a wall', () => wreck(70, { kind: 'wall' })],
  ['left corner against a tree', () => wreck(50, { kind: 'prop', type: 'tree' }, { offset: 0.65 })],
  ['roof on the road', () => drop(rapier, { model: 'meridian', height: 5, onto: 'roof' }).vehicle],
];

const a = new THREE.Vector3();
const b = new THREE.Vector3();
const c = new THREE.Vector3();
const p = new THREE.Vector3();
const closest = new THREE.Vector3();
const triangle = new THREE.Triangle();

/** Distance from `p` to the surface of a mesh (paint only). */
function distanceTo(geometry: THREE.BufferGeometry): number {
  const position = geometry.getAttribute('position');
  const index = geometry.index;
  given(index !== null, 'the mesh is indexed');
  let best = Infinity;
  const [{ start, count }] = geometry.groups;
  for (let i = start; i < start + count; i += 3) {
    triangle.setFromAttributeAndIndices(position, index.getX(i), index.getX(i + 1), index.getX(i + 2));
    triangle.closestPointToPoint(p, closest);
    best = Math.min(best, closest.distanceToSquared(p));
  }
  return Math.sqrt(best);
}

describe('REG-V05: a dented vehicle looks dented from near and far', () => {
  it.each(CRASHES)(
    '%s: the same dents within 5 cm on the near mesh, the far one and the shadow',
    (_, make) => {
      const { view } = make();
      const { model } = view;
      view.setDetail(true);
      const near = view.mesh.geometry;
      view.setDetail(false);
      const far = view.mesh.geometry;
      expect(view.shadowCaster.geometry).toBe(far);
      const was = model.geometry.getAttribute('position');
      const now = near.getAttribute('position');
      let dented = 0;
      const off: number[] = [];
      for (let i = 0; i < was.count; i += 3) {
        const depth = p.fromBufferAttribute(was, i).distanceTo(a.fromBufferAttribute(now, i));
        if (depth < 0.03) continue;
        // Only the skin of the body: what the far mesh shows as well.
        const before = distanceTo(model.farGeometry);
        if (before > 0.03) continue;
        dented++;
        p.copy(a);
        off.push(distanceTo(far) - before);
      }
      given(dented > 40, 'the body is dented');
      off.sort((x, y) => x - y);
      expect(off[off.length - 1]).toBeLessThan(0.05);
    },
  );

  it.each(CRASHES)('%s: the light follows the dents, within 5° of the surface', (_, make) => {
    const { view } = make();
    view.setDetail(true);
    const was = view.model.geometry;
    const now = view.mesh.geometry;
    /** The surface at every corner of the paint: the mean of all faces that meet there and go on smoothly, whichever piece they belong to. */
    const surfaceOf = (g: THREE.BufferGeometry): Map<number, THREE.Vector3> => {
      const position = g.getAttribute('position');
      const { index } = g;
      given(index !== null, 'the mesh is indexed');
      const [{ start, count }] = g.groups;
      const place = (id: number): string => {
        p.fromBufferAttribute(was.getAttribute('position'), id);
        return `${p.x.toFixed(3)} ${p.y.toFixed(3)} ${p.z.toFixed(3)}`;
      };
      const faces = new Map<string, { sound: THREE.Vector3; face: THREE.Vector3 }[]>();
      for (let i = start; i < start + count; i += 3) {
        const ids = [index.getX(i), index.getX(i + 1), index.getX(i + 2)];
        const normalIn = (of: THREE.BufferAttribute | THREE.InterleavedBufferAttribute): THREE.Vector3 => {
          a.fromBufferAttribute(of, ids[0]);
          b.fromBufferAttribute(of, ids[1]).sub(a);
          c.fromBufferAttribute(of, ids[2]).sub(a);
          return new THREE.Vector3().crossVectors(b, c);
        };
        const entry = { sound: normalIn(was.getAttribute('position')), face: normalIn(position) };
        for (const id of ids) faces.set(place(id), [...(faces.get(place(id)) ?? []), entry]);
      }
      const out = new Map<number, THREE.Vector3>();
      const normal = was.getAttribute('normal');
      for (let i = start; i < start + count; i++) {
        const id = index.getX(i);
        if (out.has(id)) continue;
        a.fromBufferAttribute(normal, id);
        const sum = new THREE.Vector3();
        for (const { sound, face } of faces.get(place(id)) ?? []) if (sound.angleTo(a) < 0.35) sum.add(face);
        if (sum.length() > 1e-4) out.set(id, sum.normalize());
      }
      return out;
    };
    const sound = surfaceOf(was);
    const dented = surfaceOf(now);
    let corners = 0;
    let wrong = 0;
    for (const [id, surface] of dented) {
      const rest = sound.get(id);
      p.fromBufferAttribute(was.getAttribute('position'), id);
      if (!rest || p.distanceTo(a.fromBufferAttribute(now.getAttribute('position'), id)) < 0.02) continue;
      corners++;
      const before = rest.angleTo(a.fromBufferAttribute(was.getAttribute('normal'), id));
      const after = surface.angleTo(a.fromBufferAttribute(now.getAttribute('normal'), id));
      if (THREE.MathUtils.radToDeg(after - before) > 5) wrong++;
    }
    given(corners > 200, 'the body is dented');
    expect(wrong / corners).toBeLessThan(0.02);
  });
});

describe('REG-V05: doors, bonnet and bumpers bend, then come off', () => {
  /** The parts of one kind on one side or end, as [bent, lost]. */
  const partsOf = (v: VehicleInstance, kind: string): { bent: number; lost: boolean }[] =>
    v.view.parts.filter((_, i) => v.view.model.parts[i].kind === kind);

  it('a wall in front: bent at 35 km/h, on the road at 80', () => {
    const light = wreck(35, { kind: 'wall' });
    const [bonnet] = partsOf(light, 'bonnet');
    const [front, rear] = partsOf(light, 'bumper');
    expect(bonnet.bent).toBeGreaterThan(0.1);
    expect(front.bent).toBeGreaterThan(0.2);
    expect(bonnet.lost || front.lost).toBe(false);
    expect(rear.bent).toBe(0);
    expect(partsOf(light, 'door').every((d) => d.bent === 0)).toBe(true);

    const { vehicle, rig } = crash(rapier, { speed: 80 * KMH, into: { kind: 'wall' } });
    expect(partsOf(vehicle, 'bonnet')[0].lost).toBe(true);
    expect(partsOf(vehicle, 'bumper').map((b) => b.lost)).toEqual([true, false]);
    expect(rig.vehicles.damage.loosePartCount).toBeGreaterThanOrEqual(2);
    // They do not lie there for ever.
    rig.run(32);
    expect(rig.vehicles.damage.loosePartCount).toBe(0);
  });

  it('a car in the side: the doors on that side only', () => {
    // The parked car stands across the way, its left side to the one that comes.
    const r = crash(rapier, { speed: 70 * KMH, into: { kind: 'car', model: 'meridian', yaw: -90 } });
    given(r.other !== null, 'there is another car');
    const { view } = r.other;
    const hurt = view.model.parts.filter((_, i) => view.parts[i].bent > 0 || view.parts[i].lost);
    expect(hurt.length).toBeGreaterThan(0);
    const sides = new Set(hurt.map(({ kind, hinge }) => `${kind} ${Math.sign(hinge.x)}`));
    expect(sides.size).toBe(1);
    expect([...sides][0]).toMatch(/^door/);
  });

  it('the car of a story keeps its parts, however bent', () => {
    const rig = new CollisionRig(rapier, { solids: [{ at: [0, 2, 20.5], half: [15, 2, 0.5] }] });
    const v = rig.roll('meridian', { x: 0, z: 20 - noseOf('meridian') - 12 }, 90 * KMH);
    v.owner = 'mission';
    rig.run(2);
    given(v.view.dented, 'the car is hit');
    expect(partsOf(v, 'bonnet')[0].bent).toBe(1);
    expect(v.view.parts.some((part) => part.lost)).toBe(false);
  });

  it('a repair brings back every part and takes out every dent', () => {
    const { vehicle, rig } = crash(rapier, { speed: 80 * KMH, into: { kind: 'wall' } });
    const { view } = vehicle;
    given(
      view.parts.some((part) => part.lost),
      'something came off',
    );
    rig.vehicles.damage.repair(vehicle);
    rig.run(0.1);
    expect(view.parts.every((part) => !part.lost && part.bent === 0)).toBe(true);
    expect(view.dented || view.hasOwnShape).toBe(false);
    for (const { bone } of view.model.parts) expect(view.bones[bone].scale.x).toBe(1);
    view.setDetail(false);
    expect(view.mesh.geometry).toBe(view.model.farGeometry);
    expect(view.shadowCaster.geometry).toBe(view.model.farGeometry);
  });

  it('an explosion leaves a bulged shell on bare rims, and never more loose parts than allowed', () => {
    const rig = new CollisionRig(rapier);
    const cars = [0, 1, 2, 3, 4].map((i) => rig.park('meridian', { x: i * 40, z: 0 }));
    rig.run(0.5);
    for (const car of cars) rig.vehicles.damage.explode(car);
    rig.run(1);
    for (const { view, sim } of cars) {
      expect(view.dented).toBe(true);
      expect(partsOf({ view } as VehicleInstance, 'bonnet')[0].lost).toBe(true);
      given(sim instanceof RaycastVehicle, 'it has wheels');
      expect(sim.wheels.every((w) => w.flat)).toBe(true);
    }
    expect(rig.vehicles.damage.loosePartCount).toBeLessThanOrEqual(14);
  });
});

describe('REG-V05: at most 12 vehicles have meshes of their own', () => {
  it('they are the nearest ones, and the others get theirs when one comes near', () => {
    const rig = new CollisionRig(rapier);
    const { manager } = rig.vehicles;
    const { camera } = rig.engine.gfx;
    manager.shadowViewer = camera;
    const cars = Array.from({ length: 16 }, (_, i) => rig.park('meridian', { x: 0, z: i * 7 - 52 }));
    rig.run(0.5);
    const box = new THREE.Box3(new THREE.Vector3(-0.5, 0.4, 2), new THREE.Vector3(0.5, 0.7, 2.2));
    for (const { view } of cars) view.dent(box, { x: 0, y: 0, z: -1 }, 0.2);
    const own = (): number[] => cars.flatMap(({ view }, i) => (view.hasOwnShape ? [i] : []));
    camera.position.set(0, 2, -60);
    rig.run(0.5);
    expect(own()).toEqual([0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11]);
    camera.position.set(0, 2, 60);
    rig.run(0.5);
    expect(own()).toEqual([4, 5, 6, 7, 8, 9, 10, 11, 12, 13, 14, 15]);
    // The record of the others is kept.
    expect(cars.every(({ view }) => view.dented)).toBe(true);
  });
});
