import * as THREE from 'three';
import type { CharacterAppearance } from '../appearance';
import { bodyContext, type BodyContext, type MeshDetail } from './body-context';
import { buildArm, buildHand, buildLeg, buildNeck, buildShoe, buildSkirt, buildTorso } from './body-mesh';
import { buildHead } from './head-mesh';
import { bakeOcclusion, GROUP, PART, type Occluder } from './occlusion';

function occluders(ctx: BodyContext): Occluder[] {
  const j = ctx.joints;
  const s = ctx.s;
  const g = ctx.gx;
  const v = (x: number, y: number, z: number): THREE.Vector3 => new THREE.Vector3(x, y, z);
  const list: Occluder[] = [
    {
      a: v(-0.07 * g, 0.92 * s, -0.01 * s),
      b: v(0.07 * g, 0.92 * s, -0.01 * s),
      r: 0.11 * g,
      group: GROUP.pelvis,
    },
    { a: v(0, 1.0 * s, 0), b: v(0, 1.18 * s, 0), r: 0.125 * g, group: GROUP.torso },
    { a: v(-0.06 * g, 1.3 * s, 0), b: v(0.06 * g, 1.3 * s, 0), r: 0.13 * g, group: GROUP.torso },
    { a: v(0, 1.5 * s, -0.01 * s), b: v(0, 1.62 * s, 0), r: 0.05 * s, group: GROUP.head },
    {
      a: v(0, j.head.y + 0.06 * ctx.hs, 0.01),
      b: v(0, j.head.y + 0.12 * ctx.hs, 0),
      r: 0.09 * ctx.hs,
      group: GROUP.head,
    },
  ];
  for (const side of [1, -1] as const) {
    const L = side > 0;
    const arm = L ? GROUP.armL : GROUP.armR;
    const leg = L ? GROUP.legL : GROUP.legR;
    list.push(
      {
        a: (L ? j.upperArmL : j.upperArmR).clone(),
        b: (L ? j.lowerArmL : j.lowerArmR).clone(),
        r: 0.048 * ctx.limb,
        group: arm,
      },
      {
        a: (L ? j.lowerArmL : j.lowerArmR).clone(),
        b: (L ? j.handL : j.handR).clone(),
        r: 0.038 * ctx.limb,
        group: arm,
      },
      {
        a: (L ? j.upperLegL : j.upperLegR).clone(),
        b: (L ? j.lowerLegL : j.lowerLegR).clone(),
        r: 0.075 * ctx.limb,
        group: leg,
      },
      {
        a: (L ? j.lowerLegL : j.lowerLegR).clone(),
        b: (L ? j.footL : j.footR).clone(),
        r: 0.045 * ctx.limb,
        group: leg,
      },
    );
  }
  return list;
}

/**
 * Builds the character's skinned geometry at one level of detail: anatomical torso, limbs,
 * hands and shoes with clothes layered on top, the sculpted head with face, eyes, ears, brows
 * and hair, then baked ambient occlusion.
 */
export function buildBodyGeometry(appearance: CharacterAppearance, detail: MeshDetail): THREE.BufferGeometry {
  const ctx = bodyContext(appearance, detail);
  buildTorso(ctx);
  if (appearance.bottomStyle === 'skirt') buildSkirt(ctx);
  buildNeck(ctx);
  buildHead(ctx);
  for (const side of [1, -1] as const) {
    buildArm(ctx, side);
    buildHand(ctx, side);
    buildLeg(ctx, side);
    buildShoe(ctx, side);
  }
  bakeOcclusion(ctx.b, occluders(ctx), 0.35 * ctx.s);
  // Shade the joins as one surface (after the occlusion bake, which they then share).
  const s = ctx.s;
  const b = ctx.b;
  b.blendSeam(PART.torso, PART.legL, 0.035 * s, 0.78 * s, 1.04 * s);
  b.blendSeam(PART.torso, PART.legR, 0.035 * s, 0.78 * s, 1.04 * s);
  b.blendSeam(PART.torso, PART.armL, 0.03 * s, 1.3 * s, 1.56 * s);
  b.blendSeam(PART.torso, PART.armR, 0.03 * s, 1.3 * s, 1.56 * s);
  b.blendSeam(PART.torso, PART.neck, 0.025 * s, 1.42 * s, 1.56 * s);
  b.blendSeam(PART.neck, PART.head, 0.02 * s, 1.5 * s, 1.7 * s);
  return b.build();
}
