import type { ArenaLayout } from '../ai/combat/arena';

/**
 * The combat test arena: a 64 × 56 m deck in open water. The player starts at the south end behind
 * a wall; the squad guards the north end. Low crates fill the middle, containers and walls line
 * both sides (flanking lanes), and the north end has its own walls. Local metres: x across, z from
 * the player (south) to the squad (north); yaw 0 faces +z.
 */
export const COMBAT_ARENA: ArenaLayout = {
  width: 64,
  depth: 56,
  deckHeight: 1.2,
  playerStart: { x: 32, z: 4, yaw: 0 },
  /** Behind the wall in front of the player start. */
  playerCover: { x: 32, z: 9.4 },
  enemySpawns: [
    { x: 24, z: 47, yaw: Math.PI },
    { x: 32, z: 50, yaw: Math.PI },
    { x: 40, z: 47, yaw: Math.PI },
    { x: 28, z: 53, yaw: Math.PI },
    { x: 36, z: 53, yaw: Math.PI },
  ],
  blocks: [
    // Player side.
    { x: 32, z: 11, w: 6, d: 0.5, h: 2.4, kind: 'wall' },
    { x: 21, z: 9, w: 3, d: 0.8, h: 1.1, kind: 'barrier' },
    { x: 43, z: 9, w: 3, d: 0.8, h: 1.1, kind: 'barrier' },
    // Middle: low crates.
    { x: 17, z: 21, w: 2.2, d: 1.2, h: 1.05, kind: 'crate' },
    { x: 32, z: 23, w: 3, d: 1.2, h: 1.05, kind: 'crate' },
    { x: 47, z: 21, w: 2.2, d: 1.2, h: 1.05, kind: 'crate' },
    { x: 24, z: 31, w: 2.2, d: 1.2, h: 1.05, kind: 'crate' },
    { x: 40, z: 31, w: 2.2, d: 1.2, h: 1.05, kind: 'crate' },
    // Flanking lanes: containers and walls on both sides.
    { x: 7, z: 19, w: 2.4, d: 6, h: 2.6, kind: 'container' },
    { x: 57, z: 19, w: 2.4, d: 6, h: 2.6, kind: 'container' },
    { x: 9, z: 30, w: 3, d: 1.2, h: 1.05, kind: 'crate' },
    { x: 55, z: 30, w: 3, d: 1.2, h: 1.05, kind: 'crate' },
    { x: 12, z: 11, w: 2.2, d: 1.2, h: 1.05, kind: 'crate' },
    { x: 52, z: 11, w: 2.2, d: 1.2, h: 1.05, kind: 'crate' },
    // North end.
    { x: 24, z: 41, w: 4, d: 0.5, h: 2.4, kind: 'wall' },
    { x: 40, z: 41, w: 4, d: 0.5, h: 2.4, kind: 'wall' },
    { x: 32, z: 39, w: 2.4, d: 1.2, h: 1.05, kind: 'crate' },
    { x: 14, z: 43, w: 2.2, d: 1.2, h: 1.05, kind: 'crate' },
    { x: 50, z: 43, w: 2.2, d: 1.2, h: 1.05, kind: 'crate' },
  ],
};
