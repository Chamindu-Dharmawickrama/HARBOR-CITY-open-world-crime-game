import * as THREE from 'three';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';

/**
 * Procedural street and park trees (geometry only; the prop library adds its attributes).
 * Broadleaf crowns are lumpy leaf clusters on visible branches: every cluster vertex is pushed
 * in or out by a hash of its direction (shared corners move together, so no cracks), its normal
 * points away from the crown centre (soft, cloud-like shading instead of facets) and its colour is
 * darker low in the crown and toward the trunk (baked occlusion). Conifers are tiers of drooping
 * cones with ragged hems. Each tree has a detailed near version and a cheap far one.
 */

export interface TreeParts {
  /** Bark geometry (trunk and branches). */
  wood: THREE.BufferGeometry;
  /** Foliage with per-vertex colours (attribute `color`, linear). */
  leaves: THREE.BufferGeometry;
}

/** Deterministic hash of two integers → [0, 1). */
function hash2(a: number, b: number): number {
  let h = Math.imul(a ^ 0x9e3779b9, 0x85ebca6b) ^ Math.imul(b + 0x632be59b, 0xc2b2ae35);
  h ^= h >>> 15;
  h = Math.imul(h, 0x27d4eb2f);
  h ^= h >>> 13;
  return (h >>> 0) / 4294967296;
}

/** Hash of a direction (quantised), so coincident vertices get the same value. */
function dirHash(x: number, y: number, z: number, salt: number): number {
  const qx = Math.round(x * 997);
  const qy = Math.round(y * 991);
  const qz = Math.round(z * 983);
  return hash2(qx * 73856093 + qy, qz * 19349663 + salt);
}

const tmpA = new THREE.Vector3();
const tmpB = new THREE.Vector3();

/** Tapered open cylinder from `a` (radius r0) to `b` (radius r1). */
export function limb(
  a: THREE.Vector3,
  b: THREE.Vector3,
  r0: number,
  r1: number,
  segments: number,
): THREE.BufferGeometry {
  const dir = tmpA.subVectors(b, a);
  const length = dir.length();
  const g = new THREE.CylinderGeometry(r1, r0, length, segments, 1, true);
  g.translate(0, length / 2, 0);
  const q = new THREE.Quaternion().setFromUnitVectors(new THREE.Vector3(0, 1, 0), dir.normalize());
  g.applyQuaternion(q);
  g.translate(a.x, a.y, a.z);
  return g;
}

interface Cluster {
  x: number;
  y: number;
  z: number;
  r: number;
}

/**
 * Leaf cluster: an icosphere with lumpy radius, normals blended from the cluster and crown
 * centres, colours shaded by height in the crown and depth toward the trunk.
 */
function cluster(
  c: Cluster,
  crown: THREE.Vector3,
  crownR: number,
  detail: number,
  base: THREE.Color,
  lift: THREE.Color,
  salt: number,
): THREE.BufferGeometry {
  const g = new THREE.IcosahedronGeometry(c.r, detail);
  const pos = g.getAttribute('position') as THREE.BufferAttribute;
  const normals = new Float32Array(pos.count * 3);
  const colors = new Float32Array(pos.count * 3);
  const col = new THREE.Color();
  for (let i = 0; i < pos.count; i++) {
    tmpA.fromBufferAttribute(pos, i).divideScalar(c.r);
    const bump = 0.78 + 0.42 * dirHash(tmpA.x, tmpA.y, tmpA.z, salt);
    tmpA.multiplyScalar(c.r * bump);
    const x = c.x + tmpA.x;
    const y = c.y + tmpA.y;
    const z = c.z + tmpA.z;
    pos.setXYZ(i, x, y, z);
    // Normal: mostly away from the crown centre, a little from the cluster's own.
    tmpB
      .set(x - crown.x, y - crown.y, z - crown.z)
      .normalize()
      .multiplyScalar(0.7);
    tmpB.addScaledVector(tmpA.normalize(), 0.3).normalize();
    normals.set([tmpB.x, tmpB.y, tmpB.z], i * 3);
    // Shade: low in the crown and close to the trunk is darker; sunny tops a little yellower.
    const height = THREE.MathUtils.clamp((y - (crown.y - crownR)) / (2 * crownR), 0, 1);
    const out = THREE.MathUtils.clamp(Math.hypot(x - crown.x, z - crown.z) / crownR, 0, 1);
    const shade = 0.45 + 0.4 * height + 0.25 * out;
    col.copy(base).lerp(lift, height * height * 0.6);
    const jitter = 0.9 + 0.2 * dirHash(tmpA.x, tmpA.y, tmpA.z, salt + 17);
    colors.set([col.r * shade * jitter, col.g * shade * jitter, col.b * shade * jitter], i * 3);
  }
  g.setAttribute('normal', new THREE.BufferAttribute(normals, 3));
  g.setAttribute('color', new THREE.BufferAttribute(colors, 3));
  g.deleteAttribute('uv');
  return g;
}

function merge(parts: THREE.BufferGeometry[]): THREE.BufferGeometry {
  const indexed = parts.map((g) => {
    if (!g.index) {
      const n = g.getAttribute('position').count;
      g.setIndex(Array.from({ length: n }, (_, i) => i));
    }
    g.deleteAttribute('uv');
    return g;
  });
  const merged = mergeGeometries(indexed, false);
  if (!merged) throw new Error('tree merge failed');
  return merged;
}

interface BroadleafSpec {
  trunk: number;
  trunkR: number;
  crownR: number;
  crownY: number;
  clusters: number;
  clusterR: number;
  base: number;
  lift: number;
  salt: number;
}

function broadleaf(s: BroadleafSpec, near: boolean): TreeParts {
  const crown = new THREE.Vector3(0.15, s.crownY, -0.1);
  const clusters: Cluster[] = [];
  // One crown top, a ring around the middle, a few lower ones; spread by hashes.
  const count = near ? s.clusters : Math.max(4, Math.round(s.clusters / 2));
  for (let i = 0; i < count; i++) {
    const h1 = hash2(s.salt, i * 3 + 1);
    const h2 = hash2(s.salt, i * 3 + 2);
    const h3 = hash2(s.salt, i * 3 + 3);
    if (i === 0) {
      clusters.push({
        x: crown.x,
        y: crown.y + s.crownR * 0.45,
        z: crown.z,
        r: s.clusterR * (near ? 1.05 : 1.3),
      });
      continue;
    }
    const a = (i / (count - 1)) * Math.PI * 2 + h1 * 0.8;
    const ring = s.crownR * (0.55 + 0.25 * h2);
    const dy = (h3 - 0.55) * s.crownR * 0.7;
    clusters.push({
      x: crown.x + Math.cos(a) * ring,
      y: crown.y + dy,
      z: crown.z + Math.sin(a) * ring,
      r: s.clusterR * (0.8 + 0.4 * h2) * (near ? 1 : 1.3),
    });
  }
  const base = new THREE.Color(s.base);
  const lift = new THREE.Color(s.lift);
  const leaves = merge(
    clusters.map((c, i) => cluster(c, crown, s.crownR, near ? 1 : 0, base, lift, s.salt * 31 + i)),
  );
  // Trunk in two slightly bent pieces, then branches up to the clusters.
  const segments = near ? 7 : 5;
  const knee = new THREE.Vector3(0.08, s.trunk * 0.55, -0.04);
  const top = new THREE.Vector3(0.15, s.trunk, -0.1);
  const wood: THREE.BufferGeometry[] = [
    limb(new THREE.Vector3(0, -0.1, 0), knee, s.trunkR * 1.15, s.trunkR * 0.95, segments),
    limb(knee, top, s.trunkR * 0.95, s.trunkR * 0.75, segments),
  ];
  if (near) {
    for (let i = 1; i < clusters.length; i += 1) {
      const c = clusters[i];
      const end = new THREE.Vector3(
        top.x + (c.x - top.x) * 0.75,
        top.y + (c.y - top.y) * 0.75,
        top.z + (c.z - top.z) * 0.75,
      );
      wood.push(limb(top, end, s.trunkR * 0.5, s.trunkR * 0.22, 5));
    }
    wood.push(
      limb(
        top,
        new THREE.Vector3(crown.x, crown.y + s.crownR * 0.3, crown.z),
        s.trunkR * 0.6,
        s.trunkR * 0.25,
        5,
      ),
    );
  }
  return { wood: merge(wood), leaves };
}

function conifer(near: boolean): TreeParts {
  const tiers = near ? 6 : 3;
  const height = 8.2;
  const trunkTop = 1.5;
  const base = new THREE.Color(0x203d24);
  const tip = new THREE.Color(0x3a5e35);
  const parts: THREE.BufferGeometry[] = [];
  const segments = near ? 14 : 8;
  for (let t = 0; t < tiers; t++) {
    const k = t / tiers;
    const y0 = trunkTop + (height - trunkTop - 1.2) * k;
    const r = 2.3 * (1 - k * 0.82);
    const h = (height - trunkTop) / tiers + 1.5;
    const g = new THREE.ConeGeometry(r, h, segments, 1, false);
    g.translate(0, y0 + h / 2, 0);
    const pos = g.getAttribute('position') as THREE.BufferAttribute;
    const normals = new Float32Array(pos.count * 3);
    const colors = new Float32Array(pos.count * 3);
    const col = new THREE.Color();
    for (let i = 0; i < pos.count; i++) {
      tmpA.fromBufferAttribute(pos, i);
      const rr = Math.hypot(tmpA.x, tmpA.z);
      const hem = rr > r * 0.5 && tmpA.y < y0 + 0.01 + h * 0.02;
      if (hem) {
        // Ragged, drooping hem: alternate long and short boughs.
        const ang = Math.atan2(tmpA.z, tmpA.x);
        const jag = 0.82 + 0.36 * dirHash(Math.cos(ang), t, Math.sin(ang), 5);
        tmpA.x *= jag;
        tmpA.z *= jag;
        tmpA.y -= 0.25 * jag;
        pos.setXYZ(i, tmpA.x, tmpA.y, tmpA.z);
      }
      tmpB.set(tmpA.x, rr * 0.6 + 0.3, tmpA.z).normalize();
      normals.set([tmpB.x, tmpB.y, tmpB.z], i * 3);
      const out = THREE.MathUtils.clamp(rr / r, 0, 1);
      const shade = 0.5 + 0.35 * out + 0.25 * k;
      col.copy(base).lerp(tip, out * 0.7);
      colors.set([col.r * shade, col.g * shade, col.b * shade], i * 3);
    }
    g.setAttribute('normal', new THREE.BufferAttribute(normals, 3));
    g.setAttribute('color', new THREE.BufferAttribute(colors, 3));
    parts.push(g);
  }
  const wood = limb(
    new THREE.Vector3(0, -0.1, 0),
    new THREE.Vector3(0, height * 0.8, 0),
    0.2,
    0.06,
    near ? 7 : 5,
  );
  return { wood, leaves: merge(parts) };
}

/** Tree variant 0 (large broadleaf), 1 (conifer) or 2 (small ornamental), near or far. */
export function buildTree(variant: number, near: boolean): TreeParts {
  if (variant === 1) return conifer(near);
  if (variant === 2) {
    return broadleaf(
      {
        trunk: 2.2,
        trunkR: 0.11,
        crownR: 1.75,
        crownY: 3.7,
        clusters: 6,
        clusterR: 1.05,
        base: 0x3f6a2a,
        lift: 0x7c9a3a,
        salt: 2,
      },
      near,
    );
  }
  return broadleaf(
    {
      trunk: 2.9,
      trunkR: 0.17,
      crownR: 2.7,
      crownY: 5.2,
      clusters: 9,
      clusterR: 1.55,
      base: 0x2f5a25,
      lift: 0x6d8f34,
      salt: 1,
    },
    near,
  );
}
