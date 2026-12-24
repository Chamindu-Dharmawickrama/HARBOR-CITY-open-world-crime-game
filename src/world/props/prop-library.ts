import * as THREE from 'three';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import type { Material } from '../../physics/contacts';
import type { PropType } from '../gen/types';
import {
  bindWeatherUniforms,
  GLSL_NOISE,
  GLSL_WEATHER,
  LAMP_GLSL_COLOR,
  type SharedMaterialUniforms,
} from '../../rendering/materials/glsl';
import { buildTree, limb } from './tree-mesh';

/** Emissive channel values: 0 none, 1 lit at night (2 = always lit is understood by the material). */
const NIGHT = 1;

interface Part {
  geometry: THREE.BufferGeometry;
  color: number;
  emissive?: number;
  /** How much the wind moves it (foliage 1, trunks a little; scaled by height in the shader). */
  sway?: number;
  /** Keep the geometry's own vertex colours (tinted by `color`). */
  shaded?: boolean;
}

function paint(part: Part): THREE.BufferGeometry {
  // Every part must be indexed: mergeGeometries and BatchedMesh need a consistent layout, and
  // some primitives (polyhedra) come without an index.
  const g = part.geometry;
  const count = g.getAttribute('position').count;
  if (!g.index) g.setIndex(Array.from({ length: count }, (_, i) => i));
  const color = new THREE.Color(part.color);
  const colors = new Float32Array(count * 3);
  const emissive = new Float32Array(count).fill(part.emissive ?? 0);
  const sway = new Float32Array(count).fill(part.sway ?? 0);
  const own = part.shaded ? g.getAttribute('color') : undefined;
  for (let i = 0; i < count; i++) {
    if (own) colors.set([own.getX(i) * color.r, own.getY(i) * color.g, own.getZ(i) * color.b], i * 3);
    else colors.set([color.r, color.g, color.b], i * 3);
  }
  g.setAttribute('color', new THREE.BufferAttribute(colors, 3));
  g.setAttribute('aEmissive', new THREE.BufferAttribute(emissive, 1));
  g.setAttribute('aSway', new THREE.BufferAttribute(sway, 1));
  g.deleteAttribute('uv');
  return g;
}

function box(w: number, h: number, d: number, x: number, y: number, z: number): THREE.BufferGeometry {
  return new THREE.BoxGeometry(w, h, d).translate(x, y, z);
}

function cyl(
  rTop: number,
  rBottom: number,
  h: number,
  x: number,
  y: number,
  z: number,
  segments = 8,
): THREE.BufferGeometry {
  return new THREE.CylinderGeometry(rTop, rBottom, h, segments).translate(x, y, z);
}

/** Cylinder rotated by (rx, rz) about its own centre, then moved to (x, y, z). */
function cylAt(
  r: number,
  h: number,
  rx: number,
  rz: number,
  x: number,
  y: number,
  z: number,
  segments = 10,
): THREE.BufferGeometry {
  return new THREE.CylinderGeometry(r, r, h, segments).rotateX(rx).rotateZ(rz).translate(x, y, z);
}

function assemble(parts: Part[]): THREE.BufferGeometry {
  const merged = mergeGeometries(parts.map(paint), false);
  if (!merged) throw new Error('prop geometry merge failed');
  merged.computeBoundingBox();
  merged.computeBoundingSphere();
  return merged;
}

const POLE = 0x34383c;
const V = (x: number, y: number, z: number): THREE.Vector3 => new THREE.Vector3(x, y, z);

/** Street lamp: plinth, tapered pole, a bent arm and a flat "cobra head" luminaire. */
function lamp(): THREE.BufferGeometry {
  const head = new THREE.SphereGeometry(0.3, 10, 4).scale(0.85, 0.34, 1.6).translate(0, 6.42, 1.55);
  return assemble([
    { geometry: cyl(0.15, 0.17, 0.5, 0, 0.25, 0, 8), color: 0x2e3236 },
    { geometry: cyl(0.055, 0.1, 6.0, 0, 3.4, 0, 8), color: POLE },
    { geometry: limb(V(0, 6.3, 0), V(0, 6.62, 0.35), 0.055, 0.05, 6), color: POLE },
    { geometry: limb(V(0, 6.62, 0.35), V(0, 6.58, 1.15), 0.05, 0.045, 6), color: POLE },
    { geometry: head, color: 0x2a2d31 },
    {
      geometry: new THREE.CylinderGeometry(0.2, 0.2, 0.03, 10).scale(1, 1, 1.9).translate(0, 6.31, 1.58),
      color: 0xf0e4cc,
      emissive: NIGHT,
    },
  ]);
}

function hydrant(): THREE.BufferGeometry {
  const red = 0xb5291f;
  const dark = 0x8f2018;
  return assemble([
    { geometry: cyl(0.19, 0.21, 0.08, 0, 0.04, 0, 8), color: dark },
    { geometry: cyl(0.13, 0.14, 0.56, 0, 0.34, 0, 8), color: red },
    { geometry: cyl(0.16, 0.16, 0.05, 0, 0.6, 0, 8), color: dark },
    {
      geometry: new THREE.SphereGeometry(0.13, 8, 3, 0, Math.PI * 2, 0, Math.PI / 2).translate(0, 0.62, 0),
      color: red,
    },
    { geometry: cyl(0.03, 0.04, 0.06, 0, 0.78, 0, 6), color: dark },
    { geometry: cylAt(0.055, 0.34, 0, Math.PI / 2, 0, 0.44, 0, 8), color: dark },
    { geometry: cylAt(0.075, 0.12, Math.PI / 2, 0, 0, 0.42, 0.14, 8), color: dark },
  ]);
}

function bin(): THREE.BufferGeometry {
  const body = 0x2f4f3a;
  return assemble([
    { geometry: cyl(0.27, 0.23, 0.86, 0, 0.47, 0, 10), color: body },
    { geometry: cyl(0.29, 0.29, 0.06, 0, 0.93, 0, 10), color: 0x263f2f },
    { geometry: cyl(0.21, 0.21, 0.02, 0, 0.965, 0, 10), color: 0x111312 },
    { geometry: cyl(0.25, 0.25, 0.04, 0, 0.02, 0, 10), color: 0x1d2a21 },
    // Bands of the slatted casing.
    { geometry: cyl(0.275, 0.27, 0.05, 0, 0.75, 0, 10), color: 0x3a5d45 },
    { geometry: cyl(0.255, 0.25, 0.05, 0, 0.25, 0, 10), color: 0x3a5d45 },
  ]);
}

/** Park bench: cast-iron ends, three seat slats and two back slats. */
function bench(): THREE.BufferGeometry {
  const wood = 0x7a5532;
  const iron = 0x25272a;
  const parts: Part[] = [];
  for (const z of [-0.13, 0.02, 0.17])
    parts.push({ geometry: box(1.75, 0.04, 0.12, 0, 0.45, z), color: wood });
  for (const y of [0.64, 0.82]) {
    parts.push({ geometry: box(1.75, 0.11, 0.035, 0, y, -0.24), color: wood });
  }
  for (const x of [-0.78, 0.78]) {
    parts.push(
      { geometry: box(0.05, 0.43, 0.06, x, 0.215, 0.17), color: iron },
      { geometry: box(0.05, 0.86, 0.06, x, 0.43, -0.23), color: iron },
      { geometry: box(0.05, 0.05, 0.46, x, 0.42, -0.02), color: iron },
      { geometry: box(0.05, 0.04, 0.34, x, 0.62, 0.0), color: iron },
    );
  }
  return assemble(parts);
}

function trafficLight(): THREE.BufferGeometry {
  const parts: Part[] = [
    { geometry: cyl(0.2, 0.22, 0.12, 0, 0.06, 0, 10), color: 0x2b2e31 },
    { geometry: cyl(0.08, 0.1, 3.4, 0, 1.7, 0, 12), color: POLE },
    { geometry: box(0.36, 1.0, 0.28, 0, 3.0, 0.12), color: 0x1e2124 },
    // Backplate with a pale border, as real signals have.
    { geometry: box(0.62, 1.24, 0.03, 0, 3.0, -0.035), color: 0x15171a },
    { geometry: box(0.66, 0.03, 0.031, 0, 3.62, -0.035), color: 0xd8d2b8 },
    { geometry: box(0.66, 0.03, 0.031, 0, 2.38, -0.035), color: 0xd8d2b8 },
    { geometry: cylAt(0.11, 0.04, Math.PI / 2, 0, 0, 3.32, 0.27), color: 0x441010 },
    { geometry: cylAt(0.11, 0.04, Math.PI / 2, 0, 0, 3.0, 0.27), color: 0x443010 },
    // Unlit lenses: the live aspect is drawn over them by the traffic signal view.
    { geometry: cylAt(0.11, 0.04, Math.PI / 2, 0, 0, 2.68, 0.27), color: 0x103c18 },
  ];
  // Visors over each lens.
  for (const y of [3.32, 3.0, 2.68]) {
    parts.push({
      geometry: new THREE.CylinderGeometry(0.135, 0.135, 0.2, 10, 1, true, -Math.PI / 2, Math.PI)
        .rotateX(Math.PI / 2)
        .translate(0, y + 0.01, 0.37),
      color: 0x1a1c1f,
    });
  }
  return assemble(parts);
}

function tree(variant: number, near: boolean): THREE.BufferGeometry {
  const t = buildTree(variant, near);
  return assemble([
    { geometry: t.wood, color: variant === 1 ? 0x4a3a2c : 0x51402f, sway: 0.3 },
    { geometry: t.leaves, color: 0xffffff, sway: 1, shaded: true },
  ]);
}

/**
 * The large things nothing can move are drawn from the same blocks that are solid (`PROP_PHYSICS`):
 * width, height, depth, then the middle of the block beside the foot of the prop.
 */
type Block = readonly [number, number, number, number, number, number];

const drawn = (blocks: readonly Block[], color: number): Part[] =>
  blocks.map((b) => ({ geometry: box(...b), color }));

const BILLBOARD_FRAME: readonly Block[] = [
  [0.2, 2.4, 0.2, -4, 1.2, -0.4],
  [0.2, 2.4, 0.2, 4, 1.2, -0.4],
  [12.0, 0.12, 0.6, 0, 1.95, 0.05],
];
const BILLBOARD_PANEL: readonly Block[] = [[12.4, 4.4, 0.2, 0, 4.2, -0.25]];

function billboardFrame(): THREE.BufferGeometry {
  return assemble([...drawn(BILLBOARD_FRAME, 0x55585c), ...drawn(BILLBOARD_PANEL, 0x2a2c2f)]);
}

const AC_UNIT: readonly Block[] = [[1.4, 0.95, 1.0, 0, 0.475, 0]];

function acUnit(): THREE.BufferGeometry {
  return assemble([
    ...drawn(AC_UNIT, 0x9a9c9e),
    { geometry: cyl(0.38, 0.38, 0.05, 0, 0.97, 0, 12), color: 0x3b3d40 },
  ]);
}

const TANK_LEGS: readonly Block[] = [
  [0.2, 2.2, 0.2, -1.1, 1.1, -1.1],
  [0.2, 2.2, 0.2, 1.1, 1.1, -1.1],
  [0.2, 2.2, 0.2, -1.1, 1.1, 1.1],
  [0.2, 2.2, 0.2, 1.1, 1.1, 1.1],
];
/** The barrel: radius, height, height of its middle. */
const TANK_BARREL = { radius: 1.6, height: 2.6, y: 3.5 } as const;

function waterTank(): THREE.BufferGeometry {
  const { radius, height, y } = TANK_BARREL;
  return assemble([
    ...drawn(TANK_LEGS, 0x3a3a3a),
    { geometry: cyl(radius, radius, height, 0, y, 0, 14), color: 0x6b4d33 },
    { geometry: new THREE.ConeGeometry(1.75, 1.1, 14).translate(0, 5.35, 0), color: 0x4a3524 },
  ]);
}

function container(): THREE.BufferGeometry {
  return assemble([
    { geometry: box(2.44, 2.59, 12.19, 0, 1.295, 0), color: 0xe6e6e6 },
    { geometry: box(2.3, 0.08, 12.1, 0, 2.63, 0), color: 0xb8b8b8 },
  ]);
}

const CRANE_FRAME: readonly Block[] = [
  [1.1, 26, 1.1, -9, 13, -5],
  [1.1, 26, 1.1, -9, 13, 5],
  [1.1, 26, 1.1, 9, 13, -5],
  [1.1, 26, 1.1, 9, 13, 5],
  [20, 1.6, 1.4, 0, 26.6, -5],
  [20, 1.6, 1.4, 0, 26.6, 5],
  [1.4, 1.6, 26, 0, 27.2, 3],
];
const CRANE_CABIN: readonly Block[] = [[3, 2.5, 3, 0, 24.5, 0]];

function crane(): THREE.BufferGeometry {
  return assemble([...drawn(CRANE_FRAME, 0xd9a521), ...drawn(CRANE_CABIN, 0x8a8d90)]);
}

function bollard(): THREE.BufferGeometry {
  return assemble([{ geometry: cyl(0.16, 0.2, 0.6, 0, 0.3, 0, 8), color: 0x2a2a2a }]);
}

/** Geometry key for a prop (type + variant where the variant changes shape). */
export function propGeometryKey(type: PropType, variant: number): string {
  return type === 'tree' ? `tree${variant % 3}` : type;
}

/** Library key of a prop's cheap distant version (only some props have one). */
export function farGeometryKey(key: string): string {
  return `${key}:far`;
}

export function buildPropLibrary(): Map<string, THREE.BufferGeometry> {
  return new Map<string, THREE.BufferGeometry>([
    ['lamp', lamp()],
    ['hydrant', hydrant()],
    ['bin', bin()],
    ['bench', bench()],
    ['trafficLight', trafficLight()],
    ['tree0', tree(0, true)],
    ['tree1', tree(1, true)],
    ['tree2', tree(2, true)],
    [farGeometryKey('tree0'), tree(0, false)],
    [farGeometryKey('tree1'), tree(1, false)],
    [farGeometryKey('tree2'), tree(2, false)],
    ['billboard', billboardFrame()],
    ['acUnit', acUnit()],
    ['waterTank', waterTank()],
    ['container', container()],
    ['crane', crane()],
    ['bollard', bollard()],
  ]);
}

/** Palette for per-instance container colours. */
export const CONTAINER_COLORS = [0xa33b2b, 0x2d5f8a, 0x3c7a3f, 0xc98b2b, 0x6b6f73, 0x7b3f6e];

/** A solid piece of a prop: its half extents and its middle, beside the foot of the prop. */
export interface SolidPart {
  half: readonly [number, number, number];
  at: readonly [number, number, number];
  /** An upright cylinder (half[0] = radius) instead of a box. */
  round?: boolean;
}

export interface PropPhysicsSpec {
  /** What is solid of it. Everything that can come loose is a single box. */
  parts: readonly SolidPart[];
  /** Contact force (N) that knocks the prop loose; Infinity = never. */
  knockForce: number;
  /** Energy (J) it takes to tear it off its foundation when a vehicle runs into it. */
  breakEnergy: number;
  /** Mass of the loose debris (kg). */
  mass: number;
  material: Material;
}

/** One upright box standing on the ground. */
const standing = (hx: number, hy: number, hz: number): readonly SolidPart[] => [
  { half: [hx, hy, hz], at: [0, hy, 0] },
];

const solid = (blocks: readonly Block[]): SolidPart[] =>
  blocks.map(([w, h, d, x, y, z]) => ({ half: [w / 2, h / 2, d / 2], at: [x, y, z] }));

/** Nothing moves it. */
const FIXED = { knockForce: Infinity, breakEnergy: Infinity, mass: 0 } as const;

export const PROP_PHYSICS: Record<PropType, PropPhysicsSpec> = {
  lamp: {
    parts: standing(0.12, 3.3, 0.12),
    knockForce: 45_000,
    breakEnergy: 6_000,
    mass: 160,
    material: 'metal',
  },
  hydrant: {
    parts: standing(0.18, 0.36, 0.18),
    knockForce: 70_000,
    breakEnergy: 4_000,
    mass: 75,
    material: 'metal',
  },
  bin: {
    parts: standing(0.28, 0.45, 0.28),
    knockForce: 6_000,
    breakEnergy: 60,
    mass: 25,
    material: 'metal',
  },
  bench: {
    parts: standing(0.85, 0.45, 0.28),
    knockForce: 18_000,
    breakEnergy: 1_200,
    mass: 60,
    material: 'wood',
  },
  trafficLight: {
    parts: standing(0.12, 1.7, 0.12),
    knockForce: 70_000,
    breakEnergy: 5_000,
    mass: 140,
    material: 'metal',
  },
  tree: { ...FIXED, parts: standing(0.22, 1.6, 0.22), material: 'wood' },
  container: { ...FIXED, parts: standing(1.22, 1.3, 6.1), material: 'metal' },
  bollard: { ...FIXED, parts: standing(0.18, 0.3, 0.18), material: 'metal' },
  billboard: { ...FIXED, parts: solid([...BILLBOARD_FRAME, ...BILLBOARD_PANEL]), material: 'metal' },
  acUnit: { ...FIXED, parts: solid(AC_UNIT), material: 'metal' },
  waterTank: {
    ...FIXED,
    parts: [
      ...solid(TANK_LEGS),
      {
        half: [TANK_BARREL.radius, TANK_BARREL.height / 2, TANK_BARREL.radius],
        at: [0, TANK_BARREL.y, 0],
        round: true,
      },
    ],
    material: 'wood',
  },
  crane: { ...FIXED, parts: solid([...CRANE_FRAME, ...CRANE_CABIN]), material: 'metal' },
};

/**
 * Prop material: vertex colours + an emissive channel lit at night (or always for signals);
 * foliage sways with the wind (gusting, a phase per tree), and everything turns glossier when wet.
 */
export function createPropMaterial(shared: SharedMaterialUniforms): THREE.MeshStandardMaterial {
  const material = new THREE.MeshStandardMaterial({
    name: 'props',
    vertexColors: true,
    roughness: 0.7,
    metalness: 0.1,
  });
  material.onBeforeCompile = (shader) => {
    shader.uniforms['uNight'] = shared.uNight;
    shader.uniforms['uTime'] = shared.uTime;
    shader.uniforms['uWind'] = shared.uWind;
    bindWeatherUniforms(shader.uniforms, shared);
    shader.vertexShader = shader.vertexShader
      .replace(
        '#include <common>',
        `#include <common>
attribute float aEmissive;
attribute float aSway;
uniform float uTime;
uniform vec2 uWind;
varying float vEmissive;
varying float vSway;
varying vec3 vPropWorld;`,
      )
      .replace(
        '#include <project_vertex>',
        `#include <project_vertex>
{
  vec4 hcW = vec4(transformed, 1.0);
  #ifdef USE_BATCHING
    hcW = batchingMatrix * hcW;
  #endif
  vPropWorld = (modelMatrix * hcW).xyz;
}`,
      )
      .replace(
        '#include <begin_vertex>',
        `#include <begin_vertex>
vEmissive = aEmissive;
vSway = aSway;
if (aSway > 0.0) {
  #ifdef USE_BATCHING
    mat3 hcRot = mat3(batchingMatrix);
    vec2 hcAt = batchingMatrix[3].xz;
  #else
    mat3 hcRot = mat3(1.0);
    vec2 hcAt = vec2(0.0);
  #endif
  // Wind in the prop's own frame; slow gusts and a quicker flutter, phased per tree.
  vec3 hcWind = transpose(hcRot) * vec3(uWind.x, 0.0, uWind.y);
  float hcPhase = dot(hcAt, vec2(0.37, 0.21));
  float hcGust = 0.65 + 0.35 * sin(uTime * 0.9 + hcPhase) + 0.12 * sin(uTime * 4.7 + hcPhase * 3.0);
  transformed.xz += hcWind.xz * aSway * smoothstep(1.0, 8.0, position.y) * 0.014 * hcGust;
}`,
      );
    shader.fragmentShader = shader.fragmentShader
      .replace(
        '#include <common>',
        `#include <common>
uniform float uNight;
varying float vEmissive;
varying float vSway;
varying vec3 vPropWorld;
${GLSL_NOISE}
${GLSL_WEATHER}`,
      )
      .replace(
        '#include <roughnessmap_fragment>',
        '#include <roughnessmap_fragment>\nif (vSway > 0.5) roughnessFactor = 0.88;\nroughnessFactor = mix(roughnessFactor, 0.3, uWet * 0.6);',
      )
      .replace(
        '#include <metalnessmap_fragment>',
        '#include <metalnessmap_fragment>\nif (vSway > 0.2) metalnessFactor = 0.0;',
      )
      .replace(
        '#include <emissivemap_fragment>',
        `#include <emissivemap_fragment>
float hcGlow = vEmissive > 1.5 ? 1.6 : vEmissive * uNight * 3.0;
totalEmissiveRadiance += diffuseColor.rgb * hcGlow;`,
      )
      .replace(
        '#include <aomap_fragment>',
        `#include <aomap_fragment>
// Street lamps (the baked lamp map) light what stands under them at night.
if (uNight > 0.001) {
  float hcUp = clamp(dot(normal, (viewMatrix * vec4(0.0, 1.0, 0.0, 0.0)).xyz) * 0.5 + 0.55, 0.15, 1.0);
  reflectedLight.indirectDiffuse += diffuseColor.rgb * ${LAMP_GLSL_COLOR} * hc_lamp(vPropWorld.xz) * uNight * 1.3 * hcUp;
}`,
      );
  };
  material.customProgramCacheKey = () => 'hc-prop-v4';
  return material;
}
