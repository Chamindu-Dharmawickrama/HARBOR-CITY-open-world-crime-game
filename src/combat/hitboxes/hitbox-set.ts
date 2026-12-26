import * as THREE from 'three';
import type { CharacterView } from '../../characters/rig/character-view';
import { BONE_INDEX, REFERENCE_HEIGHT, type BoneName } from '../../characters/rig/skeleton-def';
import type { HitZone } from '../weapons/weapon-def';
import { rayCapsule, sphereCapsuleOverlap } from './ray-shapes';

interface HitboxSpec {
  zone: HitZone;
  /** Segment ends: a bone and an offset in its local frame (reference-height units). */
  a: BoneName;
  ao: readonly [number, number, number];
  b: BoneName;
  bo: readonly [number, number, number];
  radius: number;
  /** Radius grows with the body's build (torso, hips, thighs). */
  wide: boolean;
}

const O: readonly [number, number, number] = [0, 0, 0];

/** Capsules fitted to the procedural body (see characters/rig/character-mesh.ts). */
const SPECS: readonly HitboxSpec[] = [
  {
    zone: 'head',
    a: 'head',
    ao: [0, 0.06, 0.01],
    b: 'head',
    bo: [0, 0.14, 0.01],
    radius: 0.098,
    wide: false,
  },
  { zone: 'torso', a: 'spine', ao: [0, 0.05, 0], b: 'neck', bo: [0, 0.02, 0], radius: 0.16, wide: true },
  {
    zone: 'pelvis',
    a: 'hips',
    ao: [-0.085, -0.03, 0],
    b: 'hips',
    bo: [0.085, -0.03, 0],
    radius: 0.115,
    wide: true,
  },
  { zone: 'arm', a: 'upperArmL', ao: O, b: 'lowerArmL', bo: O, radius: 0.058, wide: false },
  { zone: 'arm', a: 'lowerArmL', ao: O, b: 'handL', bo: [0, -0.07, 0], radius: 0.05, wide: false },
  { zone: 'arm', a: 'upperArmR', ao: O, b: 'lowerArmR', bo: O, radius: 0.058, wide: false },
  { zone: 'arm', a: 'lowerArmR', ao: O, b: 'handR', bo: [0, -0.07, 0], radius: 0.05, wide: false },
  { zone: 'leg', a: 'upperLegL', ao: O, b: 'lowerLegL', bo: O, radius: 0.085, wide: true },
  { zone: 'leg', a: 'lowerLegL', ao: O, b: 'footL', bo: [0, -0.04, 0.05], radius: 0.065, wide: false },
  { zone: 'leg', a: 'upperLegR', ao: O, b: 'lowerLegR', bo: O, radius: 0.085, wide: true },
  { zone: 'leg', a: 'lowerLegR', ao: O, b: 'footR', bo: [0, -0.04, 0.05], radius: 0.065, wide: false },
];

export const HITBOX_COUNT = SPECS.length;
/** Floats per hitbox in a HitboxSet buffer: ax ay az bx by bz r. */
const STRIDE = 7;

const tmp = new THREE.Vector3();

/** Result of a ray against a hitbox set. */
export interface HitboxHit {
  distance: number;
  zone: HitZone;
  /** Index of the hitbox (see `hitboxBone`). */
  index: number;
}

/**
 * Per-bone capsule hitboxes of one character in world space, computed on demand from its
 * posed skeleton (the current animation, or a ragdoll's pose). No physics colliders are kept
 * in sync: shots are rare, skeletons are cheap to evaluate.
 */
export class HitboxSet {
  readonly data = new Float32Array(HITBOX_COUNT * STRIDE);
  private readonly scale: number;
  private readonly wideScale: number;

  constructor(
    private readonly view: CharacterView,
    height: number,
    build: number,
    /** Brings the skeleton to the moment of the simulation. */
    private readonly poseNow: () => void,
  ) {
    this.scale = height / REFERENCE_HEIGHT;
    this.wideScale = this.scale * (0.8 + 0.2 * build);
  }

  /** Recomputes every capsule from the skeleton. */
  update(): void {
    this.poseNow();
    const { rig, root } = this.view;
    const { bones } = rig;
    bones[0].updateMatrixWorld(true);
    root.updateWorldMatrix(true, false);
    const s = this.scale;
    for (let i = 0; i < SPECS.length; i++) {
      const spec = SPECS[i];
      const o = i * STRIDE;
      tmp
        .set(spec.ao[0] * s, spec.ao[1] * s, spec.ao[2] * s)
        .applyMatrix4(bones[BONE_INDEX[spec.a]].matrixWorld)
        .applyMatrix4(root.matrixWorld);
      this.data[o] = tmp.x;
      this.data[o + 1] = tmp.y;
      this.data[o + 2] = tmp.z;
      tmp
        .set(spec.bo[0] * s, spec.bo[1] * s, spec.bo[2] * s)
        .applyMatrix4(bones[BONE_INDEX[spec.b]].matrixWorld)
        .applyMatrix4(root.matrixWorld);
      this.data[o + 3] = tmp.x;
      this.data[o + 4] = tmp.y;
      this.data[o + 5] = tmp.z;
      this.data[o + 6] = spec.radius * (spec.wide ? this.wideScale : s);
    }
  }

  /** Nearest hitbox along a unit ray within `maxDistance` (call `update` first). */
  raycast(
    ox: number,
    oy: number,
    oz: number,
    dx: number,
    dy: number,
    dz: number,
    maxDistance: number,
    out: HitboxHit,
  ): boolean {
    let best = maxDistance;
    let index = -1;
    const d = this.data;
    for (let i = 0; i < HITBOX_COUNT; i++) {
      const o = i * STRIDE;
      const t = rayCapsule(
        ox,
        oy,
        oz,
        dx,
        dy,
        dz,
        d[o],
        d[o + 1],
        d[o + 2],
        d[o + 3],
        d[o + 4],
        d[o + 5],
        d[o + 6],
      );
      if (t >= 0 && t < best) {
        best = t;
        index = i;
      }
    }
    if (index < 0) return false;
    out.distance = best;
    out.index = index;
    out.zone = SPECS[index].zone;
    return true;
  }

  /** Hitbox touched by a sphere (melee), preferring the head, or −1. */
  overlapSphere(cx: number, cy: number, cz: number, radius: number): number {
    const d = this.data;
    let found = -1;
    for (let i = 0; i < HITBOX_COUNT; i++) {
      const o = i * STRIDE;
      if (
        sphereCapsuleOverlap(
          cx,
          cy,
          cz,
          radius,
          d[o],
          d[o + 1],
          d[o + 2],
          d[o + 3],
          d[o + 4],
          d[o + 5],
          d[o + 6],
        )
      ) {
        if (SPECS[i].zone === 'head') return i;
        if (found < 0) found = i;
      }
    }
    return found;
  }

  /**
   * Seen from above: is a limb in the rectangle round (x, z) that reaches `along` metres the way (fx, fz) and back, and
   * `beside` to either side? Call `update` first.
   */
  inRectangle(x: number, z: number, fx: number, fz: number, along: number, beside: number): boolean {
    const d = this.data;
    for (let o = 0; o < d.length; o += STRIDE)
      for (let end = o; end < o + 6; end += 3) {
        const dx = d[end] - x;
        const dz = d[end + 2] - z;
        const r = d[o + 6];
        if (Math.abs(dx * fx + dz * fz) < along + r && Math.abs(dx * fz - dz * fx) < beside + r) return true;
      }
    return false;
  }

  /** Centre of hitbox `index` (for effects and impulses). */
  centre(index: number, out: { x: number; y: number; z: number }): void {
    const o = index * STRIDE;
    const d = this.data;
    out.x = (d[o] + d[o + 3]) / 2;
    out.y = (d[o + 1] + d[o + 4]) / 2;
    out.z = (d[o + 2] + d[o + 5]) / 2;
  }
}

/** Zone of hitbox `index`. */
export function hitboxZone(index: number): HitZone {
  return SPECS[index]?.zone ?? 'torso';
}

/** The skeleton bone a hitbox belongs to (ragdoll impulses go to that body part). */
export function hitboxBone(index: number): BoneName {
  return SPECS[index]?.a ?? 'spine';
}
