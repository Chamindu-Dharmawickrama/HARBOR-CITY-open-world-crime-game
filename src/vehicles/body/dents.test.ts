import * as THREE from 'three';
import { describe, expect, it } from 'vitest';
import { ALL_VEHICLES } from '../../content/vehicles';
import { cutOut, freeShape, ownShape, prepareSheet, press } from './dented-shape';
import { DENT, Dents, pushed } from './dents';
import { buildVehicleModel } from './vehicle-mesh';

const box = (x: number, y: number, z: number, half = 0.1): THREE.Box3 =>
  new THREE.Box3(
    new THREE.Vector3(x - half, y - half, z - half),
    new THREE.Vector3(x + half, y + half, z + half),
  );
const BACK = { x: 0, y: 0, z: -1 };
const out = new Float32Array(3);
/** How far the dents push the place (x, y, z), without crumpling. */
const depthAt = (dents: Dents, x: number, y: number, z: number): number => {
  pushed(dents.list, x, y, z, 0, 0, out, 0);
  return Math.hypot(out[0] - x, out[1] - y, out[2] - z);
};

describe('dents', () => {
  it('are deepest where the vehicle is hit and end within reach', () => {
    const dents = new Dents();
    dents.add(box(0, 0.5, 2), BACK, 0.1);
    expect(depthAt(dents, 0, 0.5, 2)).toBeCloseTo(0.1, 2);
    expect(out[2]).toBeLessThan(2);
    const steps = [0, 0.2, 0.4, 0.6, 0.8, 1].map((d) => depthAt(dents, d, 0.5, 2));
    for (let i = 1; i < steps.length; i++) expect(steps[i]).toBeLessThanOrEqual(steps[i - 1]);
    expect(depthAt(dents, 0.1 + DENT.radius, 0.5, 2)).toBeCloseTo(0, 6);
  });

  it('never get deeper than the body allows, however often it is hit', () => {
    const dents = new Dents();
    for (let i = 0; i < 40; i++) dents.add(box((i % 5) * 0.3, 0.5, 2), BACK, 0.3);
    expect(dents.list.length).toBeLessThanOrEqual(DENT.most);
    expect(depthAt(dents, 0.5, 0.5, 2)).toBeLessThanOrEqual(DENT.deepest);
    expect(depthAt(dents, 0.5, 0.5, 2)).toBeGreaterThan(DENT.deepest * 0.8);
  });

  it('a second blow at the same place deepens the first dent; a full record gives up the shallowest', () => {
    const dents = new Dents();
    const first = dents.add(box(0, 0.5, 2), BACK, 0.1);
    expect(dents.add(box(0.1, 0.5, 2), BACK, 0.1)).toBe(first);
    expect(first.depth).toBeCloseTo(Math.hypot(0.1, 0.1));
    expect(dents.add(box(0, 0.5, 2), BACK, 0.05, true)).toBe(first);
    expect(first.depth).toBeCloseTo(Math.hypot(0.1, 0.1) + 0.05);
    for (let i = 1; i <= DENT.most; i++) dents.add(box(0, 0.5, 2 - i), BACK, i === 3 ? 0.01 : 0.1);
    expect(dents.list).toHaveLength(DENT.most);
    expect(dents.list.some((d) => d.depth === 0.01)).toBe(false);
    expect(dents.list).toContain(first);
  });
});

describe('the mesh of a dented vehicle', () => {
  const model = buildVehicleModel(ALL_VEHICLES[0]);
  const rest = model.geometry;
  const sheet = prepareSheet(rest, model.rigid);
  const nose =
    rest.boundingBox ??
    new THREE.Box3().setFromBufferAttribute(rest.getAttribute('position') as THREE.BufferAttribute);
  const dents = new Dents();
  const dent = dents.add(box(0.4, 0.5, nose.max.z), BACK, 0.2);

  it('leaves the original alone, and wheels as they are', () => {
    const was = rest.getAttribute('position').array.slice();
    const own = ownShape(rest);
    press(own, rest, sheet, dents.list, dent);
    expect(rest.getAttribute('position').array).toEqual(was);
    const now = own.getAttribute('position').array;
    const skin = rest.getAttribute('skinIndex');
    let moved = 0;
    for (let i = 0; i < skin.count; i++) {
      const same =
        now[i * 3] === was[i * 3] && now[i * 3 + 1] === was[i * 3 + 1] && now[i * 3 + 2] === was[i * 3 + 2];
      if (same) continue;
      moved++;
      expect(model.rigid[skin.getX(i)]).toBe(0);
    }
    expect(moved).toBeGreaterThan(100);
  });

  it('is the same whether the dents are pressed one by one or all at once, and its corners stay together', () => {
    const both = new Dents();
    const one = ownShape(rest);
    press(one, rest, sheet, both.list, both.add(box(0.4, 0.5, nose.max.z), BACK, 0.2));
    press(
      one,
      rest,
      sheet,
      both.list,
      both.add(box(-0.3, 0.7, nose.max.z - 0.3), { x: 0, y: -1, z: 0 }, 0.1),
    );
    const all = ownShape(rest);
    press(all, rest, sheet, both.list, null);
    expect(one.getAttribute('position').array).toEqual(all.getAttribute('position').array);
    expect(one.getAttribute('aDent').array).toEqual(all.getAttribute('aDent').array);
    const places = new Map<string, string>();
    const was = rest.getAttribute('position');
    const now = all.getAttribute('position');
    const key = (a: THREE.BufferAttribute | THREE.InterleavedBufferAttribute, i: number): string =>
      `${a.getX(i)} ${a.getY(i)} ${a.getZ(i)}`;
    const skin = rest.getAttribute('skinIndex');
    for (let i = 0; i < was.count; i++) {
      if (model.rigid[skin.getX(i)] === 1) continue;
      const before = places.get(key(was, i));
      if (before) expect(key(now, i)).toBe(before);
      else places.set(key(was, i), key(now, i));
    }
  });

  it('shares what does not change, and gives it back unharmed', () => {
    const own = ownShape(rest);
    expect(own.index).toBe(rest.index);
    expect(own.getAttribute('color')).toBe(rest.getAttribute('color'));
    freeShape(own);
    expect(Object.keys(own.attributes).sort()).toEqual(['aDent', 'normal', 'position']);
    expect(own.index).toBeNull();
    expect(rest.getAttribute('color')).toBeDefined();
  });

  it('a part can be cut out of it, round its own middle', () => {
    const bonnet = model.parts.find((p) => p.kind === 'bonnet');
    if (!bonnet) throw new Error('no bonnet');
    const cut = cutOut(rest, sheet, bonnet.bone, bonnet.box.getCenter(new THREE.Vector3()));
    cut.computeBoundingBox();
    const size = cut.boundingBox!.getSize(new THREE.Vector3());
    const whole = bonnet.box.getSize(new THREE.Vector3());
    expect(size.distanceTo(whole)).toBeLessThan(0.01);
    expect(cut.boundingBox!.getCenter(new THREE.Vector3()).length()).toBeLessThan(0.01);
  });
});
