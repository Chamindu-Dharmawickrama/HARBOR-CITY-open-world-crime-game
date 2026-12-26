import * as THREE from 'three';
import { crumpleAt, DENT, pushed, type Dent } from './dents';
import { VehicleGroup } from './mesh-writer';

/** What of a mesh can be dented, worked out once per mesh: corners, triangles, and how unevenly each corner gives way. */
interface Sheet {
  readonly corners: Uint16Array;
  readonly triangles: Uint16Array;
  /** Two per entry of `corners`: along the push, and up or down. */
  readonly crumple: Float32Array;
  /**
   * Per corner of the mesh: the first corner at the same place that faces (nearly) the same way. Pieces that meet there
   * have corners of their own, but the light must go on evenly across the seam.
   */
  readonly spot: Uint16Array;
  /** Per bone of a part that can come off: the corners of its triangles, three each (without its glass). */
  readonly pieces: ReadonlyMap<number, Uint16Array>;
}

/** Corners at one place are one spot if their normals are no farther apart than this (cosine). */
const SMOOTH = Math.cos(0.35);

const sheets = new WeakMap<THREE.BufferGeometry, Sheet>();
const crumple = { along: 0, fold: 0 };
const NOTHING = new Uint16Array(0);

/** Prepares a mesh; `rigid` bones (wheels, steering) carry what never dents. */
export function prepareSheet(geometry: THREE.BufferGeometry, rigid: Uint8Array): Sheet {
  const known = sheets.get(geometry);
  if (known) return known;
  const skin = geometry.getAttribute('skinIndex');
  const at = geometry.getAttribute('position');
  const index = geometry.index!;
  const corners: number[] = [];
  const uneven: number[] = [];
  const facing = geometry.getAttribute('normal');
  const spot = new Uint16Array(at.count);
  const spots = new Map<number, number[]>();
  for (let i = 0; i < at.count; i++) {
    if (rigid[skin.getX(i)] === 1) continue;
    corners.push(i);
    crumpleAt(at.getX(i), at.getY(i), at.getZ(i), crumple);
    uneven.push(crumple.along, crumple.fold);
    const mm = (v: number): number => Math.round(v * 1000) + 0x8000;
    const place = (mm(at.getX(i)) * 0x10000 + mm(at.getY(i))) * 0x10000 + mm(at.getZ(i));
    let here = spots.get(place);
    if (!here) spots.set(place, (here = []));
    const same = here.find(
      (k) =>
        facing.getX(k) * facing.getX(i) + facing.getY(k) * facing.getY(i) + facing.getZ(k) * facing.getZ(i) >
        SMOOTH,
    );
    if (same === undefined) here.push(i);
    spot[i] = same ?? i;
  }
  const triangles: number[] = [];
  for (let i = 0; i < index.count; i += 3) {
    const a = index.getX(i);
    if (rigid[skin.getX(a)] === 0) triangles.push(a, index.getX(i + 1), index.getX(i + 2));
  }
  const pieces = new Map<number, number[]>();
  for (const { start, count, materialIndex } of geometry.groups) {
    if (materialIndex === VehicleGroup.glass) continue;
    for (let i = start; i < start + count; i++) {
      const id = index.getX(i);
      const bone = skin.getX(id);
      if (bone === 0 || rigid[bone] === 1) continue;
      const piece = pieces.get(bone);
      if (piece) piece.push(id);
      else pieces.set(bone, [id]);
    }
  }
  const sheet: Sheet = {
    corners: Uint16Array.from(corners),
    triangles: Uint16Array.from(triangles),
    crumple: Float32Array.from(uneven),
    spot,
    pieces: new Map([...pieces].map(([bone, ids]) => [bone, Uint16Array.from(ids)])),
  };
  sheets.set(geometry, sheet);
  return sheet;
}

/** Pushed in this far (m) a place counts as fully dented for its look (`aDent` = 1). */
const FULLY = 0.22;

/** A copy of a mesh with places and normals of its own, and how dented each place is; the rest it shares with the original. */
export function ownShape(of: THREE.BufferGeometry): THREE.BufferGeometry {
  const own = new THREE.BufferGeometry();
  for (const name in of.attributes) {
    const attribute = of.attributes[name];
    own.setAttribute(name, name === 'position' || name === 'normal' ? attribute.clone() : attribute);
  }
  own.setAttribute('aDent', new THREE.BufferAttribute(new Uint8Array(of.attributes.position.count), 1, true));
  own.setIndex(of.index);
  for (const { start, count, materialIndex } of of.groups) own.addGroup(start, count, materialIndex);
  own.boundingBox = of.boundingBox;
  own.boundingSphere = of.boundingSphere;
  return own;
}

const OWN: readonly string[] = ['position', 'normal', 'aDent'];

/** Frees a copy made by `ownShape`, and leaves what it shared (three.js would free that as well). */
export function freeShape(own: THREE.BufferGeometry): void {
  for (const name in own.attributes) if (!OWN.includes(name)) own.deleteAttribute(name);
  own.setIndex(null);
  own.dispose();
}

/** The part of a mesh that hangs on `bone`, as a mesh of its own round `centre` (without its glass). */
export function cutOut(
  from: THREE.BufferGeometry,
  { pieces }: Sheet,
  bone: number,
  centre: THREE.Vector3,
): THREE.BufferGeometry {
  const ids = pieces.get(bone) ?? NOTHING;
  const out = new THREE.BufferGeometry();
  for (const name of ['position', 'normal', 'color', 'aSurf', 'aDent']) {
    if (!from.hasAttribute(name)) continue;
    const { array, itemSize, normalized } = from.getAttribute(name) as THREE.BufferAttribute;
    const part = new (array.constructor as Float32ArrayConstructor)(ids.length * itemSize);
    for (let k = 0; k < ids.length; k++)
      for (let j = 0; j < itemSize; j++) part[k * itemSize + j] = array[ids[k] * itemSize + j];
    out.setAttribute(name, new THREE.BufferAttribute(part, itemSize, normalized));
  }
  return out.translate(-centre.x, -centre.y, -centre.z);
}

/** Scratch, as large as the largest mesh: who has moved, and the faces round each corner before and after. */
let moved = new Uint8Array(0);
let before = new Float32Array(0);
let after = new Float32Array(0);

/**
 * Gives the copy `own` of the mesh `rest` its dents: every corner within reach of `latest` (null: every corner) goes
 * where `dents` push it, and its normal turns the way the faces round it have turned.
 */
export function press(
  own: THREE.BufferGeometry,
  rest: THREE.BufferGeometry,
  sheet: Sheet,
  dents: readonly Dent[],
  latest: Dent | null,
): void {
  const position = own.getAttribute('position') as THREE.BufferAttribute;
  const normal = own.getAttribute('normal') as THREE.BufferAttribute;
  const dented = own.getAttribute('aDent') as THREE.BufferAttribute;
  const look = dented.array as Uint8Array;
  const from = rest.getAttribute('position').array as Float32Array;
  const to = position.array as Float32Array;
  const { corners, triangles, crumple: uneven, spot } = sheet;
  if (moved.length < position.count) {
    moved = new Uint8Array(position.count);
    before = new Float32Array(position.count * 3);
    after = new Float32Array(position.count * 3);
  }
  moved.fill(0, 0, position.count);
  const r = DENT.radius;
  const [x0, y0, z0] = latest ? latest.min : [-Infinity, -Infinity, -Infinity];
  const [x1, y1, z1] = latest ? latest.max : [Infinity, Infinity, Infinity];
  for (let i = 0; i < corners.length; i++) {
    const v = corners[i];
    const o = v * 3;
    const x = from[o];
    const y = from[o + 1];
    const z = from[o + 2];
    if (x < x0 - r || x > x1 + r || y < y0 - r || y > y1 + r || z < z0 - r || z > z1 + r) continue;
    if (!pushed(dents, x, y, z, uneven[i * 2], uneven[i * 2 + 1], to, o)) continue;
    moved[v] = 1;
    const depth = Math.sqrt((to[o] - x) ** 2 + (to[o + 1] - y) ** 2 + (to[o + 2] - z) ** 2);
    look[v] = Math.min(255, (depth / FULLY) * 255);
    const s = spot[v] * 3;
    before[s] = before[s + 1] = before[s + 2] = 0;
    after[s] = after[s + 1] = after[s + 2] = 0;
  }
  for (let i = 0; i < triangles.length; i += 3) {
    const a = triangles[i];
    const b = triangles[i + 1];
    const c = triangles[i + 2];
    if (moved[a] === 0 && moved[b] === 0 && moved[c] === 0) continue;
    addFace(from, a, b, c, spot, before);
    addFace(to, a, b, c, spot, after);
  }
  const sound = rest.getAttribute('normal').array as Float32Array;
  const bent = normal.array as Float32Array;
  for (let i = 0; i < corners.length; i++) {
    const v = corners[i];
    if (moved[v] === 1) turn(sound, bent, v * 3, spot[v] * 3);
  }
  position.needsUpdate = true;
  normal.needsUpdate = true;
  dented.needsUpdate = true;
}

/** Adds the face a-b-c (its normal, as long as twice its area) to the sums of the spots of its corners. */
function addFace(
  p: Float32Array,
  a: number,
  b: number,
  c: number,
  spot: Uint16Array,
  sums: Float32Array,
): void {
  const ao = a * 3;
  const bo = b * 3;
  const co = c * 3;
  const ux = p[bo] - p[ao];
  const uy = p[bo + 1] - p[ao + 1];
  const uz = p[bo + 2] - p[ao + 2];
  const vx = p[co] - p[ao];
  const vy = p[co + 1] - p[ao + 1];
  const vz = p[co + 2] - p[ao + 2];
  const nx = uy * vz - uz * vy;
  const ny = uz * vx - ux * vz;
  const nz = ux * vy - uy * vx;
  for (let i = 0; i < 3; i++) {
    const o = spot[i === 0 ? a : i === 1 ? b : c] * 3;
    sums[o] += nx;
    sums[o + 1] += ny;
    sums[o + 2] += nz;
  }
}

/** The normal at `o`, turned as the faces round its spot (sums at `s`) have turned. */
function turn(sound: Float32Array, bent: Float32Array, o: number, s: number): void {
  const lb = Math.sqrt(before[s] ** 2 + before[s + 1] ** 2 + before[s + 2] ** 2);
  const la = Math.sqrt(after[s] ** 2 + after[s + 1] ** 2 + after[s + 2] ** 2);
  if (lb < 1e-9 || la < 1e-9) return;
  const x = sound[o] + after[s] / la - before[s] / lb;
  const y = sound[o + 1] + after[s + 1] / la - before[s + 1] / lb;
  const z = sound[o + 2] + after[s + 2] / la - before[s + 2] / lb;
  const l = Math.sqrt(x * x + y * y + z * z);
  if (l < 1e-6) return;
  bent[o] = x / l;
  bent[o + 1] = y / l;
  bent[o + 2] = z / l;
}
