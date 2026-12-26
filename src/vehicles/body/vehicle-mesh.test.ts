import * as THREE from 'three';
import { describe, expect, it } from 'vitest';
import { ALL_VEHICLES } from '../../content/vehicles';
import { createLightMaterial, createVehicleMaterials, LightCode } from './vehicle-materials';
import { buildVehicleModel, triangleCount, VehicleGroup } from './vehicle-mesh';
import { VehicleView } from './vehicle-view';

const materials = createVehicleMaterials();

/** Share of triangles whose winding disagrees with their vertex normals (inside-out faces). */
function invertedShare(g: THREE.BufferGeometry): number {
  const pos = g.getAttribute('position');
  const nor = g.getAttribute('normal');
  const index = g.index as THREE.BufferAttribute;
  const a = new THREE.Vector3();
  const b = new THREE.Vector3();
  const c = new THREE.Vector3();
  const n = new THREE.Vector3();
  const face = new THREE.Vector3();
  let bad = 0;
  let total = 0;
  for (let t = 0; t < index.count; t += 3) {
    const i0 = index.getX(t);
    const i1 = index.getX(t + 1);
    const i2 = index.getX(t + 2);
    a.fromBufferAttribute(pos, i0);
    b.fromBufferAttribute(pos, i1);
    c.fromBufferAttribute(pos, i2);
    face.subVectors(c, b).cross(a.clone().sub(b));
    if (face.lengthSq() < 1e-12) continue;
    n.fromBufferAttribute(nor, i0).add(c.fromBufferAttribute(nor, i1)).add(b.fromBufferAttribute(nor, i2));
    total++;
    if (face.dot(n) < 0) bad++;
  }
  return bad / Math.max(1, total);
}

describe('procedural vehicle bodies', () => {
  it.each(ALL_VEHICLES.map((d) => [d.id, d] as const))('%s builds a valid skinned model', (_id, def) => {
    const model = buildVehicleModel(def);
    for (const g of [model.geometry, model.farGeometry]) {
      // Three material groups in order: paint, glass, lights.
      expect(g.groups.map((x) => x.materialIndex)).toEqual([
        VehicleGroup.paint,
        VehicleGroup.glass,
        VehicleGroup.lights,
      ]);
      const skin = g.getAttribute('skinIndex');
      for (let i = 0; i < skin.count; i++) expect(skin.getX(i)).toBeLessThan(model.bones.length);
      // Faces wind the way their normals point (no inside-out panels).
      expect(invertedShare(g)).toBeLessThan(0.01);
      // Lights carry their codes; head and tail lamps exist.
      const codes = new Set(Array.from(g.getAttribute('aLight').array as Int8Array));
      expect(codes.has(LightCode.head)).toBe(true);
      expect(codes.has(LightCode.tail)).toBe(true);
      if (def.lightBar) expect(codes.has(LightCode.barRed)).toBe(true);
    }
    const wheels = def.kind === 'boat' ? 0 : def.kind === 'bike' ? 2 : 4;
    expect(model.wheelBones).toHaveLength(wheels);
    expect(model.hubBones).toHaveLength(wheels);
    expect(model.doors).toHaveLength(def.kind === 'car' ? (def.style === 'bus' ? 2 : def.doors) : 0);
    expect(model.steering !== null).toBe(def.kind === 'car');
    // Body fits its spec (bounding box roughly the size of the vehicle).
    const g = model.geometry;
    g.computeBoundingBox();
    const size = (g.boundingBox as THREE.Box3).getSize(new THREE.Vector3());
    expect(size.z).toBeGreaterThan(def.length * 0.9);
    expect(size.z).toBeLessThan(def.length * 1.25);
    expect(size.x).toBeLessThan(def.width * 1.35);
    expect(size.y).toBeLessThan(def.height * 1.6);
    // Budgets: the far level is a fraction of the near one.
    const near = triangleCount(model.geometry);
    const far = triangleCount(model.farGeometry);
    expect(near).toBeLessThan(26000);
    expect(far).toBeLessThan(def.kind === 'boat' ? near * 0.8 : near * 0.4);
  });

  it('panels that can be dented are small enough to crumple on one side only (REG-V05)', () => {
    const def = ALL_VEHICLES.find((d) => d.id === 'meridian');
    if (!def) throw new Error('meridian');
    const { wreckGeometry, rigid } = buildVehicleModel(def);
    const position = wreckGeometry.getAttribute('position');
    const skin = wreckGeometry.getAttribute('skinIndex');
    const { index } = wreckGeometry;
    let widest = 0;
    for (let i = 0; i < index!.count; i += 3) {
      const ids = [0, 1, 2].map((k) => index!.getX(i + k));
      if (rigid[skin.getX(ids[0])] === 1) continue;
      const xs = ids.map((id) => position.getX(id));
      widest = Math.max(widest, Math.max(...xs) - Math.min(...xs));
    }
    expect(widest).toBeLessThanOrEqual(0.4 + 1e-6);
  });

  it('caches per model; views animate doors, wheels and steering, switch detail, go copy-on-write when dented', () => {
    const def = ALL_VEHICLES.find((d) => d.id === 'meridian');
    if (!def) throw new Error('meridian');
    const a = buildVehicleModel(def);
    expect(buildVehicleModel(def)).toBe(a);
    const view = new VehicleView(a, def, materials, 0x112233, 7);
    expect(view.mesh.geometry).toBe(a.farGeometry);
    expect(view.shadowCaster.geometry).toBe(a.farGeometry);
    view.setDetail(true);
    expect(view.mesh.geometry).toBe(a.geometry);
    expect((view.mesh.material as THREE.Material[])[1]).toBe(materials.glass);
    view.setDetail(false);
    expect((view.mesh.material as THREE.Material[])[1]).toBe(materials.farGlass);
    view.setDetail(true);
    view.doorTarget[0] = 1;
    for (let i = 0; i < 60; i++) view.update(1 / 60);
    expect(view.doorOpen[0]).toBe(1);
    const door = view.bones[a.doors[0]?.bone ?? 0];
    expect(Math.abs(door.quaternion.y)).toBeGreaterThan(0.4);
    const at = new THREE.Vector3(0, 0.5, 2.2);
    view.dent(new THREE.Box3(at, at), new THREE.Vector3(0, 0, -1), 0.2);
    expect(view.shapeDue).toBe(true);
    // One mesh at a time: the shown one, then the shadow's.
    view.refreshShape();
    expect(view.mesh.geometry).not.toBe(a.geometry);
    expect(view.shapeDue).toBe(true);
    view.refreshShape();
    expect(view.shapeDue).toBe(false);
    const geometry = view.dentedGeometry();
    expect(geometry).not.toBe(a.geometry);
    expect(view.dentedGeometry()).toBe(geometry);
    expect(view.mesh.geometry).toBe(geometry);
    expect(view.shadowCaster.geometry).not.toBe(a.farGeometry);
    // Only places and light are its own; the rest is shared with the model.
    for (const name of ['color', 'aSurf', 'skinIndex', 'skinWeight', 'aLight'])
      expect(geometry.getAttribute(name)).toBe(a.geometry.getAttribute(name));
    view.repaint(0x445566);
    expect(view.dented).toBe(false);
    expect(view.hasOwnShape).toBe(false);
    expect(view.mesh.geometry).toBe(a.geometry);
    expect(view.shadowCaster.geometry).toBe(a.farGeometry);
    view.setGlass('shattered');
    expect((view.mesh.material as THREE.Material[])[1]).toBe(materials.hidden);
    view.setBurnt();
    expect((view.mesh.material as THREE.Material[])[0]).toBe(materials.burnt);
    view.dispose();
  });

  it('each vehicle owns its paint colour; the hub steers while the wheel spins', () => {
    const def = ALL_VEHICLES.find((d) => d.id === 'brisa');
    if (!def) throw new Error('brisa');
    const model = buildVehicleModel(def);
    const a = new VehicleView(model, def, materials, 0xff0000, 1);
    const b = new VehicleView(model, def, materials, 0x0000ff, 2);
    expect(a.paint).not.toBe(b.paint);
    expect(a.paint.paintUniforms.uPaint.value.equals(b.paint.paintUniforms.uPaint.value)).toBe(false);
    // The far shell's single-sided paint shares the near paint's uniforms.
    expect(a.farPaint.paintUniforms).toBe(a.paint.paintUniforms);
    expect(a.farPaint.side).toBe(THREE.FrontSide);
    expect((a.mesh.material as THREE.Material[])[0]).toBe(a.farPaint);
    a.setDetail(true);
    expect((a.mesh.material as THREE.Material[])[0]).toBe(a.paint);
    a.setDetail(false);
    expect((a.mesh.material as THREE.Material[])[0]).toBe(a.farPaint);
    const wheels = [0, 1, 2, 3].map((i) => ({
      hx: model.bones[model.hubBones[i]].x,
      hy: def.wheelRadius + 0.2,
      hz: model.bones[model.hubBones[i]].z,
      suspensionLength: 0.2,
      steer: i < 2 ? 0.4 : 0,
      rotation: 1.2,
      was: { suspensionLength: 0.2, steer: 0, rotation: 1 },
      detached: false,
      flat: false,
    }));
    a.updateWheels(wheels as unknown as Parameters<VehicleView['updateWheels']>[0], 1);
    const hub = a.bones[model.hubBones[0]];
    const spin = a.bones[model.wheelBones[0]];
    expect(hub.quaternion.y).toBeCloseTo(Math.sin(0.2), 5);
    expect(hub.quaternion.x).toBeCloseTo(0, 5);
    expect(spin.quaternion.x).toBeCloseTo(Math.sin(0.6), 5);
    const steering = model.steering;
    if (!steering) throw new Error('steering');
    expect(a.bones[steering.bone].quaternion.w).toBeLessThan(0.99);
    // Whatever changes is drawn, also when it is only one thing: straight ahead again, a flat tyre, no wheel.
    const draw = (): void =>
      a.updateWheels(wheels as unknown as Parameters<VehicleView['updateWheels']>[0], 1);
    wheels[0].steer = 0;
    draw();
    expect(hub.quaternion.y).toBeCloseTo(0, 5);
    expect(a.bones[steering.bone].quaternion.w).toBeCloseTo(1, 5);
    wheels[0].flat = true;
    draw();
    expect(spin.scale.x).toBeCloseTo(0.86, 5);
    wheels[0].detached = true;
    draw();
    expect(spin.scale.x).toBeLessThan(0.001);
    a.dispose();
    b.dispose();
  });

  it('light material exposes per-vehicle uniforms', () => {
    const a = createLightMaterial();
    const b = createLightMaterial();
    a.uniforms.uBrake.value = 1;
    expect(b.uniforms.uBrake.value).toBe(0);
  });
});
