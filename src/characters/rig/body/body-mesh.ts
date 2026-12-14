import { clamp01, smoothstep } from '../../../core/math';
import { BONE_INDEX } from '../skeleton-def';
import { withHems, type BodyContext, type Hem } from './body-context';
import type { Surface, SweepPoint } from './mesh-builder';
import { mixRgb, SURFACES, type Rgb } from './palette';
import { PART } from './occlusion';
import { angleDist, bump, hash3, mixProfiles, Profile, superPow } from './profile';

const EPS = 1e-4;
const B = BONE_INDEX;

/** What covers the body at one point. */
interface Cover {
  colour: Rgb;
  surface: Surface;
  /** Offset of the cloth from the skin (m, reference size). */
  thickness: number;
  /** Fabric (gets a little colour noise) vs skin. */
  cloth: boolean;
}

function setColour(out: SweepPoint, c: Rgb, noise: number): void {
  out.r = c.r * noise;
  out.g = c.g * noise;
  out.b = c.b * noise;
}

function fabricNoise(x: number, y: number, z: number): number {
  return 0.965 + 0.07 * hash3(x * 61, y * 67, z * 59);
}

// ---------------------------------------------------------------------------------------------
// Torso
// ---------------------------------------------------------------------------------------------

/** [y, half width, front depth, back depth, centre z, superellipse exponent] (1.8 m reference). */
const TORSO_M = new Profile([
  [0.82, 0.06, 0.05, 0.05, 0, 2],
  [0.853, 0.132, 0.072, 0.082, -0.004, 2.3],
  [0.895, 0.168, 0.083, 0.106, 0, 2.4],
  [0.95, 0.171, 0.088, 0.103, 0, 2.5],
  [1.0, 0.161, 0.09, 0.094, 0, 2.5],
  [1.06, 0.148, 0.09, 0.085, 0.002, 2.4],
  [1.12, 0.148, 0.096, 0.087, 0.004, 2.4],
  [1.19, 0.153, 0.106, 0.094, 0.006, 2.5],
  [1.26, 0.158, 0.114, 0.099, 0.008, 2.6],
  [1.33, 0.161, 0.113, 0.1, 0.006, 2.8],
  [1.39, 0.164, 0.102, 0.099, 0.0, 3.0],
  [1.435, 0.171, 0.088, 0.093, -0.006, 3.3],
  [1.465, 0.166, 0.075, 0.083, -0.01, 3.2],
  [1.49, 0.152, 0.064, 0.071, -0.012, 2.8],
  [1.51, 0.116, 0.057, 0.063, -0.012, 2.4],
  [1.525, 0.08, 0.053, 0.058, -0.012, 2.1],
  [1.535, 0.058, 0.05, 0.054, -0.012, 2],
]);

const TORSO_F = new Profile([
  [0.82, 0.065, 0.05, 0.055, 0, 2],
  [0.853, 0.148, 0.073, 0.09, -0.004, 2.3],
  [0.895, 0.184, 0.083, 0.118, -0.002, 2.4],
  [0.95, 0.187, 0.086, 0.112, 0, 2.5],
  [1.0, 0.166, 0.086, 0.098, 0, 2.5],
  [1.06, 0.136, 0.083, 0.08, 0.002, 2.3],
  [1.12, 0.128, 0.086, 0.079, 0.004, 2.3],
  [1.19, 0.135, 0.095, 0.084, 0.006, 2.4],
  [1.26, 0.141, 0.1, 0.088, 0.008, 2.5],
  [1.33, 0.144, 0.098, 0.09, 0.006, 2.7],
  [1.39, 0.146, 0.09, 0.089, 0.0, 2.9],
  [1.435, 0.152, 0.077, 0.084, -0.006, 3.2],
  [1.465, 0.146, 0.066, 0.074, -0.01, 3.1],
  [1.49, 0.131, 0.057, 0.064, -0.012, 2.7],
  [1.51, 0.098, 0.051, 0.056, -0.012, 2.3],
  [1.525, 0.068, 0.047, 0.051, -0.012, 2.1],
  [1.535, 0.05, 0.044, 0.048, -0.012, 2],
]);

const TORSO_RINGS: readonly (readonly number[])[] = [
  [
    0.82, 0.837, 0.858, 0.882, 0.91, 0.935, 0.962, 0.99, 1.02, 1.06, 1.1, 1.14, 1.18, 1.22, 1.26, 1.3, 1.34,
    1.375, 1.405, 1.43, 1.45, 1.485, 1.497, 1.509, 1.522, 1.535,
  ],
  [0.82, 0.865, 0.92, 0.98, 1.06, 1.15, 1.24, 1.32, 1.39, 1.44, 1.5, 1.535],
];

/**
 * Ring parameters above NECK_ZONE follow the neckline: the ring at NECK_RING lies on it (a hard
 * colour edge however the neckline curves), rings between are spread evenly below and above it.
 */
const NECK_ZONE = 1.3;
/** Half angle of an open jacket's front (the shirt shows between). */
const JACKET_OPEN = 0.2;

/** Column angles: even, plus a doubled column at each edge of an open jacket (a crisp edge). */
function torsoAngles(segments: number, jacket: boolean): number[] {
  const out: number[] = [];
  for (let j = 0; j < segments; j++) out.push((j / segments) * Math.PI * 2);
  if (!jacket) return out;
  const edges = [JACKET_OPEN, Math.PI * 2 - JACKET_OPEN];
  for (const e of edges) {
    // Replace the nearest even column by two at the edge (just inside and just outside).
    let best = 0;
    for (let j = 1; j < out.length; j++) if (Math.abs(out[j] - e) < Math.abs(out[best] - e)) best = j;
    out.splice(best, 1, e - 1e-4, e + 1e-4);
    out.sort((p, q) => p - q);
  }
  return out;
}
const NECK_RING = 1.47;
const TORSO_TOP = 1.535;

function torsoY(v: number, neck: number): number {
  if (v <= NECK_ZONE) return v;
  const n = Math.min(TORSO_TOP - 0.01, Math.max(NECK_ZONE + 0.01, neck));
  if (v <= NECK_RING) return NECK_ZONE + ((v - NECK_ZONE) / (NECK_RING - NECK_ZONE)) * (n - NECK_ZONE);
  return n + ((v - NECK_RING) / (TORSO_TOP - NECK_RING)) * (TORSO_TOP - n);
}

interface TorsoLayout {
  /** Lowest point of the top garment (its hem), or of the shirt above the belt. */
  topHem: number;
  /** Belt band (shirt tucked in), or null. */
  belt: readonly [number, number] | null;
  topThickness: number;
  bottomThickness: number;
  /** Top tucked into a skirt (no drape over the hips). */
  tucked?: boolean;
}

/** Waistband height of a skirt (reference metres). */
const SKIRT_TOP = 1.03;

function torsoLayout(ctx: BodyContext): TorsoLayout {
  const style = ctx.a.topStyle;
  const skirt = ctx.a.bottomStyle === 'skirt';
  const bottom = skirt ? 0.005 : 0.008;
  // Under a skirt the top is tucked in: its hem hides beneath the waistband.
  if (skirt && style !== 'jacket' && style !== 'hoodie')
    return {
      topHem: SKIRT_TOP - 0.012,
      belt: null,
      topThickness: 0.006,
      bottomThickness: bottom,
      tucked: true,
    };
  switch (style) {
    case 'tee':
      return { topHem: 0.955, belt: null, topThickness: 0.006, bottomThickness: bottom };
    case 'longsleeve':
      return { topHem: 0.965, belt: null, topThickness: 0.006, bottomThickness: bottom };
    case 'hoodie':
      return { topHem: 0.93, belt: null, topThickness: 0.017, bottomThickness: bottom };
    case 'jacket':
      return { topHem: 0.9, belt: null, topThickness: 0.016, bottomThickness: bottom };
    case 'shirt':
      return { topHem: 1.02, belt: [0.988, 1.02], topThickness: 0.006, bottomThickness: bottom };
  }
}

/**
 * Neckline height of the top garment at angle a (above it: skin or the inner shirt). It hugs
 * the base of the neck: low at the front, up on the shoulders' top at the sides and back.
 */
function necklineY(style: string, a: number): number {
  const side = Math.abs(angleDist(a, 0));
  const round = smoothstep(0, 1.25, side);
  switch (style) {
    case 'shirt':
      return side < 0.42 ? 1.43 + (side / 0.42) * 0.07 : 1.5 + 0.03 * round;
    case 'jacket':
      // Lapels: a deep V from the top of the open front out onto the shoulders.
      return side < 0.5 ? 1.36 + (side / 0.5) * 0.14 : 1.5 + 0.03 * round;
    case 'hoodie':
      return 1.478 + 0.05 * round;
    default:
      return 1.466 + 0.06 * round;
  }
}

function torsoCover(ctx: BodyContext, layout: TorsoLayout, y: number, a: number): Cover {
  const pal = ctx.pal;
  const style = ctx.a.topStyle;
  if (layout.belt && y >= layout.belt[0] && y < layout.belt[1])
    return {
      colour: pal.belt,
      surface: SURFACES.leather,
      thickness: layout.bottomThickness + 0.003,
      cloth: false,
    };
  if (y >= layout.topHem) {
    const side = Math.abs(angleDist(a, 0));
    // An open jacket shows the shirt underneath down the front and inside the lapels, up to the
    // shirt's own crew neck.
    const open = style === 'jacket' && side < JACKET_OPEN;
    if (y > necklineY(style, a) || open) {
      if (style === 'jacket' && y < necklineY('tee', a))
        return { colour: pal.inner, surface: SURFACES.cotton, thickness: 0.006, cloth: true };
      return { colour: pal.skin, surface: SURFACES.skin, thickness: 0, cloth: false };
    }
    let colour = pal.top;
    // Below the waist a top hangs off the hips rather than hugging them (and clears the legs).
    const drape = layout.tucked ? 0 : style === 'jacket' ? 0.024 : style === 'hoodie' ? 0.018 : 0.01;
    let thickness = layout.topThickness + drape * smoothstep(1.03, layout.topHem, y);
    // Ribbed hem band and the kangaroo pocket of a hoodie; a shirt's button placket.
    if (style === 'hoodie') {
      if (y < layout.topHem + 0.05) colour = pal.topTrim;
      else if (side < 0.75 && y > 0.99 && y < 1.11) {
        colour = mixRgb(pal.top, pal.topTrim, 0.55);
        thickness += 0.004;
      }
      // The hood bunched on the upper back.
      const back = Math.abs(angleDist(a, Math.PI));
      thickness += 0.03 * smoothstep(1.38, 1.47, y) * smoothstep(1.25, 0.4, back);
    } else if (style === 'shirt' && side < 0.05 && y < 1.43) colour = pal.topTrim;
    return { colour, surface: pal.topSurface, thickness, cloth: true };
  }
  return { colour: pal.bottom, surface: pal.bottomSurface, thickness: layout.bottomThickness, cloth: true };
}

export function buildTorso(ctx: BodyContext): void {
  const { b, s, form, gx, gz } = ctx;
  const layout = torsoLayout(ctx);
  const hems: Hem[] = [
    { at: layout.topHem, garment: 1, lip: 0.004 },
    { at: NECK_RING, garment: -1, lip: 0.003 },
  ];
  if (layout.belt) hems.push({ at: layout.belt[0], garment: 1, lip: 0.003 });
  const rings = withHems(TORSO_RINGS[ctx.detail], hems);
  const build = ctx.a.body.build;
  const belly = Math.max(0, build - 1.02) * 0.32 * (1 - 0.3 * form);
  const bust = 0.03 * form;
  const pecs = 0.01 * (1 - form) * build;
  const glute = 0.018 + 0.01 * form;
  const skirt = ctx.a.bottomStyle === 'skirt';
  const angles = torsoAngles(ctx.detail === 0 ? 30 : 14, ctx.a.topStyle === 'jacket');
  b.sweep({
    part: PART.torso,
    vs: rings.vs,
    segments: angles.length,
    angle: (j) => angles[j],
    capStart: -0.02 * s,
    capEnd: 0,
    sample: (p, ring, a, out) => {
      const neck = necklineY(ctx.a.topStyle, a);
      const v = torsoY(p, neck);
      const attrV = torsoY(p + rings.bias[ring] * EPS, neck);
      const radiusV = rings.thin[ring] ? torsoY(p - rings.bias[ring] * EPS, neck) : attrV;
      const rx = mixProfiles(TORSO_M, TORSO_F, form, v, 1) * gx;
      const rzF = mixProfiles(TORSO_M, TORSO_F, form, v, 2) * gz;
      const rzB = mixProfiles(TORSO_M, TORSO_F, form, v, 3) * gz;
      const cz = mixProfiles(TORSO_M, TORSO_F, form, v, 4) * s;
      const n = mixProfiles(TORSO_M, TORSO_F, form, v, 5);
      const sa = Math.sin(a);
      const ca = Math.cos(a);
      const rz = ca >= 0 ? rzF : rzB;
      const ex = superPow(sa, n);
      const ez = superPow(ca, n);
      // Outward direction of the superellipse.
      let nx = ex / rx;
      let nz = ez / rz;
      const nl = Math.sqrt(nx * nx + nz * nz) || 1;
      nx /= nl;
      nz /= nl;
      const front = angleDist(a, 0);
      const back = angleDist(a, Math.PI);
      let push = 0;
      push += (bust + pecs) * bump(v, 1.27, 0.05) * (bump(front, 0.4, 0.34) + bump(front, -0.4, 0.34));
      push += glute * bump(v, 0.91, 0.05) * (bump(back, 0.45, 0.45) + bump(back, -0.45, 0.45));
      push -= (skirt ? 0.004 : 0.008) * bump(v, 0.885, 0.04) * bump(back, 0, 0.1);
      push -= 0.004 * smoothstep(1.0, 1.08, v) * (1 - smoothstep(1.36, 1.42, v)) * bump(back, 0, 0.12);
      push += 0.008 * bump(v, 1.35, 0.05) * (bump(back, 0.6, 0.35) + bump(back, -0.6, 0.35));
      push += belly * bump(v, 1.1, 0.075) * bump(front, 0, 0.95);
      const cover = torsoCover(ctx, layout, attrV, a);
      const thickness = rings.thin[ring] ? torsoCover(ctx, layout, radiusV, a).thickness : cover.thickness;
      push = push * s + thickness * s;
      out.x = rx * ex + nx * push;
      out.y = v * s;
      out.z = cz + rz * ez + nz * push;
      setColour(out, cover.colour, cover.cloth ? fabricNoise(out.x, out.y, out.z) : 1);
      out.surface = cover.surface;
      // Skinning: hips → spine → chest → neck, the upper corners toward the clavicles, the
      // buttocks partly with the thighs.
      const k = out.skin;
      k.set(B.hips);
      k.blendTo(B.spine, smoothstep(0.99, 1.12, v));
      k.blendTo(B.chest, smoothstep(1.19, 1.31, v));
      k.blendTo(B.neck, smoothstep(1.5, 1.54, v));
      const side = out.x >= 0 ? 1 : -1;
      const ax = Math.abs(out.x) / s;
      k.blendTo(
        side > 0 ? B.clavicleL : B.clavicleR,
        0.7 * smoothstep(1.34, 1.45, v) * smoothstep(0.05, 0.13, ax),
      );
      k.blendTo(
        side > 0 ? B.upperLegL : B.upperLegR,
        0.42 * smoothstep(0.98, 0.86, v) * smoothstep(0.015, 0.07, ax),
      );
    },
  });
}

// ---------------------------------------------------------------------------------------------
// Neck
// ---------------------------------------------------------------------------------------------

const NECK_RINGS: readonly (readonly number[])[] = [
  [1.45, 1.47, 1.485, 1.5, 1.515, 1.53, 1.55, 1.575, 1.6, 1.63, 1.665],
  [1.45, 1.49, 1.53, 1.58, 1.665],
];

/** Collar top at angle a for tops that have one (−∞: no collar there). */
function collarTop(style: string, a: number): number {
  const side = Math.abs(angleDist(a, 0));
  const back = (1 - Math.cos(a)) / 2;
  switch (style) {
    case 'shirt':
      return side < 0.32 ? -1 : 1.505 + 0.03 * back;
    case 'jacket':
      return side < 0.45 ? -1 : 1.5 + 0.04 * back;
    case 'hoodie':
      return side < 0.3 ? -1 : 1.49 + 0.055 * back;
    default:
      return -1;
  }
}

export function buildNeck(ctx: BodyContext): void {
  const { b, s, form } = ctx;
  const girth = s * (0.86 + 0.14 * ctx.a.body.build);
  const rx0 = (0.055 - 0.008 * form) * girth;
  const rz0 = (0.057 - 0.007 * form) * girth;
  const style = ctx.a.topStyle;
  const pal = ctx.pal;
  b.sweep({
    part: PART.neck,
    vs: NECK_RINGS[ctx.detail],
    segments: ctx.detail === 0 ? 16 : 8,
    sample: (v, _ring, a, out) => {
      const t = (v - 1.45) / 0.215;
      const flare = 0.032 * smoothstep(1.505, 1.45, v);
      const rx = rx0 + flare * s;
      const rz = rz0 + flare * 0.5 * s;
      const cz = (-0.016 + 0.012 * t) * s;
      const sa = Math.sin(a);
      const ca = Math.cos(a);
      let push = 0.0065 * (1 - form) * bump(v, 1.565, 0.022) * bump(angleDist(a, 0), 0, 0.3);
      const collar = collarTop(style, a);
      const inCollar = v < collar;
      if (inCollar) push += (style === 'hoodie' ? 0.02 : 0.009) * smoothstep(collar, collar - 0.012, v);
      out.x = (rx + push * s) * sa;
      out.y = v * s;
      out.z = cz + (rz + push * s) * ca;
      if (inCollar) {
        setColour(out, pal.top, fabricNoise(out.x, out.y, out.z));
        out.surface = pal.topSurface;
      } else {
        setColour(out, pal.skin, 1);
        out.surface = SURFACES.skin;
      }
      const k = out.skin;
      k.set(B.chest);
      k.blendTo(B.neck, smoothstep(1.47, 1.53, v));
      k.blendTo(B.head, smoothstep(1.58, 1.65, v));
    },
  });
}

// ---------------------------------------------------------------------------------------------
// Arms and hands
// ---------------------------------------------------------------------------------------------

/** [v from the shoulder joint, lateral half width, front-back half depth, lateral offset, z offset]. */
const ARM_M = new Profile([
  [-0.021, 0.017, 0.021, -0.032, 0],
  [-0.014, 0.035, 0.039, -0.018, 0],
  [-0.003, 0.047, 0.049, -0.007, 0],
  [0.015, 0.053, 0.053, 0.0, 0],
  [0.055, 0.051, 0.051, 0.002, 0.001],
  [0.1, 0.046, 0.048, 0.001, 0.002],
  [0.16, 0.043, 0.047, 0, 0.002],
  [0.23, 0.04, 0.043, 0, 0.001],
  [0.28, 0.037, 0.039, 0, 0],
  [0.305, 0.036, 0.038, 0, -0.002],
  [0.33, 0.038, 0.041, 0, 0],
  [0.37, 0.04, 0.044, 0.002, 0.003],
  [0.43, 0.035, 0.039, 0.001, 0.002],
  [0.5, 0.027, 0.032, 0, 0],
  [0.555, 0.02, 0.027, 0, 0],
  [0.585, 0.019, 0.026, 0, 0],
]);

const ARM_RINGS: readonly (readonly number[])[] = [
  [
    -0.021, -0.016, -0.009, 0.0, 0.02, 0.05, 0.09, 0.13, 0.17, 0.22, 0.26, 0.285, 0.305, 0.325, 0.35, 0.385,
    0.43, 0.48, 0.52, 0.55, 0.585,
  ],
  [-0.02, -0.008, 0.03, 0.1, 0.2, 0.28, 0.33, 0.42, 0.52, 0.585],
];

interface SleeveSpec {
  /** Sleeve end (v), or −1 for none (bare arm). */
  end: number;
  thickness: number;
  /** Minimum sleeve radius near the end (loose cuffs / short sleeve openings). */
  opening: number;
  cuff: number;
}

function sleeveFor(ctx: BodyContext): SleeveSpec {
  switch (ctx.a.topStyle) {
    case 'tee':
      return { end: 0.135, thickness: 0.006, opening: 0.05, cuff: 0 };
    case 'longsleeve':
      return { end: 0.548, thickness: 0.006, opening: 0.031, cuff: 0 };
    case 'shirt':
      return { end: 0.545, thickness: 0.006, opening: 0.032, cuff: 0.03 };
    case 'hoodie':
      return { end: 0.55, thickness: 0.014, opening: 0.03, cuff: 0.045 };
    case 'jacket':
      return { end: 0.55, thickness: 0.013, opening: 0.036, cuff: 0.03 };
  }
}

export function buildArm(ctx: BodyContext, side: 1 | -1): void {
  const { b, s, form, pal } = ctx;
  const shoulder = side > 0 ? ctx.joints.upperArmL : ctx.joints.upperArmR;
  const sleeve = sleeveFor(ctx);
  const rings = withHems(ARM_RINGS[ctx.detail], [{ at: sleeve.end, garment: -1, lip: 0.004 }]);
  const girth = ctx.limb * (1 - 0.13 * form);
  const clavicle = side > 0 ? B.clavicleL : B.clavicleR;
  const upper = side > 0 ? B.upperArmL : B.upperArmR;
  const lower = side > 0 ? B.lowerArmL : B.lowerArmR;
  const hand = side > 0 ? B.handL : B.handR;
  b.sweep({
    part: side > 0 ? PART.armL : PART.armR,
    vs: rings.vs,
    segments: ctx.detail === 0 ? 14 : 7,
    capStart: 0.004 * s,
    sample: (v, ring, a, out) => {
      const attrV = v + rings.bias[ring] * EPS;
      const radiusV = rings.thin[ring] ? v - rings.bias[ring] * EPS : attrV;
      const rx = ARM_M.at(v, 1) * girth;
      const rz = ARM_M.at(v, 2) * girth;
      const sa = Math.sin(a);
      const ca = Math.cos(a);
      const sleeved = (u: number): boolean => u < sleeve.end;
      const clothAt = (u: number): number => {
        if (!sleeved(u)) return 0;
        const toEnd = sleeve.end - u;
        // Loose toward the opening.
        const loose = Math.max(0, sleeve.opening * s - Math.min(rx, rz)) * smoothstep(0.12, 0, toEnd);
        return sleeve.thickness * s + loose;
      };
      const push = clothAt(radiusV);
      out.x = shoulder.x + side * (ARM_M.at(v, 3) * s + (rx + push) * sa);
      out.y = shoulder.y - v * s;
      out.z = shoulder.z + ARM_M.at(v, 4) * s + (rz + push) * ca;
      if (sleeved(attrV)) {
        const trim = sleeve.cuff > 0 && attrV > sleeve.end - sleeve.cuff;
        setColour(out, trim ? pal.topTrim : pal.top, fabricNoise(out.x, out.y, out.z));
        out.surface = pal.topSurface;
      } else {
        setColour(out, pal.skin, 1);
        out.surface = SURFACES.skin;
      }
      const k = out.skin;
      k.set(clavicle);
      k.blendTo(upper, 0.45 + 0.55 * smoothstep(-0.021, 0.05, v));
      k.blendTo(lower, smoothstep(0.27, 0.34, v));
      k.blendTo(hand, smoothstep(0.55, 0.585, v));
    },
  });
}

/** [v from the wrist, half thickness (palm ↔ back), half width, z offset]. */
const HAND = new Profile([
  [-0.012, 0.018, 0.026, 0],
  [0.0, 0.019, 0.029, 0],
  [0.025, 0.02, 0.036, 0],
  [0.055, 0.019, 0.041, 0.001],
  [0.085, 0.016, 0.042, 0.001],
  [0.1, 0.0135, 0.04, 0.0],
  [0.13, 0.0122, 0.036, -0.001],
  [0.16, 0.0105, 0.031, -0.002],
  [0.18, 0.0085, 0.025, -0.002],
]);

const HAND_RINGS: readonly (readonly number[])[] = [
  [-0.012, 0.0, 0.025, 0.055, 0.08, 0.095, 0.11, 0.13, 0.15, 0.168, 0.18],
  [-0.012, 0.03, 0.08, 0.12, 0.165, 0.18],
];

export function buildHand(ctx: BodyContext, side: 1 | -1): void {
  const { b, pal, form } = ctx;
  const wrist = side > 0 ? ctx.joints.handL : ctx.joints.handR;
  const hs = ctx.s * (1 - 0.07 * form);
  const girth = hs * (0.9 + 0.1 * ctx.a.body.build);
  const hand = side > 0 ? B.handL : B.handR;
  const lower = side > 0 ? B.lowerArmL : B.lowerArmR;
  const knuckle = 0.09;
  const part = side > 0 ? PART.handL : PART.handR;
  const curl = (v: number): number => 0.8 * Math.max(0, (v - knuckle) / (0.18 - knuckle)) ** 1.25;
  b.sweep({
    part,
    vs: HAND_RINGS[ctx.detail],
    segments: ctx.detail === 0 ? 12 : 6,
    capEnd: 0.006 * hs,
    sample: (v, _ring, a, out) => {
      const rx = HAND.at(v, 1) * girth;
      const rz = HAND.at(v, 2) * girth;
      // Fingers curl toward the palm (medial: −X on the left hand) from the knuckles.
      const psi = -side * curl(v);
      const mid = -side * curl(v) * 0.55;
      const d = Math.max(0, v - knuckle) * hs;
      const base = Math.min(v, knuckle) * hs;
      const cx = Math.sin(mid) * d; // the finger bends toward the palm
      const cy = -base - Math.cos(mid) * d;
      const sa = Math.sin(a);
      const ca = Math.cos(a);
      const lx = side * rx * superPow(sa, 2.6);
      out.x = wrist.x + cx + lx * Math.cos(psi);
      out.y = wrist.y + cy + lx * Math.sin(psi);
      out.z = wrist.z + rz * superPow(ca, 2.4) + HAND.at(v, 3) * hs;
      // Palms (medial side) lighter.
      const palm = smoothstep(0.1, -0.7, sa);
      setColour(out, mixRgb(pal.skin, pal.palm, palm), 1);
      out.surface = SURFACES.skin;
      const k = out.skin;
      k.set(hand);
      k.blendTo(lower, 0.5 * smoothstep(0.012, -0.012, v));
    },
  });
  if (ctx.detail !== 0) return;
  // Thumb: from the base of the palm, forward and across.
  let dx = -side * 0.32;
  let dy = -0.72;
  let dz = 0.6;
  const len = Math.sqrt(dx * dx + dy * dy + dz * dz);
  dx /= len;
  dy /= len;
  dz /= len;
  // Frame around the thumb axis (u ⊥ d in the YZ plane, w = d × u).
  const ul = Math.sqrt(dz * dz + dy * dy) || 1;
  const ux = 0;
  const uy = dz / ul;
  const uz = -dy / ul;
  const wx = dy * uz - dz * uy;
  const wy = dz * ux - dx * uz;
  const wz = dx * uy - dy * ux;
  const bx = wrist.x - side * 0.006 * hs;
  const by = wrist.y - 0.026 * hs;
  const bz = wrist.z + 0.024 * hs;
  const radii = [0.013, 0.0135, 0.012, 0.0105, 0.0088, 0.0055];
  b.sweep({
    part,
    vs: [-0.012, 0, 0.02, 0.038, 0.052, 0.06],
    segments: 7,
    capEnd: 0.002 * hs,
    sample: (v, ring, a, out) => {
      const r = radii[ring] * girth;
      const t = v * hs;
      const c = Math.cos(a) * r;
      const sn = Math.sin(a) * r;
      out.x = bx + dx * t + ux * c + wx * sn;
      out.y = by + dy * t + uy * c + wy * sn;
      out.z = bz + dz * t + uz * c + wz * sn;
      setColour(out, mixRgb(pal.skin, pal.palm, 0.35), 1);
      out.surface = SURFACES.skin;
      out.skin.set(hand);
    },
  });
}

// ---------------------------------------------------------------------------------------------
// Legs, feet and skirt
// ---------------------------------------------------------------------------------------------

/**
 * Leg profiles are authored along a 0.84 m hip-to-ankle leg (knee at 0.43, ankle at 0.84) and
 * stretched to the skeleton's (LEG_STRETCH).
 */
const LEG_STRETCH = 0.86 / 0.84;

/** [v from the hip joint, half width, front depth, back depth, lateral offset, z offset]. */
const LEG_M = new Profile([
  [-0.085, 0.07, 0.066, 0.07, -0.014, 0],
  [-0.04, 0.084, 0.082, 0.086, -0.011, 0],
  [0.02, 0.088, 0.087, 0.088, -0.006, 0],
  [0.09, 0.084, 0.084, 0.082, -0.004, 0.002],
  [0.17, 0.077, 0.079, 0.073, -0.002, 0.004],
  [0.25, 0.068, 0.071, 0.063, 0, 0.006],
  [0.33, 0.058, 0.062, 0.053, 0, 0.008],
  [0.39, 0.052, 0.056, 0.047, 0, 0.01],
  [0.43, 0.05, 0.052, 0.044, 0, 0.012],
  [0.47, 0.047, 0.046, 0.046, 0, 0.006],
  [0.52, 0.05, 0.041, 0.058, 0, 0],
  [0.58, 0.049, 0.039, 0.057, 0, -0.002],
  [0.65, 0.042, 0.035, 0.045, 0, -0.002],
  [0.72, 0.034, 0.03, 0.034, 0, 0],
  [0.79, 0.029, 0.027, 0.028, 0, 0],
  [0.84, 0.03, 0.028, 0.031, 0, 0],
  [0.875, 0.031, 0.031, 0.036, 0, 0],
]);

const LEG_F = new Profile([
  [-0.085, 0.074, 0.066, 0.074, -0.014, 0],
  [-0.04, 0.09, 0.083, 0.092, -0.011, 0],
  [0.02, 0.094, 0.088, 0.093, -0.007, 0],
  [0.09, 0.089, 0.084, 0.085, -0.006, 0.002],
  [0.17, 0.08, 0.077, 0.074, -0.004, 0.004],
  [0.25, 0.069, 0.068, 0.062, -0.002, 0.006],
  [0.33, 0.056, 0.058, 0.051, 0, 0.008],
  [0.39, 0.048, 0.051, 0.044, 0, 0.01],
  [0.43, 0.046, 0.047, 0.041, 0, 0.011],
  [0.47, 0.043, 0.042, 0.042, 0, 0.006],
  [0.52, 0.045, 0.037, 0.052, 0, 0],
  [0.58, 0.044, 0.035, 0.051, 0, -0.002],
  [0.65, 0.038, 0.032, 0.041, 0, -0.002],
  [0.72, 0.031, 0.027, 0.031, 0, 0],
  [0.79, 0.026, 0.024, 0.025, 0, 0],
  [0.84, 0.027, 0.025, 0.028, 0, 0],
  [0.875, 0.028, 0.028, 0.033, 0, 0],
]);

/** Straight-cut trouser leg radius (reference metres) by v. */
const TROUSER = new Profile([
  [-0.085, 0.07],
  [0.05, 0.094],
  [0.2, 0.084],
  [0.4, 0.068],
  [0.55, 0.062],
  [0.8, 0.056],
]);

const LEG_RINGS: readonly (readonly number[])[] = [
  [
    -0.085, -0.05, -0.015, 0.025, 0.07, 0.13, 0.2, 0.27, 0.33, 0.38, 0.41, 0.43, 0.45, 0.48, 0.52, 0.57, 0.63,
    0.69, 0.75, 0.8, 0.84, 0.875,
  ],
  [-0.08, 0.0, 0.12, 0.26, 0.38, 0.44, 0.52, 0.64, 0.76, 0.875],
];

export function buildLeg(ctx: BodyContext, side: 1 | -1): void {
  const { b, s, form, pal } = ctx;
  const hip = side > 0 ? ctx.joints.upperLegL : ctx.joints.upperLegR;
  const style = ctx.a.bottomStyle;
  const tight = (ctx.seed * 9.7) % 1 < (ctx.feminine ? 0.55 : 0.2);
  const tights = style === 'skirt' && (ctx.seed * 4.3) % 1 < 0.3;
  const hemAt = style === 'trousers' ? 0.805 : style === 'shorts' ? 0.25 : -1;
  const hems: Hem[] = hemAt > 0 ? [{ at: hemAt, garment: -1, lip: 0.004 }] : [];
  const rings = withHems(LEG_RINGS[ctx.detail], hems);
  const girth = ctx.limb;
  const hips = B.hips;
  const upper = side > 0 ? B.upperLegL : B.upperLegR;
  const lower = side > 0 ? B.lowerLegL : B.lowerLegR;
  const foot = side > 0 ? B.footL : B.footR;
  const trouserK = s * (0.85 + 0.15 * ctx.a.body.build);
  b.sweep({
    part: side > 0 ? PART.legL : PART.legR,
    vs: rings.vs,
    segments: ctx.detail === 0 ? 16 : 8,
    sample: (v, ring, a, out) => {
      const attrV = v + rings.bias[ring] * EPS;
      const radiusV = rings.thin[ring] ? v - rings.bias[ring] * EPS : attrV;
      // Above the crotch the thigh is inside the pelvis: keep it thinner so it stays hidden.
      const sink = 1 - 0.16 * smoothstep(0.075, -0.04, v);
      const rx = mixProfiles(LEG_M, LEG_F, form, v, 1) * girth * sink;
      const rzF = mixProfiles(LEG_M, LEG_F, form, v, 2) * girth * sink;
      const rzB = mixProfiles(LEG_M, LEG_F, form, v, 3) * girth * sink;
      const sa = Math.sin(a);
      const ca = Math.cos(a);
      const rz = ca >= 0 ? rzF : rzB;
      const covered = (u: number): boolean => hemAt > 0 && u < hemAt;
      let push = 0;
      if (covered(radiusV)) {
        const base = Math.max(rx, rz);
        const cloth = 0.008 * s;
        const loose =
          style === 'shorts'
            ? base + 0.016 * s
            : tight
              ? base + cloth
              : Math.max(base + cloth, TROUSER.at(v, 1) * trouserK * sink);
        push = loose - base;
      }
      out.x = hip.x + side * (mixProfiles(LEG_M, LEG_F, form, v, 4) * s + (rx + push) * sa);
      out.y = hip.y - v * LEG_STRETCH * s;
      out.z = mixProfiles(LEG_M, LEG_F, form, v, 5) * s + (rz + push) * ca;
      if (covered(attrV)) {
        setColour(out, pal.bottom, fabricNoise(out.x, out.y, out.z));
        out.surface = pal.bottomSurface;
      } else if (style === 'trousers' || attrV > 0.8) {
        setColour(out, pal.socks, 1);
        out.surface = SURFACES.cotton;
      } else if (tights) {
        setColour(out, { r: 0.11, g: 0.1, b: 0.1 }, 1);
        out.surface = SURFACES.cotton;
      } else {
        setColour(out, pal.skin, 1);
        out.surface = SURFACES.skin;
      }
      const k = out.skin;
      k.set(hips);
      k.blendTo(upper, smoothstep(-0.085, 0.06, v));
      k.blendTo(lower, smoothstep(0.39, 0.47, v));
      k.blendTo(foot, smoothstep(0.82, 0.86, v));
    },
  });
}

/** [z (heel → toe), half width, top height] in the ankle frame (reference metres; sole at −0.08). */
const SHOE = new Profile([
  [-0.072, 0.024, -0.036],
  [-0.062, 0.034, -0.01],
  [-0.046, 0.038, 0.006],
  [-0.02, 0.039, 0.014],
  [0.01, 0.04, 0.008],
  [0.04, 0.043, -0.01],
  [0.075, 0.047, -0.024],
  [0.11, 0.049, -0.031],
  [0.14, 0.049, -0.035],
  [0.165, 0.046, -0.039],
  [0.183, 0.039, -0.044],
  [0.196, 0.027, -0.05],
]);

const SHOE_RINGS: readonly (readonly number[])[] = [
  [-0.072, -0.066, -0.054, -0.035, -0.005, 0.03, 0.06, 0.09, 0.115, 0.14, 0.16, 0.176, 0.188, 0.196],
  [-0.07, -0.045, 0.02, 0.08, 0.14, 0.178, 0.196],
];

export function buildShoe(ctx: BodyContext, side: 1 | -1): void {
  const { b, s, form, pal } = ctx;
  const ankle = side > 0 ? ctx.joints.footL : ctx.joints.footR;
  const ls = s * (1 - 0.07 * form);
  const ws = s * (1 - 0.1 * form);
  const sole = -0.08 * s;
  const foot = side > 0 ? B.footL : B.footR;
  const toes = side > 0 ? B.toesL : B.toesR;
  const toeZ = 0.128 * s;
  b.sweep({
    part: side > 0 ? PART.footL : PART.footR,
    vs: SHOE_RINGS[ctx.detail],
    segments: ctx.detail === 0 ? 14 : 8,
    capStart: 0.004 * s,
    capEnd: 0.004 * s,
    sample: (v, _ring, a, out) => {
      const w = SHOE.at(v, 1) * ws;
      const top = SHOE.at(v, 2) * s;
      const yc = (top + sole) / 2;
      const hh = (top - sole) / 2;
      const sa = Math.sin(a);
      const ca = Math.cos(a);
      const ey = superPow(ca, 3);
      const ex = superPow(sa, 3.2);
      // Welt: the sole edge sticks out a little.
      const low = smoothstep(-0.55, -0.85, ca);
      const welt = 0.003 * s * low;
      const medial = -side * 0.007 * s * smoothstep(0.08, 0.2, v);
      out.x = ankle.x + side * (w + welt) * ex + medial;
      out.y = ankle.y + yc + hh * ey;
      out.z = ankle.z + v * ls;
      const soleBand = out.y - ankle.y < sole + 0.017 * s;
      if (soleBand) {
        setColour(out, pal.sole, 1);
        out.surface = SURFACES.rubber;
      } else {
        // Laces / tongue a touch darker on top.
        const tongue = ca > 0.75 && v > 0.0 && v < 0.11 ? 0.86 : 1;
        setColour(out, pal.shoes, tongue);
        out.surface = pal.shoeSurface;
      }
      const k = out.skin;
      k.set(foot);
      k.blendTo(toes, smoothstep(toeZ - 0.025 * s, toeZ + 0.015 * s, v * ls));
    },
  });
}

export function buildSkirt(ctx: BodyContext): void {
  const { b, s, form, pal, gx, gz } = ctx;
  const hem = 0.47 + 0.14 * ((ctx.seed * 6.1) % 1);
  const top = SKIRT_TOP;
  const waistX = mixProfiles(TORSO_M, TORSO_F, form, top, 1) * gx + 0.008 * s;
  const waistZ = mixProfiles(TORSO_M, TORSO_F, form, top, 2) * gz + 0.008 * s;
  const hips = mixProfiles(TORSO_M, TORSO_F, form, 0.94, 1) * gx;
  const flare = 0.035 + 0.04 * ((ctx.seed * 2.9) % 1);
  const vs =
    ctx.detail === 0
      ? [top, 0.98, 0.93, 0.87, 0.8, 0.72, 0.64, 0.56, hem].filter((y) => y >= hem)
      : [top, 0.92, 0.75, hem].filter((y) => y >= hem);
  b.sweep({
    part: PART.skirt,
    vs: vs.sort((p, q) => q - p),
    segments: ctx.detail === 0 ? 24 : 12,
    sample: (v, _ring, a, out) => {
      const t = clamp01((top - v) / (top - hem));
      const hipFit = smoothstep(0, 0.22, t);
      const rx = waistX + (hips + 0.02 * s - waistX) * hipFit + flare * s * t * t;
      const rz = waistZ + (0.11 * gz + 0.02 * s - waistZ) * hipFit + flare * 0.7 * s * t * t;
      out.x = rx * Math.sin(a);
      out.y = v * s;
      out.z = rz * Math.cos(a) - 0.004 * s;
      setColour(out, pal.bottom, fabricNoise(out.x, out.y, out.z) * (1 - 0.06 * t));
      out.surface = pal.bottomSurface;
      const k = out.skin;
      // Below the hips the skirt rides on the thighs (a free knee comes forward when standing).
      const legs = 0.82 * smoothstep(1.0, 0.84, v);
      const left = clamp01(0.5 + 0.75 * Math.sin(a));
      k.count = 0;
      k.add(B.hips, 1 - legs);
      k.add(B.upperLegL, legs * left);
      k.add(B.upperLegR, legs * (1 - left));
    },
  });
}
