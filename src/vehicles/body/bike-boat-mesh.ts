import * as THREE from 'three';
import type { VehicleDef } from '../vehicle-def';
import type { MeshWriter } from './mesh-writer';
import { SURFACE, VehicleGroup, glassSurface } from './mesh-writer';
import { PAINT, type Finish } from './paint-scheme';
import { LIGHT_COLOURS } from './body-details';
import { LightCode } from './vehicle-materials';

const TRIM: Finish = { colour: 0x1a1b1d, surface: SURFACE.plastic };
const CHROME: Finish = { colour: 0xd5d8dc, surface: SURFACE.chrome };
const ALLOY: Finish = { colour: 0x9ea3a8, surface: SURFACE.alloy };
const ENGINE: Finish = { colour: 0x2b2d30, surface: { rough: 0.5, metal: 0.6, coat: 0, paint: 0 } };
const SEAT: Finish = { colour: 0x141414, surface: SURFACE.leather };
const WHITE: Finish = { colour: 0xf3f3f0, surface: SURFACE.livery };

function finish(w: MeshWriter, f: Finish, bone = 0): void {
  w.set({ colour: f.colour, surface: f.surface, bone, group: VehicleGroup.paint, light: -1 });
}

function lamp(w: MeshWriter, code: number, bone = 0, colour?: number): void {
  w.set({
    colour: colour ?? LIGHT_COLOURS[code] ?? 0xffffff,
    surface: SURFACE.lens,
    bone,
    group: VehicleGroup.lights,
    light: code,
  });
}

const v = (x: number, y: number, z: number): THREE.Vector3 => new THREE.Vector3(x, y, z);

/**
 * Sport bike: twin-spar frame, finned engine, sculpted tank, seat and tail cowl, exhaust can;
 * the fork bone carries the fairing, screen, headlamp, forks, fender and clip-on bars.
 */
export function writeBike(w: MeshWriter, def: VehicleDef, fork: number, near: boolean): void {
  const r = def.wheelRadius;
  const half = def.wheelbase / 2;
  const seg = near ? 12 : 8;
  // Frame spars and swingarm.
  finish(w, ALLOY);
  for (const x of [0.1, -0.1]) {
    w.tube(v(x * 0.6, r + 0.6, half - 0.26), v(x, r + 0.3, -0.05), 0.03, near ? 8 : 5);
    w.tube(v(x, r + 0.3, -0.05), v(x, r + 0.12, -0.16), 0.03, near ? 8 : 5);
    w.tube(v(x, r + 0.12, -0.16), v(x, r, -half + 0.02), 0.026, near ? 8 : 5);
  }
  // Engine block with cylinder fins and a side cover.
  finish(w, ENGINE);
  w.box(0, r + 0.12, 0.08, 0.3, 0.26, 0.42);
  w.box(0, r + 0.32, 0.17, 0.26, 0.2, 0.2);
  if (near) {
    finish(w, ALLOY);
    for (let i = 0; i < 4; i++) w.box(0, r + 0.25 + i * 0.045, 0.19, 0.3, 0.012, 0.24);
    w.discX(0.155, r + 0.08, 0.05, 0.09, 14, 1);
    w.discX(-0.155, r + 0.08, 0.05, 0.09, 14, -1);
  }
  // Tank, seat, tail cowl.
  finish(w, PAINT);
  w.pod(
    [
      { z: 0.42, y: r + 0.6, rx: 0.08, ry: 0.06 },
      { z: 0.34, y: r + 0.6, rx: 0.15, ry: 0.11 },
      { z: 0.14, y: r + 0.58, rx: 0.18, ry: 0.13 },
      { z: -0.06, y: r + 0.52, rx: 0.15, ry: 0.11 },
      { z: -0.12, y: r + 0.5, rx: 0.1, ry: 0.07 },
    ],
    seg,
  );
  finish(w, SEAT);
  w.pod(
    [
      { z: -0.08, y: r + 0.47, rx: 0.1, ry: 0.04 },
      { z: -0.2, y: r + 0.47, rx: 0.14, ry: 0.05 },
      { z: -0.46, y: r + 0.5, rx: 0.12, ry: 0.045 },
      { z: -0.62, y: r + 0.55, rx: 0.08, ry: 0.035 },
    ],
    seg,
  );
  finish(w, PAINT);
  w.pod(
    [
      { z: -0.34, y: r + 0.42, rx: 0.12, ry: 0.07 },
      { z: -0.6, y: r + 0.47, rx: 0.1, ry: 0.07 },
      { z: -0.86, y: r + 0.55, rx: 0.05, ry: 0.04 },
    ],
    seg,
  );
  // Side fairing panels under the tank.
  for (const side of [1, -1]) {
    w.pod(
      [
        { z: 0.42, x: side * 0.13, y: r + 0.38, rx: 0.03, ry: 0.12 },
        { z: 0.2, x: side * 0.16, y: r + 0.3, rx: 0.035, ry: 0.16 },
        { z: -0.02, x: side * 0.14, y: r + 0.28, rx: 0.03, ry: 0.1 },
      ],
      near ? 8 : 6,
    );
  }
  // Tail light, plate hanger, rear indicators.
  lamp(w, LightCode.tail);
  w.box(0, r + 0.53, -0.88, 0.12, 0.04, 0.03);
  finish(w, TRIM);
  w.tube(v(0, r + 0.48, -0.82), v(0, r + 0.32, -0.98), 0.012, 5);
  w.set({ colour: 0xe6e3d8, surface: SURFACE.plate });
  w.box(0, r + 0.28, -1.0, 0.18, 0.11, 0.01);
  lamp(w, LightCode.indicatorLeft);
  w.box(0.11, r + 0.45, -0.86, 0.05, 0.025, 0.025);
  lamp(w, LightCode.indicatorRight);
  w.box(-0.11, r + 0.45, -0.86, 0.05, 0.025, 0.025);
  // Exhaust: header and can on the right.
  finish(w, CHROME);
  w.tube(v(-0.06, r - 0.02, 0.18), v(-0.1, r + 0.0, -0.25), 0.028, 8);
  w.tube(v(-0.1, r + 0.0, -0.25), v(-0.16, r + 0.18, -0.62), 0.055, near ? 12 : 6);
  // Footpegs.
  finish(w, ALLOY);
  w.box(0, r + 0.08, -0.22, 0.48, 0.02, 0.03);
  // Fork bone: forks, fender, fairing, screen, headlamp, bars, mirrors.
  finish(w, { colour: 0xc8a24a, surface: SURFACE.alloy }, fork);
  for (const x of [0.085, -0.085]) w.tube(v(x, r + 0.62, half - 0.24), v(x, r, half), 0.022, 8);
  finish(w, PAINT, fork);
  w.pod(
    [
      { z: half - 0.18, y: r + 0.33, rx: 0.07, ry: 0.02 },
      { z: half, y: r + 0.36, rx: 0.08, ry: 0.025 },
      { z: half + 0.18, y: r + 0.3, rx: 0.06, ry: 0.02 },
    ],
    near ? 8 : 6,
  );
  w.pod(
    [
      { z: half - 0.3, y: r + 0.62, rx: 0.2, ry: 0.16 },
      { z: half - 0.12, y: r + 0.62, rx: 0.19, ry: 0.15 },
      { z: half + 0.04, y: r + 0.57, rx: 0.12, ry: 0.1 },
      { z: half + 0.1, y: r + 0.55, rx: 0.06, ry: 0.06 },
    ],
    seg,
  );
  w.set({ colour: 0x2a3438, surface: glassSurface(0.35), bone: fork, group: VehicleGroup.glass, light: -1 });
  const screen = new THREE.Matrix4()
    .makeTranslation(0, r + 0.8, half - 0.14)
    .multiply(new THREE.Matrix4().makeRotationX(-0.75));
  w.orientedBox(screen, 0.28, 0.2, 0.008);
  lamp(w, LightCode.head, fork);
  w.box(0.05, r + 0.6, half + 0.06, 0.07, 0.05, 0.04);
  w.box(-0.05, r + 0.6, half + 0.06, 0.07, 0.05, 0.04);
  lamp(w, LightCode.indicatorLeft, fork);
  w.box(0.18, r + 0.58, half - 0.02, 0.05, 0.03, 0.03);
  lamp(w, LightCode.indicatorRight, fork);
  w.box(-0.18, r + 0.58, half - 0.02, 0.05, 0.03, 0.03);
  finish(w, TRIM, fork);
  for (const x of [1, -1]) {
    w.tube(v(x * 0.08, r + 0.67, half - 0.28), v(x * 0.3, r + 0.64, half - 0.36), 0.016, 6);
    w.tube(v(x * 0.24, r + 0.64, half - 0.35), v(x * 0.31, r + 0.64, half - 0.37), 0.022, 6);
    w.box(x * 0.22, r + 0.78, half - 0.16, 0.08, 0.05, 0.04);
  }
}

/**
 * Boat: lofted V-hull (rising keel, flared bow, sheer line) with a rub rail, deck and cockpit,
 * console with windscreen and wheel, seats, bow rail, outboard engines; the patrol boat adds a
 * wheelhouse and a light bar. Nav lights: bow lamp (head), stern lamp (tail), red/green sidelights.
 */
export function writeBoat(w: MeshWriter, def: VehicleDef, near: boolean): void {
  const L = def.length;
  const W = def.width;
  const h = def.height * 0.55;
  const zR = -L / 2;
  const zF = L / 2;
  const police = def.livery === 'police';
  const stations = near ? 16 : 8;
  const sectionAt = (t: number): THREE.Vector3[] => {
    const z = zR + L * t;
    const bow = Math.max(0, (t - 0.55) / 0.45);
    const hw = (W / 2) * Math.sqrt(Math.max(0.001, 1 - bow * bow * 0.985)) * (t < 0.05 ? 0.97 : 1);
    const keel = h * 0.62 * bow ** 2.2;
    const sheer = h + 0.12 * bow * bow;
    const dead = 0.16 * (1 - 0.4 * bow) * (hw / (W / 2));
    // Left half from the keel up to the sheer; mirrored for the right.
    const half: [number, number][] = [
      [0, keel],
      [hw * 0.45, keel + dead * 0.55],
      [hw * 0.86, keel + dead],
      [hw * 0.94, keel + dead + 0.03],
      [hw * 0.99, (keel + dead + sheer) / 2],
      [hw, sheer],
    ];
    const pts: THREE.Vector3[] = [];
    for (let i = half.length - 1; i > 0; i--) pts.push(v(-half[i][0], half[i][1], z));
    for (const [x, y] of half) pts.push(v(x, y, z));
    return pts;
  };
  const rows: THREE.Vector3[][] = [];
  for (let i = 0; i <= stations; i++) rows.push(sectionAt(i / stations));
  // Hull: topsides paint (white band for police), bottom antifouling.
  const hullColour: Finish = police ? { colour: 0xffffff, surface: SURFACE.paint } : PAINT;
  w.set({
    colour: hullColour.colour,
    surface: hullColour.surface,
    bone: 0,
    group: VehicleGroup.paint,
    light: -1,
  });
  w.grid(rows, false);
  const cols = rows[0].length;
  const mid = (cols - 1) / 2;
  w.set({ colour: 0x2a1414, surface: SURFACE.plastic });
  for (let i = 0; i < stations; i++) {
    for (let c = mid - 2; c < mid + 2; c++) {
      const a = rows[i][c];
      const b = rows[i][c + 1];
      const cc = rows[i + 1][c + 1];
      const d = rows[i + 1][c];
      // Antifouling below the chines, a hair outside the topsides paint.
      const drop = (q: THREE.Vector3): THREE.Vector3 => q.clone().add(v(Math.sign(q.x) * 0.003, -0.004, 0));
      w.flatQuad(drop(a), drop(b), drop(cc), drop(d));
    }
  }
  // Transom.
  const stern = rows[0];
  w.set({ colour: hullColour.colour, surface: hullColour.surface });
  for (let c = 0; c < mid; c++) {
    const a = stern[c];
    const b = stern[c + 1];
    const mirrorA = stern[cols - 1 - c];
    const mirrorB = stern[cols - 2 - c];
    w.flatQuad(a, mirrorA, mirrorB, b);
  }
  // Rub rail and stripe.
  w.set({ colour: police ? 0x1b2735 : 0x111214, surface: SURFACE.rubberTrim });
  for (let i = 0; i < stations; i++) {
    for (const c of [0, cols - 1]) {
      const a = rows[i][c];
      const b = rows[i + 1][c];
      const out = c === 0 ? -1 : 1;
      const q = [
        v(a.x + out * 0.03, a.y - 0.07, a.z),
        v(b.x + out * 0.03, b.y - 0.07, b.z),
        v(b.x + out * 0.03, b.y + 0.005, b.z),
        v(a.x + out * 0.03, a.y + 0.005, a.z),
      ];
      if (out < 0) w.flatQuad(q[0], q[1], q[2], q[3]);
      else w.flatQuad(q[3], q[2], q[1], q[0]);
    }
  }
  if (police) {
    w.set({ colour: 0x1b2735, surface: SURFACE.livery });
    for (let i = 0; i < stations; i++) {
      for (const c of [1, cols - 2]) {
        const a = rows[i][c];
        const b = rows[i + 1][c];
        const out = c < mid ? -1 : 1;
        const q = [
          v(a.x + out * 0.004, a.y - 0.08, a.z),
          v(b.x + out * 0.004, b.y - 0.08, b.z),
          v(b.x + out * 0.004, b.y + 0.06, b.z),
          v(a.x + out * 0.004, a.y + 0.06, a.z),
        ];
        if (out < 0) w.flatQuad(q[0], q[1], q[2], q[3]);
        else w.flatQuad(q[3], q[2], q[1], q[0]);
      }
    }
  }
  // Deck over the bow, cockpit sole and inner walls (white).
  const deckY = h - 0.02;
  const cockpitY = Math.max(0.3, h - 0.5);
  const zDeck = zR + L * 0.55;
  finish(w, WHITE);
  const deckRows = rows
    .filter((row) => row[0].z >= zDeck - 1e-6)
    .map((row) => [
      row[0].clone().setY(deckY + 0.12 * Math.max(0, (row[0].z - zDeck) / (zF - zDeck)) ** 2),
      row[cols - 1].clone().setY(deckY + 0.12 * Math.max(0, (row[0].z - zDeck) / (zF - zDeck)) ** 2),
    ]);
  for (let i = 0; i + 1 < deckRows.length; i++) {
    const [a0, a1] = deckRows[i];
    const [b0, b1] = deckRows[i + 1];
    w.flatQuad(a0, b0, b1, a1);
  }
  const inner = W / 2 - 0.12;
  w.set({ colour: 0xd9d4c6, surface: SURFACE.plastic });
  w.flatQuad(
    v(-inner, cockpitY, zR + 0.15),
    v(-inner, cockpitY, zDeck),
    v(inner, cockpitY, zDeck),
    v(inner, cockpitY, zR + 0.15),
  );
  finish(w, WHITE);
  for (const side of [1, -1]) {
    const a = v(side * inner, cockpitY, zR + 0.15);
    const b = v(side * inner, cockpitY, zDeck);
    const c = v(side * inner, deckY, zDeck);
    const d = v(side * inner, deckY, zR + 0.15);
    if (side > 0) w.flatQuad(a, b, c, d);
    else w.flatQuad(a, d, c, b);
    // Gunwale cap.
    w.box(
      (side * (inner + W / 2)) / 2,
      deckY + 0.015,
      (zR + zDeck) / 2,
      W / 2 - inner + 0.02,
      0.03,
      zDeck - zR - 0.1,
    );
  }
  w.flatQuad(
    v(inner, cockpitY, zDeck),
    v(-inner, cockpitY, zDeck),
    v(-inner, deckY, zDeck),
    v(inner, deckY, zDeck),
  );
  // Console with windscreen and wheel.
  const cz = zR + L * 0.42;
  finish(w, WHITE);
  w.box(0.25, cockpitY + 0.45, cz, 0.7, 0.9, 0.55);
  w.set({ colour: 0x2a3438, surface: glassSurface(0.3), group: VehicleGroup.glass });
  const screen = new THREE.Matrix4()
    .makeTranslation(0.25, cockpitY + 1.08, cz + 0.2)
    .multiply(new THREE.Matrix4().makeRotationX(-0.55));
  w.orientedBox(screen, 0.9, 0.42, 0.012);
  finish(w, TRIM);
  w.tube(v(0.25, cockpitY + 0.9, cz - 0.28), v(0.25, cockpitY + 0.95, cz - 0.36), 0.12, near ? 12 : 6);
  // Seats.
  finish(w, { colour: 0xe8e2d2, surface: SURFACE.leather });
  for (const x of [0.25, -0.45]) {
    w.box(x, cockpitY + 0.25, cz - 0.75, 0.55, 0.12, 0.5);
    w.box(x, cockpitY + 0.55, cz - 1.0, 0.55, 0.5, 0.12);
  }
  w.box(0, cockpitY + 0.22, zR + 0.45, W - 0.4, 0.12, 0.5);
  if (police) {
    // Wheelhouse over the console.
    finish(w, WHITE);
    for (const x of [-0.7, 0.7]) {
      w.box(x, cockpitY + 1.4, cz + 0.25, 0.06, 1.1, 0.06);
      w.box(x, cockpitY + 1.4, cz - 0.95, 0.06, 1.1, 0.06);
    }
    w.box(0, cockpitY + 1.98, cz - 0.35, 1.6, 0.08, 1.45);
    w.set({ colour: 0x1d2a33, surface: glassSurface(0.4), group: VehicleGroup.glass });
    w.box(0, cockpitY + 1.4, cz + 0.27, 1.34, 1.0, 0.02);
    finish(w, TRIM);
    w.box(0, cockpitY + 2.05, cz - 0.35, 1.1, 0.06, 0.26);
    for (let i = 0; i < 4; i++) {
      const x = -0.42 + i * 0.28;
      lamp(w, x > 0 ? LightCode.barRed : LightCode.barBlue, 0, x > 0 ? 0xff1d1d : 0x2350ff);
      w.box(x, cockpitY + 2.12, cz - 0.35, 0.24, 0.09, 0.2);
    }
  }
  // Bow rail.
  if (near) {
    finish(w, CHROME);
    for (const side of [1, -1]) {
      const pts = deckRows.map(([a, b]) => (side > 0 ? b : a)).filter((_, i) => i % 2 === 0);
      for (let i = 0; i + 1 < pts.length; i++) {
        const a = pts[i].clone().add(v(-side * 0.08, 0.32, 0));
        const b = pts[i + 1].clone().add(v(-side * 0.08, 0.32, 0));
        w.tube(a, b, 0.014, 5, false);
        w.tube(pts[i].clone().add(v(-side * 0.08, 0, 0)), a, 0.012, 5, false);
      }
    }
  }
  // Outboards.
  const engines = police ? [0.45, -0.45] : [0];
  for (const x of engines) {
    finish(w, police ? TRIM : { colour: 0x16171a, surface: SURFACE.gloss });
    w.pod(
      [
        { z: zR - 0.05, x, y: h + 0.15, rx: 0.2, ry: 0.22 },
        { z: zR - 0.35, x, y: h + 0.18, rx: 0.24, ry: 0.28 },
        { z: zR - 0.62, x, y: h + 0.15, rx: 0.18, ry: 0.22 },
      ],
      near ? 12 : 8,
    );
    finish(w, ENGINE);
    w.box(x, h * 0.35, zR - 0.35, 0.1, h * 0.9, 0.22);
    w.box(x, 0.02, zR - 0.38, 0.12, 0.08, 0.36);
  }
  // Nav lights.
  lamp(w, LightCode.head);
  w.box(0, deckY + 0.2, zF - 0.25, 0.12, 0.06, 0.08);
  lamp(w, LightCode.tail);
  w.box(0, h + 0.62, zR + 0.3, 0.06, 0.1, 0.06);
  lamp(w, LightCode.marker, 0, 0xff2a2a);
  w.box(0.42, deckY + 0.1, zF - 1.4, 0.04, 0.05, 0.1);
  lamp(w, LightCode.marker, 0, 0x2aff6a);
  w.box(-0.42, deckY + 0.1, zF - 1.4, 0.04, 0.05, 0.1);
}
