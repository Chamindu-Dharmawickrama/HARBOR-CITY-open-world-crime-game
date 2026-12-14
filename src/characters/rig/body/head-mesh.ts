import { clamp01, smoothstep } from '../../../core/math';
import { BONE_INDEX } from '../skeleton-def';
import type { BodyContext } from './body-context';
import {
  EYE,
  FACE_VARIANTS,
  faceParams,
  frontSurfaceZ,
  HEAD_CENTRE,
  headGrid,
  headRadii,
  type FaceParams,
  type HeadGrid,
} from './head-shape';
import type { SweepPoint } from './mesh-builder';
import { PART } from './occlusion';
import { mixRgb, rgb, scaleRgb, SURFACES, type Rgb } from './palette';
import { angleDist, bump, hash3 } from './profile';

const B = BONE_INDEX;
const C = HEAD_CENTRE;

const GRIDS: readonly HeadGrid[] = [headGrid(36, 25), headGrid(14, 10)];

interface HeadFrame {
  /** Head joint in model space and the head scale. */
  x: number;
  y: number;
  z: number;
  k: number;
}

function toModel(f: HeadFrame, lx: number, ly: number, lz: number, out: SweepPoint): void {
  out.x = f.x + lx * f.k;
  out.y = f.y + ly * f.k;
  out.z = f.z + lz * f.k;
}

function setColour(out: SweepPoint, c: Rgb): void {
  out.r = c.r;
  out.g = c.g;
  out.b = c.b;
}

/** Hairline: the polar angle (from the top) where hair ends, by longitude θ (0 = front). */
function hairLine(theta: number, front: number, back: number): number {
  const t = Math.abs(angleDist(theta, 0));
  const u = ((1 - Math.cos(t)) / 2) ** 1.1;
  let line = front + (back - front) * u;
  line += 0.16 * bump(t, 1.36, 0.16); // sideburns
  line -= 0.26 * bump(t, 1.75, 0.24); // arc over the ears
  return line;
}

interface HairStyleSpec {
  /** Shell thickness on top / at the sides (m, reference head). */
  top: number;
  side: number;
  /** Hairline polar angle at the front and the back. */
  front: number;
  back: number;
  /** Below this polar angle the shell hangs straight down (bob), else NaN. */
  hang: number;
  /** Extra length of the hanging part (m). */
  hangLength: number;
  /** Curl noise amplitude. */
  curls: number;
}

function hairSpec(ctx: BodyContext): HairStyleSpec | null {
  const recede = ctx.feminine ? 0 : 0.32 * Math.max(0, (ctx.a.age ?? 0.2) - 0.45);
  const front = 0.64 + recede;
  switch (ctx.a.hairStyle) {
    case 'short':
      return { top: 0.016, side: 0.007, front, back: 2.02, hang: NaN, hangLength: 0, curls: 0 };
    case 'cap':
      return { top: 0.007, side: 0.006, front, back: 2.0, hang: NaN, hangLength: 0, curls: 0 };
    case 'curly':
      return {
        top: 0.034,
        side: 0.022,
        front: front + 0.04,
        back: 2.05,
        hang: NaN,
        hangLength: 0,
        curls: 0.007,
      };
    case 'long':
      return { top: 0.014, side: 0.012, front: front - 0.02, back: 2.15, hang: NaN, hangLength: 0, curls: 0 };
    case 'bob':
      return {
        top: 0.016,
        side: 0.016,
        front: front - 0.02,
        back: 2.5,
        hang: 1.95,
        hangLength: 0.05,
        curls: 0,
      };
    case 'ponytail':
    case 'bun':
      return { top: 0.007, side: 0.005, front: front - 0.02, back: 2.05, hang: NaN, hangLength: 0, curls: 0 };
    case 'buzz':
    case 'bald':
      return null;
  }
}

/**
 * Head (with face colouring, facial hair), eyes, ears, eyebrows and hair. The head is sampled
 * from the cached head shape of the person's face variant.
 */
export function buildHead(ctx: BodyContext): void {
  const { b, pal, detail } = ctx;
  const variant = Math.floor(ctx.seed * FACE_VARIANTS) % FACE_VARIANTS;
  const face = faceParams(ctx.feminine, variant);
  const grid = GRIDS[detail];
  const radii = headRadii(ctx.feminine, variant, grid);
  const joint = ctx.joints.head;
  const frame: HeadFrame = { x: joint.x, y: joint.y, z: joint.z, k: ctx.hs };
  const cols = grid.columns;
  const rows = grid.rows;
  const facial = ctx.a.facialHair ?? 'none';
  const hair = hairSpec(ctx);
  const style = ctx.a.hairStyle;
  const scalp = style === 'buzz' ? 0.62 : hair ? 0.75 : 0;
  const lineFront = hair ? hair.front : 0.64;
  const lineBack = hair ? Math.min(hair.back, 2.02) : 2.02;
  const fringe = style === 'bald' && (ctx.a.age ?? 0.2) > 0.5;
  const eyeSpots = detail === 1;
  const vs = Array.from({ length: rows }, (_, i) => i);

  const headPoint = (
    lx: number,
    ly: number,
    lz: number,
    theta: number,
    phi: number,
    out: SweepPoint,
  ): void => {
    // Facial hair volume and colour.
    let colour = pal.skin;
    const lips = lipMask(face, lx, ly, lz);
    const beardArea = beardMask(lx, ly, lz) * (1 - lips);
    const moustache = moustacheMask(lx, ly, lz) * (1 - lips);
    let push = 0;
    if (facial === 'beard') {
      colour = mixRgb(colour, pal.brow, 0.88 * Math.max(beardArea, moustache));
      push = 0.0065 * Math.max(beardArea, moustache * 0.6);
    } else if (facial === 'stubble') colour = mixRgb(colour, pal.brow, 0.3 * Math.max(beardArea, moustache));
    else if (facial === 'moustache') {
      colour = mixRgb(colour, pal.brow, 0.9 * moustache);
      push = 0.003 * moustache;
    }
    colour = mixRgb(colour, pal.lips, lips);
    // Warmer cheeks, nose tip and ears; darker around the eyes.
    const cheeks = bump(Math.abs(lx), 0.045, 0.018) * bump(ly, 0.066, 0.02) * smoothstep(0.03, 0.06, lz);
    const nose = bump(lx, 0, 0.012) * bump(ly, 0.07, 0.012) * smoothstep(0.09, 0.11, lz);
    colour = scaleRgb(
      colour,
      1 + 0.035 * (cheeks + nose),
      1 - 0.03 * (cheeks + nose),
      1 - 0.03 * (cheeks + nose),
    );
    const socket =
      bump(Math.abs(lx), EYE.x, 0.017) * bump(ly, EYE.y + 0.002, 0.013) * smoothstep(0.05, 0.07, lz);
    colour = scaleRgb(colour, 1 - 0.12 * socket);
    if (eyeSpots) {
      const eye = bump(Math.abs(lx), EYE.x, 0.009) * bump(ly, EYE.y, 0.006) * smoothstep(0.06, 0.075, lz);
      colour = mixRgb(colour, { r: 0.18, g: 0.14, b: 0.12 }, 0.85 * eye);
      const brow = bump(Math.abs(lx), 0.034, 0.016) * bump(ly, 0.125, 0.005) * smoothstep(0.06, 0.08, lz);
      colour = mixRgb(colour, pal.brow, 0.85 * brow);
    }
    // Scalp under the hair (and a buzz cut), or the fringe of a balding head.
    if (scalp > 0 || fringe) {
      const line = hairLine(theta, lineFront, lineBack);
      let k = smoothstep(line + 0.02, line - 0.1, phi) * scalp;
      if (fringe)
        k =
          0.55 *
          smoothstep(1.3, 1.5, phi) *
          smoothstep(2.05, 1.9, phi) *
          smoothstep(1.1, 1.5, Math.abs(theta));
      colour = mixRgb(colour, pal.hair, k);
    }
    const r = Math.sqrt((lx - C.x) ** 2 + (ly - C.y) ** 2 + (lz - C.z) ** 2) || 1;
    toModel(
      frame,
      lx + ((lx - C.x) / r) * push,
      ly + ((ly - C.y) / r) * push,
      lz + ((lz - C.z) / r) * push,
      out,
    );
    setColour(out, colour);
    out.surface = lips > 0.5 ? SURFACES.lips : SURFACES.skin;
    out.skin.set(B.head);
  };

  b.sweep({
    part: PART.head,
    vs,
    segments: cols,
    angle: (j) => grid.theta[j],
    sample: (_v, i, _a, out, j) => {
      const k = (i * cols + j) * 3;
      const r = radii[i * cols + j];
      const dx = grid.dirs[k];
      const dy = grid.dirs[k + 1];
      const dz = grid.dirs[k + 2];
      headPoint(C.x + dx * r, C.y + dy * r, C.z + dz * r, grid.theta[j], grid.phi[i], out);
    },
    capStart: (out) => headPoint(C.x, C.y + radii[rows * cols], C.z, 0, 0, out),
    capEnd: (out) => headPoint(C.x, C.y - radii[rows * cols + 1], C.z, 0, Math.PI, out),
  });

  if (detail === 0) {
    buildEyes(ctx, frame);
    buildBrows(ctx, frame, face);
  }
  buildEars(ctx, frame);
  if (hair) buildHairShell(ctx, frame, grid, radii, hair);
  if (style === 'cap') buildBrim(ctx, frame, face);
  if (style === 'long') buildHairCurtain(ctx, frame, -0.2, 1.7);
  if (style === 'ponytail') buildPonytail(ctx, frame);
  if (style === 'bun') buildBun(ctx, frame);
}

function lipMask(f: FaceParams, x: number, y: number, z: number): number {
  if (z < 0.07) return 0;
  const ax = Math.abs(x);
  const u = ((ax / 0.021) ** 2 + ((y - 0.0442) / (0.0052 * f.lips)) ** 2) ** 0.5;
  const l = ((ax / 0.019) ** 2 + ((y - 0.0335) / (0.0062 * f.lips)) ** 2) ** 0.5;
  return smoothstep(1.1, 0.8, Math.min(u, l));
}

function beardMask(x: number, y: number, z: number): number {
  const below = smoothstep(0.082, 0.058, y);
  const front = smoothstep(-0.028, 0.0, z);
  // Not on the upper lip's sides near the nose wings, nor high on the cheeks near the eyes.
  const lipSides = y > 0.05 ? smoothstep(0.03, 0.04, Math.abs(x)) : 1;
  return below * front * (y > 0.05 ? Math.max(lipSides, moustacheMask(x, y, z)) : 1);
}

function moustacheMask(x: number, y: number, z: number): number {
  if (z < 0.07) return 0;
  return smoothstep(0.034, 0.024, Math.abs(x)) * bump(y, 0.054, 0.0065);
}

/** Eyeballs: pupil, iris and sclera, looking forward. */
function buildEyes(ctx: BodyContext, frame: HeadFrame): void {
  const { b, pal } = ctx;
  const r = EYE.r;
  for (const side of [1, -1] as const) {
    const cx = side * EYE.x;
    b.sweep({
      part: PART.eyes,
      vs: [0.16, 0.3, 0.44, 0.75, 1.15, 1.6, 2.2, 2.8],
      segments: 10,
      capStart: (out) => {
        toModel(frame, cx, EYE.y, EYE.z + r * 1.02, out);
        setColour(out, { r: 0.03, g: 0.03, b: 0.03 });
        out.surface = SURFACES.cornea;
      },
      capEnd: 0,
      sample: (pa, _i, a, out) => {
        const bulge = pa < 0.45 ? 1.02 : 1;
        const sx = Math.sin(pa) * Math.cos(a) * r * bulge;
        const sy = Math.sin(pa) * Math.sin(a) * r * bulge;
        const sz = Math.cos(pa) * r * bulge;
        toModel(frame, cx + sx, EYE.y + sy, EYE.z + sz, out);
        if (pa < 0.2) {
          setColour(out, { r: 0.03, g: 0.03, b: 0.03 });
          out.surface = SURFACES.cornea;
        } else if (pa < 0.45) {
          setColour(out, pal.iris);
          out.surface = SURFACES.cornea;
        } else {
          setColour(out, pa > 1.3 ? scaleRgb(pal.sclera, 0.92, 0.82, 0.8) : pal.sclera);
          out.surface = SURFACES.eye;
        }
        out.skin.set(B.head);
      },
    });
  }
}

/** Eyebrows: thin tapered strips lying on the brow ridge. */
function buildBrows(ctx: BodyContext, frame: HeadFrame, face: FaceParams): void {
  const { b, pal } = ctx;
  const fem = ctx.feminine;
  const height = fem ? 0.0028 : 0.0043;
  const arch = fem ? 0.007 : 0.004;
  const n = 7;
  for (const side of [1, -1] as const) {
    const px: number[] = [];
    const py: number[] = [];
    const pz: number[] = [];
    for (let i = 0; i < n; i++) {
      const t = i / (n - 1);
      const x = 0.013 + 0.038 * t;
      const y = 0.1225 + arch * Math.sin(Math.PI * t ** 0.75) - 0.005 * t * t;
      px.push(side * x);
      py.push(y);
      pz.push(frontSurfaceZ(face, x, y) + 0.0009);
    }
    b.sweep({
      part: PART.brows,
      vs: Array.from({ length: n }, (_, i) => i),
      segments: 6,
      capStart: 0,
      capEnd: 0,
      sample: (_v, i, a, out) => {
        const t = i / (n - 1);
        const h = height * (1 - 0.55 * t) * (i === 0 ? 0.8 : 1);
        // The strip lies along the surface: thin outward (z), taller vertically.
        toModel(frame, px[i], py[i] + Math.sin(a) * h, pz[i] + Math.cos(a) * 0.0013 - 0.0009, out);
        setColour(out, pal.brow);
        out.surface = SURFACES.hair;
        out.skin.set(B.head);
      },
    });
  }
}

function buildEars(ctx: BodyContext, frame: HeadFrame): void {
  const { b, pal, detail } = ctx;
  const ear = scaleRgb(pal.skin, 1.03, 0.95, 0.93);
  const vs = detail === 0 ? [-1, -0.82, -0.5, 0, 0.5, 0.82, 1] : [-1, -0.4, 0.4, 1];
  for (const side of [1, -1] as const) {
    b.sweep({
      part: PART.ears,
      vs,
      segments: detail === 0 ? 9 : 5,
      capStart: 0,
      capEnd: 0,
      sample: (v, _i, a, out) => {
        const w = Math.sqrt(Math.max(0, 1 - v * v * 0.92));
        const tx = 0.0055 * w + 0.0015;
        const tz = 0.0175 * w + 0.002;
        const cy = 0.086 + v * 0.029;
        const cz = -0.013 - 0.006 * v;
        const lz = Math.cos(a) * tz;
        // The back edge stands further out than the front edge.
        const flare = 0.008 * clamp01(-lz / tz + 0.2);
        const lx = side * (0.068 + flare + tx * (Math.sin(a) + 1));
        toModel(frame, lx, cy, cz + lz, out);
        const concha = Math.sin(a) > 0.3 && Math.abs(v) < 0.7 ? 0.82 : 1;
        setColour(out, scaleRgb(ear, concha));
        out.surface = SURFACES.skin;
        out.skin.set(B.head);
      },
    });
  }
}

/** Skin radius along (θ, φ) in grid column j (θ = the column's), interpolated between rows. */
function radiusInColumn(grid: HeadGrid, radii: Float64Array, j: number, phi: number): number {
  const cols = grid.columns;
  const rows = grid.rows;
  if (phi <= grid.phi[0]) {
    const top = radii[rows * cols];
    return top + (radii[j] - top) * (phi / grid.phi[0]);
  }
  for (let i = 1; i < rows; i++) {
    if (phi <= grid.phi[i]) {
      const t = (phi - grid.phi[i - 1]) / (grid.phi[i] - grid.phi[i - 1]);
      return radii[(i - 1) * cols + j] + (radii[i * cols + j] - radii[(i - 1) * cols + j]) * t;
    }
  }
  return radii[(rows - 1) * cols + j];
}

/**
 * Hair (or a cap) as a shell over the scalp. Each column runs from the crown to the hairline
 * itself (the last ring lies on it, tapering onto the skin), so the hairline is a smooth curve
 * rather than the grid's staircase. A cap gets its own rings ending exactly on its rim.
 */
function buildHairShell(
  ctx: BodyContext,
  frame: HeadFrame,
  grid: HeadGrid,
  radii: Float64Array,
  spec: HairStyleSpec,
): void {
  const { b, pal, detail } = ctx;
  const cols = grid.columns;
  const cap = ctx.a.hairStyle === 'cap';
  const capColour = rgb(ctx.a.bottom);
  const n = detail === 0 ? 11 : 5;
  // v in (0, 1]: crown → cap rim (or hairline); v in [1, 2]: cap rim → hairline (caps only).
  const vs: number[] = [];
  for (let i = 1; i <= n; i++) vs.push(i / n);
  if (cap) {
    const m = detail === 0 ? 4 : 2;
    for (let i = 0; i <= m; i++) vs.push(1 + i / m);
  }
  const lowest = Math.min(2.3, spec.back + 0.05);
  const hanging = !Number.isNaN(spec.hang);
  const point = (
    v: number,
    j: number,
  ): { lx: number; ly: number; lz: number; capK: number; edge: number } => {
    const theta = grid.theta[j];
    const line = Math.min(lowest, hairLine(theta, spec.front, spec.back));
    const capEdge = 1.0 + 0.5 * ((1 - Math.cos(theta)) / 2);
    const capK = cap && v <= 1 ? 1 : 0;
    let phi: number;
    if (!cap) phi = v * line;
    else if (v <= 1) phi = v * capEdge;
    else phi = capEdge + (v - 1) * Math.max(0, line - capEdge);
    // Distance to the shell's free edge (the hairline), for the taper.
    const edge = cap && v <= 1 ? 1 : Math.max(0, line - phi);
    const topness = Math.max(0, Math.cos(phi));
    let t = spec.side + (spec.top - spec.side) * topness;
    if (spec.curls > 0) t += spec.curls * (hash3(Math.round(theta * 7), Math.round(phi * 7), 3) - 0.3);
    if (capK) t = 0.013;
    else t *= smoothstep(0, 0.16, edge);
    const r = radiusInColumn(grid, radii, j, Math.min(phi, 2.6)) + t + 0.0012;
    let lx = C.x + Math.sin(phi) * Math.sin(theta) * r;
    let ly = C.y + Math.cos(phi) * r;
    let lz = C.z + Math.sin(phi) * Math.cos(theta) * r;
    if (hanging && phi > spec.hang && !capK) {
      // Bob: below the hang line the hair falls straight down, flaring a little.
      const r0 = radiusInColumn(grid, radii, j, spec.hang) + t + 0.0012;
      const bx = Math.sin(spec.hang) * Math.sin(theta) * r0;
      const bz = Math.sin(spec.hang) * Math.cos(theta) * r0;
      const drop = (phi - spec.hang) * (0.11 + spec.hangLength);
      const flare = 1 + 0.08 * (drop / 0.1);
      lx = C.x + bx * flare;
      lz = C.z + bz * flare;
      ly = C.y + Math.cos(spec.hang) * r0 - drop;
    }
    return { lx, ly, lz, capK, edge };
  };
  b.sweep({
    part: PART.hair,
    vs,
    segments: cols,
    angle: (j) => grid.theta[j],
    capStart: (out) => {
      const top = radii[grid.rows * cols] + (cap ? 0.013 : spec.top) + 0.0012;
      toModel(frame, C.x, C.y + top, C.z, out);
    },
    sample: (v, i, _a, out, j) => {
      const q = point(v, j);
      toModel(frame, q.lx, q.ly, q.lz, out);
      const shade = 0.9 + 0.12 * hash3(i * 3.1, j * 1.7, 5);
      // Hair thins out toward the hairline (a darker, skin-tinted edge reads softer).
      const thin = cap ? 0 : 0.3 * (1 - smoothstep(0, 0.07, q.edge));
      setColour(out, q.capK > 0 ? capColour : mixRgb(scaleRgb(pal.hair, shade), pal.skin, thin));
      out.surface = q.capK > 0 ? SURFACES.cotton : SURFACES.hair;
      const k2 = out.skin;
      k2.set(B.head);
      if (q.ly < 0.02) k2.blendTo(B.neck, smoothstep(0.02, -0.06, q.ly));
    },
  });
}

/** Cap visor. */
function buildBrim(ctx: BodyContext, frame: HeadFrame, face: FaceParams): void {
  const { b } = ctx;
  const colour = rgb(ctx.a.bottom);
  const y0 = 0.15;
  const z0 = frontSurfaceZ(face, 0, y0) + 0.006;
  const vs = ctx.detail === 0 ? [0, 0.25, 0.5, 0.75, 1] : [0, 0.5, 1];
  b.sweep({
    part: PART.hair,
    vs,
    segments: ctx.detail === 0 ? 12 : 6,
    capEnd: 0,
    sample: (v, _i, a, out) => {
      const half = 0.082 - 0.022 * v * v;
      const z = z0 - 0.03 + v * 0.1;
      const x = Math.sin(a) * half;
      const curve = 0.018 * (x / 0.082) ** 2; // the visor curves down at the sides
      const y = y0 - 0.014 * v - curve + Math.cos(a) * 0.0035;
      toModel(frame, x, y, z - 0.03 * (x / 0.082) ** 2, out);
      setColour(out, Math.cos(a) < 0 ? scaleRgb(colour, 0.7) : colour);
      out.surface = SURFACES.cotton;
      out.skin.set(B.head);
    },
  });
}

/** Long hair hanging down the back: a thick horseshoe band. */
function buildHairCurtain(ctx: BodyContext, frame: HeadFrame, bottom: number, spread: number): void {
  const { b, pal, detail } = ctx;
  const top = 0.12;
  const vs = (detail === 0 ? [0, 0.15, 0.3, 0.45, 0.6, 0.75, 0.9, 1] : [0, 0.4, 0.75, 1]).map(
    (t) => top + (bottom - top) * t,
  );
  const thick = 0.012;
  b.sweep({
    part: PART.hair,
    vs,
    segments: detail === 0 ? 24 : 10,
    capStart: 0,
    capEnd: 0,
    sample: (y, _i, a, out) => {
      const t = (top - y) / (top - bottom);
      // Half the loop is the outer arc around the back, the other half the inner arc.
      const outer = a < Math.PI;
      const u = outer ? a / Math.PI : (a - Math.PI) / Math.PI;
      const half = spread * (1 - 0.32 * t);
      const theta = outer ? Math.PI - half + 2 * half * u : Math.PI + half - 2 * half * u;
      const rx = 0.088 + 0.012 * t + (outer ? 0 : -thick);
      const rz = 0.104 - 0.035 * t + (outer ? 0 : -thick);
      const cz = -0.012 - 0.03 * t;
      const lx = Math.sin(theta) * rx;
      const lz = cz + Math.cos(theta) * rz;
      toModel(frame, lx, y, lz, out);
      const shade = 0.9 + 0.1 * hash3(theta * 9, y * 31, 2);
      setColour(out, scaleRgb(pal.hair, outer ? shade : 0.7 * shade));
      out.surface = SURFACES.hair;
      const k = out.skin;
      k.set(B.head);
      k.blendTo(B.neck, smoothstep(0.06, -0.02, y) * 0.6);
      k.blendTo(B.chest, smoothstep(-0.02, -0.14, y) * 0.8);
    },
  });
}

function buildPonytail(ctx: BodyContext, frame: HeadFrame): void {
  const { b, pal, detail } = ctx;
  // Quadratic curve from the back of the head, out and down.
  const p0 = [0, 0.125, -0.1];
  const p1 = [0, 0.11, -0.17];
  const p2 = [0, -0.08, -0.15];
  const radius = [0.016, 0.022, 0.026, 0.024, 0.02, 0.014, 0.008];
  const vs = [0, 0.08, 0.22, 0.4, 0.6, 0.82, 1];
  b.sweep({
    part: PART.hair,
    vs,
    segments: detail === 0 ? 9 : 5,
    capStart: 0,
    capEnd: 0.004,
    sample: (t, i, a, out) => {
      const u = 1 - t;
      const x = u * u * p0[0] + 2 * u * t * p1[0] + t * t * p2[0];
      const y = u * u * p0[1] + 2 * u * t * p1[1] + t * t * p2[1];
      const z = u * u * p0[2] + 2 * u * t * p1[2] + t * t * p2[2];
      // Tangent → frame (x stays sideways).
      let ty = 2 * u * (p1[1] - p0[1]) + 2 * t * (p2[1] - p1[1]);
      let tz = 2 * u * (p1[2] - p0[2]) + 2 * t * (p2[2] - p1[2]);
      const tl = Math.sqrt(ty * ty + tz * tz) || 1;
      ty /= tl;
      tz /= tl;
      const r = radius[i];
      toModel(frame, x + Math.sin(a) * r, y + Math.cos(a) * r * tz, z - Math.cos(a) * r * ty, out);
      const tie = i === 1;
      setColour(
        out,
        tie ? { r: 0.08, g: 0.08, b: 0.09 } : scaleRgb(pal.hair, 0.92 + 0.08 * hash3(a * 5, t * 9, 1)),
      );
      out.surface = SURFACES.hair;
      const k = out.skin;
      k.set(B.head);
      k.blendTo(B.neck, 0.5 * smoothstep(0.3, 1, t));
    },
  });
}

function buildBun(ctx: BodyContext, frame: HeadFrame): void {
  const { b, pal, detail } = ctx;
  const r = 0.036;
  b.sweep({
    part: PART.hair,
    vs: detail === 0 ? [0.35, 0.8, 1.25, 1.7, 2.2, 2.7] : [0.6, 1.5, 2.5],
    segments: detail === 0 ? 10 : 6,
    capStart: 0,
    capEnd: 0,
    sample: (pa, _i, a, out) => {
      const x = Math.sin(pa) * Math.cos(a) * r;
      const y = Math.cos(pa) * r * 0.85;
      const z = Math.sin(pa) * Math.sin(a) * r;
      toModel(frame, x, 0.175 + y, -0.08 + z, out);
      setColour(out, scaleRgb(pal.hair, 0.95));
      out.surface = SURFACES.hair;
      out.skin.set(B.head);
    },
  });
}
