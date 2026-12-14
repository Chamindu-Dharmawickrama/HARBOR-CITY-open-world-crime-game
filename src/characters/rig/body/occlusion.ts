import * as THREE from 'three';
import type { MeshBuilder } from './mesh-builder';

/** Body part ids (vertex tags): occluders never darken their own part or attached parts. */
export const PART = {
  torso: 1,
  neck: 2,
  head: 3,
  hair: 4,
  armL: 5,
  armR: 6,
  handL: 7,
  handR: 8,
  legL: 9,
  legR: 10,
  footL: 11,
  footR: 12,
  eyes: 13,
  ears: 14,
  skirt: 15,
  brows: 16,
} as const;

/** Occluder groups (the pelvis is apart from the torso: the thighs start inside it). */
export const GROUP = { torso: 1, head: 2, armL: 4, armR: 8, legL: 16, legR: 32, pelvis: 64 } as const;

/** Groups each part ignores (itself and what it is attached to). */
const IGNORED: Record<number, number> = {
  [PART.torso]: GROUP.torso | GROUP.pelvis,
  [PART.neck]: GROUP.torso | GROUP.head,
  [PART.head]: GROUP.head,
  [PART.hair]: GROUP.head,
  [PART.eyes]: GROUP.head,
  [PART.ears]: GROUP.head,
  [PART.brows]: GROUP.head,
  [PART.armL]: GROUP.armL,
  [PART.armR]: GROUP.armR,
  [PART.handL]: GROUP.armL,
  [PART.handR]: GROUP.armR,
  [PART.legL]: GROUP.legL | GROUP.pelvis,
  [PART.legR]: GROUP.legR | GROUP.pelvis,
  [PART.footL]: GROUP.legL,
  [PART.footR]: GROUP.legR,
  [PART.skirt]: GROUP.torso | GROUP.pelvis | GROUP.legL | GROUP.legR,
};

/** A capsule that shadows nearby surfaces (rest pose, model space). */
export interface Occluder {
  a: THREE.Vector3;
  b: THREE.Vector3;
  r: number;
  group: number;
}

const pos = new THREE.Vector3();
const nrm = new THREE.Vector3();
/** Per occluder: a (xyz), b − a (xyz), 1/|b − a|², r, group. */
const STRIDE = 9;
let packed = new Float64Array(16 * STRIDE);

/**
 * Bakes ambient occlusion into the vertices (stored in aSurf.w, applied to indirect light) from
 * analytic capsule occluders: each contributes its solid angle weighted by how much the surface
 * faces it (armpits, between the legs, under the chin and the inner arms darken). The ground
 * adds a little toward the feet.
 */
export function bakeOcclusion(
  builder: MeshBuilder,
  occluders: readonly Occluder[],
  groundFade: number,
): void {
  if (packed.length < occluders.length * STRIDE) packed = new Float64Array(occluders.length * STRIDE);
  for (let i = 0; i < occluders.length; i++) {
    const o = occluders[i];
    const k = i * STRIDE;
    const dx = o.b.x - o.a.x;
    const dy = o.b.y - o.a.y;
    const dz = o.b.z - o.a.z;
    const len2 = dx * dx + dy * dy + dz * dz;
    packed[k] = o.a.x;
    packed[k + 1] = o.a.y;
    packed[k + 2] = o.a.z;
    packed[k + 3] = dx;
    packed[k + 4] = dy;
    packed[k + 5] = dz;
    packed[k + 6] = len2 > 0 ? 1 / len2 : 0;
    packed[k + 7] = o.r;
    packed[k + 8] = o.group;
  }
  const count = occluders.length;
  for (let v = 0; v < builder.vertexCount; v++) {
    builder.position(v, pos);
    builder.normal(v, nrm);
    const ignored = IGNORED[builder.part(v)] ?? 0;
    let occ = 0;
    for (let i = 0; i < count; i++) {
      const k = i * STRIDE;
      if (ignored & packed[k + 8]) continue;
      const px = pos.x - packed[k];
      const py = pos.y - packed[k + 1];
      const pz = pos.z - packed[k + 2];
      const abx = packed[k + 3];
      const aby = packed[k + 4];
      const abz = packed[k + 5];
      const t = Math.min(1, Math.max(0, (px * abx + py * aby + pz * abz) * packed[k + 6]));
      // From the surface to the nearest point on the axis.
      const cx = abx * t - px;
      const cy = aby * t - py;
      const cz = abz * t - pz;
      const d2 = cx * cx + cy * cy + cz * cz;
      const r = packed[k + 7];
      if (d2 <= r * r) {
        // Inside an occluder (an inner arm against the chest): darker the deeper it sits.
        occ += 0.3 + 0.3 * (1 - Math.sqrt(d2) / r);
        continue;
      }
      const along = cx * nrm.x + cy * nrm.y + cz * nrm.z;
      if (along <= 0) continue;
      // Solid-angle falloff of a sphere (widened for the capsule's length) × facing.
      const dist = Math.sqrt(d2);
      occ += ((along / dist) * r * r * 1.35) / d2;
    }
    let ao = 1 - Math.min(0.62, occ * 0.85);
    // Ground contact: soles and ankles a little darker.
    if (groundFade > 0) ao *= 0.82 + 0.18 * Math.min(1, Math.max(0, pos.y / groundFade));
    builder.setOcclusion(v, ao);
    // A share of it in the albedo too, so it reads under direct light.
    builder.shade(v, 0.82 + 0.18 * ao);
  }
}
