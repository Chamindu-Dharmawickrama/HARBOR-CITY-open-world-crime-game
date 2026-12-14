import * as THREE from 'three';
import { halfSection, sideXAt } from './body-mesh';
import { greenFront, greenHalfWidth, greenY, monotoneCubic } from './body-shape';
import { capHalfWidth, circle, deck, finish, lamp, NZ, rect, Z, type DetailContext } from './detail-kit';
import { SURFACE, VehicleGroup } from './mesh-writer';
import { plateAt, writeCarHeadlamps, writeCarTailLamps } from './end-lamps';
import { LightCode } from './vehicle-materials';

export { LIGHT_COLOURS, type DetailContext } from './detail-kit';

/**
 * A patch hugging the lower-body side between z0 and z1 (left side for side = 1), from yLo(z) to
 * yHi(z), lifted `lift` off the paint. `bone(z, y)` picks the bone per quad (doors).
 */
function sidePatch(
  c: DetailContext,
  side: 1 | -1,
  z0: number,
  z1: number,
  yLo: (z: number) => number,
  yHi: (z: number) => number,
  lift: number,
  steps: number,
  bone: (z: number, y: number) => number = () => 0,
  rows = 1,
): void {
  const S = c.d.side.length;
  const grid: THREE.Vector3[][] = [];
  for (let k = 0; k <= steps; k++) {
    const z = z0 + ((z1 - z0) * k) / steps;
    const half = halfSection(c.def, c.s, c.d, z);
    const row: THREE.Vector3[] = [];
    for (let j = 0; j <= rows; j++) {
      const y = yLo(z) + ((yHi(z) - yLo(z)) * j) / rows;
      row.push(new THREE.Vector3(side * sideXAt(half, S, y), y, z));
    }
    grid.push(row);
  }
  // Lift along the surface normal (from the grid), then emit flat-ish quads.
  const n = new THREE.Vector3();
  const a = new THREE.Vector3();
  const b = new THREE.Vector3();
  const lifted = grid.map((row, k) =>
    row.map((p, j) => {
      a.subVectors(grid[Math.min(steps, k + 1)][j], grid[Math.max(0, k - 1)][j]);
      b.subVectors(row[Math.min(rows, j + 1)], row[Math.max(0, j - 1)]);
      n.crossVectors(b, a).normalize();
      if (side < 0) n.negate();
      return p.clone().addScaledVector(n, lift);
    }),
  );
  const pen = { ...c.w.pen };
  for (let k = 0; k < steps; k++) {
    for (let j = 0; j < rows; j++) {
      const q = [lifted[k][j], lifted[k][j + 1], lifted[k + 1][j + 1], lifted[k + 1][j]];
      c.w.set({ ...pen, bone: bone((q[0].z + q[2].z) / 2, (q[0].y + q[2].y) / 2) });
      if (side > 0) c.w.flatQuad(q[0], q[1], q[2], q[3]);
      else c.w.flatQuad(q[3], q[2], q[1], q[0]);
    }
  }
  c.w.set(pen);
}

/** Bone of the door covering (z, y) on a side, or the body. */
function doorAt(c: DetailContext, side: 1 | -1): (z: number, y: number) => number {
  return (z, y) => {
    const i = c.s.doors.findIndex((door) => z > door.z0 && z < door.z1);
    if (i < 0 || y < c.s.sill + 0.02) return 0;
    return c.bones.doors[i][side > 0 ? 0 : 1];
  };
}

/** Everything on the outside of a car body except the shell and the wheels. */
export function writeBodyDetails(c: DetailContext): void {
  const { s } = c;
  if (s.boxy) writeBoxyFront(c);
  else writeCarHeadlamps(c);
  writeRear(c);
  writeMirrors(c);
  // Roof lights read from far away: on both levels.
  if (c.def.lightBar) writeLightBar(c);
  if (c.def.livery === 'taxi') writeTaxiSign(c);
  if (!c.near) return;
  writeWipers(c);
  writeSideMarkers(c);
  if (s.bed) writeBed(c);
  if (!s.boxy && !s.bed) {
    // Roof antenna fin.
    finish(c.w, c.paint.blackGloss);
    const zr = s.green.zRoofRear + 0.18;
    c.w.orientedBox(new THREE.Matrix4().makeTranslation(0, s.roof + 0.03, zr), 0.06, 0.06, 0.17);
  }
  writeLivery(c);
}

/** Vans, buses and trucks: square lamps at the corners, a big grille, black bumper. */
function writeBoxyFront(c: DetailContext): void {
  const { w, s, def, near } = c;
  const zF = s.zFront;
  const top = deck(c, zF) - 0.08;
  const lampH = def.style === 'bus' ? 0.16 : 0.15;
  const y0 = def.style === 'bus' ? s.sill + 0.42 : top - lampH;
  const y1 = y0 + lampH;
  const edge = capHalfWidth(c, true, (y0 + y1) / 2) - 0.03;
  const inner = edge - (def.style === 'bus' ? 0.32 : 0.3);
  for (const side of [1, -1]) {
    w.set({ colour: 0x3f444a, surface: SURFACE.chrome, bone: 0, group: VehicleGroup.paint, light: -1 });
    w.slab(rect(side > 0 ? inner : -edge, y0, side > 0 ? edge : -inner, y1, zF + 0.004), Z, 0.006);
    lamp(w, LightCode.head);
    const lx = side * (inner + (edge - inner) * 0.4);
    if (near) {
      w.slab(circle(lx, (y0 + y1) / 2, zF + 0.01, lampH * 0.34, 12), Z, 0.004);
      lamp(w, side > 0 ? LightCode.indicatorLeft : LightCode.indicatorRight);
      w.slab(
        rect(side > 0 ? edge - 0.07 : -edge, y0 + 0.01, side > 0 ? edge : -edge + 0.07, y1 - 0.01, zF + 0.01),
        Z,
        0.004,
      );
    } else w.slab(rect(side > 0 ? inner : -edge, y0, side > 0 ? edge : -inner, y1, zF + 0.01), Z, 0.003);
  }
  // Grille.
  const gx = inner - 0.04;
  const gTop = def.style === 'bus' ? y1 : top;
  const gBot = def.style === 'bus' ? y0 : s.bumperFront[1] + 0.02;
  finish(w, def.livery === 'armored' ? c.paint.trim : c.paint.blackGloss);
  w.slab(rect(-gx, gBot, gx, gTop, zF + 0.003), Z, 0.004);
  if (near && def.style !== 'bus') {
    finish(w, def.livery === 'armored' || def.livery === 'swat' ? c.paint.trim : c.paint.chrome);
    for (let i = 0; i <= 4; i++) {
      const y = gBot + ((gTop - gBot) * i) / 4;
      w.box(0, y, zF + 0.012, gx * 2, 0.014, 0.014);
    }
    for (const fx of [-0.5, 0, 0.5]) w.box(gx * fx, (gTop + gBot) / 2, zF + 0.012, 0.016, gTop - gBot, 0.014);
  }
  if (def.style === 'bus') {
    // Destination display above the windscreen.
    lamp(w, LightCode.marker, 0xffb347);
    const y = greenY(s.green, 0.93);
    const z = greenFront(s.green, 0.93) + 0.012;
    w.slab(rect(-0.8, y - 0.1, 0.8, y + 0.05, z), new THREE.Vector3(0, 0.1, 1).normalize(), 0.006);
  }
  // Bumper bar.
  finish(w, c.paint.bumper);
  const by = (s.bumperFront[0] + s.bumperFront[1]) / 2;
  w.box(0, by, zF + 0.06, s.halfWidth * 2 - 0.1, s.bumperFront[1] - s.bumperFront[0], 0.12);
  plateAt(c, zF + 0.125, by, 1);
}

/** Rear: tail lamp clusters (wrapping), reverse and indicator sections, third brake light, plate, exhaust. */
function writeRear(c: DetailContext): void {
  const { w, s, def, near } = c;
  const zR = s.zRear;
  const zc = zR - 0.004;
  if (s.boxy) {
    const y0 = s.sill + 0.35;
    const y1 = Math.min(s.belt + 0.25, y0 + (def.style === 'bus' ? 0.5 : 0.55));
    for (const side of [1, -1]) {
      const edge = capHalfWidth(c, false, (y0 + y1) / 2) - 0.02;
      const x0 = side * (edge - 0.13);
      const x1 = side * edge;
      lamp(w, LightCode.tail);
      w.slab(rect(Math.min(x0, x1), y0 + (y1 - y0) * 0.45, Math.max(x0, x1), y1, zc), NZ, 0.008);
      lamp(w, side > 0 ? LightCode.indicatorLeft : LightCode.indicatorRight);
      w.slab(
        rect(Math.min(x0, x1), y0 + (y1 - y0) * 0.22, Math.max(x0, x1), y0 + (y1 - y0) * 0.43, zc),
        NZ,
        0.008,
      );
      lamp(w, LightCode.reverse);
      w.slab(rect(Math.min(x0, x1), y0, Math.max(x0, x1), y0 + (y1 - y0) * 0.2, zc), NZ, 0.008);
    }
    finish(w, c.paint.bumper);
    const by = (s.bumperRear[0] + s.bumperRear[1]) / 2;
    w.box(0, by, zR - 0.05, s.halfWidth * 2 - 0.08, s.bumperRear[1] - s.bumperRear[0], 0.1);
    plateAt(c, zR - 0.004, s.bumperRear[1] + 0.12, -1);
    if (near) {
      // Rear door handle and hinge line.
      finish(w, c.paint.seam);
      w.box(0, (s.belt + s.roof) / 2 - 0.2, zR - 0.003, 0.008, s.roof - s.sill - 0.6, 0.006);
      finish(w, c.paint.chrome);
      w.box(0.12, s.belt, zR - 0.01, 0.14, 0.03, 0.02);
    }
    return;
  }
  if (def.style !== 'pickup') writeCarTailLamps(c);
  else writePickupTail(c);
  writeRearLower(c);
}

/** Pickup tail: tall lamps on the bed corners. */
function writePickupTail(c: DetailContext): void {
  const { w, s, near } = c;
  const zR = s.zRear;
  const zc = zR - 0.004;
  const top = Math.min(deck(c, zR) - 0.02, deck(c, zR + 0.1) - s.shoulderDrop * 0.5);
  const h = 0.32;
  const y0 = top - h;
  const yMid = (top + y0) / 2;
  const edge = capHalfWidth(c, false, yMid) - 0.005;
  const inner = edge - 0.12;
  for (const side of [1, -1] as const) {
    const x0 = side * inner;
    const x1 = side * edge;
    lamp(w, LightCode.tail);
    w.slab(rect(Math.min(x0, x1), y0, Math.max(x0, x1), top, zc), NZ, 0.006);
    if (!near) continue;
    // Darker outer ring, reverse lamp and indicator inside the cluster.
    lamp(w, LightCode.tail, 0x6e0a0f);
    w.slab(rect(Math.min(x0, x1), y0, Math.max(x0, x1), y0 + 0.012, zc - 0.006), NZ, 0.002);
    lamp(w, LightCode.reverse);
    const rx0 = side * (inner + 0.02);
    const rx1 = side * (inner + Math.min(0.12, (edge - inner) * 0.35));
    w.slab(rect(Math.min(rx0, rx1), y0 + h * 0.18, Math.max(rx0, rx1), y0 + h * 0.62, zc - 0.006), NZ, 0.002);
    lamp(w, side > 0 ? LightCode.indicatorLeft : LightCode.indicatorRight);
    const ix0 = side * (edge - Math.min(0.14, (edge - inner) * 0.4));
    w.slab(rect(Math.min(ix0, x1), y0 + h * 0.18, Math.max(ix0, x1), y0 + h * 0.62, zc - 0.006), NZ, 0.002);
    // Wrap around the rear corner.
    const wrap = Math.min(s.rearCorner * 0.9, 0.04);
    lamp(w, LightCode.tail);
    sidePatch(
      c,
      side,
      zR,
      zR + wrap,
      (z) => y0 + 0.4 * h * ((z - zR) / wrap),
      () => top,
      0.003,
      3,
    );
  }
  // Plate recess and plate.
  const py = Math.max(s.bumperRear[1] + 0.07, y0 - 0.1);
  finish(w, c.paint.trim);
  w.slab(rect(-0.27, py - 0.085, 0.27, py + 0.085, zR - 0.002), NZ, 0.002);
  plateAt(c, zR - 0.004, py, -1);
}

/** Third brake light, diffuser, reflectors and exhaust (cars and pickups). */
function writeRearLower(c: DetailContext): void {
  const { w, s, def, near } = c;
  const zR = s.zRear;
  // Third brake light on the rear glass / boot lip.
  if (near && !s.bed) {
    lamp(w, LightCode.tail);
    const v = def.style === 'hatch' ? 0.95 : 0.9;
    const g = s.green;
    const yb = greenY(g, v);
    const zb = g.zBaseRear + (g.zRoofRear - g.zBaseRear) * v - 0.01;
    w.box(0, yb, zb, 0.36, 0.022, 0.02);
  }
  // Diffuser, reflectors, exhaust.
  finish(w, c.paint.trim);
  const dx = capHalfWidth(c, false, s.sill + 0.08) * 0.75;
  w.slab(rect(-dx, s.sill + 0.04, dx, s.sill + 0.12, zR - 0.002), NZ, 0.003);
  if (!near) return;
  w.set({ colour: 0x8e0c12, surface: SURFACE.gloss });
  for (const side of [1, -1])
    w.slab(rect(side * (dx + 0.02), s.sill + 0.15, side * (dx + 0.12), s.sill + 0.18, zR - 0.003), NZ, 0.003);
  finish(w, c.paint.chrome);
  const twin = def.class === 'sports' || def.class === 'muscle';
  for (const x of twin ? [0.42, 0.5, -0.42, -0.5] : [-0.45]) {
    finish(w, c.paint.chrome);
    w.tube(
      new THREE.Vector3(x, s.sill + 0.06, zR + 0.12),
      new THREE.Vector3(x, s.sill + 0.06, zR - 0.03),
      0.032,
      10,
      false,
    );
    w.set({ colour: 0x0a0a0a, surface: SURFACE.rubberTrim });
    w.slab(circle(x, s.sill + 0.06, zR - 0.029, 0.026, 10), NZ, 0.001);
  }
}

/** Door mirrors (on the front doors' bones) with indicator repeaters. */
function writeMirrors(c: DetailContext): void {
  const { w, s, def, near } = c;
  const door = s.doors[0];
  if (!door) return;
  const big = def.style === 'bus' || def.style === 'truck';
  if (big) {
    const z = door.z1 - 0.05;
    const half = halfSection(def, s, c.d, z);
    const y = s.belt + 0.25;
    const xBody = sideXAt(half, c.d.side.length, Math.min(y, s.belt - 0.03));
    for (const side of [1, -1] as const) {
      const bone = c.bones.doors[0][side > 0 ? 0 : 1];
      finish(w, c.paint.trim, bone);
      w.box(side * (xBody + 0.12), y - 0.02, z, 0.24, 0.03, 0.05);
      const hx = side * (xBody + 0.29);
      w.box(hx, y + 0.01, z, 0.12, 0.28, 0.085);
      if (!near) continue;
      w.set({ colour: 0xc9ced4, surface: SURFACE.chrome, bone });
      w.slab(rect(hx - 0.048, y - 0.118, hx + 0.048, y + 0.138, z - 0.043), NZ, 0.002);
    }
    return;
  }
  // Car mirrors: an aerodynamic pod on a short sail at the door's front top corner.
  const z = door.z1 - 0.17;
  const half = halfSection(def, s, c.d, z);
  const xBody = sideXAt(half, c.d.side.length, s.belt - 0.03);
  const hy = s.belt + 0.11;
  const segs = near ? 14 : 8;
  for (const side of [1, -1] as const) {
    const bone = c.bones.doors[0][side > 0 ? 0 : 1];
    finish(w, c.paint.blackGloss, bone);
    w.box(side * (xBody + 0.025), s.belt + 0.025, z + 0.02, 0.07, 0.05, 0.14);
    finish(w, c.paint.trim, bone);
    w.box(side * (xBody + 0.07), hy - 0.035, z + 0.005, 0.08, 0.03, 0.045);
    const hx = side * (xBody + 0.165);
    finish(w, c.paint.doors, bone);
    w.pod(
      [
        { z: z - 0.045, x: hx, y: hy, rx: 0.098, ry: 0.056 },
        { z: z - 0.02, x: hx, y: hy, rx: 0.102, ry: 0.06 },
        { z: z + 0.025, x: hx + side * 0.006, y: hy - 0.002, rx: 0.088, ry: 0.05 },
        { z: z + 0.05, x: hx + side * 0.014, y: hy - 0.004, rx: 0.05, ry: 0.028 },
      ],
      segs,
      true,
    );
    if (!near) continue;
    w.set({ colour: 0xaab6c0, surface: SURFACE.chrome, bone });
    const glass: THREE.Vector3[] = [];
    for (let i = 0; i < 16; i++) {
      const a = (i / 16) * Math.PI * 2;
      glass.push(new THREE.Vector3(hx + Math.cos(a) * 0.087, hy + Math.sin(a) * 0.047, z - 0.046));
    }
    w.slab(glass, NZ, 0.002);
    lamp(w, side > 0 ? LightCode.indicatorLeft : LightCode.indicatorRight, undefined, bone);
    w.box(hx + side * 0.03, hy - 0.05, z + 0.012, 0.11, 0.008, 0.03);
  }
}

/** Wiper arms lying along the bottom of the windscreen. */
function writeWipers(c: DetailContext): void {
  const { w, s } = c;
  const g = s.green;
  const v = 0.1;
  const y = greenY(g, v) + 0.012;
  const z = greenFront(g, v) + 0.01;
  const slope = Math.atan2(greenY(g, 1) - greenY(g, 0), greenFront(g, 0) - greenFront(g, 1));
  finish(w, c.paint.trim);
  const len = Math.min(0.62, g.hwBase * 0.7);
  for (const x of [-g.hwBase * 0.12, g.hwBase * 0.62]) {
    const m = new THREE.Matrix4()
      .makeTranslation(x - len / 2 + 0.05, y, z)
      .multiply(new THREE.Matrix4().makeRotationX(-slope))
      .multiply(new THREE.Matrix4().makeRotationZ(0.08));
    w.orientedBox(m, len, 0.012, 0.022);
  }
}

/** Amber side repeaters on the front wings. */
function writeSideMarkers(c: DetailContext): void {
  const { s, def } = c;
  if (s.boxy && def.style === 'bus') return;
  const z = def.wheelbase / 2 + s.archRadius + 0.12;
  if (z > s.zFront - 0.15) return;
  const y = monotoneCubic(s.deck, z) - s.shoulderDrop - 0.05;
  for (const side of [1, -1] as const) {
    lamp(c.w, side > 0 ? LightCode.indicatorLeft : LightCode.indicatorRight);
    sidePatch(
      c,
      side,
      z - 0.035,
      z + 0.035,
      () => y - 0.012,
      () => y + 0.012,
      0.003,
      1,
    );
  }
}

/** Pickup load bed: floor, inner walls, rail caps and the cab's back wall. */
function writeBed(c: DetailContext): void {
  const { w, s, def } = c;
  const bed = s.bed;
  if (!bed) return;
  const liner = { colour: 0x1e1f21, surface: SURFACE.rubberTrim };
  const S = c.d.side.length;
  const half0 = halfSection(def, s, c.d, (bed.z0 + bed.z1) / 2);
  const railY = half0[S][1];
  const outer = half0[S][0];
  const innerX = outer - 0.07;
  finish(w, liner);
  w.flatQuad(
    new THREE.Vector3(-innerX, bed.floor, bed.z0),
    new THREE.Vector3(-innerX, bed.floor, bed.z1),
    new THREE.Vector3(innerX, bed.floor, bed.z1),
    new THREE.Vector3(innerX, bed.floor, bed.z0),
  );
  for (const side of [1, -1]) {
    // Inner wall (faces the bed centre).
    const a = new THREE.Vector3(side * innerX, bed.floor, bed.z0);
    const b = new THREE.Vector3(side * innerX, bed.floor, bed.z1);
    const cc = new THREE.Vector3(side * innerX, railY, bed.z1);
    const d = new THREE.Vector3(side * innerX, railY, bed.z0);
    finish(w, liner);
    if (side > 0) w.flatQuad(a, d, cc, b);
    else w.flatQuad(a, b, cc, d);
    // Rail cap.
    finish(w, c.paint.body);
    w.box(
      (side * (innerX + outer)) / 2,
      railY + 0.012,
      (bed.z0 + bed.z1) / 2,
      outer - innerX + 0.01,
      0.024,
      bed.z1 - bed.z0,
    );
  }
  // Cab back wall and the tailgate's inner face.
  finish(w, liner);
  w.flatQuad(
    new THREE.Vector3(innerX, bed.floor, bed.z1),
    new THREE.Vector3(-innerX, bed.floor, bed.z1),
    new THREE.Vector3(-innerX, s.belt, bed.z1),
    new THREE.Vector3(innerX, s.belt, bed.z1),
  );
  w.flatQuad(
    new THREE.Vector3(-innerX, bed.floor, bed.z0),
    new THREE.Vector3(innerX, bed.floor, bed.z0),
    new THREE.Vector3(innerX, railY, bed.z0),
    new THREE.Vector3(-innerX, railY, bed.z0),
  );
  finish(w, c.paint.body);
  w.box(0, railY + 0.012, bed.z0 - 0.02, innerX * 2, 0.024, 0.06);
}

/** Liveries: police, taxi, ambulance, SWAT, armoured. Light bars for emergency vehicles. */
/** Taxi roof sign (lit). */
function writeTaxiSign(c: DetailContext): void {
  const { w, s } = c;
  const z = (s.green.zRoofFront + s.green.zRoofRear) / 2 + 0.05;
  finish(w, c.paint.blackGloss);
  w.box(0, s.roof + 0.03, z, 0.62, 0.04, 0.3);
  lamp(w, LightCode.marker);
  w.orientedBox(new THREE.Matrix4().makeTranslation(0, s.roof + 0.13, z), 0.56, 0.16, 0.2);
}

function writeLivery(c: DetailContext): void {
  const { w, s, def } = c;
  switch (def.livery) {
    case 'taxi': {
      // Checker band along the sides.
      const y = s.belt - 0.13;
      for (const side of [1, -1] as const) {
        const bone = doorAt(c, side);
        for (let row = 0; row < 2; row++) {
          for (let z0 = s.zRear + 0.45 + row * 0.07; z0 < s.zFront - 0.6; z0 += 0.14) {
            w.set({ colour: 0x0d0d0d, surface: SURFACE.livery, group: VehicleGroup.paint, light: -1 });
            sidePatch(
              c,
              side,
              z0,
              z0 + 0.07,
              () => y - row * 0.07 - 0.07,
              () => y - row * 0.07,
              0.002,
              1,
              bone,
            );
          }
        }
      }
      break;
    }
    case 'police': {
      writePushBar(c);
      // Gold shield on the front doors.
      for (const side of [1, -1] as const) {
        const door = s.doors[0];
        if (!door) break;
        const z = (door.z0 + door.z1) / 2;
        const y = s.belt - 0.2;
        w.set({ colour: 0xc9a23a, surface: SURFACE.chrome, group: VehicleGroup.paint, light: -1 });
        sidePatch(
          c,
          side,
          z - 0.08,
          z + 0.08,
          () => y - 0.09,
          () => y + 0.08,
          0.003,
          2,
          doorAt(c, side),
        );
      }
      // Spotlight by the driver's A-pillar.
      finish(w, c.paint.chrome);
      const g = s.green;
      const z = greenFront(g, 0.15) - g.cornerBase - 0.1;
      w.tube(
        new THREE.Vector3(g.hwBase + 0.03, s.belt + 0.14, z),
        new THREE.Vector3(g.hwBase + 0.03, s.belt + 0.14, z + 0.14),
        0.05,
        10,
      );
      break;
    }
    case 'ambulance':
    case 'swat': {
      const stripe = c.paint.stripe ?? 0xcc1111;
      const y1 = s.belt - 0.08;
      const y0 = y1 - (def.livery === 'ambulance' ? 0.16 : 0.1);
      for (const side of [1, -1] as const) {
        w.set({ colour: stripe, surface: SURFACE.livery, group: VehicleGroup.paint, light: -1 });
        sidePatch(
          c,
          side,
          s.zRear + 0.12,
          s.zFront - 0.5,
          () => y0,
          () => y1,
          0.002,
          18,
          doorAt(c, side),
        );
        if (def.livery === 'swat') {
          // Running boards under the doors.
          finish(w, c.paint.trim);
          const door = s.doors[0];
          if (door) w.box(side * (s.halfWidth - 0.08), s.sill - 0.04, door.z0, 0.22, 0.04, 1.1);
        }
      }
      if (def.livery === 'ambulance') {
        // Rear chevrons.
        for (let i = -3; i <= 3; i++) {
          w.set({
            colour: i % 2 === 0 ? 0xd2141e : 0xf4f4f4,
            surface: SURFACE.livery,
            group: VehicleGroup.paint,
            light: -1,
          });
          const x = i * 0.18;
          w.slab(
            [
              new THREE.Vector3(x - 0.09, s.sill + 0.3, s.zRear - 0.004),
              new THREE.Vector3(x + 0.09, s.sill + 0.3, s.zRear - 0.004),
              new THREE.Vector3(x + 0.19, s.sill + 0.62, s.zRear - 0.004),
              new THREE.Vector3(x + 0.01, s.sill + 0.62, s.zRear - 0.004),
            ],
            NZ,
            0.002,
          );
        }
        // Corner beacons.
        for (const z of [s.green.zRoofFront - 0.05, s.green.zRoofRear + 0.05]) {
          for (const side of [1, -1]) {
            lamp(w, side > 0 ? LightCode.barRed : LightCode.barBlue, side > 0 ? 0xff2020 : 0xffffff);
            w.box(side * (s.green.hwRoof - 0.06), s.roof + 0.04, z, 0.12, 0.08, 0.1);
          }
        }
      } else writePushBar(c);
      break;
    }
    case 'armored': {
      // Rivet rows and gun ports along the box.
      const g = s.green;
      const xAt = (y: number): number => greenHalfWidth(g, (y - g.yBase) / (g.yRoofEdge - g.yBase));
      for (const side of [1, -1]) {
        finish(w, { colour: 0x2f3626, surface: SURFACE.steel });
        for (let z = s.zRear + 0.3; z < greenFront(g, 0.5) - 0.6; z += 0.36) {
          for (const y of [s.belt + 0.08, s.roof - 0.16])
            w.box(side * (xAt(y) + 0.006), y, z, 0.016, 0.025, 0.025);
        }
        finish(w, c.paint.trim);
        for (const z of [s.zRear + 1.4, s.zRear + 2.6])
          w.box(side * (xAt(s.belt + 0.55) + 0.004), s.belt + 0.55, z, 0.02, 0.06, 0.16);
        finish(w, { colour: 0x2f3626, surface: SURFACE.steel });
        const door = s.doors[0];
        if (door) w.box(side * (s.halfWidth - 0.06), s.sill - 0.03, door.z0 + 0.4, 0.2, 0.04, 0.6);
      }
      break;
    }
    case 'none':
      break;
  }
}

function writeLightBar(c: DetailContext): void {
  const { w, s, def } = c;
  const g = s.green;
  const z = s.boxy ? g.zRoofFront - 0.22 : g.zRoofFront - 0.28;
  const width = Math.min(1.3, g.hwRoof * 2 - 0.08);
  finish(w, c.paint.blackGloss);
  w.box(0, s.roof + 0.03, z, width, 0.05, 0.26);
  const modules = 6;
  const ambulance = def.livery === 'ambulance';
  for (let i = 0; i < modules; i++) {
    const x = -width / 2 + (width / modules) * (i + 0.5);
    const red = x > 0;
    lamp(w, red ? LightCode.barRed : LightCode.barBlue, red ? 0xff1d1d : ambulance ? 0xffffff : 0x2350ff);
    w.box(x, s.roof + 0.1, z, width / modules - 0.012, 0.09, 0.22);
  }
}

/** Black push bar ahead of the grille (police, SWAT). */
function writePushBar(c: DetailContext): void {
  const { w, s } = c;
  const zF = s.zFront + 0.1;
  const top = monotoneCubic(s.deck, s.zFront) - 0.02;
  finish(w, c.paint.trim);
  for (const x of [-0.32, 0.32]) {
    w.tube(new THREE.Vector3(x, s.sill + 0.05, zF), new THREE.Vector3(x, top, zF), 0.03, 8);
    w.tube(new THREE.Vector3(x, top - 0.05, zF), new THREE.Vector3(x, top - 0.05, zF - 0.14), 0.022, 6);
  }
  for (const y of [s.sill + 0.22, top - 0.06])
    w.tube(new THREE.Vector3(-0.36, y, zF), new THREE.Vector3(0.36, y, zF), 0.025, 8);
}
