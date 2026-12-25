import * as THREE from 'three';
import { beforeAll, describe, expect, it } from 'vitest';
import { Group, interactionGroups } from '../physics/collision-groups';
import { PhysicsWorld } from '../physics/physics-world';
import { loadRapier, type Rapier } from '../physics/rapier';
import { Onlooker } from './onlooker';

let rapier: Rapier;
beforeAll(async () => {
  rapier = await loadRapier();
});

/** Somebody at eye height who looks north, with a house 8 m wide 20 m in front of them. */
function lookNorth(): { camera: THREE.PerspectiveCamera; sees: (x: number, z: number) => boolean } {
  const physics = new PhysicsWorld(rapier);
  physics.world.createCollider(
    rapier.ColliderDesc.cuboid(4, 10, 2)
      .setTranslation(0, 10, -20)
      .setCollisionGroups(interactionGroups(Group.WORLD, 0xffff)),
  );
  physics.step();
  const camera = new THREE.PerspectiveCamera(60, 16 / 9, 0.1, 800);
  camera.position.set(0, 1.7, 0);
  camera.lookAt(0, 1.7, -10);
  camera.updateMatrixWorld();
  const onlooker = new Onlooker(camera, physics);
  return { camera, sees: (x, z) => onlooker.sees(x, 0, z, 1.8, 0.3) };
}

describe('Onlooker: what the player sees', () => {
  it('sees who stands in the open, near or far', () => {
    const { sees } = lookNorth();
    expect(sees(0, -10)).toBe(true);
    expect(sees(30, -60)).toBe(true);
  });

  it('does not see who is behind them or beside the picture', () => {
    const { sees } = lookNorth();
    expect(sees(0, 10)).toBe(false);
    expect(sees(30, -5)).toBe(false);
  });

  it('does not see who is behind a house, but does as soon as a shoulder shows', () => {
    const { sees } = lookNorth();
    expect(sees(0, -40)).toBe(false);
    // The corner of the front hides everything up to 8.89 m to the side at this distance.
    expect(sees(8.4, -40)).toBe(false);
    expect(sees(9.0, -40)).toBe(true);
  });

  it('does not see a speck far away, unless through a scope', () => {
    const { camera, sees } = lookNorth();
    expect(sees(90, -170)).toBe(true);
    expect(sees(100, -240)).toBe(false);
    camera.fov = 15;
    camera.lookAt(100, 1.7, -240);
    camera.updateMatrixWorld();
    expect(sees(100, -240)).toBe(true);
  });
});
