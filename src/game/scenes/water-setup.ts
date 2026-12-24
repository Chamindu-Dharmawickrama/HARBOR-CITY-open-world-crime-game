import { GROUPS_SEABED } from '../../physics/collision-groups';
import { Thing } from '../../physics/contacts';
import type * as THREE from 'three';
import { UnderwaterMotes } from '../../rendering/environment/underwater-motes';
import type { SharedMaterialUniforms } from '../../rendering/materials/glsl';
import {
  createSeabedMaterial,
  createSeabedMesh,
  type SeabedLook,
} from '../../rendering/materials/seabed-material';
import {
  createWaterMaterial,
  createWaterMesh,
  createWaterUnderside,
  type WaterHole,
  type WaterUnderside,
} from '../../rendering/materials/water-material';
import { SEA_FLOOR } from '../../world/gen/islands';
import type { Engine } from '../engine';

/** Where open water is (not the islands, not the tunnel corridor). */
export interface OpenWater {
  readonly waterLevel: number;
  readonly isWater: (x: number, z: number) => boolean;
}

/** The harbour: its surface (both sides), the bed under it (collider and mesh) and what floats in it. */
export interface WaterScene {
  readonly query: OpenWater;
  readonly surface: THREE.Mesh;
  readonly underside: WaterUnderside;
  readonly seabed: THREE.Mesh;
  readonly seabedLook: SeabedLook;
  readonly motes: UnderwaterMotes;
}

export const WATER_SCENE = {
  /** The surface reaches this far past the city bounds (m), the bed this far. */
  surfaceMargin: 3000,
  bedMargin: 700,
  bedFriction: 0.9,
} as const;

/**
 * Builds the harbour: the two-sided surface (with the tunnel trench holes), a flat bed at
 * `SEA_FLOOR` that sunk vehicles and bodies come to rest on (one static box, its top at the bed),
 * the bed's mesh (drawn only from under the water) and the motes hanging in the water.
 */
export function setupWater(
  engine: Engine,
  shared: SharedMaterialUniforms,
  bounds: { minX: number; minZ: number; maxX: number; maxZ: number },
  holes: readonly WaterHole[],
  query: OpenWater,
): WaterScene {
  const { gfx, physics, rngs } = engine;
  const { minX, minZ, maxX, maxZ } = bounds;
  const underside = createWaterUnderside();
  const s = WATER_SCENE.surfaceMargin;
  const surface = createWaterMesh(
    createWaterMaterial(shared, holes, underside),
    minX - s,
    minZ - s,
    maxX + s,
    maxZ + s,
    query.waterLevel,
  );
  gfx.scene.add(surface);

  const m = WATER_SCENE.bedMargin;
  // Its own collision group: ground rays waiting for streamed chunks must not take it for land.
  const bed = physics.createFixedBox({
    halfExtents: [(maxX - minX) / 2 + m, 1, (maxZ - minZ) / 2 + m],
    position: [(minX + maxX) / 2, SEA_FLOOR - 1, (minZ + maxZ) / 2],
    friction: WATER_SCENE.bedFriction,
    groups: GROUPS_SEABED,
  });
  physics.contacts.register(new Thing('ground', -1, 'earth', Infinity), bed);
  const { material, look: seabedLook } = createSeabedMaterial(shared);
  const seabed = createSeabedMesh(material, minX - m, minZ - m, maxX + m, maxZ + m, SEA_FLOOR);
  seabed.visible = false;
  gfx.scene.add(seabed);

  const motes = new UnderwaterMotes(rngs.get('motes'));
  gfx.scene.add(motes.points);
  // Both show only under water: compile them with everything else at load.
  gfx.addWarmUp(() => {
    seabed.visible = true;
    motes.points.visible = true;
    return () => {
      seabed.visible = false;
      motes.points.visible = false;
    };
  });
  return { query, surface, underside, seabed, seabedLook, motes };
}
