import * as THREE from 'three';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';

/**
 * Procedural weapon meshes (vertex-coloured boxes and cylinders, one draw call each). Model frame:
 * the grip is at the origin, the barrel points along +Z, +Y is up, +X is the weapon's left.
 */
export interface WeaponModel {
  readonly geometry: THREE.BufferGeometry;
  /** Muzzle point (model frame). */
  readonly muzzle: THREE.Vector3;
  /** Where the left wrist goes for a two-handed grip, or null. */
  readonly support: THREE.Vector3 | null;
  /** 'aim': points along the aim direction while aiming; 'hand': always follows the hand. */
  readonly mount: 'aim' | 'hand';
  /** Where the shell casing ejects (model frame), or null. */
  readonly ejector: THREE.Vector3 | null;
}

const STEEL = 0x2a2c30;
const DARK = 0x18191c;
const POLYMER = 0x3a3b36;
const WOOD = 0x6b4426;
const OLIVE = 0x47502f;
const BRASS = 0xb08d3c;

interface Piece {
  kind: 'box' | 'cyl' | 'sphere';
  /** box: [w, h, d]; cyl: [rTop, rBottom, length] along Z; sphere: [r]. */
  size: readonly number[];
  at: readonly [number, number, number];
  colour: number;
  /** Rotation about X (deg), for tilted grips and magazines. */
  tilt?: number;
}

function pieceGeometry(p: Piece): THREE.BufferGeometry {
  let g: THREE.BufferGeometry;
  if (p.kind === 'box') g = new THREE.BoxGeometry(p.size[0], p.size[1], p.size[2]);
  else if (p.kind === 'cyl')
    g = new THREE.CylinderGeometry(p.size[0], p.size[1], p.size[2], 10).rotateX(Math.PI / 2);
  else g = new THREE.SphereGeometry(p.size[0], 10, 8);
  g.deleteAttribute('uv');
  if (p.tilt) g.rotateX((p.tilt * Math.PI) / 180);
  g.translate(p.at[0], p.at[1], p.at[2]);
  const colour = new THREE.Color().setHex(p.colour, THREE.SRGBColorSpace);
  const n = g.getAttribute('position').count;
  const c = new Uint8Array(n * 3);
  for (let i = 0; i < n; i++) {
    c[i * 3] = Math.round(colour.r * 255);
    c[i * 3 + 1] = Math.round(colour.g * 255);
    c[i * 3 + 2] = Math.round(colour.b * 255);
  }
  g.setAttribute('color', new THREE.Uint8BufferAttribute(c, 3, true));
  return g;
}

function merge(pieces: readonly Piece[]): THREE.BufferGeometry {
  const parts = pieces.map(pieceGeometry);
  const merged = mergeGeometries(parts, false);
  for (const p of parts) p.dispose();
  if (!merged) throw new Error('weapon model merge failed');
  merged.computeBoundingSphere();
  return merged;
}

const v = (x: number, y: number, z: number): THREE.Vector3 => new THREE.Vector3(x, y, z);

const BUILDERS: Record<string, () => WeaponModel> = {
  pistol: () => ({
    geometry: merge([
      { kind: 'box', size: [0.032, 0.034, 0.19], at: [0, 0.062, 0.055], colour: STEEL },
      { kind: 'box', size: [0.028, 0.11, 0.044], at: [0, 0.005, -0.005], colour: POLYMER, tilt: -14 },
      { kind: 'box', size: [0.006, 0.03, 0.04], at: [0, 0.03, 0.04], colour: DARK },
    ]),
    muzzle: v(0, 0.062, 0.15),
    support: v(0.045, -0.03, -0.06),
    mount: 'aim',
    ejector: v(-0.02, 0.07, 0.06),
  }),
  smg: () => ({
    geometry: merge([
      { kind: 'box', size: [0.044, 0.068, 0.3], at: [0, 0.05, 0.07], colour: STEEL },
      { kind: 'cyl', size: [0.012, 0.012, 0.09], at: [0, 0.055, 0.26], colour: DARK },
      { kind: 'box', size: [0.03, 0.1, 0.042], at: [0, -0.02, 0], colour: POLYMER, tilt: -12 },
      { kind: 'box', size: [0.026, 0.17, 0.038], at: [0, -0.06, 0.12], colour: DARK, tilt: 6 },
      { kind: 'box', size: [0.028, 0.04, 0.2], at: [0, 0.05, -0.17], colour: DARK },
    ]),
    muzzle: v(0, 0.055, 0.31),
    support: v(0.035, -0.04, 0.1),
    mount: 'aim',
    ejector: v(-0.025, 0.07, 0.08),
  }),
  shotgun: () => ({
    geometry: merge([
      { kind: 'box', size: [0.05, 0.07, 0.28], at: [0, 0.045, 0.08], colour: STEEL },
      { kind: 'cyl', size: [0.016, 0.016, 0.5], at: [0, 0.06, 0.46], colour: DARK },
      { kind: 'cyl', size: [0.014, 0.014, 0.44], at: [0, 0.03, 0.43], colour: STEEL },
      { kind: 'box', size: [0.05, 0.05, 0.16], at: [0, 0.03, 0.45], colour: WOOD },
      { kind: 'box', size: [0.045, 0.11, 0.32], at: [0, 0.015, -0.2], colour: WOOD, tilt: 8 },
    ]),
    muzzle: v(0, 0.06, 0.72),
    support: v(0.03, -0.05, 0.36),
    mount: 'aim',
    ejector: v(-0.03, 0.06, 0.12),
  }),
  rifle: () => ({
    geometry: merge([
      { kind: 'box', size: [0.05, 0.08, 0.4], at: [0, 0.05, 0.12], colour: STEEL },
      { kind: 'box', size: [0.056, 0.062, 0.26], at: [0, 0.046, 0.42], colour: POLYMER },
      { kind: 'cyl', size: [0.012, 0.012, 0.22], at: [0, 0.055, 0.64], colour: DARK },
      { kind: 'box', size: [0.03, 0.17, 0.06], at: [0, -0.06, 0.17], colour: DARK, tilt: 14 },
      { kind: 'box', size: [0.03, 0.1, 0.044], at: [0, -0.02, 0], colour: POLYMER, tilt: -14 },
      { kind: 'box', size: [0.042, 0.1, 0.26], at: [0, 0.03, -0.2], colour: POLYMER },
      { kind: 'box', size: [0.02, 0.03, 0.12], at: [0, 0.105, 0.12], colour: DARK },
    ]),
    muzzle: v(0, 0.055, 0.76),
    support: v(0.035, -0.045, 0.34),
    mount: 'aim',
    ejector: v(-0.03, 0.07, 0.13),
  }),
  sniper: () => ({
    geometry: merge([
      { kind: 'box', size: [0.05, 0.07, 0.36], at: [0, 0.04, 0.1], colour: OLIVE },
      { kind: 'cyl', size: [0.014, 0.018, 0.62], at: [0, 0.055, 0.58], colour: DARK },
      { kind: 'cyl', size: [0.024, 0.024, 0.32], at: [0, 0.125, 0.1], colour: DARK },
      { kind: 'box', size: [0.03, 0.1, 0.044], at: [0, -0.02, 0], colour: OLIVE, tilt: -16 },
      { kind: 'box', size: [0.044, 0.12, 0.3], at: [0, 0.02, -0.22], colour: OLIVE, tilt: 6 },
      { kind: 'box', size: [0.024, 0.08, 0.05], at: [0, -0.04, 0.14], colour: DARK },
    ]),
    muzzle: v(0, 0.055, 0.9),
    support: v(0.035, -0.05, 0.36),
    mount: 'aim',
    ejector: v(-0.03, 0.06, 0.1),
  }),
  bat: () => ({
    geometry: merge([
      { kind: 'cyl', size: [0.034, 0.02, 0.62], at: [0, 0, 0.36], colour: 0xb88a55 },
      { kind: 'cyl', size: [0.018, 0.018, 0.22], at: [0, 0, -0.04], colour: 0x2b2b2b },
      { kind: 'cyl', size: [0.026, 0.026, 0.02], at: [0, 0, -0.15], colour: 0x2b2b2b },
    ]),
    muzzle: v(0, 0, 0.66),
    support: null,
    mount: 'hand',
    ejector: null,
  }),
  grenade: () => ({
    geometry: merge([
      { kind: 'sphere', size: [0.04], at: [0, 0.01, 0.03], colour: OLIVE },
      { kind: 'box', size: [0.012, 0.05, 0.02], at: [0, 0.05, 0.03], colour: STEEL },
    ]),
    muzzle: v(0, 0.01, 0.03),
    support: null,
    mount: 'hand',
    ejector: null,
  }),
  molotov: () => ({
    geometry: merge([
      { kind: 'cyl', size: [0.032, 0.032, 0.14], at: [0, 0, 0.04], colour: 0x3d6b3a },
      { kind: 'cyl', size: [0.012, 0.022, 0.06], at: [0, 0, 0.14], colour: 0x3d6b3a },
      { kind: 'box', size: [0.02, 0.02, 0.05], at: [0, 0, 0.19], colour: 0xd9c9a0 },
    ]),
    muzzle: v(0, 0, 0.21),
    support: null,
    mount: 'hand',
    ejector: null,
  }),
};

const cache = new Map<string, WeaponModel>();

/** The model for an id (built once, shared). Throws for unknown ids. */
export function weaponModel(id: string): WeaponModel {
  let model = cache.get(id);
  if (!model) {
    const build = BUILDERS[id];
    if (!build) throw new Error(`Unknown weapon model "${id}"`);
    model = build();
    cache.set(id, model);
  }
  return model;
}

export const WEAPON_MODEL_IDS = Object.keys(BUILDERS);

/** One shared material for every weapon (vertex colours). */
export function createWeaponMaterial(): THREE.MeshStandardMaterial {
  return new THREE.MeshStandardMaterial({
    name: 'weapon',
    vertexColors: true,
    roughness: 0.55,
    metalness: 0.35,
  });
}

export const CASING_COLOUR = BRASS;
