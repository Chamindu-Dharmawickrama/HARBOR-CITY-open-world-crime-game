import * as THREE from 'three';
import { describe, expect, it } from 'vitest';
import type { World } from '../../ecs/world';
import type { PhysicsWorld } from '../../physics/physics-world';
import type { PropSpec } from '../gen/types';
import { buildPropLibrary } from './prop-library';
import { PropManager } from './prop-manager';

const physics = {} as PhysicsWorld;

function manager(props: PropSpec[]): PropManager {
  return new PropManager(
    props,
    buildPropLibrary(),
    new THREE.MeshStandardMaterial(),
    physics,
    {} as World,
    new THREE.Scene(),
  );
}

const tree = (id: number, x: number, z: number): PropSpec => ({
  id,
  type: 'tree',
  x,
  y: 0,
  z,
  rotY: 0,
  variant: 0,
});

describe('PropManager lookup', () => {
  it('finds the props near a place that can break, across the cells of its grid', () => {
    const at: [number, number][] = [
      [-0.5, -0.5],
      [7.9, 0.2],
      [8.1, 0.2],
      [-30, 12],
      [3, -2],
    ];
    const props = at.map(([x, z], id): PropSpec => ({ ...tree(id, x, z), type: id === 4 ? 'tree' : 'bin' }));
    const m = manager(props);
    const near: number[] = [];
    m.breakableNear(4, 0, 4, near);
    expect(near.sort()).toEqual([0, 1, 2]);
    m.breakableNear(-29, 12, 1, near);
    expect(near).toEqual([3]);
    m.breakableNear(500, 500, 5, near);
    expect(near).toEqual([]);
  });
});

describe('PropManager visibility', () => {
  it('keeps the batch bounds around the props it shows', () => {
    const m = manager([tree(0, 0, 0), tree(1, 1500, 0)]);
    m.updateVisibility(0, 0, 200);
    expect(m.mesh.instanceCount).toBe(1);
    const sphere = m.mesh.boundingSphere as THREE.Sphere;
    expect(sphere.center.x).toBeCloseTo(0, 0);
    // Far across the city: the bounds follow (stale bounds culled every prop out of view).
    m.updateVisibility(1500, 0, 200);
    expect(m.mesh.instanceCount).toBe(1);
    expect((m.mesh.boundingSphere as THREE.Sphere).center.x).toBeGreaterThan(1400);
    expect(m.mesh.boundingSphere?.containsPoint(new THREE.Vector3(1500, 4, 0))).toBe(true);
  });

  it('draws trees in detail near the camera and their cheap version farther out', () => {
    const m = manager([tree(0, 0, 0)]);
    m.updateVisibility(0, 0, 200);
    const near = m.mesh.getGeometryIdAt(0);
    m.updateVisibility(150, 0, 200);
    const far = m.mesh.getGeometryIdAt(0);
    expect(far).not.toBe(near);
    m.updateVisibility(10, 0, 200);
    expect(m.mesh.getGeometryIdAt(0)).toBe(near);
  });
});
