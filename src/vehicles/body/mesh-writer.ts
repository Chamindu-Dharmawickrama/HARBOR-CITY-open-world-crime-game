import * as THREE from 'three';

/** Material groups of a vehicle mesh (index into the material array). */
export const VehicleGroup = { paint: 0, glass: 1, lights: 2 } as const;
export type VehicleGroupIndex = (typeof VehicleGroup)[keyof typeof VehicleGroup];

/**
 * Surface response of a part, baked per vertex into `aSurf` (u8 ×4, normalised): roughness,
 * metalness, clear coat, and the paint slot (1 = takes the vehicle's paint colour; in the glass
 * group the 4th channel is the glass opacity instead).
 */
export interface Surface {
  readonly rough: number;
  readonly metal: number;
  readonly coat: number;
  readonly paint: number;
}

export const SURFACE = {
  /** Body paint under a clear coat (colour from the vehicle's paint uniform). */
  paint: { rough: 0.42, metal: 0.35, coat: 1, paint: 1 },
  /** Fixed-colour livery paint (police doors, stripes) under the same clear coat. */
  livery: { rough: 0.42, metal: 0.15, coat: 1, paint: 0 },
  plastic: { rough: 0.62, metal: 0, coat: 0, paint: 0 },
  /** Textured black trim (bumper inserts, cladding, wiper arms). */
  rubberTrim: { rough: 0.8, metal: 0, coat: 0, paint: 0 },
  gloss: { rough: 0.18, metal: 0, coat: 0.6, paint: 0 },
  chrome: { rough: 0.1, metal: 1, coat: 0, paint: 0 },
  alloy: { rough: 0.28, metal: 0.85, coat: 0.3, paint: 0 },
  steel: { rough: 0.45, metal: 0.8, coat: 0, paint: 0 },
  tire: { rough: 0.88, metal: 0, coat: 0, paint: 0 },
  fabric: { rough: 0.95, metal: 0, coat: 0, paint: 0 },
  leather: { rough: 0.55, metal: 0, coat: 0, paint: 0 },
  lens: { rough: 0.08, metal: 0, coat: 0.8, paint: 0 },
  plate: { rough: 0.45, metal: 0.3, coat: 0, paint: 0 },
} as const satisfies Record<string, Surface>;

/** Glass panels: tint in the vertex colour, opacity (at normal incidence) in the 4th channel. */
export function glassSurface(opacity: number): Surface {
  return { rough: 0.04, metal: 0, coat: 0, paint: opacity };
}

/** Pen state: everything a vertex takes from the part being drawn. */
export interface Pen {
  colour: number;
  surface: Surface;
  bone: number;
  group: VehicleGroupIndex;
  /** Lamp code (see LightCode) or −1. */
  light: number;
}

class Grow<T extends Float32Array | Uint8Array | Int8Array | Uint32Array> {
  length = 0;
  constructor(
    public array: T,
    private readonly make: (n: number) => T,
  ) {}
  push(v: number): void {
    if (this.length === this.array.length) {
      const next = this.make(this.array.length * 2);
      next.set(this.array);
      this.array = next;
    }
    this.array[this.length++] = v;
  }
  slice(): T {
    return this.array.slice(0, this.length) as T;
  }
}

const v0 = new THREE.Vector3();
const v1 = new THREE.Vector3();
const v2 = new THREE.Vector3();
const nrm = new THREE.Vector3();

/**
 * Accumulates an indexed, rigidly skinned vehicle mesh: position, normal, sRGB colour (u8),
 * `aSurf` (u8 ×4), one bone per vertex and a lamp code, with triangles sorted into the three
 * material groups. Primitives take the current pen (colour, surface, bone, group, lamp).
 */
export class MeshWriter {
  readonly pen: Pen = { colour: 0xffffff, surface: SURFACE.paint, bone: 0, group: 0, light: -1 };
  /**
   * Ambient occlusion baked into the colour's alpha (1 = open sky): the cabin and wheel wells
   * see little of the sky, so their ambient and reflections are dimmed. Set, draw, reset.
   */
  ao = 1;
  private readonly pos = new Grow(new Float32Array(4096), (n) => new Float32Array(n));
  private readonly nor = new Grow(new Float32Array(4096), (n) => new Float32Array(n));
  private readonly col = new Grow(new Uint8Array(4096), (n) => new Uint8Array(n));
  private readonly surf = new Grow(new Uint8Array(4096), (n) => new Uint8Array(n));
  private readonly bone = new Grow(new Uint8Array(1024), (n) => new Uint8Array(n));
  private readonly lamp = new Grow(new Int8Array(1024), (n) => new Int8Array(n));
  private readonly indices = [0, 1, 2].map(() => new Grow(new Uint32Array(4096), (n) => new Uint32Array(n)));

  get vertexCount(): number {
    return this.bone.length;
  }

  /** Sets pen fields (unspecified fields keep their value). */
  set(p: Partial<Pen>): this {
    Object.assign(this.pen, p);
    return this;
  }

  /** Runs `draw` with a temporary pen and restores the previous one. */
  with(p: Partial<Pen>, draw: () => void): void {
    const saved = { ...this.pen };
    Object.assign(this.pen, p);
    draw();
    Object.assign(this.pen, saved);
  }

  vertex(x: number, y: number, z: number, nx: number, ny: number, nz: number): number {
    const p = this.pen;
    this.pos.push(x);
    this.pos.push(y);
    this.pos.push(z);
    const len = Math.sqrt(nx * nx + ny * ny + nz * nz) || 1;
    this.nor.push(nx / len);
    this.nor.push(ny / len);
    this.nor.push(nz / len);
    // sRGB bytes (the materials convert to linear): keeps dark trims from banding.
    this.col.push((p.colour >> 16) & 255);
    this.col.push((p.colour >> 8) & 255);
    this.col.push(p.colour & 255);
    this.col.push(Math.round(clamp01(this.ao) * 255));
    const s = p.surface;
    this.surf.push(Math.round(clamp01(s.rough) * 255));
    this.surf.push(Math.round(clamp01(s.metal) * 255));
    this.surf.push(Math.round(clamp01(s.coat) * 255));
    this.surf.push(Math.round(clamp01(s.paint) * 255));
    this.bone.push(p.bone);
    this.lamp.push(p.light);
    return this.bone.length - 1;
  }

  /**
   * Hands the pieces written since vertex `from` (each a set of triangles that hang together) to other bones:
   * `pick` gets the box around a piece and its bone.
   */
  rebind(from: number, pick: (box: THREE.Box3, bone: number) => number): void {
    const count = this.vertexCount - from;
    const root = Array.from({ length: count }, (_, i) => i);
    const find = (i: number): number => {
      while (root[i] !== i) i = root[i] = root[root[i]];
      return i;
    };
    for (const { array, length } of this.indices)
      for (let i = 0; i < length; i += 3) {
        if (array[i] < from) continue;
        const a = find(array[i] - from);
        root[find(array[i + 1] - from)] = a;
        root[find(array[i + 2] - from)] = a;
      }
    const boxes = new Map<number, THREE.Box3>();
    const pos = this.pos.array;
    for (let i = 0; i < count; i++) {
      const r = find(i);
      let box = boxes.get(r);
      if (!box) boxes.set(r, (box = new THREE.Box3()));
      const o = (from + i) * 3;
      box.expandByPoint(v0.set(pos[o], pos[o + 1], pos[o + 2]));
    }
    const bone = this.bone.array;
    const bones = new Map([...boxes].map(([r, box]) => [r, pick(box, bone[from + r])]));
    for (let i = 0; i < count; i++) bone[from + i] = bones.get(find(i)) ?? bone[from + i];
  }

  /**
   * Cuts edges that run farther than `longest` (m) across the vehicle, until none is left: a strip from one side to the
   * other could not crumple at one end only. Two triangles that share an edge get the same new corner.
   */
  splitAcross(longest: number): void {
    for (const list of this.indices) {
      const middles = new Map<number, number>();
      for (let again = true; again;) {
        again = false;
        const { array, length } = list;
        const old = array.slice(0, length);
        list.length = 0;
        const wide = (a: number, b: number): number =>
          Math.abs(this.pos.array[a * 3] - this.pos.array[b * 3]);
        const add = (a: number, b: number, c: number): void => {
          list.push(a);
          list.push(b);
          list.push(c);
        };
        for (let i = 0; i < old.length; i += 3) {
          // Turned so that the widest edge is a-b.
          let [a, b, c] = [old[i], old[i + 1], old[i + 2]];
          if (wide(b, c) > wide(a, b) && wide(b, c) >= wide(c, a)) [a, b, c] = [b, c, a];
          else if (wide(c, a) > wide(a, b)) [a, b, c] = [c, a, b];
          if (wide(a, b) <= longest) {
            add(a, b, c);
            continue;
          }
          again = true;
          const key = Math.min(a, b) * 0x10000 + Math.max(a, b);
          let m = middles.get(key);
          if (m === undefined) middles.set(key, (m = this.between(a, b)));
          add(a, m, c);
          add(m, b, c);
        }
      }
    }
  }

  /** A new corner in the middle between two. */
  private between(a: number, b: number): number {
    for (const { list, size, unit } of [
      { list: this.pos, size: 3, unit: false },
      { list: this.nor, size: 3, unit: true },
      { list: this.col, size: 4, unit: false },
      { list: this.surf, size: 4, unit: false },
    ]) {
      const at = (i: number): number => (list.array[a * size + i] + list.array[b * size + i]) / 2;
      const mean = Array.from({ length: size }, (_, i) => at(i));
      const l = unit ? Math.hypot(...mean) || 1 : 1;
      for (const value of mean) list.push(value / l);
    }
    this.bone.push(this.bone.array[a]);
    this.lamp.push(this.lamp.array[a]);
    return this.bone.length - 1;
  }

  tri(a: number, b: number, c: number): void {
    const list = this.indices[this.pen.group];
    list.push(a);
    list.push(b);
    list.push(c);
  }

  /** Quad a-b-c-d (counter-clockwise seen from the front). */
  quad(a: number, b: number, c: number, d: number): void {
    this.tri(a, b, c);
    this.tri(a, c, d);
  }

  /** Flat-shaded triangle from three points (CCW from the front). */
  flatTri(a: THREE.Vector3Like, b: THREE.Vector3Like, c: THREE.Vector3Like): void {
    faceNormal(a, b, c, nrm);
    const i = this.vertex(a.x, a.y, a.z, nrm.x, nrm.y, nrm.z);
    const j = this.vertex(b.x, b.y, b.z, nrm.x, nrm.y, nrm.z);
    const k = this.vertex(c.x, c.y, c.z, nrm.x, nrm.y, nrm.z);
    this.tri(i, j, k);
  }

  /** Flat-shaded planar quad (CCW from the front). */
  flatQuad(a: THREE.Vector3Like, b: THREE.Vector3Like, c: THREE.Vector3Like, d: THREE.Vector3Like): void {
    faceNormal(a, b, c, nrm);
    if (nrm.lengthSq() < 1e-12) faceNormal(a, c, d, nrm);
    const i = this.vertex(a.x, a.y, a.z, nrm.x, nrm.y, nrm.z);
    const j = this.vertex(b.x, b.y, b.z, nrm.x, nrm.y, nrm.z);
    const k = this.vertex(c.x, c.y, c.z, nrm.x, nrm.y, nrm.z);
    const l = this.vertex(d.x, d.y, d.z, nrm.x, nrm.y, nrm.z);
    this.quad(i, j, k, l);
  }

  /** Axis-aligned box (centre, size), optionally only some faces (bit mask: +x −x +y −y +z −z). */
  box(cx: number, cy: number, cz: number, w: number, h: number, d: number, faces = 0b111111): void {
    const x0 = cx - w / 2;
    const x1 = cx + w / 2;
    const y0 = cy - h / 2;
    const y1 = cy + h / 2;
    const z0 = cz - d / 2;
    const z1 = cz + d / 2;
    if (faces & 1) this.flatQuad(p(x1, y0, z1), p(x1, y0, z0), p(x1, y1, z0), p(x1, y1, z1));
    if (faces & 2) this.flatQuad(p(x0, y0, z0), p(x0, y0, z1), p(x0, y1, z1), p(x0, y1, z0));
    if (faces & 4) this.flatQuad(p(x0, y1, z1), p(x1, y1, z1), p(x1, y1, z0), p(x0, y1, z0));
    if (faces & 8) this.flatQuad(p(x0, y0, z0), p(x1, y0, z0), p(x1, y0, z1), p(x0, y0, z1));
    if (faces & 16) this.flatQuad(p(x0, y0, z1), p(x1, y0, z1), p(x1, y1, z1), p(x0, y1, z1));
    if (faces & 32) this.flatQuad(p(x1, y0, z0), p(x0, y0, z0), p(x0, y1, z0), p(x1, y1, z0));
  }

  /** Box transformed by a matrix (rotated parts: wiper arms, mirror stalks, pillars). */
  orientedBox(matrix: THREE.Matrix4, w: number, h: number, d: number): void {
    const hx = w / 2;
    const hy = h / 2;
    const hz = d / 2;
    const c = (x: number, y: number, z: number): THREE.Vector3 =>
      new THREE.Vector3(x, y, z).applyMatrix4(matrix);
    const corners = [
      c(-hx, -hy, -hz),
      c(hx, -hy, -hz),
      c(hx, hy, -hz),
      c(-hx, hy, -hz),
      c(-hx, -hy, hz),
      c(hx, -hy, hz),
      c(hx, hy, hz),
      c(-hx, hy, hz),
    ];
    const q = (a: number, b: number, cc: number, d: number): void =>
      this.flatQuad(corners[a], corners[b], corners[cc], corners[d]);
    q(5, 1, 2, 6);
    q(0, 4, 7, 3);
    q(7, 6, 2, 3);
    q(0, 1, 5, 4);
    q(4, 5, 6, 7);
    q(1, 0, 3, 2);
  }

  /**
   * Smooth grid surface from rows of points (rows × cols), quads between consecutive rows and
   * columns. Normals from the grid (central differences). `flip` reverses the facing. Closed
   * columns (`wrap`) join the last column to the first.
   */
  grid(rows: readonly (readonly THREE.Vector3Like[])[], flip = false, wrap = false): number[][] {
    const ids: number[][] = [];
    const nr = rows.length;
    for (let r = 0; r < nr; r++) {
      const row = rows[r];
      const nc = row.length;
      const out: number[] = [];
      for (let c = 0; c < nc; c++) {
        const pr = rows[Math.max(0, r - 1)][c];
        const nx = rows[Math.min(nr - 1, r + 1)][c];
        const pc = wrap ? row[(c - 1 + nc) % nc] : row[Math.max(0, c - 1)];
        const ncp = wrap ? row[(c + 1) % nc] : row[Math.min(nc - 1, c + 1)];
        v1.set(nx.x - pr.x, nx.y - pr.y, nx.z - pr.z);
        v2.set(ncp.x - pc.x, ncp.y - pc.y, ncp.z - pc.z);
        nrm.crossVectors(v2, v1);
        if (flip) nrm.negate();
        if (nrm.lengthSq() < 1e-14) nrm.set(0, 1, 0);
        const q = row[c];
        out.push(this.vertex(q.x, q.y, q.z, nrm.x, nrm.y, nrm.z));
      }
      ids.push(out);
    }
    for (let r = 0; r + 1 < nr; r++) {
      const nc = rows[r].length;
      const last = wrap ? nc : nc - 1;
      for (let c = 0; c < last; c++) {
        const c1 = (c + 1) % nc;
        const a = ids[r][c];
        const b = ids[r][c1];
        const cc = ids[r + 1][c1];
        const d = ids[r + 1][c];
        if (flip) this.quad(a, d, cc, b);
        else this.quad(a, b, cc, d);
      }
    }
    return ids;
  }

  /**
   * Surface of revolution about the X axis (wheels): profile points (radius, x offset) swept
   * around (cx, cy, cz). Smooth normals within the profile unless `hard` (one ring per profile
   * point pair, flat across the profile).
   */
  latheX(
    profile: readonly (readonly [number, number])[],
    cx: number,
    cy: number,
    cz: number,
    segments: number,
    hard = false,
  ): void {
    const rings: THREE.Vector3[][] = [];
    const pts = hard
      ? profile.flatMap((pt, i) => (i === 0 || i === profile.length - 1 ? [pt] : [pt, pt]))
      : profile;
    for (const [r, x] of pts) {
      const ring: THREE.Vector3[] = [];
      for (let s = 0; s < segments; s++) {
        const a = (s / segments) * Math.PI * 2;
        ring.push(new THREE.Vector3(cx + x, cy + Math.sin(a) * r, cz + Math.cos(a) * r));
      }
      rings.push(ring);
    }
    // Profiles run from the −X side outward/across to the +X side: the flipped grid faces out.
    if (!hard) {
      this.grid(rings, true, true);
      return;
    }
    for (let i = 0; i + 1 < rings.length; i += 2) this.grid([rings[i], rings[i + 1]], true, true);
  }

  /**
   * Smooth lofted pod along Z: elliptical sections (centre x, y; radii rx, ry) at increasing z,
   * capped at both ends (tanks, fairings, seats, cowlings).
   */
  pod(
    stations: readonly { z: number; x?: number; y: number; rx: number; ry: number }[],
    segments = 12,
    caps = true,
  ): void {
    const rings = stations.map((st) => {
      const ring: THREE.Vector3[] = [];
      for (let s = 0; s < segments; s++) {
        const a = (s / segments) * Math.PI * 2;
        ring.push(new THREE.Vector3((st.x ?? 0) + Math.cos(a) * st.rx, st.y + Math.sin(a) * st.ry, st.z));
      }
      return ring;
    });
    this.grid(rings, false, true);
    if (!caps) return;
    for (const [i, sign] of [
      [0, -1],
      [rings.length - 1, 1],
    ] as const) {
      const st = stations[i];
      const c = this.vertex(st.x ?? 0, st.y, st.z, 0, 0, sign);
      const ids = rings[i].map((q) => this.vertex(q.x, q.y, q.z, 0, 0, sign));
      for (let s = 0; s < segments; s++) {
        const s1 = (s + 1) % segments;
        if (sign > 0) this.tri(c, ids[s], ids[s1]);
        else this.tri(c, ids[s1], ids[s]);
      }
    }
  }

  /** Flat disc facing +X or −X (sign) at x, radius r. */
  discX(x: number, cy: number, cz: number, r: number, segments: number, sign: 1 | -1): void {
    const centre = this.vertex(x, cy, cz, sign, 0, 0);
    const ring: number[] = [];
    for (let s = 0; s < segments; s++) {
      const a = (s / segments) * Math.PI * 2;
      ring.push(this.vertex(x, cy + Math.sin(a) * r, cz + Math.cos(a) * r, sign, 0, 0));
    }
    for (let s = 0; s < segments; s++) {
      const a = ring[s];
      const b = ring[(s + 1) % segments];
      if (sign > 0) this.tri(centre, b, a);
      else this.tri(centre, a, b);
    }
  }

  /** Cylinder between two points (tubes: frames, exhausts, handlebars). */
  tube(a: THREE.Vector3Like, b: THREE.Vector3Like, r: number, segments = 8, caps = true): void {
    v0.set(b.x - a.x, b.y - a.y, b.z - a.z);
    const len = v0.length();
    if (len < 1e-6) return;
    v0.divideScalar(len);
    const up = Math.abs(v0.y) < 0.9 ? v1.set(0, 1, 0) : v1.set(1, 0, 0);
    const u = new THREE.Vector3().crossVectors(v0, up).normalize();
    const w = new THREE.Vector3().crossVectors(u, v0).normalize();
    const ringA: THREE.Vector3[] = [];
    const ringB: THREE.Vector3[] = [];
    for (let s = 0; s < segments; s++) {
      const t = (s / segments) * Math.PI * 2;
      const ox = Math.cos(t) * r;
      const oy = Math.sin(t) * r;
      ringA.push(
        new THREE.Vector3(a.x + u.x * ox + w.x * oy, a.y + u.y * ox + w.y * oy, a.z + u.z * ox + w.z * oy),
      );
      ringB.push(
        new THREE.Vector3(b.x + u.x * ox + w.x * oy, b.y + u.y * ox + w.y * oy, b.z + u.z * ox + w.z * oy),
      );
    }
    const ids = [ringA, ringB].map((ring) =>
      ring.map((q) => {
        const nx = q.x - (ring === ringA ? a.x : b.x);
        const ny = q.y - (ring === ringA ? a.y : b.y);
        const nz = q.z - (ring === ringA ? a.z : b.z);
        return this.vertex(q.x, q.y, q.z, nx, ny, nz);
      }),
    );
    for (let s = 0; s < segments; s++) {
      const s1 = (s + 1) % segments;
      this.quad(ids[0][s], ids[1][s], ids[1][s1], ids[0][s1]);
    }
    if (!caps) return;
    for (const [ring, centre, sign] of [
      [ringA, a, -1],
      [ringB, b, 1],
    ] as const) {
      const c = this.vertex(centre.x, centre.y, centre.z, v0.x * sign, v0.y * sign, v0.z * sign);
      const rid = ring.map((q) => this.vertex(q.x, q.y, q.z, v0.x * sign, v0.y * sign, v0.z * sign));
      for (let s = 0; s < segments; s++) {
        const s1 = (s + 1) % segments;
        if (sign > 0) this.tri(c, rid[s1], rid[s]);
        else this.tri(c, rid[s], rid[s1]);
      }
    }
  }

  /**
   * Flat polygon (convex or star-shaped around its centroid) in a plane, extruded `depth` along
   * `normal` with side walls: lamp lenses, grilles, badges, number plates.
   */
  slab(points: readonly THREE.Vector3Like[], normal: THREE.Vector3Like, depth: number, back = false): void {
    const n = points.length;
    let cx = 0;
    let cy = 0;
    let cz = 0;
    // Newell normal: is the outline counter-clockwise seen from the `normal` side?
    let nx = 0;
    let ny = 0;
    let nz = 0;
    for (let i = 0; i < n; i++) {
      const a = points[i];
      const b = points[(i + 1) % n];
      cx += a.x / n;
      cy += a.y / n;
      cz += a.z / n;
      nx += (a.y - b.y) * (a.z + b.z);
      ny += (a.z - b.z) * (a.x + b.x);
      nz += (a.x - b.x) * (a.y + b.y);
    }
    const ccw = nx * normal.x + ny * normal.y + nz * normal.z > 0;
    const front = points.map(
      (q) => new THREE.Vector3(q.x + normal.x * depth, q.y + normal.y * depth, q.z + normal.z * depth),
    );
    const c = this.vertex(
      cx + normal.x * depth,
      cy + normal.y * depth,
      cz + normal.z * depth,
      normal.x,
      normal.y,
      normal.z,
    );
    const ring = front.map((q) => this.vertex(q.x, q.y, q.z, normal.x, normal.y, normal.z));
    for (let i = 0; i < n; i++) {
      const a = ring[i];
      const b = ring[(i + 1) % n];
      if (ccw) this.tri(c, a, b);
      else this.tri(c, b, a);
    }
    if (depth > 0) {
      for (let i = 0; i < n; i++) {
        const a = points[i];
        const b = points[(i + 1) % n];
        const fa = front[i];
        const fb = front[(i + 1) % n];
        if (ccw) this.flatQuad(a, b, fb, fa);
        else this.flatQuad(b, a, fa, fb);
      }
    }
    if (back) {
      const bc = this.vertex(cx, cy, cz, -normal.x, -normal.y, -normal.z);
      const bring = points.map((q) => this.vertex(q.x, q.y, q.z, -normal.x, -normal.y, -normal.z));
      for (let i = 0; i < n; i++) {
        const a = bring[i];
        const b = bring[(i + 1) % n];
        if (ccw) this.tri(bc, b, a);
        else this.tri(bc, a, b);
      }
    }
  }

  /** Builds the indexed BufferGeometry (groups paint, glass, lights in that order). */
  toGeometry(): THREE.BufferGeometry {
    const g = new THREE.BufferGeometry();
    const count = this.vertexCount;
    g.setAttribute('position', new THREE.BufferAttribute(this.pos.slice(), 3));
    g.setAttribute('normal', new THREE.BufferAttribute(this.nor.slice(), 3));
    g.setAttribute('color', new THREE.BufferAttribute(this.col.slice(), 4, true));
    g.setAttribute('aSurf', new THREE.BufferAttribute(this.surf.slice(), 4, true));
    const skinIndex = new Uint8Array(count * 4);
    const skinWeight = new Uint8Array(count * 4);
    const bones = this.bone.array;
    for (let i = 0; i < count; i++) {
      skinIndex[i * 4] = bones[i];
      skinWeight[i * 4] = 255;
    }
    g.setAttribute('skinIndex', new THREE.BufferAttribute(skinIndex, 4));
    g.setAttribute('skinWeight', new THREE.BufferAttribute(skinWeight, 4, true));
    g.setAttribute('aLight', new THREE.BufferAttribute(this.lamp.slice(), 1));
    const total = this.indices.reduce((s, l) => s + Math.max(3, l.length), 0);
    const index = count < 65_536 ? new Uint16Array(total) : new Uint32Array(total);
    let offset = 0;
    for (let group = 0; group < 3; group++) {
      const list = this.indices[group];
      const start = offset;
      if (list.length === 0) {
        // An empty group keeps a degenerate triangle so material indices stay aligned.
        index[offset++] = 0;
        index[offset++] = 0;
        index[offset++] = 0;
      } else {
        index.set(list.array.subarray(0, list.length), offset);
        offset += list.length;
      }
      g.addGroup(start, offset - start, group);
    }
    g.setIndex(new THREE.BufferAttribute(index, 1));
    g.computeBoundingBox();
    g.computeBoundingSphere();
    return g;
  }

  /** Triangle count per group (tests, budgets). */
  triangles(): number {
    return this.indices.reduce((s, l) => s + l.length / 3, 0);
  }
}

function p(x: number, y: number, z: number): THREE.Vector3 {
  return new THREE.Vector3(x, y, z);
}

function clamp01(x: number): number {
  return x < 0 ? 0 : x > 1 ? 1 : x;
}

function faceNormal(
  a: THREE.Vector3Like,
  b: THREE.Vector3Like,
  c: THREE.Vector3Like,
  out: THREE.Vector3,
): THREE.Vector3 {
  v1.set(b.x - a.x, b.y - a.y, b.z - a.z);
  v2.set(c.x - a.x, c.y - a.y, c.z - a.z);
  return out.crossVectors(v1, v2).normalize();
}
