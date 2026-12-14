import * as THREE from 'three';
import { clamp01 } from '../../../core/math';

/** Up to four bone influences of one vertex (weights are normalised when the vertex is added). */
export class Skin {
  readonly bones = new Int16Array(4);
  readonly weights = new Float32Array(4);
  count = 0;

  set(bone: number): this {
    this.count = 1;
    this.bones[0] = bone;
    this.weights[0] = 1;
    return this;
  }

  /** Adds weight to a bone (merging with an existing entry; the smallest entry is dropped past 4). */
  add(bone: number, weight: number): this {
    if (weight <= 0) return this;
    for (let i = 0; i < this.count; i++) {
      if (this.bones[i] === bone) {
        this.weights[i] += weight;
        return this;
      }
    }
    if (this.count < 4) {
      this.bones[this.count] = bone;
      this.weights[this.count] = weight;
      this.count++;
      return this;
    }
    let min = 0;
    for (let i = 1; i < 4; i++) if (this.weights[i] < this.weights[min]) min = i;
    if (this.weights[min] < weight) {
      this.bones[min] = bone;
      this.weights[min] = weight;
    }
    return this;
  }

  /** Moves a fraction `t` of the whole weight onto `bone` (the rest keeps its proportions). */
  blendTo(bone: number, t: number): this {
    const k = clamp01(t);
    if (k <= 0) return this;
    for (let i = 0; i < this.count; i++) this.weights[i] *= 1 - k;
    return this.add(bone, k);
  }

  copy(from: Skin): this {
    this.count = from.count;
    this.bones.set(from.bones);
    this.weights.set(from.weights);
    return this;
  }
}

/** Surface response: roughness, skin (subsurface wrap) and cloth sheen, each 0..1. */
export interface Surface {
  readonly rough: number;
  readonly skin: number;
  readonly sheen: number;
}

/** One sampled point of a sweep (written by the part's sample function). */
export interface SweepPoint {
  x: number;
  y: number;
  z: number;
  /** sRGB colour 0..1. */
  r: number;
  g: number;
  b: number;
  surface: Surface;
  readonly skin: Skin;
}

export function sweepPoint(): SweepPoint {
  return { x: 0, y: 0, z: 0, r: 1, g: 1, b: 1, surface: { rough: 0.8, skin: 0, sheen: 0 }, skin: new Skin() };
}

export interface SweepSpec {
  /** Body part id (ambient-occlusion occluders skip their own part). */
  part: number;
  /** Ring parameters along the sweep (a repeated value makes a hard edge, e.g. a sleeve hem). */
  vs: readonly number[];
  /** Points per ring. */
  segments: number;
  /** Angle of point j (default uniform, 0 = front, π/2 = the character's left). */
  angle?: (j: number, segments: number) => number;
  /** Writes the point of ring `ring` (parameter v) at angle `a` (point `j` of the ring). */
  sample(v: number, ring: number, a: number, out: SweepPoint, j: number): void;
  /**
   * Close the first / last ring with a fan to its centre pushed out by `dome` (metres), or to a
   * point the function writes (it receives a copy of the ring's first point).
   */
  capStart?: number | ((out: SweepPoint) => void);
  capEnd?: number | ((out: SweepPoint) => void);
}

const p = sweepPoint();
const ab = new THREE.Vector3();
const ac = new THREE.Vector3();
const fn = new THREE.Vector3();

/**
 * Accumulates one character mesh (positions, smooth normals per part, sRGB vertex colours,
 * surface attributes, ambient occlusion and four skin weights per vertex) and packs it into a
 * compact BufferGeometry.
 */
export class MeshBuilder {
  private pos = new Float32Array(3 * 2048);
  private nrm = new Float32Array(3 * 2048);
  private col = new Float32Array(3 * 2048);
  private surf = new Float32Array(4 * 2048);
  private skinI = new Uint8Array(4 * 2048);
  private skinW = new Float32Array(4 * 2048);
  private partOf = new Uint8Array(2048);
  private idx = new Uint32Array(4096 * 3);
  vertexCount = 0;
  indexCount = 0;
  private partVertexStart = 0;
  private partIndexStart = 0;

  /** Starts a new part: normals are smoothed within a part only. */
  beginPart(): void {
    this.partVertexStart = this.vertexCount;
    this.partIndexStart = this.indexCount;
  }

  addVertex(pt: SweepPoint, part: number): number {
    const v = this.vertexCount;
    if (v >= this.partOf.length) this.growVertices();
    this.pos[v * 3] = pt.x;
    this.pos[v * 3 + 1] = pt.y;
    this.pos[v * 3 + 2] = pt.z;
    this.col[v * 3] = pt.r;
    this.col[v * 3 + 1] = pt.g;
    this.col[v * 3 + 2] = pt.b;
    this.surf[v * 4] = pt.surface.rough;
    this.surf[v * 4 + 1] = pt.surface.skin;
    this.surf[v * 4 + 2] = pt.surface.sheen;
    this.surf[v * 4 + 3] = 1;
    this.partOf[v] = part;
    const s = pt.skin;
    let sum = 0;
    for (let i = 0; i < s.count; i++) sum += s.weights[i];
    for (let i = 0; i < 4; i++) {
      const has = i < s.count && sum > 0;
      this.skinI[v * 4 + i] = has ? s.bones[i] : 0;
      this.skinW[v * 4 + i] = has ? s.weights[i] / sum : 0;
    }
    if (sum <= 0) this.skinW[v * 4] = 1;
    this.vertexCount++;
    return v;
  }

  addTri(a: number, b: number, c: number): void {
    if (this.indexCount + 3 > this.idx.length) {
      const next = new Uint32Array(this.idx.length * 2);
      next.set(this.idx);
      this.idx = next;
    }
    this.idx[this.indexCount++] = a;
    this.idx[this.indexCount++] = b;
    this.idx[this.indexCount++] = c;
  }

  /** Position of vertex v. */
  position(v: number, out: THREE.Vector3): THREE.Vector3 {
    return out.set(this.pos[v * 3], this.pos[v * 3 + 1], this.pos[v * 3 + 2]);
  }

  normal(v: number, out: THREE.Vector3): THREE.Vector3 {
    return out.set(this.nrm[v * 3], this.nrm[v * 3 + 1], this.nrm[v * 3 + 2]);
  }

  part(v: number): number {
    return this.partOf[v];
  }

  setOcclusion(v: number, ao: number): void {
    this.surf[v * 4 + 3] = ao;
  }

  /** Multiplies the colour of vertex v. */
  shade(v: number, k: number): void {
    this.col[v * 3] *= k;
    this.col[v * 3 + 1] *= k;
    this.col[v * 3 + 2] *= k;
  }

  /**
   * A tube (or closed blob) of rings: ring i at parameter vs[i], `segments` points around.
   * Triangles are oriented outward (checked against the part's centroid).
   */
  sweep(spec: SweepSpec): void {
    this.beginPart();
    const n = spec.segments;
    const rings = spec.vs.length;
    const first = this.vertexCount;
    for (let i = 0; i < rings; i++) {
      const v = spec.vs[i];
      for (let j = 0; j < n; j++) {
        const a = spec.angle ? spec.angle(j, n) : (j / n) * Math.PI * 2;
        spec.sample(v, i, a, p, j);
        this.addVertex(p, spec.part);
      }
    }
    for (let i = 0; i + 1 < rings; i++) {
      // Rings at the same parameter are a hard edge (no faces between them).
      if (spec.vs[i] === spec.vs[i + 1]) continue;
      for (let j = 0; j < n; j++) {
        const j1 = (j + 1) % n;
        const a = first + i * n + j;
        const b = first + i * n + j1;
        const c = first + (i + 1) * n + j;
        const d = first + (i + 1) * n + j1;
        this.addTri(a, c, b);
        this.addTri(b, c, d);
      }
    }
    if (spec.capStart !== undefined) this.cap(spec, first, spec.capStart, true);
    if (spec.capEnd !== undefined) this.cap(spec, first + (rings - 1) * n, spec.capEnd, false);
    this.orientPart();
    this.smoothNormals();
  }

  private cap(
    spec: SweepSpec,
    ringStart: number,
    dome: number | ((out: SweepPoint) => void),
    start: boolean,
  ): void {
    const n = spec.segments;
    let cx = 0;
    let cy = 0;
    let cz = 0;
    for (let j = 0; j < n; j++) {
      cx += this.pos[(ringStart + j) * 3];
      cy += this.pos[(ringStart + j) * 3 + 1];
      cz += this.pos[(ringStart + j) * 3 + 2];
    }
    cx /= n;
    cy /= n;
    cz /= n;
    // Outward axis: away from the neighbouring ring's centre.
    const other = start ? ringStart + n : ringStart - n;
    let ox = 0;
    let oy = 0;
    let oz = 0;
    for (let j = 0; j < n; j++) {
      ox += this.pos[(other + j) * 3];
      oy += this.pos[(other + j) * 3 + 1];
      oz += this.pos[(other + j) * 3 + 2];
    }
    ox = cx - ox / n;
    oy = cy - oy / n;
    oz = cz - oz / n;
    const len = Math.sqrt(ox * ox + oy * oy + oz * oz) || 1;
    // Centre vertex takes the attributes of the ring's first point (nearest is fine for caps).
    const v0 = ringStart;
    const push = typeof dome === 'number' ? dome : 0;
    p.x = cx + (ox / len) * push;
    p.y = cy + (oy / len) * push;
    p.z = cz + (oz / len) * push;
    p.r = this.col[v0 * 3];
    p.g = this.col[v0 * 3 + 1];
    p.b = this.col[v0 * 3 + 2];
    p.surface = { rough: this.surf[v0 * 4], skin: this.surf[v0 * 4 + 1], sheen: this.surf[v0 * 4 + 2] };
    p.skin.count = 0;
    for (let k = 0; k < 4; k++) p.skin.add(this.skinI[v0 * 4 + k], this.skinW[v0 * 4 + k]);
    if (typeof dome === 'function') dome(p);
    const centre = this.addVertex(p, spec.part);
    for (let j = 0; j < n; j++) {
      const a = ringStart + j;
      const b = ringStart + ((j + 1) % n);
      if (start) this.addTri(centre, a, b);
      else this.addTri(centre, b, a);
    }
  }

  /** Flips the current part's triangles if most of them face its centroid. */
  orientPart(): void {
    const v0 = this.partVertexStart;
    const v1 = this.vertexCount;
    if (v1 <= v0) return;
    let cx = 0;
    let cy = 0;
    let cz = 0;
    for (let v = v0; v < v1; v++) {
      cx += this.pos[v * 3];
      cy += this.pos[v * 3 + 1];
      cz += this.pos[v * 3 + 2];
    }
    const k = 1 / (v1 - v0);
    cx *= k;
    cy *= k;
    cz *= k;
    let outward = 0;
    for (let t = this.partIndexStart; t < this.indexCount; t += 3) {
      this.faceNormal(t, fn);
      const a = this.idx[t];
      outward +=
        fn.x * (this.pos[a * 3] - cx) + fn.y * (this.pos[a * 3 + 1] - cy) + fn.z * (this.pos[a * 3 + 2] - cz);
    }
    if (outward >= 0) return;
    for (let t = this.partIndexStart; t < this.indexCount; t += 3) {
      const b = this.idx[t + 1];
      this.idx[t + 1] = this.idx[t + 2];
      this.idx[t + 2] = b;
    }
  }

  /** Area-weighted smooth normals over the current part. */
  smoothNormals(): void {
    const v0 = this.partVertexStart;
    this.nrm.fill(0, v0 * 3, this.vertexCount * 3);
    for (let t = this.partIndexStart; t < this.indexCount; t += 3) {
      this.faceNormal(t, fn); // length = 2 × area
      for (let c = 0; c < 3; c++) {
        const v = this.idx[t + c];
        this.nrm[v * 3] += fn.x;
        this.nrm[v * 3 + 1] += fn.y;
        this.nrm[v * 3 + 2] += fn.z;
      }
    }
    for (let v = v0; v < this.vertexCount; v++) {
      const x = this.nrm[v * 3];
      const y = this.nrm[v * 3 + 1];
      const z = this.nrm[v * 3 + 2];
      const len = Math.sqrt(x * x + y * y + z * z);
      if (len > 1e-12) {
        this.nrm[v * 3] = x / len;
        this.nrm[v * 3 + 1] = y / len;
        this.nrm[v * 3 + 2] = z / len;
      } else this.nrm[v * 3 + 1] = 1;
    }
  }

  private faceNormal(t: number, out: THREE.Vector3): THREE.Vector3 {
    const a = this.idx[t];
    const b = this.idx[t + 1];
    const c = this.idx[t + 2];
    ab.set(
      this.pos[b * 3] - this.pos[a * 3],
      this.pos[b * 3 + 1] - this.pos[a * 3 + 1],
      this.pos[b * 3 + 2] - this.pos[a * 3 + 2],
    );
    ac.set(
      this.pos[c * 3] - this.pos[a * 3],
      this.pos[c * 3 + 1] - this.pos[a * 3 + 1],
      this.pos[c * 3 + 2] - this.pos[a * 3 + 2],
    );
    return out.crossVectors(ab, ac);
  }

  /**
   * Softens the shading seam where two separately swept parts meet (thighs into the pelvis, arms
   * into the shoulders, the neck into the torso): each vertex of either part within `radius` of
   * the other part (between heights y0 and y1) moves its normal and occlusion toward the nearest
   * vertex of the other part, so the two surfaces shade as one across the crease. Colours stay
   * (a neckline must not smear into the neck).
   */
  blendSeam(partA: number, partB: number, radius: number, y0: number, y1: number): void {
    const a: number[] = [];
    const b: number[] = [];
    for (let v = 0; v < this.vertexCount; v++) {
      const y = this.pos[v * 3 + 1];
      if (y < y0 || y > y1) continue;
      if (this.partOf[v] === partA) a.push(v);
      else if (this.partOf[v] === partB) b.push(v);
    }
    if (a.length === 0 || b.length === 0) return;
    // Sorted by height, each search scans only the band |dy| < radius.
    const byY = (p: number, q: number): number => this.pos[p * 3 + 1] - this.pos[q * 3 + 1];
    a.sort(byY);
    b.sort(byY);
    const pairs: number[] = [];
    this.nearestPairs(a, b, radius, pairs);
    this.nearestPairs(b, a, radius, pairs);
    // Blend from the unmodified values (pairs refer to both parts), then write.
    const out = new Float32Array((pairs.length / 3) * 4);
    for (let i = 0, j = 0; i < pairs.length; i += 3, j += 4) {
      const v = pairs[i];
      const o = pairs[i + 1];
      const t = 1 - pairs[i + 2] / radius;
      const w = 0.5 * t * t * (3 - 2 * t);
      const nx = this.nrm[v * 3] + (this.nrm[o * 3] - this.nrm[v * 3]) * w;
      const ny = this.nrm[v * 3 + 1] + (this.nrm[o * 3 + 1] - this.nrm[v * 3 + 1]) * w;
      const nz = this.nrm[v * 3 + 2] + (this.nrm[o * 3 + 2] - this.nrm[v * 3 + 2]) * w;
      const len = Math.sqrt(nx * nx + ny * ny + nz * nz) || 1;
      out[j] = nx / len;
      out[j + 1] = ny / len;
      out[j + 2] = nz / len;
      out[j + 3] = this.surf[v * 4 + 3] + (this.surf[o * 4 + 3] - this.surf[v * 4 + 3]) * w;
    }
    for (let i = 0, j = 0; i < pairs.length; i += 3, j += 4) {
      const v = pairs[i];
      this.nrm[v * 3] = out[j];
      this.nrm[v * 3 + 1] = out[j + 1];
      this.nrm[v * 3 + 2] = out[j + 2];
      this.surf[v * 4 + 3] = out[j + 3];
    }
  }

  /** For each vertex of `from` (sorted by y), the nearest of `to` (sorted by y) within radius. */
  private nearestPairs(
    from: readonly number[],
    to: readonly number[],
    radius: number,
    pairs: number[],
  ): void {
    const r2 = radius * radius;
    let lo = 0;
    for (const v of from) {
      const x = this.pos[v * 3];
      const y = this.pos[v * 3 + 1];
      const z = this.pos[v * 3 + 2];
      while (lo < to.length && this.pos[to[lo] * 3 + 1] < y - radius) lo++;
      let best = -1;
      let bestD = r2;
      for (let k = lo; k < to.length; k++) {
        const o = to[k];
        const dy = this.pos[o * 3 + 1] - y;
        if (dy > radius) break;
        const dx = this.pos[o * 3] - x;
        const dz = this.pos[o * 3 + 2] - z;
        const d = dx * dx + dy * dy + dz * dz;
        if (d < bestD) {
          bestD = d;
          best = o;
        }
      }
      if (best >= 0) pairs.push(v, best, Math.sqrt(bestD));
    }
  }

  /**
   * Packs the mesh: f32 positions, i8 normals, u8 sRGB colours (`color`), u8 surface
   * (`aSurf`: roughness, skin, sheen, occlusion), u8 skin indices, u8 skin weights summing to
   * exactly 255, u16/u32 indices.
   */
  build(): THREE.BufferGeometry {
    const n = this.vertexCount;
    const geometry = new THREE.BufferGeometry();
    geometry.setAttribute('position', new THREE.BufferAttribute(this.pos.slice(0, n * 3), 3));
    const normals = new Int8Array(n * 3);
    for (let i = 0; i < n * 3; i++) normals[i] = Math.round(Math.max(-1, Math.min(1, this.nrm[i])) * 127);
    geometry.setAttribute('normal', new THREE.BufferAttribute(normals, 3, true));
    const colours = new Uint8Array(n * 3);
    for (let i = 0; i < n * 3; i++) colours[i] = Math.round(clamp01(this.col[i]) * 255);
    geometry.setAttribute('color', new THREE.BufferAttribute(colours, 3, true));
    const surf = new Uint8Array(n * 4);
    for (let i = 0; i < n * 4; i++) surf[i] = Math.round(clamp01(this.surf[i]) * 255);
    geometry.setAttribute('aSurf', new THREE.BufferAttribute(surf, 4, true));
    geometry.setAttribute('skinIndex', new THREE.BufferAttribute(this.skinI.slice(0, n * 4), 4));
    const weights = new Uint8Array(n * 4);
    for (let v = 0; v < n; v++) {
      let total = 0;
      let biggest = 0;
      for (let k = 0; k < 4; k++) {
        const w = Math.round(this.skinW[v * 4 + k] * 255);
        weights[v * 4 + k] = w;
        total += w;
        if (w > weights[v * 4 + biggest]) biggest = k;
      }
      weights[v * 4 + biggest] += 255 - total;
    }
    geometry.setAttribute('skinWeight', new THREE.BufferAttribute(weights, 4, true));
    const index =
      n > 65535
        ? this.idx.slice(0, this.indexCount)
        : Uint16Array.from(this.idx.subarray(0, this.indexCount));
    geometry.setIndex(new THREE.BufferAttribute(index, 1));
    geometry.computeBoundingBox();
    geometry.computeBoundingSphere();
    return geometry;
  }

  private growVertices(): void {
    const cap = this.partOf.length * 2;
    const grow = <T extends Float32Array | Uint8Array>(a: T, k: number): T => {
      const next = new (a.constructor as new (n: number) => T)(cap * k);
      next.set(a);
      return next;
    };
    this.pos = grow(this.pos, 3);
    this.nrm = grow(this.nrm, 3);
    this.col = grow(this.col, 3);
    this.surf = grow(this.surf, 4);
    this.skinI = grow(this.skinI, 4);
    this.skinW = grow(this.skinW, 4);
    this.partOf = grow(this.partOf, 1);
  }
}
