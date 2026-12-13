import * as THREE from 'three';
import type { CityLayout, DistrictId } from '../world/gen/types';

/** A security camera on a building corner, looking out over the street. */
export interface CctvCamera {
  readonly x: number;
  readonly y: number;
  readonly z: number;
  /** Facing (rad, 0 = +Z) and half field of view. */
  readonly yaw: number;
  readonly fov: number;
}

export const CCTV = {
  /** Mounting height above the building base (m). */
  height: 4.6,
  fov: 0.75,
  /** One building in this many (tall enough) gets a camera. */
  every: 5,
  max: 48,
} as const;

/**
 * Deterministic camera placement: on the first convex corner of every N-th building of at least
 * 8 m in the given districts, looking diagonally out from the corner.
 */
export function placeCctv(layout: CityLayout, districts: readonly DistrictId[]): CctvCamera[] {
  const out: CctvCamera[] = [];
  let n = 0;
  for (const b of layout.buildings) {
    if (!districts.includes(b.district) || b.height < 8) continue;
    if (n++ % CCTV.every !== 0) continue;
    const fp = b.tiers[0]?.footprint;
    if (!fp || fp.length < 3) continue;
    const a = fp[fp.length - 1];
    const c = fp[0];
    const d = fp[1];
    if (!a || !c || !d) continue;
    // Outward bisector at corner c of a CCW polygon (x, z maths orientation): away from both edges.
    const e1x = c.x - a.x;
    const e1z = c.z - a.z;
    const e2x = c.x - d.x;
    const e2z = c.z - d.z;
    const l1 = Math.hypot(e1x, e1z) || 1;
    const l2 = Math.hypot(e2x, e2z) || 1;
    const ox = e1x / l1 + e2x / l2;
    const oz = e1z / l1 + e2z / l2;
    const ol = Math.hypot(ox, oz);
    if (ol < 0.2) continue;
    out.push({
      x: c.x + (ox / ol) * 0.35,
      y: b.baseY + CCTV.height,
      z: c.z + (oz / ol) * 0.35,
      yaw: Math.atan2(ox, oz),
      fov: CCTV.fov,
    });
    if (out.length >= CCTV.max) break;
  }
  return out;
}

/** All cameras as one instanced mesh (a small housing with a red standby light). */
export function createCctvMesh(cameras: readonly CctvCamera[]): THREE.InstancedMesh {
  const geo = new THREE.BoxGeometry(0.22, 0.2, 0.45);
  geo.translate(0, 0, 0.18);
  const mat = new THREE.MeshStandardMaterial({
    name: 'cctv',
    color: 0xd9dadc,
    roughness: 0.5,
    emissive: 0x330000,
  });
  const mesh = new THREE.InstancedMesh(geo, mat, Math.max(1, cameras.length));
  const m = new THREE.Matrix4();
  const q = new THREE.Quaternion();
  const e = new THREE.Euler();
  const s = new THREE.Vector3(1, 1, 1);
  const p = new THREE.Vector3();
  cameras.forEach((c, i) => {
    e.set(0.35, c.yaw, 0, 'YXZ');
    q.setFromEuler(e);
    p.set(c.x, c.y, c.z);
    m.compose(p, q, s);
    mesh.setMatrixAt(i, m);
  });
  mesh.count = cameras.length;
  mesh.castShadow = false;
  return mesh;
}
