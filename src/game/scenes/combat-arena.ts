import * as THREE from 'three';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';
import {
  buildArenaPhysics,
  type ArenaBlockKind,
  type ArenaLayout,
  type ArenaPhysics,
} from '../../ai/combat/arena';
import type { PhysicsWorld } from '../../physics/physics-world';

const COLOURS: Record<ArenaBlockKind | 'deck' | 'stripe', number> = {
  deck: 0x8d8f8a,
  stripe: 0xc9a227,
  crate: 0x9a6b3c,
  wall: 0xb9b2a4,
  container: 0x2f6f8f,
  barrier: 0xd0cfc8,
};

function box(
  w: number,
  h: number,
  d: number,
  x: number,
  y: number,
  z: number,
  hex: number,
): THREE.BufferGeometry {
  const g = new THREE.BoxGeometry(w, h, d).translate(x, y, z);
  g.deleteAttribute('uv');
  const colour = new THREE.Color().setHex(hex, THREE.SRGBColorSpace);
  const n = g.getAttribute('position').count;
  const c = new Float32Array(n * 3);
  for (let i = 0; i < n; i++) c.set([colour.r, colour.g, colour.b], i * 3);
  g.setAttribute('color', new THREE.BufferAttribute(c, 3));
  return g;
}

/**
 * The combat test arena as a scene fixture: a deck in open water with crates, walls and
 * containers (one merged mesh), their colliders, and the cover points around them.
 */
export class CombatArena {
  readonly mesh: THREE.Mesh;
  readonly physics: ArenaPhysics;

  constructor(
    world: PhysicsWorld,
    scene: THREE.Scene,
    readonly layout: ArenaLayout,
    originX: number,
    originZ: number,
    waterLevel: number,
  ) {
    const deckY = waterLevel + layout.deckHeight;
    this.physics = buildArenaPhysics(world, layout, originX, originZ, deckY);
    const parts: THREE.BufferGeometry[] = [
      box(
        layout.width,
        4,
        layout.depth,
        originX + layout.width / 2,
        deckY - 2,
        originZ + layout.depth / 2,
        COLOURS.deck,
      ),
      // Start line in front of the player.
      box(
        10,
        0.02,
        0.3,
        originX + layout.playerStart.x,
        deckY + 0.01,
        originZ + layout.playerStart.z + 1.5,
        COLOURS.stripe,
      ),
    ];
    for (const b of layout.blocks) {
      parts.push(box(b.w, b.h, b.d, originX + b.x, deckY + b.h / 2, originZ + b.z, COLOURS[b.kind]));
      if (b.kind === 'container')
        parts.push(
          box(b.w + 0.04, 0.12, b.d + 0.04, originX + b.x, deckY + b.h - 0.06, originZ + b.z, 0x1d4a60),
        );
    }
    const merged = mergeGeometries(parts, false);
    for (const p of parts) p.dispose();
    if (!merged) throw new Error('CombatArena: merge failed');
    this.mesh = new THREE.Mesh(
      merged,
      new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.85 }),
    );
    this.mesh.name = 'combatArena';
    this.mesh.castShadow = true;
    this.mesh.receiveShadow = true;
    scene.add(this.mesh);
  }

  /** World position of a local arena point (on the deck). */
  world(x: number, z: number): { x: number; y: number; z: number } {
    return { x: this.physics.originX + x, y: this.physics.deckY, z: this.physics.originZ + z };
  }
}
