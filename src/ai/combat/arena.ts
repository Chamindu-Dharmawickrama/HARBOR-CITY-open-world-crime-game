import type { Collider } from '@dimforge/rapier3d-compat';
import { GROUPS_STATIC_WORLD } from '../../physics/collision-groups';
import type { PhysicsWorld } from '../../physics/physics-world';
import { coverFromBox, type CoverPoint } from './cover-points';

export type ArenaBlockKind = 'crate' | 'wall' | 'container' | 'barrier';

/** An axis-aligned obstacle on the deck (centre, size, height). */
export interface ArenaBlock {
  x: number;
  z: number;
  w: number;
  d: number;
  h: number;
  kind: ArenaBlockKind;
}

export interface ArenaSpot {
  x: number;
  z: number;
  yaw: number;
}

/** A combat test arena: a deck with obstacles (content data). */
export interface ArenaLayout {
  width: number;
  depth: number;
  /** Deck top above the water level. */
  deckHeight: number;
  playerStart: ArenaSpot;
  playerCover: { x: number; z: number };
  enemySpawns: readonly ArenaSpot[];
  blocks: readonly ArenaBlock[];
}

/** Built arena: world-space origin (deck corner, deck top) and its cover points. */
export interface ArenaPhysics {
  readonly originX: number;
  readonly originZ: number;
  readonly deckY: number;
  readonly colliders: Collider[];
  readonly cover: CoverPoint[];
}

/** Deck and obstacle colliders, and the cover points around the obstacles. */
export function buildArenaPhysics(
  physics: PhysicsWorld,
  layout: ArenaLayout,
  originX: number,
  originZ: number,
  deckY: number,
): ArenaPhysics {
  const colliders: Collider[] = [];
  const deckThickness = 4;
  colliders.push(
    physics.createFixedBox({
      halfExtents: [layout.width / 2, deckThickness / 2, layout.depth / 2],
      position: [originX + layout.width / 2, deckY - deckThickness / 2, originZ + layout.depth / 2],
      groups: GROUPS_STATIC_WORLD,
    }),
  );
  const cover: CoverPoint[] = [];
  for (const b of layout.blocks) {
    const cx = originX + b.x;
    const cz = originZ + b.z;
    colliders.push(
      physics.createFixedBox({
        halfExtents: [b.w / 2, b.h / 2, b.d / 2],
        position: [cx, deckY + b.h / 2, cz],
        groups: GROUPS_STATIC_WORLD,
      }),
    );
    coverFromBox(cx, cz, deckY, b.w / 2, b.d / 2, 0, b.h, cover);
  }
  // Spots must lie on the deck.
  const kept = cover.filter(
    (p) =>
      p.x > originX + 0.5 &&
      p.x < originX + layout.width - 0.5 &&
      p.z > originZ + 0.5 &&
      p.z < originZ + layout.depth - 0.5,
  );
  return { originX, originZ, deckY, colliders, cover: kept };
}

/** World position of a local arena spot. */
export function arenaWorld(a: ArenaPhysics, x: number, z: number): { x: number; y: number; z: number } {
  return { x: a.originX + x, y: a.deckY, z: a.originZ + z };
}
