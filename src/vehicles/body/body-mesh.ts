import * as THREE from 'three';
import type { VehicleDef } from '../vehicle-def';
import {
  bonnetSpan,
  bottomAt,
  flareAt,
  greenCorner,
  greenFront,
  greenHalfWidth,
  greenRear,
  greenY,
  monotoneCubic,
  planHalfWidth,
  SIDE_GLASS,
  type BodyShape,
  type SideZone,
} from './body-shape';
import type { MeshWriter } from './mesh-writer';
import { glassSurface, SURFACE, VehicleGroup } from './mesh-writer';
import type { Finish, PaintScheme } from './paint-scheme';

/** Tessellation of a body (near and far level of detail). */
export interface BodyDetail {
  /** Side rows as fractions from the underside to the shoulder crease. */
  side: readonly number[];
  /** Shoulder rounding rows (degrees) and top rows (fraction from the edge to the centreline). */
  corner: readonly number[];
  top: readonly number[];
  planSteps: number;
  archSteps: number;
  /** Largest gap between stations along the body (m). */
  fill: number;
  /** Panel gaps (hood, bumpers, doors) as dark strips. */
  seams: boolean;
  /** Greenhouse levels between the belt and the roof edge (besides the band edges). */
  greenLevels: readonly number[];
  /** Roof rounding steps (degrees) and inner roof rings (fractions). */
  roofSteps: readonly number[];
  roofRings: readonly number[];
  /** Front/rear glass edge points (fractions of the straight edge) and corner arc angles. */
  edge: readonly number[];
  cornerAngles: readonly number[];
  /** No body top inside the greenhouse footprint (the cabin shows through the glass). */
  openCabin: boolean;
}

export const NEAR_BODY: BodyDetail = {
  side: [0, 0.07, 0.22, 0.4, 0.58, 0.76, 0.9, 1],
  corner: [30, 60, 90],
  top: [0.03, 0.4, 0.75, 1],
  planSteps: 6,
  archSteps: 12,
  fill: 0.22,
  seams: true,
  greenLevels: [0.45],
  roofSteps: [35, 65, 90],
  roofRings: [0.4, 0.8],
  edge: [-1, -0.9, -0.45, -0.03, 0.03, 0.45, 0.9],
  cornerAngles: [90, 67.5, 45, 22.5],
  openCabin: true,
};

export const FAR_BODY: BodyDetail = {
  side: [0, 0.07, 0.55, 1],
  corner: [50, 90],
  top: [0.5, 1],
  planSteps: 2,
  archSteps: 4,
  fill: 0.8,
  seams: false,
  greenLevels: [],
  roofSteps: [90],
  roofRings: [0.65],
  edge: [-1, 0],
  cornerAngles: [90, 45],
  openCabin: false,
};

/**
 * Far mesh of a damaged vehicle: panels small enough to be bent like those of the near mesh, and what lies behind
 * the parts that come off.
 */
export const WRECK_BODY: BodyDetail = {
  side: [0, 0.07, 0.3, 0.55, 0.8, 1],
  corner: [50, 90],
  top: [0.03, 0.35, 0.7, 1],
  planSteps: 3,
  archSteps: 6,
  fill: 0.3,
  seams: false,
  greenLevels: [0.45],
  roofSteps: [90],
  roofRings: [0.35, 0.7],
  edge: [-1, -0.5, 0, 0.5],
  cornerAngles: [90, 45],
  openCabin: false,
};

/** Door gap (each panel is inset this much from its opening). */
const GAP = 0.005;
const SEAM = 0.006;

type V2 = [number, number];

function smooth(e0: number, e1: number, x: number): number {
  const t = Math.min(1, Math.max(0, (x - e0) / (e1 - e0)));
  return t * t * (3 - 2 * t);
}

/** Left half of the lower-body section at z: (x, y) rows from the underside up to the top centre. */
export function halfSection(def: VehicleDef, s: BodyShape, d: BodyDetail, z: number): V2[] {
  const yb = bottomAt(def, s, z);
  const yt = monotoneCubic(s.deck, z);
  const ys = Math.max(yb + 0.03, yt - s.shoulderDrop);
  const hw = planHalfWidth(s, z);
  const flare = s.flare * flareAt(def, s, z);
  const span = Math.max(0.05, ys - s.sill);
  const out: V2[] = [];
  for (const f of d.side) {
    const y = yb + (ys - yb) * f;
    const fn = Math.min(1, Math.max(0, (y - s.sill) / span));
    const bulge = 1 - s.tuck * (1 - smooth(0, 0.45, fn)) ** 2 - 0.022 * smooth(0.55, 1, fn) ** 2;
    out.push([hw * bulge + flare * (1 - smooth(0.6, 1, fn)), y]);
  }
  const xs = out[out.length - 1][0];
  const sr = Math.min(s.shoulderRound, xs * 0.45);
  const yEdge = Math.max(ys + 0.01, yt - s.crown);
  for (const deg of d.corner) {
    const t = (deg * Math.PI) / 180;
    out.push([xs - sr + sr * Math.cos(t), ys + (yEdge - ys) * Math.sin(t)]);
  }
  const xe = xs - sr;
  for (const u of d.top) out.push([xe * (1 - u), yEdge + (yt - yEdge) * (1 - (1 - u) ** 2)]);
  return out;
}

/** x of the side surface at height y (left side), interpolated between side rows. */
export function sideXAt(half: readonly V2[], sideRows: number, y: number): number {
  if (y <= half[0][1]) return half[0][0];
  for (let i = 0; i + 1 < half.length; i++) {
    const a = half[i];
    const b = half[i + 1];
    if (y <= b[1] || i + 1 === sideRows + 1) {
      const t = b[1] - a[1] > 1e-6 ? Math.min(1, (y - a[1]) / (b[1] - a[1])) : 0;
      return a[0] + (b[0] - a[0]) * t;
    }
  }
  return half[sideRows - 1][0];
}

/** Station z values along the body: ends, rounded corners, arches, door edges, seams, fill. */
function stationsFor(def: VehicleDef, s: BodyShape, d: BodyDetail): number[] {
  const list: { z: number; pin: boolean }[] = [];
  const add = (z: number, pin = false): void => {
    if (z >= s.zRear && z <= s.zFront) list.push({ z, pin });
  };
  add(s.zRear, true);
  add(s.zFront, true);
  for (let k = 0; k <= d.planSteps; k++) {
    const t = (k / d.planSteps) * (Math.PI / 2);
    add(s.zFront - s.frontCorner * (1 - Math.cos(t)));
    add(s.zRear + s.rearCorner * (1 - Math.cos(t)));
  }
  for (const axle of [def.wheelbase / 2, -def.wheelbase / 2]) {
    for (let k = 0; k <= d.archSteps; k++) add(axle + s.archRadius * Math.cos((k / d.archSteps) * Math.PI));
    add(axle + s.archRadius + 0.03);
    add(axle - s.archRadius - 0.03);
  }
  for (const door of s.doors) {
    add(door.z0, true);
    add(door.z1, true);
  }
  for (const [z] of s.deck) add(z);
  add(s.green.zBaseRear);
  add(s.green.zBaseFront);
  if (s.bed) {
    add(s.bed.z0, true);
    add(s.bed.z1, true);
  }
  const front = s.zFront - s.bumperDepth;
  const rear = s.zRear + s.bumperDepth;
  add(front, true);
  add(rear, true);
  if (d.seams) {
    add(front - SEAM, true);
    add(rear + SEAM, true);
  }
  list.sort((a, b) => a.z - b.z);
  const merged: { z: number; pin: boolean }[] = [];
  for (const item of list) {
    const last = merged[merged.length - 1];
    if (!last || item.z - last.z > 0.004) merged.push(item);
    else if (item.pin && !last.pin) merged[merged.length - 1] = item;
  }
  const out: number[] = [];
  for (let i = 0; i < merged.length; i++) {
    const z = merged[i].z;
    out.push(z);
    const next = merged[i + 1];
    if (!next) break;
    const gap = next.z - z;
    const n = Math.ceil(gap / d.fill);
    for (let k = 1; k < n; k++) out.push(z + (gap * k) / n);
  }
  return out;
}

/** Smooth normals of a point grid (rows × cols), outward when `flip` matches the winding. */
function gridNormals(rows: readonly THREE.Vector3[][], flip: boolean, wrap = false): THREE.Vector3[][] {
  const nr = rows.length;
  const a = new THREE.Vector3();
  const b = new THREE.Vector3();
  return rows.map((row, r) => {
    const nc = row.length;
    return row.map((_, c) => {
      const pr = rows[Math.max(0, r - 1)][c];
      const nx = rows[Math.min(nr - 1, r + 1)][c];
      const pc = wrap ? row[(c - 1 + nc) % nc] : row[Math.max(0, c - 1)];
      const ncp = wrap ? row[(c + 1) % nc] : row[Math.min(nc - 1, c + 1)];
      a.subVectors(nx, pr);
      b.subVectors(ncp, pc);
      const n = new THREE.Vector3().crossVectors(b, a);
      if (flip) n.negate();
      if (n.lengthSq() < 1e-14) n.set(0, 1, 0);
      return n.normalize();
    });
  });
}

function emitQuad(w: MeshWriter, p: readonly THREE.Vector3[], n: readonly THREE.Vector3[]): void {
  const ids = p.map((q, i) => w.vertex(q.x, q.y, q.z, n[i].x, n[i].y, n[i].z));
  w.quad(ids[0], ids[1], ids[2], ids[3]);
}

function apply(w: MeshWriter, f: Finish, bone: number): void {
  w.set({ colour: f.colour, surface: f.surface, bone, group: VehicleGroup.paint, light: -1 });
}

export interface BodyBones {
  /** Bone per door span: [left (+X), right (−X)]. */
  doors: [number, number][];
  /** 0: part of the body. */
  bonnet: number;
  bumperFront: number;
  bumperRear: number;
}

/** Lower body: lofted skin with doors cut out (and drawn on their bones), end faces, seams. */
export function writeLowerBody(
  w: MeshWriter,
  def: VehicleDef,
  s: BodyShape,
  d: BodyDetail,
  paint: PaintScheme,
  bones: BodyBones,
): void {
  const zs = stationsFor(def, s, d);
  const halves = zs.map((z) => halfSection(def, s, d, z));
  const n = halves[0].length;
  const S = d.side.length;
  const C = d.corner.length;
  const cols = 2 * n - 1;
  const rows = zs.map((z, i) => {
    const half = halves[i];
    const out: THREE.Vector3[] = [];
    for (let c = 0; c < cols; c++) {
      const r = c < n ? c : 2 * n - 2 - c;
      const [x, y] = half[r];
      out.push(new THREE.Vector3(c < n - 1 ? -x : c === n - 1 ? 0 : x, y, z));
    }
    return out;
  });
  const normals = gridNormals(rows, true);
  const front = s.zFront - s.bumperDepth;
  const rear = s.zRear + s.bumperDepth;
  const ys: number[] = [0, 0, 0, 0];
  const cabin = d.openCabin ? cabinFootprint(s) : null;
  const bonnet = bonnetSpan(s);
  for (let i = 0; i + 1 < zs.length; i++) {
    const zc = (zs[i] + zs[i + 1]) / 2;
    for (let c = 0; c + 1 < cols; c++) {
      const left = c >= n - 1;
      const r = left ? 2 * n - 3 - c : c;
      // Doors are drawn on their own bones.
      if (r >= 1 && r < S && s.doors.some((door) => zc > door.z0 && zc < door.z1)) continue;
      // Open bed: no top over it.
      if (s.bed && r >= S && zc > s.bed.z0 && zc < s.bed.z1) continue;
      const quad = [rows[i][c], rows[i + 1][c], rows[i + 1][c + 1], rows[i][c + 1]];
      // The top inside the greenhouse is the cabin, seen through the glass.
      if (cabin && r >= S && quad.every((q) => cabin(q.x, q.z))) continue;
      const qn = [normals[i][c], normals[i + 1][c], normals[i + 1][c + 1], normals[i][c + 1]];
      for (let k = 0; k < 4; k++) ys[k] = quad[k].y;
      const ym = (ys[0] + ys[1] + ys[2] + ys[3]) / 4;
      let finish = paint.body;
      let bone = 0;
      const inFrontBumper = zc > front && ym > s.bumperFront[0] - 0.2 && ym < s.bumperFront[1] && r < S + 1;
      const inRearBumper = zc < rear && ym > s.bumperRear[0] - 0.2 && ym < s.bumperRear[1] && r < S + 1;
      if (inFrontBumper || inRearBumper) {
        finish = paint.bumper;
        bone = inFrontBumper ? bones.bumperFront : bones.bumperRear;
      } else if (r >= S + C && zc > bonnet.z0 && zc < bonnet.z1) bone = bones.bonnet;
      else if (r < S && ym < s.sill + s.cladding) finish = paint.trim;
      if (d.seams) {
        const frontStrip = zc > front - SEAM && zc < front;
        const rearStrip = zc > rear && zc < rear + SEAM;
        if (
          (frontStrip && !(r < S && ym > s.bumperFront[1])) ||
          (rearStrip && !(r < S && ym > s.bumperRear[1]))
        )
          finish = paint.seam;
        // Hood and boot lid edges along the top.
        const lidBand = r === S + C - 1;
        if (lidBand && zc > s.green.zBaseFront + 0.03 && zc < front - SEAM) finish = paint.seam;
        if (lidBand && !s.boxy && !s.bed && zc < s.green.zBaseRear - 0.03 && zc > rear + SEAM)
          finish = paint.seam;
      }
      apply(w, finish, bone);
      emitQuad(w, quad, qn);
    }
  }
  writeCaps(w, s, rows, n, paint, bones);
  writeDoors(w, def, s, d, paint, bones);
}

/** Inside test for the greenhouse base (a rounded rectangle in plan), with a small margin. */
function cabinFootprint(s: BodyShape): (x: number, z: number) => boolean {
  const g = s.green;
  const zf = greenFront(g, 0);
  const zr = greenRear(g, 0);
  const hw = greenHalfWidth(g, 0) + 0.004;
  const rc = greenCorner(g, 0);
  return (x, z) => {
    if (z > zf + 0.004 || z < zr - 0.004) return false;
    const ax = Math.abs(x);
    const dz = z > zf - rc ? z - (zf - rc) : z < zr + rc ? zr + rc - z : 0;
    if (dz <= 0) return ax <= hw;
    const cx = hw - rc;
    return ax <= cx || (ax - cx) ** 2 + dz * dz <= (rc + 0.004) ** 2;
  };
}

/** Front and rear end faces: horizontal bands between mirrored section rows. */
function writeCaps(
  w: MeshWriter,
  s: BodyShape,
  rows: THREE.Vector3[][],
  n: number,
  paint: PaintScheme,
  bones: BodyBones,
): void {
  for (const [row, facing] of [
    [rows[rows.length - 1], 1],
    [rows[0], -1],
  ] as const) {
    const band = facing > 0 ? s.bumperFront : s.bumperRear;
    for (let i = 0; i + 1 < n; i++) {
      // Column i is the right side's row i; the left side's row i is column 2n − 2 − i.
      const ra = row[i];
      const rb = row[i + 1];
      const la = row[2 * n - 2 - i];
      const lb = row[2 * n - 3 - i];
      const ym = (ra.y + rb.y) / 2;
      if (ym > band[0] - 0.2 && ym < band[1])
        apply(w, paint.bumper, facing > 0 ? bones.bumperFront : bones.bumperRear);
      else apply(w, ym < s.sill + s.cladding ? paint.trim : paint.body, 0);
      if (facing > 0) w.flatQuad(ra, la, lb, rb);
      else w.flatQuad(la, ra, rb, lb);
    }
  }
}

/** Door skins (outer panel inset by the gap) with handles, on their bones. */
function writeDoors(
  w: MeshWriter,
  def: VehicleDef,
  s: BodyShape,
  d: BodyDetail,
  paint: PaintScheme,
  bones: BodyBones,
): void {
  const S = d.side.length;
  s.doors.forEach((door, di) => {
    const steps = Math.max(2, Math.ceil((door.z1 - door.z0) / (d.seams ? 0.14 : 0.4)));
    for (const side of [1, -1] as const) {
      const bone = bones.doors[di][side > 0 ? 0 : 1];
      const grid: THREE.Vector3[][] = [];
      for (let k = 0; k <= steps; k++) {
        const z = door.z0 + GAP + ((door.z1 - door.z0 - 2 * GAP) * k) / steps;
        const half = halfSection(def, s, d, z);
        const row: THREE.Vector3[] = [];
        for (let r = 1; r <= S; r++) {
          let [x, y] = half[r];
          // Inset the bottom and top edges by the gap along the surface.
          const towards = r === 1 ? half[2] : r === S ? half[S - 1] : null;
          if (towards) {
            const len = Math.hypot(towards[0] - x, towards[1] - y);
            const t = len > 4 * GAP ? GAP / len : 0;
            x += (towards[0] - x) * t;
            y += (towards[1] - y) * t;
          }
          row.push(new THREE.Vector3(side * x, y, z));
        }
        grid.push(row);
      }
      const normals = gridNormals(grid, side < 0);
      for (let k = 0; k < steps; k++) {
        for (let j = 0; j + 1 < grid[k].length; j++) {
          const ym = (grid[k][j].y + grid[k][j + 1].y) / 2;
          apply(w, ym < s.sill + s.cladding ? paint.trim : paint.doors, bone);
          const q = [grid[k][j], grid[k][j + 1], grid[k + 1][j + 1], grid[k + 1][j]];
          const qn = [normals[k][j], normals[k][j + 1], normals[k + 1][j + 1], normals[k + 1][j]];
          if (side > 0) emitQuad(w, q, qn);
          else emitQuad(w, [q[3], q[2], q[1], q[0]], [qn[3], qn[2], qn[1], qn[0]]);
        }
      }
      if (!d.seams) continue;
      // Handle near the rear edge, just under the shoulder.
      const zH = door.z0 + 0.2;
      const half = halfSection(def, s, d, zH);
      const [hx, hy] = half[S - 2];
      apply(w, paint.chrome, bone);
      w.box(side * (hx + 0.008), hy - 0.01, zH, 0.022, 0.028, 0.15);
      apply(w, paint.seam, bone);
      w.box(side * (hx + 0.001), hy - 0.01, zH, 0.01, 0.04, 0.17);
    }
  });
}

/** Greenhouse level (v: 0 belt … 1 roof edge; v < 0 is the skirt below the belt). */
interface Level {
  v: number;
  y: number;
  zf: number;
  zr: number;
  hw: number;
  rc: number;
  roof: boolean;
}

type Tag =
  | 'front'
  | 'frontFrit'
  | 'cornerGlass'
  | 'cornerFrit'
  | 'pillar'
  | 'pillarR'
  | 'cornerFritR'
  | 'cornerGlassR'
  | 'rear'
  | 'rearFrit'
  | 'rearMid';

interface LoopPoint {
  x: number;
  z: number;
  /** Tag of the segment from this point to the next, or a side zone index (≥ 0). */
  tag: Tag | number;
  side: 1 | -1;
}

function levelsFor(s: BodyShape, d: BodyDetail): Level[] {
  const g = s.green;
  const vs = new Set<number>([0, SIDE_GLASS.bottom, SIDE_GLASS.top, SIDE_GLASS.frame, 1, ...d.greenLevels]);
  if (d.seams) vs.add(SIDE_GLASS.seal);
  for (const v of s.screenGlass) vs.add(v);
  if (s.rearGlass) for (const v of s.rearGlass) vs.add(v);
  const levels: Level[] = [];
  const at = (v: number, roof = false): Level => {
    const c = Math.max(0, v);
    return {
      v,
      y: greenY(g, c),
      zf: greenFront(g, c),
      zr: greenRear(g, c),
      hw: greenHalfWidth(g, c),
      rc: greenCorner(g, c),
      roof,
    };
  };
  const skirt = at(-0.3);
  skirt.y = g.yBase - 0.1;
  levels.push(skirt);
  for (const v of [...vs].sort((a, b) => a - b)) levels.push(at(v));
  const top = levels[levels.length - 1];
  for (const deg of d.roofSteps) {
    const t = (deg * Math.PI) / 180;
    const inset = g.roofRound * (1 - Math.cos(t));
    levels.push({
      v: 1 + deg / 900,
      y: top.y + g.roofRound * Math.sin(t),
      zf: top.zf - inset,
      zr: top.zr + inset,
      hw: top.hw - inset,
      rc: Math.max(0.02, top.rc - inset * 0.5),
      roof: true,
    });
  }
  const edge = levels[levels.length - 1];
  for (const f of d.roofRings) {
    const inset = edge.hw * f * 0.9;
    const hl = (edge.zf - edge.zr) / 2;
    const cut = Math.min(inset, hl * 0.9);
    levels.push({
      v: 2 + f,
      y: edge.y + 0.014 * f,
      zf: edge.zf - cut,
      zr: edge.zr + cut,
      hw: edge.hw - inset,
      rc: Math.max(0.01, edge.rc * (1 - f)),
      roof: true,
    });
  }
  return levels;
}

/**
 * Closed loop around a greenhouse level (fixed point count and tags for every level). Each
 * straight run includes its start and not its end; each corner its start angle and not its end.
 * Roof levels place the side marks at `fractions` (those of the roof edge) so rings stay aligned.
 */
function loopFor(
  level: Level,
  d: BodyDetail,
  zones: readonly SideZone[],
  boxy: boolean,
  fractions: readonly number[] | null,
): LoopPoint[] {
  const { hw, rc } = level;
  const a = hw - rc;
  const zcF = level.zf - rc;
  const zcR = level.zr + rc;
  const out: LoopPoint[] = [];
  // The glass runs on round the corners (the black frit borders it there, before the pillar).
  const edgeTag = (i: number, front: boolean): Tag => {
    if (!front && boxy && d.edge[i] === -0.03) return 'rearMid';
    return front ? 'front' : 'rear';
  };
  // Front edge, right (−X) to left (+X).
  d.edge.forEach((f, i) => out.push({ x: f * a, z: level.zf, tag: edgeTag(i, true), side: 1 }));
  const corner = (
    cx: number,
    cz: number,
    angles: readonly number[],
    tags: readonly Tag[],
    side: 1 | -1,
  ): void => {
    angles.forEach((deg, i) => {
      const t = (deg * Math.PI) / 180;
      out.push({ x: cx + rc * Math.cos(t), z: cz + rc * Math.sin(t), tag: tags[i], side });
    });
  };
  const ca = d.cornerAngles;
  const near = ca.length > 2;
  const frontTags: Tag[] = near
    ? ['cornerGlass', 'cornerFrit', 'pillar', 'pillar']
    : ['cornerGlass', 'pillar'];
  const rearTags: Tag[] = near
    ? ['pillarR', 'pillarR', 'cornerFritR', 'cornerGlassR']
    : ['pillarR', 'cornerGlassR'];
  // Front-left corner: 90° → 0°.
  corner(a, zcF, ca, frontTags, 1);
  // Left side, front to rear: mark i starts zone i (the last mark, zcR, starts the corner).
  const marks = fractions ? fractions.map((f) => zcF + (zcR - zcF) * f) : sideMarks(level, zones, zcF, zcR);
  for (let i = 0; i + 1 < marks.length; i++) out.push({ x: hw, z: marks[i], tag: i, side: 1 });
  // Rear-left corner: 0° → −90°.
  corner(
    a,
    zcR,
    ca.map((deg) => deg - 90),
    rearTags,
    1,
  );
  // Rear edge, left to right.
  d.edge.forEach((f, i) => out.push({ x: -f * a, z: level.zr, tag: edgeTag(i, false), side: -1 }));
  // Rear-right corner: −90° → −180°.
  corner(
    -a,
    zcR,
    ca.map((deg) => deg - 180),
    [...rearTags].reverse(),
    -1,
  );
  // Right side, rear to front: mark j starts the run j → j−1, which belongs to zone j − 1.
  for (let j = marks.length - 1; j >= 1; j--) out.push({ x: -hw, z: marks[j], tag: j - 1, side: -1 });
  // Front-right corner: 180° → 90°.
  corner(
    -a,
    zcF,
    ca.map((deg) => deg + 90),
    [...frontTags].reverse(),
    -1,
  );
  return out;
}

/** Side boundaries at a level: corner end, zone fronts (clamped, ordered), corner start. */
function sideMarks(level: Level, zones: readonly SideZone[], zcF: number, zcR: number): number[] {
  const v = Math.max(0, Math.min(1, level.v));
  const marks = [zcF];
  for (let i = 1; i < zones.length; i++) {
    const remaining = zones.length - i;
    marks.push(
      Math.min(marks[marks.length - 1] - 0.004, Math.max(zcR + 0.004 * remaining, zones[i].front(v))),
    );
  }
  marks.push(zcR);
  return marks;
}

/** Greenhouse: windscreen, side glass, pillars, rear glass, rounded roof; door glass on doors. */
export function writeGreenhouse(
  w: MeshWriter,
  s: BodyShape,
  d: BodyDetail,
  paint: PaintScheme,
  bones: BodyBones,
): void {
  const levels = levelsFor(s, d);
  // Roof levels place the side marks like the roof edge does, so the rings stay aligned.
  const edge = levels.filter((l) => !l.roof).pop() as Level;
  const edgeF = edge.zf - edge.rc;
  const edgeR = edge.zr + edge.rc;
  const fractions = sideMarks(edge, s.sideZones, edgeF, edgeR).map((z) => (z - edgeF) / (edgeR - edgeF));
  const loops = levels.map((level) => loopFor(level, d, s.sideZones, s.boxy, level.roof ? fractions : null));
  const rows = loops.map((loop, li) => loop.map((p) => new THREE.Vector3(p.x, levels[li].y, p.z)));
  const normals = gridNormals(rows, false, true);
  const count = rows[0].length;
  for (let li = 0; li + 1 < levels.length; li++) {
    const lo = levels[li];
    const hi = levels[li + 1];
    const vm = (Math.max(lo.v, -0.3) + Math.min(hi.v, 1.5)) / 2;
    for (let k = 0; k < count; k++) {
      const k1 = (k + 1) % count;
      const pt = loops[li][k];
      const style = greenFinish(s, paint, pt, vm, lo.roof || hi.v > 1.0001, bones);
      w.set({
        colour: style.finish.colour,
        surface: style.finish.surface,
        bone: style.bone,
        group: style.glass ? VehicleGroup.glass : VehicleGroup.paint,
        light: -1,
      });
      emitQuad(
        w,
        [rows[li][k], rows[li][k1], rows[li + 1][k1], rows[li + 1][k]],
        [normals[li][k], normals[li][k1], normals[li + 1][k1], normals[li + 1][k]],
      );
    }
  }
  // Roof centre fan.
  const last = rows[rows.length - 1];
  const cz = (levels[levels.length - 1].zf + levels[levels.length - 1].zr) / 2;
  const cy = levels[levels.length - 1].y + 0.004;
  apply(w, paint.roof, 0);
  const centre = w.vertex(0, cy, cz, 0, 1, 0);
  const ring = last.map((p) => w.vertex(p.x, p.y, p.z, 0, 1, 0));
  for (let k = 0; k < count; k++) w.tri(centre, ring[k], ring[(k + 1) % count]);
}

interface GreenStyle {
  finish: Finish;
  glass: boolean;
  bone: number;
}

function greenFinish(
  s: BodyShape,
  paint: PaintScheme,
  pt: LoopPoint,
  v: number,
  roof: boolean,
  bones: BodyBones,
): GreenStyle {
  const body = (finish: Finish): GreenStyle => ({ finish, glass: false, bone: 0 });
  const glass = (opacity: number, tint = 0x2c3a37): GreenStyle => ({
    finish: { colour: tint, surface: glassSurface(opacity) },
    glass: true,
    bone: 0,
  });
  if (roof) return body(paint.roof);
  if (v < 0) {
    // Skirt below the belt: seal, carried by a door where the zone is a door's.
    if (typeof pt.tag === 'number') {
      const zone = s.sideZones[pt.tag];
      if (zone && zone.door >= 0)
        return { finish: paint.trim, glass: false, bone: doorBone(bones, zone.door, pt.side) };
    }
    return body(paint.trim);
  }
  const [s0, s1] = s.screenGlass;
  switch (pt.tag) {
    case 'front':
    case 'cornerGlass':
      if (v > s0 && v < s1) return glass(0.34, 0x30403c);
      return body(v < s0 ? paint.trim : paint.blackGloss);
    case 'frontFrit':
    case 'cornerFrit':
      return body(v > s1 || v < s0 ? (v < s0 ? paint.trim : paint.blackGloss) : paint.blackGloss);
    case 'pillar':
    case 'pillarR':
      return body(v > SIDE_GLASS.frame ? paint.roof : paint.pillar);
    case 'rear':
    case 'cornerGlassR':
    case 'rearMid':
    case 'rearFrit':
    case 'cornerFritR': {
      const band = s.rearGlass;
      if (!band) return body(v > SIDE_GLASS.frame ? paint.roof : paint.body);
      const inBand = v > band[0] && v < band[1];
      if (!inBand)
        return body(
          s.boxy
            ? v > SIDE_GLASS.frame
              ? paint.roof
              : paint.body
            : v < band[0]
              ? paint.trim
              : paint.blackGloss,
        );
      if (pt.tag === 'rearMid' || pt.tag === 'rearFrit' || pt.tag === 'cornerFritR')
        return body(paint.blackGloss);
      return glass(0.6, 0x1a2322);
    }
  }
  const zone = s.sideZones[pt.tag];
  if (!zone) return body(paint.body);
  const owner = zone.door >= 0 && v < SIDE_GLASS.frame ? doorBone(bones, zone.door, pt.side) : 0;
  switch (zone.kind) {
    case 'pillar':
      return { finish: v > SIDE_GLASS.frame ? paint.roof : paint.pillar, glass: false, bone: owner };
    case 'panel':
      return {
        finish: v > SIDE_GLASS.frame ? paint.roof : zone.door >= 0 ? paint.doors : paint.body,
        glass: false,
        bone: owner,
      };
    case 'blackPillar':
      return { finish: v > SIDE_GLASS.frame ? paint.roof : paint.blackGloss, glass: false, bone: owner };
    case 'glass': {
      if (v > SIDE_GLASS.frame) return body(paint.roof);
      if (v > SIDE_GLASS.top) return { finish: paint.blackGloss, glass: false, bone: owner };
      if (v < SIDE_GLASS.bottom)
        return { finish: v < SIDE_GLASS.seal ? paint.trim : paint.blackGloss, glass: false, bone: owner };
      const style = glass(zone.door === 0 ? 0.44 : 0.66, zone.door === 0 ? 0x2c3a37 : 0x182020);
      style.bone = owner;
      return style;
    }
  }
}

function doorBone(bones: BodyBones, door: number, side: 1 | -1): number {
  const pair = bones.doors[door];
  return pair ? pair[side > 0 ? 0 : 1] : 0;
}

/** Wheel-well liners (arched tunnels and inner walls) and the underbody. */
export function writeUnderside(
  w: MeshWriter,
  def: VehicleDef,
  s: BodyShape,
  d: BodyDetail,
  paint: PaintScheme,
): void {
  const inner = Math.max(0.2, def.track / 2 - def.wheelWidth / 2 - 0.07);
  const steps = d.archSteps;
  w.ao = 0.35;
  w.set({ colour: 0x0b0b0c, surface: SURFACE.rubberTrim, bone: 0, group: VehicleGroup.paint, light: -1 });
  for (const axle of [def.wheelbase / 2, -def.wheelbase / 2]) {
    for (const side of [1, -1]) {
      const outer = s.halfWidth - 0.02;
      const arch: THREE.Vector3[][] = [];
      for (let k = 0; k <= steps; k++) {
        const phi = (k / steps) * Math.PI;
        const z = axle + s.archRadius * Math.cos(phi);
        const y = def.wheelRadius + s.archRadius * Math.sin(phi) - 0.01;
        arch.push([new THREE.Vector3(side * outer, y, z), new THREE.Vector3(side * inner, y, z)]);
      }
      // Tunnel faces down toward the wheel.
      for (let k = 0; k < steps; k++) {
        const a = arch[k];
        const b = arch[k + 1];
        if (side > 0) w.flatQuad(a[0], a[1], b[1], b[0]);
        else w.flatQuad(a[1], a[0], b[0], b[1]);
      }
      // Inner wall (semicircle down to the sill) facing outward.
      const centre = new THREE.Vector3(side * inner, s.sill, axle);
      for (let k = 0; k < steps; k++) {
        const a = arch[k][1];
        const b = arch[k + 1][1];
        if (side > 0) w.flatTri(centre, b, a);
        else w.flatTri(centre, a, b);
      }
    }
  }
  // Underbody between the liners, and the sills outside the arches.
  apply(w, paint.trim, 0);
  const y = s.sill + 0.015;
  const z0 = s.zRear + 0.12;
  const z1 = s.zFront - 0.12;
  w.flatQuad(
    new THREE.Vector3(-inner, y, z0),
    new THREE.Vector3(inner, y, z0),
    new THREE.Vector3(inner, y, z1),
    new THREE.Vector3(-inner, y, z1),
  );
  w.ao = 1;
}
