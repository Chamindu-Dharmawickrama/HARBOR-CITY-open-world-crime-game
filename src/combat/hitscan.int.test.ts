import * as THREE from 'three';
import { beforeAll, describe, expect, it } from 'vitest';
import { buildClipLibrary } from '../characters/anim/clip-library';
import { NpcManager } from '../characters/npc/npc-character';
import { randomAppearance } from '../characters/rig/appearance';
import { createCharacterMaterial } from '../characters/rig/character-mesh';
import { ANIMATION_CLIPS, PROCEDURAL_MOTION } from '../content/animations';
import { weaponById } from '../content/weapons';
import { Rng } from '../core/rng';
import { World } from '../ecs/world';
import { PhysicsWorld } from '../physics/physics-world';
import { loadRapier, type Rapier } from '../physics/rapier';
import { emptyShotHit, Hitscan } from './hitscan';
import { NpcTarget } from './target-adapters';
import { emptyHit, TargetRegistry } from './targets';
import { bulletDamage } from './weapons/damage';

let rapier: Rapier;
beforeAll(async () => {
  rapier = await loadRapier();
});

function setup(): {
  physics: PhysicsWorld;
  npcs: NpcManager;
  registry: TargetRegistry;
  hitscan: Hitscan;
  target: NpcTarget;
  render: () => void;
} {
  const physics = new PhysicsWorld(rapier);
  physics.createFixedBox({ halfExtents: [60, 1, 60], position: [0, -1, 0] });
  const world = new World(1 << 10);
  const scene = new THREE.Scene();
  const npcs = new NpcManager(
    physics,
    { waterLevel: -10, isWater: () => false },
    world,
    scene,
    buildClipLibrary(ANIMATION_CLIPS, PROCEDURAL_MOTION),
    createCharacterMaterial(),
  );
  const appearance = { ...randomAppearance(new Rng(5)), body: { height: 1.8, build: 1 } };
  const npc = npcs.spawn(appearance, 0, 0, 10);
  // Face the shooter at the origin (yaw π faces −Z).
  npc.motor.yaw = Math.PI;
  const transforms = npcs.transformStore;
  npc.moveTo(0, 0, 10, Math.PI, 0, 1 / 60, transforms);
  npc.moveTo(0, 0, 10, Math.PI, 0, 1 / 60, transforms);
  const registry = new TargetRegistry();
  const target = new NpcTarget(npc, npcs, 'civilian');
  registry.add(target);
  const renderSystem = npcs.createRenderSystem();
  const render = (): void => {
    renderSystem.renderUpdate?.({ alpha: 1, frameSeconds: 1 / 60, time: 0 });
    scene.updateMatrixWorld(true);
  };
  render();
  physics.step();
  return { physics, npcs, registry, hitscan: new Hitscan(physics, registry, null, null), target, render };
}

describe('hitscan', () => {
  it('finds the head, torso and legs of a standing character by height', () => {
    const { hitscan, target } = setup();
    const out = emptyShotHit();
    const shoot = (y: number, x = 0): string => {
      const dy = y - 1.6;
      const len = Math.hypot(x, dy, 10);
      hitscan.cast(0, 1.6, 0, x / len, dy / len, 10 / len, 100, null, out);
      return out.kind === 'character' ? out.zone : out.kind;
    };
    expect(shoot(1.68)).toBe('head');
    expect(shoot(1.3)).toBe('torso');
    expect(shoot(0.95)).toBe('pelvis');
    // Straight down the middle passes between the legs; one leg is off-centre.
    expect(shoot(0.45)).toBe('world');
    expect(shoot(0.45, 0.1)).toBe('leg');
    expect(shoot(2.15)).toBe('none');
    expect(out.target).toBeNull();
    // Distances are sensible (front of the body ≈ 9.8 m away).
    shoot(1.3);
    expect(out.target).toBe(target);
    expect(out.distance).toBeGreaterThan(9.6);
    expect(out.distance).toBeLessThan(10.05);
  });

  it('a wall in between stops the shot', () => {
    const { physics, hitscan } = setup();
    physics.createFixedBox({ halfExtents: [2, 2, 0.1], position: [0, 1, 5] });
    physics.step();
    const out = emptyShotHit();
    expect(hitscan.cast(0, 1.3, 0, 0, 0, 1, 100, null, out)).toBe('world');
    expect(out.distance).toBeCloseTo(4.9, 1);
  });

  it('beyond 100 m one capsule stands in for the hitboxes', () => {
    const { hitscan } = setup();
    const out = emptyShotHit();
    // Shooter far behind the origin.
    const oz = -120;
    const dz = 10 - oz;
    const toHead = { y: 1.7, len: Math.hypot(1.7 - 1.6, dz) };
    expect(hitscan.cast(0, 1.6, oz, 0, (toHead.y - 1.6) / toHead.len, dz / toHead.len, 300, null, out)).toBe(
      'character',
    );
    expect(out.zone).toBe('head');
    expect(out.hitbox).toBe(-1);
  });

  it('applies zone damage, then kills into a ragdoll pushed by the shot', () => {
    const { hitscan, target, npcs } = setup();
    const pistol = weaponById('pistol');
    if (!pistol) throw new Error('pistol');
    const out = emptyShotHit();
    hitscan.cast(0, 1.6, 0, 0, 0.0081, 0.99997, 100, null, out);
    expect(out.zone).toBe('head');
    const hit = emptyHit();
    hit.weapon = pistol.id;
    hit.zone = out.zone;
    hit.hitbox = out.hitbox;
    hit.damage = bulletDamage(pistol, out.distance, out.zone);
    hit.push = pistol.push;
    const outcome = { dealt: 0, killed: false, knockedDown: false };
    target.applyHit(hit, outcome);
    expect(outcome.dealt).toBeCloseTo(pistol.damage * pistol.headshot);
    expect(outcome.killed).toBe(false);
    expect(target.npc.health).toBeCloseTo(100 - 60);
    target.applyHit(hit, outcome);
    expect(outcome.killed).toBe(true);
    expect(target.npc.ragdoll).not.toBeNull();
    expect(npcs.activeRagdolls).toBe(1);
    // The head part moves away from the shooter.
    const head = target.npc.ragdoll?.bodies[2]?.linvel();
    expect(head?.z ?? 0).toBeGreaterThan(0.5);
  });

  it('armour soaks two thirds while it lasts', () => {
    const { target } = setup();
    target.npc.armor = 30;
    const hit = emptyHit();
    hit.damage = 30;
    const outcome = { dealt: 0, killed: false, knockedDown: false };
    target.applyHit(hit, outcome);
    expect(target.npc.armor).toBeCloseTo(10);
    expect(target.npc.health).toBeCloseTo(90);
  });
});
