import * as THREE from 'three';
import type { VehicleDef } from '../vehicle-def';
import { halfSection, sideXAt, type BodyBones, type BodyDetail } from './body-mesh';
import { monotoneCubic, type BodyShape } from './body-shape';
import type { MeshWriter } from './mesh-writer';
import { SURFACE, VehicleGroup } from './mesh-writer';
import type { Finish, PaintScheme } from './paint-scheme';
import { LightCode } from './vehicle-materials';

export const Z = new THREE.Vector3(0, 0, 1);
export const NZ = new THREE.Vector3(0, 0, -1);

export const LIGHT_COLOURS: Record<number, number> = {
  [LightCode.head]: 0xf6f8ff,
  [LightCode.tail]: 0xb3121b,
  [LightCode.reverse]: 0xf0f0f0,
  [LightCode.indicatorLeft]: 0xff8c14,
  [LightCode.indicatorRight]: 0xff8c14,
  [LightCode.barRed]: 0xff1a1a,
  [LightCode.barBlue]: 0x1f4dff,
  [LightCode.marker]: 0xffd36b,
};

/** Context shared by the detail writers. */
export interface DetailContext {
  w: MeshWriter;
  def: VehicleDef;
  s: BodyShape;
  d: BodyDetail;
  paint: PaintScheme;
  bones: BodyBones;
  near: boolean;
}

export function finish(w: MeshWriter, f: Finish, bone = 0): void {
  w.set({ colour: f.colour, surface: f.surface, bone, group: VehicleGroup.paint, light: -1 });
}

export function lamp(w: MeshWriter, code: number, colour?: number, bone = 0): void {
  w.set({
    colour: colour ?? LIGHT_COLOURS[code] ?? 0xffffff,
    surface: SURFACE.lens,
    bone,
    group: VehicleGroup.lights,
    light: code,
  });
}

export function rect(x0: number, y0: number, x1: number, y1: number, z: number): THREE.Vector3[] {
  return [
    new THREE.Vector3(x0, y0, z),
    new THREE.Vector3(x1, y0, z),
    new THREE.Vector3(x1, y1, z),
    new THREE.Vector3(x0, y1, z),
  ];
}

export function circle(cx: number, cy: number, z: number, r: number, n = 10): THREE.Vector3[] {
  const out: THREE.Vector3[] = [];
  for (let i = 0; i < n; i++) {
    const a = (i / n) * Math.PI * 2;
    out.push(new THREE.Vector3(cx + Math.cos(a) * r, cy + Math.sin(a) * r, z));
  }
  return out;
}

/** Half width of the end face at height y (front or rear). */
export function capHalfWidth(c: DetailContext, front: boolean, y: number): number {
  const half = halfSection(c.def, c.s, c.d, front ? c.s.zFront : c.s.zRear);
  return sideXAt(half, c.d.side.length, y);
}

export function deck(c: DetailContext, z: number): number {
  return monotoneCubic(c.s.deck, z);
}
