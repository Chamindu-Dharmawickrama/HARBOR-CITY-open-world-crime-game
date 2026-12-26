import * as THREE from 'three';
import type { VehicleDef } from '../vehicle-def';
import { USUAL_SEAT, type SeatRoom } from '../../characters/anim/sitting';
import { greenFront, greenRear, greenY, roofAt, type BodyShape } from './body-shape';
import type { MeshWriter } from './mesh-writer';
import { SURFACE, VehicleGroup } from './mesh-writer';
import type { Finish, PaintScheme } from './paint-scheme';
import { LightCode } from './vehicle-materials';

/** Steering wheel pose (vehicle frame): hub centre and the column axis (pointing at the driver). */
export interface SteeringPose {
  x: number;
  y: number;
  z: number;
  /** Tilt of the column from horizontal (rad). */
  tilt: number;
}

/** A low seat leans back this much more per metre (rad), and the steering wheel is this much closer per metre. */
const LOW = { lean: 1.4, closer: 0.6 } as const;

/** The steering wheel for a seated driver: where the hands of the sitDrive clip are, lower over a low seat. */
export function steeringPose(s: BodyShape): SteeringPose {
  const bus = s.boxy && s.belt < s.sill + (s.roof - s.sill) * 0.4;
  return {
    x: s.seat.x,
    y: s.seat.y + (bus ? 0.55 : USUAL_SEAT.wheel.y) - s.seat.low,
    z: s.seat.z + (bus ? 0.5 : USUAL_SEAT.wheel.z) - s.seat.low * LOW.closer,
    tilt: bus ? 0.35 : 0.42,
  };
}

/** The room the driver has, for the pose. */
export function driverRoom(s: BodyShape): SeatRoom {
  const wheel = steeringPose(s);
  return {
    hips: USUAL_SEAT.hips - s.seat.low,
    lean: s.seat.low * LOW.lean,
    roof: roofAt(s.green, s.seat.x + 0.09) - s.seat.y,
    legs: USUAL_SEAT.legs,
    wheel: { y: wheel.y - s.seat.y, z: wheel.z - s.seat.z },
  };
}

function finish(w: MeshWriter, f: Finish, bone = 0): void {
  w.set({ colour: f.colour, surface: f.surface, bone, group: VehicleGroup.paint, light: -1 });
}

/** A seat: cushion, reclined backrest and headrest, at (x, root y, z) facing +Z; `low`: lower than usual (m). */
function seat(
  w: MeshWriter,
  x: number,
  y: number,
  z: number,
  width: number,
  headrest: boolean,
  low = 0,
): void {
  y -= low;
  w.box(x, y + 0.2, z - 0.08, width, 0.11, 0.5);
  w.box(x, y + 0.27, z + 0.12, width * 0.98, 0.05, 0.1);
  // The backrest turns about its lower edge.
  const lean = 0.22 + low * LOW.lean;
  const up = (length: number, tilt: number): THREE.Matrix4 =>
    new THREE.Matrix4()
      .makeTranslation(x, y + 0.227 + Math.cos(lean) * length, z - 0.295 - Math.sin(lean) * length)
      .multiply(new THREE.Matrix4().makeRotationX(-tilt));
  w.orientedBox(up(0.3, lean), width, 0.6, 0.11);
  if (headrest) w.orientedBox(up(0.7, lean - 0.04), width * 0.55, 0.16, 0.08);
}

/**
 * Cabin interior seen through the glass: floor, dashboard with instrument hood and screen, the
 * steering wheel (on `steeringBone`), front seats, rear bench or bus rows, console, parcel shelf.
 */
export function writeInterior(
  w: MeshWriter,
  def: VehicleDef,
  s: BodyShape,
  paint: PaintScheme,
  steeringBone: number,
): void {
  const g = s.green;
  const floor = s.seat.y;
  const inner = g.hwBase - 0.06;
  const zFront = greenFront(g, 0);
  const bus = def.style === 'bus';
  // The cabin sees little of the sky.
  w.ao = 0.3;
  // Floor (carpet) across the cabin.
  finish(w, { colour: 0x151517, surface: SURFACE.fabric });
  const zr = s.bed ? s.bed.z1 + 0.05 : g.zBaseRear + 0.05;
  w.flatQuad(
    new THREE.Vector3(-inner, floor, zr),
    new THREE.Vector3(-inner, floor, zFront),
    new THREE.Vector3(inner, floor, zFront),
    new THREE.Vector3(inner, floor, zr),
  );
  // Dashboard: main body under the windscreen, rounded lip toward the cabin.
  const dashTop = Math.min(s.belt + 0.04, greenY(g, 0.06) + 0.02);
  const dashBack = s.seat.z + (bus ? 0.75 : 0.62);
  finish(w, paint.dash);
  w.box(
    0,
    (dashTop + floor + 0.3) / 2,
    (dashBack + zFront) / 2 + 0.02,
    inner * 2,
    dashTop - floor - 0.3,
    zFront - dashBack + 0.04,
  );
  w.box(0, dashTop - 0.05, dashBack - 0.02, inner * 2, 0.1, 0.06);
  w.box(0, (floor + dashTop) / 2 - 0.1, dashBack + 0.12, 0.3, dashTop - floor - 0.25, 0.2);
  // Instrument hood over the gauges and a centre screen (dim glow).
  const steer = steeringPose(s);
  w.box(steer.x, dashTop + 0.03, dashBack + 0.08, 0.36, 0.06, 0.18);
  w.set({ colour: 0x0e1622, surface: SURFACE.gloss });
  w.box(steer.x, dashTop - 0.03, dashBack + 0.0, 0.3, 0.07, 0.01);
  w.set({ colour: 0x6fa8ff, surface: SURFACE.lens, group: VehicleGroup.lights, light: LightCode.marker });
  w.box(steer.x - 0.07, dashTop - 0.03, dashBack - 0.004, 0.08, 0.04, 0.004);
  w.box(steer.x + 0.07, dashTop - 0.03, dashBack - 0.004, 0.08, 0.04, 0.004);
  if (!bus) w.box(0, dashTop - 0.09, dashBack + 0.035, 0.18, 0.1, 0.006);
  // Steering wheel: rim, spokes and hub on its own bone; column to the dash.
  finish(w, { colour: 0x141415, surface: SURFACE.leather }, steeringBone);
  const radius = bus ? 0.24 : 0.185;
  const axis = new THREE.Vector3(0, Math.sin(steer.tilt), -Math.cos(steer.tilt)).normalize();
  const up = new THREE.Vector3(0, Math.cos(steer.tilt), Math.sin(steer.tilt)).normalize();
  const right = new THREE.Vector3(1, 0, 0);
  const centre = new THREE.Vector3(steer.x, steer.y, steer.z);
  const point = (a: number, r: number): THREE.Vector3 =>
    centre
      .clone()
      .addScaledVector(right, Math.cos(a) * r)
      .addScaledVector(up, Math.sin(a) * r);
  const segments = 14;
  for (let i = 0; i < segments; i++) {
    const a0 = (i / segments) * Math.PI * 2;
    const a1 = ((i + 1) / segments) * Math.PI * 2;
    w.tube(point(a0, radius), point(a1, radius), 0.016, 6, false);
  }
  for (const a of [0, Math.PI, -Math.PI / 2]) w.tube(centre, point(a, radius), 0.012, 5, false);
  w.tube(centre.clone().addScaledVector(axis, 0.03), centre.clone().addScaledVector(axis, -0.03), 0.05, 10);
  finish(w, paint.dash);
  w.tube(centre.clone().addScaledVector(axis, -0.03), centre.clone().addScaledVector(axis, -0.3), 0.035, 8);
  // Seats.
  finish(w, paint.seat);
  const seatW = Math.min(0.5, inner - 0.08);
  seat(w, s.seat.x, floor, s.seat.z, seatW, true, s.seat.low);
  if (bus) {
    // Rows of double seats down both sides, facing forward.
    for (let z = s.seat.z - 1.3; z > s.zRear + 1.0; z -= 0.85) {
      for (const side of [1, -1]) seat(w, side * (inner - 0.48), floor + 0.05, z, 0.85, false);
    }
    w.ao = 1;
    return;
  }
  seat(w, -s.seat.x, floor, s.seat.z, seatW, true, s.seat.low);
  // Centre console between the front seats.
  finish(w, paint.dash);
  w.box(0, floor + 0.18, s.seat.z + 0.05, 0.2, 0.36, 0.7);
  finish(w, paint.seat);
  for (const row of s.rearRows) {
    if (s.boxy && def.livery !== 'none') continue;
    // Keep the bench and its headrests inside the rear glass.
    const glassZ = (y: number): number => greenRear(g, (y - g.yBase) / (g.yRoofEdge - g.yBase));
    const z = s.boxy ? row : Math.max(row, glassZ(floor + 0.95) + 0.5);
    seat(w, 0, floor, z, inner * 2 - 0.1, false);
    for (const x of [-s.seat.x, s.seat.x]) {
      const head = new THREE.Matrix4()
        .makeTranslation(x, floor + 0.86, z - 0.42)
        .multiply(new THREE.Matrix4().makeRotationX(-0.18));
      w.orientedBox(head, 0.26, 0.14, 0.08);
    }
  }
  if (s.boxy) {
    // Bulkhead behind the cab (cargo and emergency boxes).
    const zB = (s.rearRows[0] ?? s.seat.z) - 0.55;
    finish(w, { colour: 0x2d2f33, surface: SURFACE.plastic });
    w.flatQuad(
      new THREE.Vector3(inner, floor, zB),
      new THREE.Vector3(-inner, floor, zB),
      new THREE.Vector3(-inner, s.roof - 0.08, zB),
      new THREE.Vector3(inner, s.roof - 0.08, zB),
    );
  } else if (!s.bed && def.style !== 'hatch') {
    // Parcel shelf under the rear window.
    finish(w, { colour: 0x1a1a1c, surface: SURFACE.fabric });
    const z0 = (s.rearRows[0] ?? s.seat.z - 0.6) - 0.45;
    const y = s.belt - 0.01;
    w.flatQuad(
      new THREE.Vector3(-inner, y, g.zBaseRear + 0.02),
      new THREE.Vector3(-inner, y, z0),
      new THREE.Vector3(inner, y, z0),
      new THREE.Vector3(inner, y, g.zBaseRear + 0.02),
    );
  }
  w.ao = 1;
}
