import * as THREE from 'three';
import type { CharacterAppearance } from '../appearance';
import { BONE_PARENT, BONES, bodyForm, restOffsets, type BoneName } from '../skeleton-def';
import { MeshBuilder } from './mesh-builder';
import { paletteFor, type CharacterPalette } from './palette';

/** Mesh detail: 0 = near (full detail), 1 = far (about a quarter of the vertices). */
export type MeshDetail = 0 | 1;

/** Everything the part generators share while building one character mesh. */
export interface BodyContext {
  readonly a: CharacterAppearance;
  readonly pal: CharacterPalette;
  readonly detail: MeshDetail;
  /** Height scale (height / 1.8). */
  readonly s: number;
  /** Body form 0..1 (masculine … feminine) and its rounded choice for the face. */
  readonly form: number;
  readonly feminine: boolean;
  /** Torso width / depth scales and limb girth scale. */
  readonly gx: number;
  readonly gz: number;
  readonly limb: number;
  /** Head scale (heads vary less than bodies). */
  readonly hs: number;
  /** Individual seed 0..1. */
  readonly seed: number;
  /** Rest-pose model-space joint positions. */
  readonly joints: Readonly<Record<BoneName, THREE.Vector3>>;
  readonly b: MeshBuilder;
}

export function restJoints(appearance: CharacterAppearance): Record<BoneName, THREE.Vector3> {
  const offsets = restOffsets(appearance.body);
  const joint = {} as Record<BoneName, THREE.Vector3>;
  for (const bone of BONES) {
    const [x, y, z] = offsets[bone];
    const parent = BONE_PARENT[bone];
    joint[bone] = new THREE.Vector3(x, y, z).add(parent ? joint[parent] : new THREE.Vector3());
  }
  return joint;
}

export function bodyContext(a: CharacterAppearance, detail: MeshDetail): BodyContext {
  const s = a.body.height / 1.8;
  const build = a.body.build;
  const form = bodyForm(a.body);
  return {
    a,
    pal: paletteFor(a),
    detail,
    s,
    form,
    feminine: form > 0.5,
    gx: s * (0.8 + 0.2 * build),
    gz: s * (0.7 + 0.3 * build),
    limb: s * (0.78 + 0.22 * build),
    hs: Math.sqrt(s) * (1 - 0.04 * form),
    seed: a.seed ?? 0.5,
    joints: restJoints(a),
    b: new MeshBuilder(),
  };
}

/**
 * Ring parameters with hems: at each hem the garment side gets a short lip (thick → thin) and
 * the colour changes across two rings at the same parameter (a hard edge).
 * `bias` tells the sampler which side's garment a ring belongs to; `thin` asks for the radius
 * of the side without the garment.
 */
export interface HemRings {
  vs: number[];
  bias: number[];
  thin: boolean[];
}

export interface Hem {
  at: number;
  /** +1: the garment is at larger parameters (above on the torso), −1: at smaller ones. */
  garment: 1 | -1;
  lip: number;
}

export function withHems(base: readonly number[], hems: readonly Hem[]): HemRings {
  const entries: { v: number; bias: number; thin: boolean }[] = [];
  const near = (v: number): boolean => hems.some((h) => Math.abs(v - h.at) < h.lip * 1.5);
  for (const v of base) if (!near(v)) entries.push({ v, bias: 0, thin: false });
  for (const h of hems) {
    if (h.garment > 0) {
      entries.push({ v: h.at, bias: -1, thin: false });
      entries.push({ v: h.at, bias: 1, thin: true });
      entries.push({ v: h.at + h.lip, bias: 0, thin: false });
    } else {
      entries.push({ v: h.at - h.lip, bias: 0, thin: false });
      entries.push({ v: h.at, bias: -1, thin: true });
      entries.push({ v: h.at, bias: 1, thin: false });
    }
  }
  // Stable sort keeps each hem's two rings at the same parameter in order.
  entries.sort((p, q) => p.v - q.v);
  return { vs: entries.map((e) => e.v), bias: entries.map((e) => e.bias), thin: entries.map((e) => e.thin) };
}
