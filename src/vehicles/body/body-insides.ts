import type { VehicleDef } from '../vehicle-def';
import { halfSection, type BodyBones, type BodyDetail } from './body-mesh';
import { bonnetSpan, monotoneCubic, planHalfWidth, type BodyShape } from './body-shape';
import { SURFACE, VehicleGroup, type MeshWriter } from './mesh-writer';
import type { PaintScheme } from './paint-scheme';

/** Depth of the engine bay under the bonnet, and how far behind the skin the bumper beams lie (m). */
const BAY_DEPTH = 0.26;
const BEHIND = 0.07;

/**
 * What shows once a part has come off: the engine bay under the bonnet, beams behind the bumpers and, in the coarse
 * mesh that has no cabin, dark walls behind the doors. Hidden while everything is in its place.
 */
export function writeInsides(
  w: MeshWriter,
  def: VehicleDef,
  s: BodyShape,
  d: BodyDetail,
  paint: PaintScheme,
  bones: BodyBones,
  near: boolean,
): void {
  const dark = { colour: 0x101113, surface: SURFACE.rubberTrim };
  const pen = (colour: number, surface: (typeof SURFACE)[keyof typeof SURFACE]): void => {
    w.set({ colour, surface, bone: 0, group: VehicleGroup.paint, light: -1 });
  };
  w.ao = 0.45;
  if (bones.bonnet > 0) writeEngineBay(w, def, s, d, near);
  for (const front of [true, false]) {
    if ((front ? bones.bumperFront : bones.bumperRear) === 0) continue;
    const [y0, y1] = front ? s.bumperFront : s.bumperRear;
    const out = front ? 1 : -1;
    const z = front ? s.zFront - s.bumperDepth : s.zRear + s.bumperDepth;
    const hw = planHalfWidth(s, z) * (1 - s.tuck * 0.5);
    // A dark wall across the hole (not to its rim: it would stick out of a dented nose), and the beam before it.
    pen(dark.colour, dark.surface);
    w.box(0, (y0 + y1) / 2 + 0.035, z - out * 0.02, hw * 1.72, y1 - y0, 0.02);
    pen(0x4a4e53, SURFACE.steel);
    w.box(0, y0 + (y1 - y0) * 0.55, z + out * (s.bumperDepth * 0.35), hw * 1.7, 0.1, 0.05);
  }
  if (!near) {
    pen(dark.colour, dark.surface);
    for (const { z0, z1 } of s.doors) {
      const y1 = s.roof - 0.12;
      for (const side of [1, -1])
        w.box(
          side * (s.green.hwRoof - BEHIND - 0.03),
          (s.sill + y1) / 2,
          (z0 + z1) / 2,
          0.02,
          y1 - s.sill,
          z1 - z0 + 0.06,
          0b11,
        );
    }
    // The underside of the bonnet: the coarse skin has one side only.
    if (bones.bonnet > 0) {
      const { z0, z1 } = bonnetSpan(s);
      const x = bonnetRim(def, s, d, (z0 + z1) / 2)[0] - 0.02;
      w.set({ colour: 0x191a1c, surface: SURFACE.rubberTrim, bone: bones.bonnet });
      const y = (z: number): number => monotoneCubic(s.deck, z) - s.crown - 0.012;
      w.flatQuad(
        { x: -x, y: y(z0), z: z0 },
        { x, y: y(z0), z: z0 },
        { x, y: y(z1), z: z1 },
        { x: -x, y: y(z1), z: z1 },
      );
    }
  }
  w.ao = 1;
  pen(paint.trim.colour, SURFACE.rubberTrim);
}

/** The edge of the bonnet at z: half its width, and its height. */
function bonnetRim(def: VehicleDef, s: BodyShape, d: BodyDetail, z: number): readonly [number, number] {
  return halfSection(def, s, d, z)[d.side.length + d.corner.length - 1];
}

/** A dark tub with the engine in it. */
function writeEngineBay(w: MeshWriter, def: VehicleDef, s: BodyShape, d: BodyDetail, near: boolean): void {
  const { z0, z1 } = bonnetSpan(s);
  const steps = near ? 4 : 2;
  w.set({ colour: 0x0e0f10, surface: SURFACE.rubberTrim, bone: 0, group: VehicleGroup.paint, light: -1 });
  const at = (k: number): { x: number; y: number; z: number; floor: number } => {
    const z = z0 + ((z1 - z0) * k) / steps;
    const [x, y] = bonnetRim(def, s, d, z);
    return { x, y: y - 0.004, z, floor: y - BAY_DEPTH };
  };
  for (let k = 0; k < steps; k++) {
    const p = at(k);
    const q = at(k + 1);
    // Floor, then the two sides, facing inward.
    w.flatQuad(
      { x: -p.x, y: p.floor, z: p.z },
      { x: -q.x, y: q.floor, z: q.z },
      { x: q.x, y: q.floor, z: q.z },
      { x: p.x, y: p.floor, z: p.z },
    );
    w.flatQuad(
      { x: p.x, y: p.y, z: p.z },
      { x: p.x, y: p.floor, z: p.z },
      { x: q.x, y: q.floor, z: q.z },
      { x: q.x, y: q.y, z: q.z },
    );
    w.flatQuad(
      { x: -q.x, y: q.y, z: q.z },
      { x: -q.x, y: q.floor, z: q.z },
      { x: -p.x, y: p.floor, z: p.z },
      { x: -p.x, y: p.y, z: p.z },
    );
  }
  const back = at(0);
  const front = at(steps);
  w.flatQuad(
    { x: -back.x, y: back.y, z: back.z },
    { x: -back.x, y: back.floor, z: back.z },
    { x: back.x, y: back.floor, z: back.z },
    { x: back.x, y: back.y, z: back.z },
  );
  w.flatQuad(
    { x: front.x, y: front.y, z: front.z },
    { x: front.x, y: front.floor, z: front.z },
    { x: -front.x, y: front.floor, z: front.z },
    { x: -front.x, y: front.y, z: front.z },
  );
  // The engine, its cover, battery, air filter and the radiator's top.
  const mid = (z0 + z1) / 2;
  const top = bonnetRim(def, s, d, mid)[1] - 0.05;
  const length = z1 - z0;
  const block = Math.min(0.5, length * 0.55);
  const wide = Math.min(0.62, back.x);
  w.set({ colour: 0x3b3e42, surface: SURFACE.steel });
  w.box(0, top - 0.12, mid - 0.02, wide, 0.16, block);
  if (!near) return;
  w.set({ colour: 0x17181a, surface: SURFACE.plastic });
  w.box(0, top - 0.03, mid - 0.02, wide * 0.72, 0.03, block * 0.8);
  w.set({ colour: 0x77221c, surface: SURFACE.plastic });
  w.box(0, top - 0.012, mid - 0.02, wide * 0.3, 0.008, block * 0.18);
  w.set({ colour: 0x202327, surface: SURFACE.plastic });
  w.box(back.x * 0.72, top - 0.1, z0 + length * 0.22, 0.2, 0.15, Math.min(0.24, length * 0.4));
  w.box(-back.x * 0.7, top - 0.08, z0 + length * 0.4, 0.24, 0.14, Math.min(0.3, length * 0.45));
  w.set({ colour: 0x8d9196, surface: SURFACE.steel });
  w.box(back.x * 0.66, top - 0.02, z0 + length * 0.22, 0.02, 0.02, 0.02);
  w.box(back.x * 0.78, top - 0.02, z0 + length * 0.22, 0.02, 0.02, 0.02);
  w.box(0, front.y - 0.07, z1 - 0.05, front.x * 1.5, 0.05, 0.05);
}
