import type * as THREE from 'three';
import { describe, expect, it } from 'vitest';
import { buildTree } from './tree-mesh';

const triangles = (g: THREE.BufferGeometry): number =>
  (g.index ? g.index.count : g.getAttribute('position').count) / 3;

describe('procedural trees', () => {
  for (const variant of [0, 1, 2]) {
    it(`variant ${variant}: a crown on a trunk, shaded leaves, a cheaper far version`, () => {
      const near = buildTree(variant, true);
      const far = buildTree(variant, false);
      const leaves = near.leaves;
      expect(leaves.getAttribute('color')).toBeDefined();
      const pos = leaves.getAttribute('position');
      const nrm = leaves.getAttribute('normal');
      const col = leaves.getAttribute('color');
      for (let i = 0; i < pos.count; i++) {
        expect(Number.isFinite(pos.getX(i) + pos.getY(i) + pos.getZ(i))).toBe(true);
        expect(Math.hypot(nrm.getX(i), nrm.getY(i), nrm.getZ(i))).toBeCloseTo(1, 3);
        expect(col.getX(i)).toBeGreaterThan(0);
        expect(col.getY(i)).toBeGreaterThan(col.getZ(i));
      }
      leaves.computeBoundingBox();
      near.wood.computeBoundingBox();
      const crown = leaves.boundingBox as THREE.Box3;
      const wood = near.wood.boundingBox as THREE.Box3;
      // Foliage starts above head height and the trunk reaches the ground.
      expect(crown.min.y).toBeGreaterThan(1.2);
      expect(crown.max.y).toBeGreaterThan(4);
      expect(crown.max.y).toBeLessThan(10.5);
      expect(wood.min.y).toBeLessThanOrEqual(0);
      const nearTris = triangles(near.leaves) + triangles(near.wood);
      const farTris = triangles(far.leaves) + triangles(far.wood);
      expect(nearTris).toBeLessThan(1100);
      expect(farTris).toBeLessThan(nearTris * 0.5);
    });
  }

  it('is deterministic', () => {
    const a = buildTree(0, true).leaves.getAttribute('position').array;
    const b = buildTree(0, true).leaves.getAttribute('position').array;
    expect(Array.from(a)).toEqual(Array.from(b));
  });
});
