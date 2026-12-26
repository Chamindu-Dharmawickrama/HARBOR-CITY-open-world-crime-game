import { cabinCentreFor, cabinLengthFor } from '../sim/raycast-vehicle';
import type { VehicleDef } from '../vehicle-def';

/**
 * The shape of a procedural car body, in the vehicle frame (+Z forward, +X left, +Y up; origin
 * mid-wheelbase on the ground). Two surfaces: the lower body, lofted along Z from cross sections
 * (sill → bulging side → rounded shoulder → crowned top), and the greenhouse, a rounded frustum
 * from the beltline to the roof whose faces are the windscreen, side windows and rear window.
 */
export interface BodyShape {
  zRear: number;
  zFront: number;
  /** Underside of the sides (the sill). */
  sill: number;
  /** Half width of the lower body at its widest. */
  halfWidth: number;
  belt: number;
  roof: number;
  /** Lower body top along the centreline, (z, y) knots of a monotone cubic. */
  deck: [number, number][];
  /** Vertical drop from the deck to the shoulder crease, and the shoulder's horizontal rounding. */
  shoulderDrop: number;
  shoulderRound: number;
  /** Rise of the top's centreline above its edges (hood/deck crown). */
  crown: number;
  /** Lower side tuck under (fraction of the half width at the sill). */
  tuck: number;
  /** Plan-view corner radii at the front and the rear. */
  frontCorner: number;
  rearCorner: number;
  /** Underside rise at the very ends (approach/departure). */
  frontRise: number;
  rearRise: number;
  archRadius: number;
  /** Extra half width over the wheels (wheel-arch flares / muscle hips), fades along the body. */
  flare: number;
  green: Greenhouse;
  /** Side window zones of the greenhouse, front to rear. */
  sideZones: SideZone[];
  /** Lower-body door spans (z1 front edge > z0 rear edge) — front door first. */
  doors: DoorSpan[];
  /** Bumper bands (y ranges) and whether they are painted or black plastic. */
  bumperFront: [number, number];
  bumperRear: [number, number];
  bumperDepth: number;
  paintedBumpers: boolean;
  /** Black plastic cladding along the lower sides (vans, pickups, trucks). */
  cladding: number;
  boxy: boolean;
  /** Open load bed behind the cab (pickup): z range and floor height. */
  bed: { z0: number; z1: number; floor: number } | null;
  /** Rear window: glass band on the greenhouse rear face (v range), or null for a solid back. */
  rearGlass: [number, number] | null;
  /** Windscreen glass band (v range). */
  screenGlass: [number, number];
  /** Driver seat (root on the cabin floor); `low`: this much lower than usual, under a low roof (m). */
  seat: { x: number; y: number; z: number; low: number };
  /** Rows of seats behind the driver (z of each row's root). */
  rearRows: number[];
}

/** Rounded frustum from the belt (v = 0) to the roof edge (v = 1), then a rounded roof. */
export interface Greenhouse {
  /** Base (belt) and roof-edge z extents. */
  zBaseRear: number;
  zBaseFront: number;
  zRoofRear: number;
  zRoofFront: number;
  yBase: number;
  /** Height of the roof edge (the rounded roof rises `roofRound` above it to `roof`). */
  yRoofEdge: number;
  roofRound: number;
  hwBase: number;
  hwRoof: number;
  cornerBase: number;
  cornerRoof: number;
}

export type ZoneKind = 'pillar' | 'blackPillar' | 'glass' | 'panel';

/** A zone along the greenhouse side between `from` (front) and the next zone's start. */
export interface SideZone {
  kind: ZoneKind;
  /** Front edge z as a function of the level v (0 belt … 1 roof edge). */
  front: (v: number) => number;
  /** Door that owns this zone (index into doors) or −1. */
  door: number;
}

export interface DoorSpan {
  z0: number;
  z1: number;
  front: boolean;
}

/** Glass band of side windows (v range) and the frame top. */
export const SIDE_GLASS = { bottom: 0.1, top: 0.86, frame: 0.92, seal: 0.05 } as const;

export function greenFront(g: Greenhouse, v: number): number {
  return g.zBaseFront + (g.zRoofFront - g.zBaseFront) * v;
}
export function greenRear(g: Greenhouse, v: number): number {
  return g.zBaseRear + (g.zRoofRear - g.zBaseRear) * v;
}
export function greenHalfWidth(g: Greenhouse, v: number): number {
  return g.hwBase - (g.hwBase - g.hwRoof) * Math.pow(Math.max(0, v), 1.25);
}
export function greenCorner(g: Greenhouse, v: number): number {
  const r = g.cornerBase + (g.cornerRoof - g.cornerBase) * v;
  const hl = (greenFront(g, v) - greenRear(g, v)) / 2;
  return Math.max(0.02, Math.min(r, hl * 0.45, greenHalfWidth(g, v) * 0.9));
}
export function greenY(g: Greenhouse, v: number): number {
  return g.yBase + (g.yRoofEdge - g.yBase) * v;
}

/** Height of the roof `x` off the middle. */
export function roofAt({ hwRoof, roofRound, yRoofEdge }: Greenhouse, x: number): number {
  const out = Math.max(0, 1 - Math.max(0, hwRoof - Math.abs(x)) / roofRound);
  return yRoofEdge + roofRound * Math.sqrt(1 - out * out);
}

/** From the cabin floor somebody of 1.80 m needs this much room on a usual seat; none is lower than this (m). */
const HEADROOM = 1.17;
const LOWEST_SEAT = 0.13;

/** How much lower the seats are so that people fit under the roof. */
function seatDrop(green: Greenhouse, x: number, floor: number): number {
  return Math.min(LOWEST_SEAT, Math.max(0, HEADROOM - (roofAt(green, Math.abs(x) + HEAD_HALF) - floor)));
}
const HEAD_HALF = 0.09;

/** Where the bonnet lies between windscreen and nose; one shorter than `BONNET_MIN` (buses) does not open. */
export function bonnetSpan(s: BodyShape): { z0: number; z1: number } {
  return { z0: s.green.zBaseFront + 0.03, z1: s.zFront - s.bumperDepth - 0.006 };
}
export const BONNET_MIN = 0.3;

/** Monotone cubic (Fritsch–Carlson) through (x, y) knots sorted by x; clamped outside. */
export function monotoneCubic(knots: readonly (readonly [number, number])[], x: number): number {
  const n = knots.length;
  if (x <= knots[0][0]) return knots[0][1];
  if (x >= knots[n - 1][0]) return knots[n - 1][1];
  let i = 0;
  while (i < n - 2 && x > knots[i + 1][0]) i++;
  const slope = (k: number): number => {
    const a = knots[k];
    const b = knots[k + 1];
    return (b[1] - a[1]) / Math.max(1e-6, b[0] - a[0]);
  };
  const tangent = (k: number): number => {
    if (k === 0) return slope(0);
    if (k === n - 1) return slope(n - 2);
    const s0 = slope(k - 1);
    const s1 = slope(k);
    if (s0 * s1 <= 0) return 0;
    return (2 * s0 * s1) / (s0 + s1);
  };
  const [x0, y0] = knots[i];
  const [x1, y1] = knots[i + 1];
  const h = x1 - x0;
  const t = (x - x0) / h;
  const t2 = t * t;
  const t3 = t2 * t;
  return (
    (2 * t3 - 3 * t2 + 1) * y0 +
    (t3 - 2 * t2 + t) * h * tangent(i) +
    (-2 * t3 + 3 * t2) * y1 +
    (t3 - t2) * h * tangent(i + 1)
  );
}

/** Height of the lower-body underside along a side at z (sill, wheel arches, end rises). */
export function bottomAt(def: VehicleDef, s: BodyShape, z: number): number {
  let y = s.sill;
  const front = Math.max(0, 1 - (s.zFront - z) / 0.35);
  const rear = Math.max(0, 1 - (z - s.zRear) / 0.3);
  y += s.frontRise * front * front + s.rearRise * rear * rear;
  for (const axle of [def.wheelbase / 2, -def.wheelbase / 2]) {
    const dz = z - axle;
    const r = s.archRadius;
    if (Math.abs(dz) < r) y = Math.max(y, def.wheelRadius + Math.sqrt(r * r - dz * dz));
  }
  return y;
}

/** Plan-view half width at z (rounded corners at both ends, flares over the wheels). */
export function planHalfWidth(s: BodyShape, z: number): number {
  const ef = s.zFront - z;
  const er = z - s.zRear;
  let hw = s.halfWidth;
  const corner = (e: number, r: number): number =>
    e >= r ? 0 : r - Math.sqrt(Math.max(0, r * r - (r - e) * (r - e)));
  hw -= Math.max(corner(Math.max(0, ef), s.frontCorner), corner(Math.max(0, er), s.rearCorner));
  return hw;
}

/** Wheel-arch flare weight at z (1 over an axle, fading over 0.9 arch radii beyond it). */
export function flareAt(def: VehicleDef, s: BodyShape, z: number): number {
  let w = 0;
  for (const axle of [def.wheelbase / 2, -def.wheelbase / 2]) {
    const d = Math.abs(z - axle) / (s.archRadius * 1.9);
    if (d < 1) w = Math.max(w, 0.5 + 0.5 * Math.cos(Math.PI * d));
  }
  return w;
}

function line(z0: number, z1: number): (v: number) => number {
  return (v) => z0 + (z1 - z0) * v;
}

/** Body shape for a car-kind vehicle (all body styles but bike and boat). */
export function bodyShapeFor(def: VehicleDef): BodyShape {
  const L = def.length;
  const H = def.height;
  const zRear = -(def.wheelbase / 2 + def.rearOverhang);
  const zFront = zRear + L;
  const sill = def.clearance;
  const halfWidth = def.width / 2;
  const archRadius = def.wheelRadius + 0.06;
  const frontArchRear = def.wheelbase / 2 - archRadius;
  const rearArchFront = -def.wheelbase / 2 + archRadius;
  const cabinLength = cabinLengthFor(def);
  const cabinCentre = cabinCentreFor(def);
  const cabinRear = cabinCentre - cabinLength / 2;
  const cabinFront = cabinCentre + cabinLength / 2;
  const boxy = def.style === 'van' || def.style === 'bus' || def.style === 'truck';
  const belt = sill + (H - sill) * (boxy ? (def.style === 'bus' ? 0.36 : 0.44) : 0.58);
  const roof = H;
  const seatX = def.width * 0.22;
  const seatY = sill + 0.08;

  const base: Omit<BodyShape, 'deck' | 'green' | 'sideZones' | 'doors' | 'seat' | 'rearRows'> = {
    zRear,
    zFront,
    sill,
    halfWidth,
    belt,
    roof,
    shoulderDrop: 0.1,
    shoulderRound: 0.14,
    crown: 0.035,
    tuck: 0.07,
    frontCorner: 0.36,
    rearCorner: 0.3,
    frontRise: 0.07,
    rearRise: 0.09,
    archRadius,
    flare: 0.012,
    bumperFront: [sill + 0.02, sill + 0.3],
    bumperRear: [sill + 0.04, sill + 0.34],
    bumperDepth: 0.22,
    paintedBumpers: true,
    cladding: 0,
    boxy,
    bed: null,
    rearGlass: [0.1, 0.9],
    screenGlass: [0.06, 0.95],
  };

  switch (def.style) {
    case 'sedan':
    case 'hatch':
    case 'coupe':
    case 'muscle': {
      const coupe = def.style === 'coupe' || def.style === 'muscle';
      const hatch = def.style === 'hatch';
      // Packaging from the people inside: the driver's hip point sits ~half a wheelbase behind
      // the front axle (further back in coupes); rear passengers 0.95 m behind (STAGE.rearSeat).
      // The header clears the driver's head, the roof's rear edge the rear headrests, and the
      // windscreen and rear glass fall from there at each style's rake.
      const glassH = roof - belt;
      // The side glass sits just inboard of the shoulder (the body's top edge at the belt).
      const shoulderRound = coupe ? 0.1 : 0.085;
      const hwBase = halfWidth * 0.978 - shoulderRound - 0.012;
      const hip = def.wheelbase / 2 - def.wheelbase * (coupe ? 0.54 : 0.49);
      const seatZ = hip + 0.12;
      const rearSeatZ = seatZ - 0.95;
      const zRoofFront = hip + (coupe ? 0.32 : 0.36);
      const screenRun = glassH * (def.style === 'coupe' ? 2.0 : coupe ? 1.75 : hatch ? 1.4 : 1.5);
      const zBaseFront = zRoofFront + screenRun;
      const zRoofRear = hatch ? zRear + 0.46 : coupe ? hip - 0.55 : rearSeatZ - 0.4;
      const rearRun = hatch ? 0.3 : coupe ? glassH * (def.style === 'coupe' ? 2.4 : 2.0) : glassH * 1.15;
      const zBaseRear = zRoofRear - rearRun;
      const green: Greenhouse = {
        zBaseRear,
        zBaseFront,
        zRoofRear,
        zRoofFront,
        yBase: belt - 0.02,
        yRoofEdge: roof - 0.055,
        roofRound: 0.055,
        hwBase,
        hwRoof: hwBase - (coupe ? 0.13 : 0.11),
        cornerBase: 0.3,
        cornerRoof: 0.2,
      };
      const deckY = belt;
      const nose =
        def.style === 'muscle' ? [0.05, 0.09, 0.14] : coupe ? [0.1, 0.17, 0.25] : [0.06, 0.13, 0.2];
      const deck: [number, number][] = hatch
        ? [
            [zRear, belt - 0.16],
            [zRear + 0.06, belt - 0.03],
            [zRear + 0.18, deckY],
            [zBaseFront + 0.1, deckY],
            [zFront - 0.45, belt - nose[0]],
            [zFront - 0.12, belt - nose[1]],
            [zFront, belt - nose[2]],
          ]
        : [
            [zRear, belt - 0.13],
            [zRear + 0.07, belt - 0.02],
            [zRear + 0.3, deckY + 0.01],
            [zBaseRear, deckY],
            [zBaseFront, deckY],
            [zFront - 0.5, belt - nose[0]],
            [zFront - 0.14, belt - nose[1]],
            [zFront, belt - nose[2]],
          ];
      // Pillars and doors.
      const aWidth = 0.07;
      const doorFront = Math.min(
        frontArchRear - 0.03,
        greenFront(green, 0) - green.cornerBase - aWidth + 0.06,
      );
      const zones: SideZone[] = [];
      const doors: DoorSpan[] = [];
      const aRear = (v: number): number => greenFront(green, v) - greenCorner(green, v) - aWidth - 0.012 * v;
      zones.push({ kind: 'pillar', front: (v) => greenFront(green, v) - greenCorner(green, v), door: -1 });
      if (def.doors >= 4) {
        const zB = hip - 0.3;
        const bW = 0.085;
        const cBase = Math.max(greenRear(green, 0) + green.cornerBase + 0.3, rearArchFront + 0.02);
        const cRoof = greenRear(green, 1) + greenCorner(green, 1) + (hatch ? 0.16 : 0.13);
        const cFront = line(Math.min(cBase, zB - 0.45), Math.min(cRoof, zB - 0.4));
        zones.push({ kind: 'glass', front: aRear, door: 0 });
        zones.push({ kind: 'blackPillar', front: line(zB + bW / 2, zB + bW / 2 + 0.03), door: -1 });
        zones.push({ kind: 'glass', front: line(zB - bW / 2, zB - bW / 2 + 0.03), door: 1 });
        zones.push({ kind: 'pillar', front: cFront, door: -1 });
        doors.push({ front: true, z0: zB, z1: doorFront });
        doors.push({ front: false, z0: cFront(0), z1: zB });
      } else {
        // Two long doors with a fixed quarter window behind.
        const doorRear = Math.max(hip - 0.45, rearArchFront + 0.25);
        const qRoof = greenRear(green, 1) + greenCorner(green, 1) + 0.12;
        const qBase = Math.max(greenRear(green, 0) + green.cornerBase + 0.35, rearArchFront + 0.05);
        zones.push({ kind: 'glass', front: aRear, door: 0 });
        zones.push({ kind: 'blackPillar', front: line(doorRear + 0.01, doorRear + 0.05), door: 0 });
        zones.push({ kind: 'glass', front: line(doorRear - 0.04, doorRear), door: -1 });
        zones.push({
          kind: 'pillar',
          front: line(Math.min(qBase, doorRear - 0.3), Math.min(qRoof, doorRear - 0.25)),
          door: -1,
        });
        doors.push({ front: true, z0: doorRear, z1: doorFront });
      }
      return {
        ...base,
        deck,
        shoulderDrop: coupe ? 0.07 : 0.065,
        shoulderRound,
        frontCorner: coupe ? 0.36 : hatch ? 0.28 : 0.3,
        rearCorner: hatch ? 0.22 : 0.32,
        flare: def.style === 'muscle' ? 0.03 : def.style === 'coupe' ? 0.025 : 0.012,
        tuck: coupe ? 0.08 : 0.07,
        green,
        sideZones: zones,
        doors,
        rearGlass: hatch ? [0.12, 0.92] : [0.1, 0.92],
        seat: { x: seatX, y: seatY, z: seatZ, low: seatDrop(green, seatX, seatY) },
        rearRows: def.doors >= 4 ? [rearSeatZ] : [],
      };
    }
    case 'pickup': {
      const zBaseFront = Math.min(cabinFront + 0.1, zFront - 1.25);
      const zBaseRear = cabinRear - 0.3;
      const green: Greenhouse = {
        zBaseRear,
        zBaseFront,
        zRoofRear: zBaseRear + 0.1,
        zRoofFront: zBaseFront - (roof - belt) * 1.2,
        yBase: belt - 0.02,
        yRoofEdge: roof - 0.05,
        roofRound: 0.05,
        hwBase: halfWidth * 0.978 - 0.092,
        hwRoof: halfWidth * 0.978 - 0.17,
        cornerBase: 0.22,
        cornerRoof: 0.14,
      };
      const zB = cabinCentre - 0.1;
      const aRear = (v: number): number => greenFront(green, v) - greenCorner(green, v) - 0.08;
      const cFront = line(Math.max(zBaseRear + 0.3, rearArchFront + 0.05), zBaseRear + 0.33);
      const doorFront = Math.min(frontArchRear - 0.03, greenFront(green, 0) - green.cornerBase - 0.02);
      return {
        ...base,
        deck: [
          [zRear, belt - 0.06],
          [zBaseFront, belt],
          [zFront - 0.4, belt - 0.03],
          [zFront - 0.08, belt - 0.1],
          [zFront, belt - 0.26],
        ],
        shoulderDrop: 0.07,
        shoulderRound: 0.08,
        crown: 0.03,
        tuck: 0.04,
        frontCorner: 0.22,
        rearCorner: 0.08,
        frontRise: 0.12,
        rearRise: 0.08,
        flare: 0.035,
        green,
        sideZones: [
          { kind: 'pillar', front: (v) => greenFront(green, v) - greenCorner(green, v), door: -1 },
          { kind: 'glass', front: aRear, door: 0 },
          { kind: 'blackPillar', front: line(zB + 0.05, zB + 0.06), door: -1 },
          { kind: 'glass', front: line(zB - 0.05, zB - 0.04), door: 1 },
          { kind: 'pillar', front: cFront, door: -1 },
        ],
        doors: [
          { front: true, z0: zB, z1: doorFront },
          { front: false, z0: cFront(0), z1: zB },
        ],
        bumperFront: [sill + 0.06, sill + 0.36],
        bumperRear: [sill + 0.1, sill + 0.3],
        bumperDepth: 0.16,
        paintedBumpers: false,
        cladding: 0.14,
        bed: { z0: zRear + 0.04, z1: zBaseRear - 0.06, floor: belt - 0.42 },
        rearGlass: [0.18, 0.86],
        seat: { x: seatX, y: seatY, z: cabinCentre + 0.05, low: seatDrop(green, seatX, seatY) },
        rearRows: [cabinCentre + 0.05 - 0.95],
      };
    }
    case 'van':
    case 'bus':
    case 'truck': {
      const bus = def.style === 'bus';
      // Cab doors behind the front wheels (a bus: ahead of them, beside the driver).
      const cabDoorFront = bus ? zFront - 0.3 : frontArchRear - 0.03;
      const seatZ = bus ? zFront - 0.95 : cabDoorFront - 0.34;
      // Trucks have a bonnet ahead of the cab: the windscreen base is just ahead of the driver.
      const zBaseFront =
        def.style === 'van'
          ? zFront - 0.62
          : def.style === 'truck'
            ? Math.min(zFront - 0.6, seatZ + 0.95)
            : zFront - 0.04;
      const rake = def.style === 'van' ? 0.55 : def.style === 'truck' ? 0.22 : 0.1;
      const green: Greenhouse = {
        zBaseRear: zRear + 0.02,
        zBaseFront,
        zRoofRear: zRear + 0.06,
        zRoofFront: zBaseFront - rake,
        yBase: belt - 0.02,
        yRoofEdge: roof - 0.07,
        roofRound: 0.07,
        hwBase: halfWidth * 0.978 - 0.005,
        hwRoof: halfWidth - 0.06,
        cornerBase: def.style === 'bus' ? 0.18 : 0.14,
        cornerRoof: 0.12,
      };
      const zB = seatZ - 0.5;
      const doorFront = Math.min(cabDoorFront, greenFront(green, 0) - green.cornerBase - 0.04);
      const zones: SideZone[] = [
        { kind: 'pillar', front: (v) => greenFront(green, v) - greenCorner(green, v), door: -1 },
      ];
      const doors: DoorSpan[] = [];
      if (def.style === 'bus') {
        // Windows along the whole side, split by slim pillars.
        const doorRear = doorFront - 1.05;
        zones.push({ kind: 'glass', front: line(doorFront - 0.02, doorFront - 0.02 - rake * 0.4), door: 0 });
        let z = doorRear;
        while (z > zRear + 1.4) {
          zones.push({ kind: 'blackPillar', front: line(z, z), door: -1 });
          zones.push({ kind: 'glass', front: line(z - 0.1, z - 0.1), door: -1 });
          z -= 1.35;
        }
        zones.push({ kind: 'pillar', front: line(zRear + 0.32, zRear + 0.32), door: -1 });
        doors.push({ front: true, z0: doorRear, z1: doorFront });
      } else {
        const cargo = def.livery !== 'none' || def.style === 'truck';
        zones.push({ kind: 'glass', front: line(doorFront - 0.03, doorFront - 0.03 - rake * 0.6), door: 0 });
        zones.push({ kind: 'blackPillar', front: line(zB + 0.05, zB + 0.05), door: -1 });
        if (def.doors >= 4) {
          const slideEnd = Math.max(zB - 1.0, -def.wheelbase / 2 + archRadius + 0.05);
          zones.push({ kind: cargo ? 'panel' : 'glass', front: line(zB - 0.05, zB - 0.05), door: 1 });
          zones.push({ kind: 'blackPillar', front: line(slideEnd, slideEnd), door: -1 });
          zones.push({
            kind: cargo ? 'panel' : 'glass',
            front: line(slideEnd - 0.08, slideEnd - 0.08),
            door: -1,
          });
          doors.push({ front: true, z0: zB, z1: doorFront });
          doors.push({ front: false, z0: slideEnd, z1: zB });
        } else {
          zones.push({ kind: 'panel', front: line(zB - 0.05, zB - 0.05), door: -1 });
          doors.push({ front: true, z0: zB, z1: doorFront });
        }
        zones.push({ kind: 'pillar', front: line(zRear + 0.25, zRear + 0.25), door: -1 });
      }
      const noseTop = def.style === 'van' ? belt + 0.02 : belt - 0.02;
      return {
        ...base,
        deck: [
          [zRear, belt],
          [zBaseFront, belt],
          [zFront - 0.12, noseTop - 0.05],
          [zFront, noseTop - (def.style === 'van' ? 0.22 : 0.08)],
        ],
        shoulderDrop: 0.06,
        shoulderRound: 0.06,
        crown: 0.02,
        tuck: 0.03,
        frontCorner: def.style === 'van' ? 0.3 : 0.18,
        rearCorner: 0.1,
        frontRise: 0.05,
        rearRise: 0.05,
        flare: 0,
        green,
        sideZones: zones,
        doors,
        bumperFront: [sill + 0.0, sill + 0.32],
        bumperRear: [sill + 0.0, sill + 0.3],
        bumperDepth: 0.12,
        paintedBumpers: false,
        cladding: def.style === 'bus' ? 0 : 0.12,
        rearGlass:
          def.style === 'bus'
            ? [0.25, 0.88]
            : def.style === 'van' && def.livery === 'none'
              ? [0.35, 0.8]
              : null,
        screenGlass: [0.05, 0.93],
        seat: { x: seatX, y: seatY, z: seatZ, low: seatDrop(green, seatX, seatY) },
        rearRows: def.style === 'bus' ? [] : [seatZ - 0.95],
      };
    }
    case 'bike':
    case 'boat':
      throw new Error(`bodyShapeFor: ${def.style} has no car body`);
  }
}
