import * as THREE from 'three';
import type { VehicleDef } from '../vehicle-def';
import type { MeshWriter } from './mesh-writer';
import { SURFACE, VehicleGroup } from './mesh-writer';
import type { PaintScheme, WheelStyle } from './paint-scheme';

/** One wheel to draw: centre, outward side (+1 = +X face shows), bones. */
export interface WheelSpot {
  x: number;
  y: number;
  z: number;
  /** +1 or −1: which face is the visible outside; 0 = both (bikes). */
  out: 1 | -1 | 0;
  /** Bone that spins (tire, rim) and the bone that only steers/travels (brakes), or −1. */
  spinBone: number;
  hubBone: number;
  front: boolean;
}

type Profile = [number, number][];

/** A lathe whose profile is given for the +X face; mirrored (and reversed) for the −X face. */
function sideLathe(w: MeshWriter, profile: Profile, o: 1 | -1, c: WheelSpot, segments: number): void {
  const p: Profile = o > 0 ? profile : profile.map(([r, x]) => [r, -x] as [number, number]).reverse();
  w.latheX(p, c.x, c.y, c.z, segments);
}

function rimRadius(def: VehicleDef): number {
  const r = def.wheelRadius;
  if (def.kind === 'bike') return r - 0.075;
  if (r >= 0.45) return r - 0.16;
  return r - Math.min(0.13, Math.max(0.08, r * 0.3));
}

/** Detailed wheel: tire with rounded shoulders, styled rim, hub, brake disc and caliper. */
export function writeWheel(
  w: MeshWriter,
  def: VehicleDef,
  paint: PaintScheme,
  c: WheelSpot,
  near: boolean,
): void {
  const r = def.wheelRadius;
  const hw = def.wheelWidth / 2;
  const rim = rimRadius(def);
  // Sidewall height (bead to tread).
  const wall = r - rim;
  const segments = near ? (def.kind === 'bike' ? 26 : 24) : 10;
  w.set({ colour: 0x151516, surface: SURFACE.tire, bone: c.spinBone, group: VehicleGroup.paint, light: -1 });
  const tire: Profile = near
    ? [
        [rim + 0.004, -hw + 0.012],
        [rim + 0.25 * wall, -hw - 0.002],
        [r - 0.4 * wall, -hw - 0.009],
        [r - 0.12 * wall, -hw + 0.006],
        [r - 0.002, -hw + 0.026],
        [r, -hw * 0.3],
        [r, hw * 0.3],
        [r - 0.002, hw - 0.026],
        [r - 0.12 * wall, hw - 0.006],
        [r - 0.4 * wall, hw + 0.009],
        [rim + 0.25 * wall, hw + 0.002],
        [rim + 0.004, hw - 0.012],
      ]
    : [
        [rim, -hw + 0.01],
        [r, -hw + 0.02],
        [r, hw - 0.02],
        [rim, hw - 0.01],
      ];
  w.latheX(tire, c.x, c.y, c.z, segments);
  const faces: (1 | -1)[] = c.out === 0 ? [1, -1] : [c.out];
  for (const o of faces) {
    if (near) writeRimFace(w, def, paint, c, o, rim, hw, segments);
    else {
      // Far (and shadow) wheel: tyre band and a flat rim; the hub cap is lost at this range.
      w.set({ colour: paint.rim.colour, surface: paint.rim.surface, bone: c.spinBone });
      w.discX(c.x + o * (hw - 0.02), c.y, c.z, rim, segments, o);
    }
  }
}

function writeRimFace(
  w: MeshWriter,
  def: VehicleDef,
  paint: PaintScheme,
  c: WheelSpot,
  o: 1 | -1,
  rim: number,
  hw: number,
  segments: number,
): void {
  const style: WheelStyle = def.kind === 'bike' ? 'alloy5' : paint.wheel;
  const xf = hw - 0.012;
  const barrel = rim - 0.024;
  // Lip and dish (profile for the +X face, from the bead inward).
  w.set({
    colour: paint.rim.colour,
    surface: paint.rim.surface,
    bone: c.spinBone,
    group: VehicleGroup.paint,
  });
  sideLathe(
    w,
    [
      [rim + 0.006, xf - 0.012],
      [rim + 0.002, xf + 0.002],
      [rim - 0.012, xf + 0.003],
      [rim - 0.02, xf - 0.012],
      [barrel, xf - 0.03],
    ],
    o,
    c,
    segments,
  );
  // Barrel inside (faces the axle), dark.
  w.set({ colour: 0x3a3c3f, surface: SURFACE.steel });
  sideLathe(
    w,
    [
      [barrel, xf - 0.03],
      [barrel, -hw + 0.03],
    ],
    o,
    c,
    segments,
  );
  // Brake disc and caliper on the hub bone (they steer but do not spin).
  const brakeBone = c.hubBone >= 0 ? c.hubBone : c.spinBone;
  const disc = rim * 0.8;
  const xd = c.x + o * (xf - 0.075);
  if (def.kind !== 'bike' || c.front) {
    w.set({ colour: 0x7b7e82, surface: { rough: 0.38, metal: 0.9, coat: 0, paint: 0 }, bone: brakeBone });
    w.discX(xd, c.y, c.z, disc, 18, o);
    w.set({ colour: 0x3b3d40 });
    w.discX(xd + o * 0.012, c.y, c.z, disc * 0.42, 12, o);
    const a = c.front ? (Math.PI * 3) / 4 : Math.PI / 4;
    w.set({ colour: paint.caliper, surface: SURFACE.gloss, bone: brakeBone });
    w.box(
      xd + o * 0.012,
      c.y + Math.sin(a) * disc * 0.78,
      c.z - Math.cos(a) * disc * 0.78 * (c.front ? 1 : -1),
      0.05,
      0.1,
      0.1,
    );
  }
  // Spokes / face.
  w.set({ colour: paint.rim.colour, surface: paint.rim.surface, bone: c.spinBone });
  const hub = Math.max(0.05, rim * 0.28);
  const xs = c.x + o * (xf - 0.004);
  const spokes = (
    count: number,
    hubW: number,
    rimW: number,
    depth: number,
    dish: number,
    twin = false,
  ): void => {
    for (let i = 0; i < count; i++) {
      const base = (i / count) * Math.PI * 2;
      const offsets = twin ? [-0.08, 0.08] : [0];
      for (const off of offsets) {
        const a = base + off;
        const dirY = Math.sin(a);
        const dirZ = Math.cos(a);
        const perpY = Math.cos(a);
        const perpZ = -Math.sin(a);
        const r0 = hub * 0.9;
        const r1 = rim - 0.016;
        const xHub = xs + o * dish;
        const pts = [
          new THREE.Vector3(xHub - o * depth, c.y + dirY * r0 - perpY * hubW, c.z + dirZ * r0 - perpZ * hubW),
          new THREE.Vector3(xs - o * depth, c.y + dirY * r1 - perpY * rimW, c.z + dirZ * r1 - perpZ * rimW),
          new THREE.Vector3(xs - o * depth, c.y + dirY * r1 + perpY * rimW, c.z + dirZ * r1 + perpZ * rimW),
          new THREE.Vector3(xHub - o * depth, c.y + dirY * r0 + perpY * hubW, c.z + dirZ * r0 + perpZ * hubW),
        ];
        w.slab(pts, new THREE.Vector3(o, 0, 0), depth);
      }
    }
  };
  switch (style) {
    case 'alloy5':
      spokes(5, 0.03, 0.022, 0.026, 0.012, true);
      break;
    case 'alloy10':
      spokes(10, 0.018, 0.016, 0.022, 0.018);
      break;
    case 'star':
      spokes(5, 0.05, 0.02, 0.03, 0.02);
      break;
    case 'steel':
    case 'truck': {
      // Pressed steel dish with vent holes, hubcap.
      w.set({ colour: paint.rim.colour, surface: paint.rim.surface });
      sideLathe(
        w,
        [
          [barrel, xf - 0.03],
          [rim * 0.78, xf - 0.02],
          [rim * 0.62, xf - 0.012],
          [hub * 1.25, xf - 0.004],
          [hub * 1.1, xf + (style === 'truck' ? 0.03 : 0.004)],
        ],
        o,
        c,
        segments,
      );
      w.set({ colour: 0x101112, surface: SURFACE.rubberTrim });
      const holes = style === 'truck' ? 10 : 8;
      for (let i = 0; i < holes; i++) {
        const a = ((i + 0.5) / holes) * Math.PI * 2;
        const rr = rim * 0.7;
        const hx = c.x + o * (xf - 0.014);
        const hy = c.y + Math.sin(a) * rr;
        const hz = c.z + Math.cos(a) * rr;
        const s = rim * 0.075;
        w.slab(
          [
            new THREE.Vector3(hx, hy - s, hz - s),
            new THREE.Vector3(hx, hy - s, hz + s),
            new THREE.Vector3(hx, hy + s, hz + s),
            new THREE.Vector3(hx, hy + s, hz - s),
          ],
          new THREE.Vector3(o, 0, 0),
          0.002,
        );
      }
      break;
    }
  }
  // Hub: centre cap and lug nuts.
  w.set({ colour: style === 'truck' ? 0x9a9ea3 : 0x2c2e31, surface: SURFACE.alloy });
  const xc = c.x + o * (xf + (style === 'truck' ? 0.03 : 0.006));
  w.discX(xc, c.y, c.z, hub * (style === 'truck' ? 0.75 : 0.62), 12, o);
  w.set({ colour: 0xb8bcc0, surface: SURFACE.chrome });
  const nuts = style === 'truck' ? 8 : 5;
  for (let i = 0; i < nuts; i++) {
    const a = (i / nuts) * Math.PI * 2 + 0.3;
    const rr = hub * (style === 'truck' ? 0.95 : 0.78);
    w.box(xc - o * 0.002, c.y + Math.sin(a) * rr, c.z + Math.cos(a) * rr, 0.012, 0.018, 0.018);
  }
}
