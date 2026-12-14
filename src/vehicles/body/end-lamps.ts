import * as THREE from 'three';
import { halfSection, sideXAt } from './body-mesh';
import { capHalfWidth, circle, deck, finish, lamp, NZ, rect, Z, type DetailContext } from './detail-kit';
import { glassSurface, SURFACE, VehicleGroup } from './mesh-writer';
import { LightCode } from './vehicle-materials';

/**
 * Lamps and trim that wrap around a car's nose or tail. A point is addressed by (s, y): s is the
 * arc length from the centreline along the body outline at height y — across the end face, round
 * the plan corner and back along the side — so a patch hugs the curved body like a real lamp.
 */
interface EndFrame {
  front: boolean;
  zs: number[];
  halves: ReturnType<typeof halfSection>[];
}

/** Outline samples behind (front) or ahead of (rear) the end face, denser near it. */
function endFrame(c: DetailContext, front: boolean, depth = 0.75): EndFrame {
  const zEnd = front ? c.s.zFront : c.s.zRear;
  const dir = front ? -1 : 1;
  const zs: number[] = [];
  const K = c.near ? 14 : 6;
  for (let k = 0; k <= K; k++) {
    const t = k / K;
    zs.push(zEnd + dir * depth * t * t);
  }
  return { front, zs, halves: zs.map((z) => halfSection(c.def, c.s, c.d, z)) };
}

const ox: number[] = [];
const oz: number[] = [];
const os: number[] = [];

/** Fills the outline at height y (left side) into ox/oz/os; returns the point count. */
function outline(c: DetailContext, f: EndFrame, y: number): number {
  const S = c.d.side.length;
  ox.length = 0;
  oz.length = 0;
  os.length = 0;
  ox.push(0);
  oz.push(f.zs[0]);
  for (let k = 0; k < f.zs.length; k++) {
    ox.push(sideXAt(f.halves[k], S, y));
    oz.push(f.zs[k]);
  }
  os.push(0);
  for (let i = 1; i < ox.length; i++) os.push(os[i - 1] + Math.hypot(ox[i] - ox[i - 1], oz[i] - oz[i - 1]));
  return ox.length;
}

/** Surface point at (s, y) on the `side` (+1 left) lifted along the outward plan normal. */
function wrapPoint(
  c: DetailContext,
  f: EndFrame,
  side: 1 | -1,
  s: number,
  y: number,
  lift: number,
  out: THREE.Vector3,
): THREE.Vector3 {
  const n = outline(c, f, y);
  let i = 1;
  while (i < n - 1 && os[i] < s) i++;
  const s0 = os[i - 1];
  const s1 = os[i];
  const t = s1 > s0 ? Math.min(1, Math.max(0, (s - s0) / (s1 - s0))) : 0;
  const x = ox[i - 1] + (ox[i] - ox[i - 1]) * t;
  const z = oz[i - 1] + (oz[i] - oz[i - 1]) * t;
  const tx = ox[i] - ox[i - 1];
  const tz = oz[i] - oz[i - 1];
  const len = Math.hypot(tx, tz) || 1;
  // Outward plan normal: +Z on the front face, −Z on the rear face, +X along the left side.
  const nx = f.front ? -tz / len : tz / len;
  const nz = f.front ? tx / len : -tx / len;
  return out.set(side * (x + nx * lift), y, z + nz * lift);
}

/** Depth z of the body outline at (s, y) (to follow the deck line). */
function wrapZ(c: DetailContext, f: EndFrame, s: number, y: number): number {
  return wrapPoint(c, f, 1, s, y, 0, tmp).z;
}

const tmp = new THREE.Vector3();
const e1 = new THREE.Vector3();
const e2 = new THREE.Vector3();
const fn = new THREE.Vector3();

/** Emits a quad facing away from the body (winding chosen against the outward direction). */
function outQuad(
  c: DetailContext,
  f: EndFrame,
  a: THREE.Vector3,
  b: THREE.Vector3,
  cc: THREE.Vector3,
  d: THREE.Vector3,
): void {
  e1.subVectors(b, a);
  e2.subVectors(cc, a);
  fn.crossVectors(e1, e2);
  // Outward = away from the vehicle centre in plan (ends) — good for the face and the corner.
  const mx = (a.x + cc.x) / 2;
  const mz = (a.z + cc.z) / 2 - (f.front ? c.s.zFront - 1.2 : c.s.zRear + 1.2);
  if (fn.x * mx + fn.z * mz >= 0) c.w.flatQuad(a, b, cc, d);
  else c.w.flatQuad(d, cc, b, a);
}

type SFn = (s: number) => number;

/** A patch between arc lengths s0..s1 and heights yLo(s)..yHi(s), `lift` off the body. */
function wrapPatch(
  c: DetailContext,
  f: EndFrame,
  side: 1 | -1,
  s0: number,
  s1: number,
  yLo: SFn,
  yHi: SFn,
  lift: number,
  steps: number,
  rows = 1,
): void {
  const grid: THREE.Vector3[][] = [];
  for (let k = 0; k <= steps; k++) {
    const s = s0 + ((s1 - s0) * k) / steps;
    const row: THREE.Vector3[] = [];
    for (let j = 0; j <= rows; j++) {
      const y = yLo(s) + ((yHi(s) - yLo(s)) * j) / rows;
      row.push(wrapPoint(c, f, side, s, y, lift, new THREE.Vector3()));
    }
    grid.push(row);
  }
  for (let k = 0; k < steps; k++) {
    for (let j = 0; j < rows; j++)
      outQuad(c, f, grid[k][j], grid[k + 1][j], grid[k + 1][j + 1], grid[k][j + 1]);
  }
}

/** A disc (projector, fog lamp) centred at (sc, yc) on the wrapped surface. */
function wrapDisc(
  c: DetailContext,
  f: EndFrame,
  side: 1 | -1,
  sc: number,
  yc: number,
  r: number,
  lift: number,
  n = 12,
): void {
  const centre = wrapPoint(c, f, side, sc, yc, lift, new THREE.Vector3());
  const ring: THREE.Vector3[] = [];
  for (let i = 0; i < n; i++) {
    const a = (i / n) * Math.PI * 2;
    ring.push(wrapPoint(c, f, side, sc + Math.cos(a) * r, yc + Math.sin(a) * r, lift, new THREE.Vector3()));
  }
  for (let i = 0; i < n; i++) outQuad(c, f, centre, ring[i], ring[(i + 1) % n], centre);
}

function lensCover(c: DetailContext, tint: number): void {
  c.w.set({ colour: tint, surface: glassSurface(0.1), bone: 0, group: VehicleGroup.glass, light: -1 });
}

/**
 * Car headlamps: swept units following the bonnet edge and wrapping round the wings — dark
 * housing, chrome reflector, projector lenses, an LED running-light contour, the indicator at
 * the outer end and a clear cover. Muscle cars get twin round lamps. Also the grille, lower
 * intake with fog lamps, and the plate.
 */
export function writeCarHeadlamps(c: DetailContext): void {
  const { w, s, def, near } = c;
  const f = endFrame(c, true);
  const muscle = def.style === 'muscle';
  const coupe = def.style === 'coupe';
  const lampH = coupe
    ? 0.085
    : muscle
      ? 0.15
      : def.style === 'pickup'
        ? 0.17
        : def.style === 'hatch'
          ? 0.14
          : 0.125;
  const faceTop = deck(c, s.zFront);
  const yMid0 = faceTop - 0.03 - lampH / 2;
  const x0 = capHalfWidth(c, true, yMid0);
  const sIn = x0 * (muscle ? 0.5 : def.style === 'pickup' ? 0.5 : 0.56);
  const arc = (Math.PI / 2) * s.frontCorner;
  const sOut = x0 + arc * (muscle ? 0.25 : coupe ? 0.75 : 0.62);
  const span = sOut - sIn;
  // Top edge follows the bonnet line; the unit narrows as it wraps round the corner.
  const top: SFn = (sv) => deck(c, wrapZ(c, f, sv, yMid0)) - 0.028;
  const taper = (sv: number): number => Math.min(1, Math.max(0, (sv - x0) / Math.max(0.05, sOut - x0)));
  const bottom: SFn = (sv) => top(sv) - lampH * (1 - (muscle ? 0 : 0.5) * taper(sv));
  const steps = near ? 14 : 5;
  for (const side of [1, -1] as const) {
    if (!near) {
      lamp(w, LightCode.head);
      wrapPatch(c, f, side, sIn, sOut, bottom, top, 0.006, steps);
      continue;
    }
    // Housing.
    w.set({ colour: 0x1c1f23, surface: SURFACE.chrome, bone: 0, group: VehicleGroup.paint, light: -1 });
    wrapPatch(c, f, side, sIn, sOut, bottom, top, 0.004, steps, 2);
    if (muscle) {
      for (const k of [0.27, 0.73]) {
        const sc = sIn + span * k;
        const yc = (top(sc) + bottom(sc)) / 2;
        finish(w, c.paint.chrome);
        wrapDisc(c, f, side, sc, yc, lampH * 0.46, 0.007, 16);
        lamp(w, LightCode.head);
        wrapDisc(c, f, side, sc, yc, lampH * 0.37, 0.009, 16);
      }
    } else {
      // Chrome reflector bowl behind the projectors.
      w.set({ colour: 0x8d939b, surface: SURFACE.chrome, bone: 0, group: VehicleGroup.paint, light: -1 });
      const rIn = sIn + 0.025;
      const rOut = sIn + span * 0.62;
      wrapPatch(
        c,
        f,
        side,
        rIn,
        rOut,
        (sv) => bottom(sv) + 0.018,
        (sv) => top(sv) - 0.026,
        0.006,
        6,
      );
      // Projectors: dark ring, bright lens.
      const r = Math.min(0.045, lampH * 0.3);
      for (const k of [0.16, 0.42]) {
        const sc = sIn + span * k;
        const yc = (top(sc) + bottom(sc)) / 2 - 0.004;
        w.set({ colour: 0x101214, surface: SURFACE.gloss, bone: 0, group: VehicleGroup.paint, light: -1 });
        wrapDisc(c, f, side, sc, yc, r + 0.011, 0.008, 14);
        lamp(w, LightCode.head);
        wrapDisc(c, f, side, sc, yc, r, 0.01, 14);
      }
      // LED running-light contour: along the top edge and down the inner end.
      lamp(w, LightCode.head, 0xffffff);
      wrapPatch(
        c,
        f,
        side,
        sIn + 0.012,
        sOut - 0.02,
        (sv) => top(sv) - 0.02,
        (sv) => top(sv) - 0.009,
        0.009,
        steps,
      );
      wrapPatch(
        c,
        f,
        side,
        sIn + 0.008,
        sIn + 0.02,
        (sv) => bottom(sv) + 0.01,
        (sv) => top(sv) - 0.009,
        0.009,
        1,
      );
    }
    // Indicator at the outer end.
    lamp(w, side > 0 ? LightCode.indicatorLeft : LightCode.indicatorRight);
    const iIn = sOut - Math.min(0.16, span * 0.28);
    wrapPatch(
      c,
      f,
      side,
      iIn,
      sOut - 0.018,
      (sv) => bottom(sv) + 0.012,
      (sv) => (top(sv) + bottom(sv)) / 2,
      0.009,
      3,
    );
    // Clear cover.
    lensCover(c, 0xe9f1f6);
    wrapPatch(
      c,
      f,
      side,
      sIn - 0.004,
      sOut + 0.004,
      (sv) => bottom(sv) - 0.004,
      (sv) => top(sv) + 0.003,
      0.014,
      steps,
    );
  }

  // Grille between the lamps (on the flat face), following the bonnet edge.
  const zF = s.zFront;
  const gTop = faceTop - 0.035;
  const gBot = Math.max(s.bumperFront[1] - 0.04, bottom(sIn) - (muscle ? 0.03 : 0.045));
  const gx = Math.max(0.15, sIn - (muscle ? -0.02 : 0.05));
  finish(w, muscle ? c.paint.chrome : c.paint.blackGloss);
  w.slab(rect(-gx, gBot, gx, gTop, zF + 0.002), Z, 0.003);
  finish(w, { colour: 0x0c0d0e, surface: SURFACE.rubberTrim });
  w.slab(rect(-gx + 0.014, gBot + 0.012, gx - 0.014, gTop - 0.012, zF + 0.0055), Z, 0.002);
  if (near) {
    finish(w, muscle ? c.paint.chrome : { colour: 0x6c7178, surface: SURFACE.chrome });
    const slats = muscle ? 5 : 3;
    for (let i = 1; i < slats; i++) {
      const y = gBot + ((gTop - gBot) * i) / slats;
      w.box(0, y, zF + 0.011, gx * 2 - 0.03, 0.007, 0.01);
    }
    finish(w, c.paint.chrome);
    w.slab(circle(0, (gTop + gBot) / 2, zF + 0.018, 0.032, 16), Z, 0.006);
    finish(w, { colour: 0x1a2a4a, surface: SURFACE.gloss });
    w.slab(circle(0, (gTop + gBot) / 2, zF + 0.0245, 0.024, 16), Z, 0.001);
  }

  // Lower intake across the bumper, fog-lamp pockets at the corners.
  const iy0 = s.sill + 0.075;
  const iy1 = Math.min(s.bumperFront[1] - 0.09, iy0 + 0.13);
  const ixw = capHalfWidth(c, true, (iy0 + iy1) / 2);
  const ix = ixw * 0.62;
  finish(w, { colour: 0x0d0e10, surface: SURFACE.rubberTrim });
  w.slab(
    [
      new THREE.Vector3(-ix, iy0, zF + 0.002),
      new THREE.Vector3(ix, iy0, zF + 0.002),
      new THREE.Vector3(ix + 0.05, iy1, zF + 0.002),
      new THREE.Vector3(-ix - 0.05, iy1, zF + 0.002),
    ],
    Z,
    0.003,
  );
  if (near) {
    finish(w, { colour: 0x232527, surface: SURFACE.plastic });
    for (let i = 1; i < 3; i++) w.box(0, iy0 + ((iy1 - iy0) * i) / 3, zF + 0.008, ix * 2, 0.008, 0.008);
    const fy = (iy0 + iy1) / 2 + 0.01;
    const fIn = ixw * 0.76;
    const fOut = ixw + Math.min(0.12, (Math.PI / 2) * s.frontCorner * 0.35);
    for (const side of [1, -1] as const) {
      finish(w, { colour: 0x0d0e10, surface: SURFACE.rubberTrim });
      wrapPatch(
        c,
        f,
        side,
        fIn,
        fOut,
        () => fy - 0.045,
        () => fy + 0.045,
        0.004,
        4,
      );
      finish(w, c.paint.chrome);
      wrapDisc(c, f, side, (fIn + fOut) / 2, fy, 0.036, 0.007, 12);
      lamp(w, LightCode.head, 0xe4e9ff);
      wrapDisc(c, f, side, (fIn + fOut) / 2, fy, 0.027, 0.009, 12);
    }
  }
  plateAt(c, zF + 0.006, (iy1 + gBot) / 2, 1);
}

/** Licence plate with a dark frame and character blocks. */
export function plateAt(c: DetailContext, z: number, y: number, facing: 1 | -1): void {
  const { w } = c;
  const normal = facing > 0 ? Z : NZ;
  const hw = 0.23;
  const hh = 0.058;
  w.set({ colour: 0x16171a, surface: SURFACE.plastic, bone: 0, group: VehicleGroup.paint, light: -1 });
  w.slab(rect(-hw - 0.012, y - hh - 0.012, hw + 0.012, y + hh + 0.012, z), normal, 0.004);
  w.set({ colour: 0xe6e3d8, surface: SURFACE.plate });
  w.slab(rect(-hw, y - hh, hw, y + hh, z + facing * 0.004), normal, 0.003);
  if (!c.near) return;
  w.set({ colour: 0x22304e });
  for (let i = 0; i < 7; i++) {
    const x = -hw + 0.052 + i * 0.056 + (i >= 3 ? 0.018 : 0);
    w.slab(rect(x - 0.018, y - 0.03, x + 0.018, y + 0.026, z + facing * 0.0075), normal, 0.001);
  }
  w.set({ colour: 0x9a2a2a });
  w.slab(rect(-hw + 0.012, y + 0.036, hw - 0.012, y + 0.046, z + facing * 0.0075), normal, 0.001);
}

/**
 * Car tail lamps wrapping round the rear corners: dark base, red lamp with a brighter light-guide
 * contour, reverse and indicator sections at the inner end, clear-red cover; a chrome garnish
 * between them on saloons, the boot shut line and the plate below.
 */
export function writeCarTailLamps(c: DetailContext): void {
  const { w, s, def, near } = c;
  const f = endFrame(c, false);
  const hatch = def.style === 'hatch';
  const coupe = def.style === 'coupe' || def.style === 'muscle';
  const lampH = hatch ? 0.2 : coupe ? 0.1 : 0.13;
  const faceTop = deck(c, s.zRear);
  const yMid0 = faceTop - 0.03 - lampH / 2;
  const x0 = capHalfWidth(c, false, yMid0);
  const sIn = x0 * (hatch ? 0.66 : coupe ? 0.42 : 0.5);
  const arc = (Math.PI / 2) * s.rearCorner;
  const sOut = x0 + arc * (hatch ? 0.7 : 0.6);
  const span = sOut - sIn;
  const top: SFn = (sv) =>
    Math.min(deck(c, wrapZ(c, f, sv, yMid0)) - 0.03, faceTop - 0.03 + (hatch ? 0.05 : 0));
  const taper = (sv: number): number => Math.min(1, Math.max(0, (sv - x0) / Math.max(0.05, sOut - x0)));
  const bottom: SFn = (sv) => top(sv) - lampH * (1 - 0.35 * taper(sv));
  const steps = near ? 12 : 5;
  for (const side of [1, -1] as const) {
    lamp(w, LightCode.tail);
    if (!near) {
      wrapPatch(c, f, side, sIn, sOut, bottom, top, 0.006, steps);
      continue;
    }
    w.set({ colour: 0x170708, surface: SURFACE.gloss, bone: 0, group: VehicleGroup.paint, light: -1 });
    wrapPatch(c, f, side, sIn, sOut, bottom, top, 0.004, steps, 2);
    // Main lamp (dark red lens) and the light-guide contour that glows bright.
    lamp(w, LightCode.tail, 0x7a0a10);
    wrapPatch(
      c,
      f,
      side,
      sIn + span * 0.3,
      sOut - 0.012,
      (sv) => bottom(sv) + 0.012,
      (sv) => top(sv) - 0.012,
      0.007,
      steps - 3,
      2,
    );
    lamp(w, LightCode.tail, 0xff2630);
    wrapPatch(
      c,
      f,
      side,
      sIn + span * 0.3,
      sOut - 0.02,
      (sv) => top(sv) - 0.03,
      (sv) => top(sv) - 0.019,
      0.009,
      steps - 3,
    );
    wrapPatch(
      c,
      f,
      side,
      sIn + span * 0.3,
      sOut - 0.02,
      (sv) => bottom(sv) + 0.019,
      (sv) => bottom(sv) + 0.03,
      0.009,
      steps - 3,
    );
    // Reverse and indicator sections at the inner end.
    lamp(w, LightCode.reverse);
    wrapPatch(
      c,
      f,
      side,
      sIn + 0.012,
      sIn + span * 0.14,
      (sv) => bottom(sv) + 0.012,
      (sv) => top(sv) - 0.012,
      0.007,
      2,
    );
    lamp(w, side > 0 ? LightCode.indicatorLeft : LightCode.indicatorRight, 0xd9781e);
    wrapPatch(
      c,
      f,
      side,
      sIn + span * 0.15,
      sIn + span * 0.28,
      (sv) => bottom(sv) + 0.012,
      (sv) => top(sv) - 0.012,
      0.007,
      2,
    );
    lensCover(c, 0xffe3e3);
    wrapPatch(
      c,
      f,
      side,
      sIn - 0.004,
      sOut + 0.004,
      (sv) => bottom(sv) - 0.004,
      (sv) => top(sv) + 0.003,
      0.014,
      steps,
    );
  }
  const zR = s.zRear;
  const lampBot = bottom(sIn);
  if (!hatch) {
    // Chrome garnish across the boot lid between the lamps, and the boot shut line below them.
    finish(w, c.paint.chrome);
    const gy = (top(sIn) + lampBot) / 2;
    w.slab(rect(-sIn + 0.01, gy - 0.012, sIn - 0.01, gy + 0.012, zR - 0.002), NZ, 0.003);
    finish(w, c.paint.seam);
    const sx = capHalfWidth(c, false, lampBot - 0.03) - 0.03;
    w.slab(rect(-sx, lampBot - 0.034, sx, lampBot - 0.028, zR - 0.0015), NZ, 0.0015);
  }
  // Plate recess and plate between the lamps (hatch) or on the bumper.
  const py = hatch
    ? lampBot + 0.02
    : Math.max(s.bumperRear[1] + 0.02, (lampBot + s.bumperRear[1]) / 2 - 0.02);
  finish(w, c.paint.trim);
  w.slab(rect(-0.265, py - 0.08, 0.265, py + 0.08, zR - 0.002), NZ, 0.002);
  plateAt(c, zR - 0.004, py, -1);
  if (near) {
    // Plate lamps.
    lamp(w, LightCode.marker, 0x5c5850);
    for (const x of [-0.12, 0.12])
      w.slab(rect(x - 0.03, py + 0.082, x + 0.03, py + 0.09, zR - 0.004), NZ, 0.002);
  }
}
