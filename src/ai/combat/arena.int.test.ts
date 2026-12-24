import * as THREE from 'three';
import { beforeAll, describe, expect, it } from 'vitest';
import { buildClipLibrary } from '../../characters/anim/clip-library';
import type { NpcCharacter } from '../../characters/npc/npc-character';
import { NpcManager } from '../../characters/npc/npc-manager';
import { randomAppearance } from '../../characters/rig/appearance';
import { createCharacterMaterial } from '../../characters/rig/character-mesh';
import { CombatWorld } from '../../combat/combat-world';
import { emptyShotRequest } from '../../combat/gunfire';
import { NpcTarget } from '../../combat/target-adapters';
import { emptyHit } from '../../combat/targets';
import { ANIMATION_CLIPS, PROCEDURAL_MOTION } from '../../content/animations';
import { COMBAT_ARENA } from '../../content/combat-arena';
import { ARENA_SQUAD, enemyById } from '../../content/enemies';
import { weaponById } from '../../content/weapons';
import { EventBus, type GameEvents } from '../../core/events';
import { Rng } from '../../core/rng';
import { World } from '../../ecs/world';
import { PhysicsWorld } from '../../physics/physics-world';
import { loadRapier, type Rapier } from '../../physics/rapier';
import { arenaWorld, buildArenaPhysics } from './arena';
import { CoverIndex } from './cover-points';
import type { Enemy } from './enemy';
import { EnemyManager } from './enemy-manager';

let rapier: Rapier;
beforeAll(async () => {
  rapier = await loadRapier();
});

const DT = 1 / 60;

function setup(fighters: readonly string[] = ARENA_SQUAD) {
  const physics = new PhysicsWorld(rapier);
  const arena = buildArenaPhysics(physics, COMBAT_ARENA, 0, 0, 1.2);
  const cover = new CoverIndex();
  cover.add(arena.cover);
  const world = new World(1 << 12);
  const scene = new THREE.Scene();
  const bus = new EventBus<GameEvents>();
  const npcs = new NpcManager(
    physics,
    { waterLevel: -10, isWater: () => false },
    world,
    scene,
    buildClipLibrary(ANIMATION_CLIPS, PROCEDURAL_MOTION),
    createCharacterMaterial(),
  );
  const combat = new CombatWorld({
    physics,
    scene,
    bus,
    rng: new Rng(11),
    vehicles: null,
    vehicleDamage: null,
    water: null,
    smoke: null,
    glow: null,
    decals: 8,
    casings: 8,
    tracers: 8,
  });
  const targets = new Map<NpcCharacter, NpcTarget>();
  npcs.listeners.spawned.push((npc) => {
    const t = new NpcTarget(npc, npcs, 'civilian');
    targets.set(npc, t);
    combat.targets.add(t);
  });
  npcs.listeners.removed.push((npc) => {
    const t = targets.get(npc);
    if (t) combat.targets.remove(t);
  });
  // The "player": a stand-in that cannot die, shooting back while exposed.
  const start = arenaWorld(arena, COMBAT_ARENA.playerStart.x, COMBAT_ARENA.playerStart.z);
  const dummyNpc = npcs.spawn(randomAppearance(new Rng(1)), start.x, start.y, start.z);
  dummyNpc.pinned = true;
  dummyNpc.maxHealth = 1e9;
  dummyNpc.health = 1e9;
  const dummy = targets.get(dummyNpc);
  if (!dummy) throw new Error('dummy target');
  dummy.faction = 'player';
  const manager = new EnemyManager({
    npcs,
    combat,
    physics,
    bus,
    scene,
    seed: 7,
    coverNear: (x, z, r, out) => cover.near(x, z, r, out),
    light: () => 1,
    foe: () => dummy,
    targetOf: (npc) => targets.get(npc),
    weapon: (id) => weaponById(id),
    appearance: (def, rng) => ({ ...randomAppearance(rng), top: def.top, bottom: def.bottom }),
  });
  const squad = manager.newSquad();
  const enemies: Enemy[] = fighters.map((id, i) => {
    const def = enemyById(id);
    const spot = COMBAT_ARENA.enemySpawns[i];
    if (!def || !spot) throw new Error(`enemy ${id}`);
    const p = arenaWorld(arena, spot.x, spot.z);
    return manager.spawn(def, p.x, p.y, p.z, spot.yaw, squad);
  });
  const enemySystem = manager.createFixedSystem();
  const npcSystem = npcs.createFixedSystem();
  const npcRender = npcs.createRenderSystem();
  const weaponsRender = manager.createRenderSystem();
  const combatSystem = combat.createFixedSystem();
  const pistol = weaponById('pistol');
  if (!pistol) throw new Error('pistol');
  const shot = emptyShotRequest(pistol);
  const rng = new Rng(3);
  let time = 0;
  let shootTimer = 0;
  let shooting = true;

  /** The stand-in fires at the nearest visible fighter now and then. */
  const dummyShoots = (): void => {
    const p = dummyNpc.motor.position;
    let best: Enemy | null = null;
    let bestD = Infinity;
    for (const e of enemies) {
      if (!e.fighting) continue;
      const q = e.npc.motor.position;
      const d = Math.hypot(q.x - p.x, q.z - p.z);
      if (d < bestD && combat.hitscan.clear(p.x, p.y + 1.5, p.z, q.x, q.y + 1.2, q.z, dummyNpc.motor.body)) {
        best = e;
        bestD = d;
      }
    }
    if (!best) return;
    const q = best.npc.motor.position;
    const dx = q.x - p.x;
    const dy = q.y + 1.2 - (p.y + 1.45);
    const dz = q.z - p.z;
    const len = Math.hypot(dx, dy, dz);
    shot.shooter = dummy;
    shot.faction = 'player';
    shot.ox = p.x;
    shot.oy = p.y + 1.45;
    shot.oz = p.z;
    shot.dx = dx / len;
    shot.dy = dy / len;
    shot.dz = dz / len;
    shot.spread = 0.05;
    shot.mx = p.x;
    shot.my = p.y + 1.45;
    shot.mz = p.z;
    shot.damageScale = 0.15;
    combat.gunfire.fire(shot);
  };

  const tick = (): void => {
    time += DT;
    if (shooting) {
      shootTimer -= DT;
      if (shootTimer <= 0) {
        shootTimer = 0.6 + rng.next() * 0.3;
        dummyShoots();
      }
    }
    enemySystem.fixedUpdate?.({ dt: DT, tick: 0, time });
    npcSystem.fixedUpdate?.({ dt: DT, tick: 0, time });
    physics.step();
    combatSystem.fixedUpdate?.({ dt: DT, tick: 0, time });
    bus.flush();
    npcRender.renderUpdate?.({ alpha: 1, frameSeconds: DT, time });
    weaponsRender.renderUpdate?.({ alpha: 1, frameSeconds: DT, time });
  };
  const run = (seconds: number, each?: () => void): void => {
    for (let t = 0; t < seconds; t += DT) {
      tick();
      each?.();
    }
  };
  const moveDummy = (x: number, z: number): void => {
    const p = arenaWorld(arena, x, z);
    dummyNpc.motor.teleport(p.x, p.y, p.z);
  };
  return {
    arena,
    combat,
    manager,
    enemies,
    dummy,
    dummyNpc,
    run,
    moveDummy,
    setShooting: (on: boolean) => (shooting = on),
  };
}

function describeSquad(enemies: readonly Enemy[]): string {
  return enemies
    .map((e) => {
      const p = e.npc.motor.position;
      return `${e.def.id}:${e.state}/${e.tactic ?? '-'} hp${e.npc.health.toFixed(0)} m${e.morale.value.toFixed(2)} cover${e.counters.coverTaken} flank${e.counters.flanksStarted}/${e.counters.flanksCompleted} @(${p.x.toFixed(1)},${p.z.toFixed(1)}) stuck${e.counters.stuck}`;
    })
    .join('\n');
}

describe('enemy AI in the test arena', () => {
  it('takes cover, flanks a hiding target, and retreats after heavy losses', () => {
    const s = setup();
    const { enemies, combat, dummyNpc } = s;

    // Phase 1 — the target stands in the open in front of its wall, shooting: everyone notices
    // and takes cover.
    s.moveDummy(32, 16);
    s.run(12);
    const p1 = describeSquad(enemies);
    for (const e of enemies) {
      expect(e.awareness.spotted, p1).toBe(true);
      expect(e.counters.coverTaken, p1).toBeGreaterThanOrEqual(1);
    }
    // Those holding cover right now are protected from the target (crouched chest hidden).
    const d = dummyNpc.motor.position;
    let protectedCount = 0;
    for (const e of enemies) {
      if (!e.inCover || !e.cover || e.exposed) continue;
      const c = e.cover;
      const blocked = !combat.hitscan.clear(d.x, d.y + 1.55, d.z, c.x, c.y + (c.low ? 0.8 : 1.3), c.z);
      if (blocked) protectedCount++;
    }
    expect(protectedCount, p1).toBeGreaterThanOrEqual(1);

    // Phase 2 — the target hides behind its wall and goes quiet: someone flanks round it.
    s.setShooting(false);
    s.moveDummy(COMBAT_ARENA.playerCover.x, COMBAT_ARENA.playerCover.z);
    let flankedBy: Enemy | null = null;
    s.run(30, () => {
      flankedBy ??= enemies.find((e) => e.counters.flanksCompleted > 0) ?? null;
    });
    const p2 = describeSquad(enemies);
    expect(
      enemies.reduce((n, e) => n + e.counters.flanksStarted, 0),
      p2,
    ).toBeGreaterThanOrEqual(1);
    expect(flankedBy, p2).not.toBeNull();

    // Phase 3 — heavy losses: two fall, the rest are wounded; the target shoots again.
    s.moveDummy(COMBAT_ARENA.playerStart.x, COMBAT_ARENA.playerStart.z);
    s.setShooting(true);
    const hit = emptyHit();
    const outcome = { dealt: 0, killed: false, knockedDown: false };
    const byHealth = [...enemies].filter((e) => e.alive);
    byHealth.forEach((e, i) => {
      hit.damage = i < 2 ? 1000 : e.npc.health * 0.6 + e.npc.armor;
      hit.attacker = s.dummy.id;
      hit.attackerFaction = 'player';
      hit.dx = 0;
      hit.dz = 1;
      hit.push = 1;
      const was = e.target.alive;
      e.target.applyHit(hit, outcome);
      combat.gunfire.report(e.target, was, hit, outcome, true);
    });
    const survivors = enemies.filter((e) => e.alive);
    expect(survivors.length).toBeGreaterThanOrEqual(1);
    const start = new Map(
      survivors.map((e) => [
        e,
        Math.hypot(
          e.npc.motor.position.x - dummyNpc.motor.position.x,
          e.npc.motor.position.z - dummyNpc.motor.position.z,
        ),
      ]),
    );
    const farthest = new Map(start);
    s.run(12, () => {
      for (const e of survivors) {
        const p = e.npc.motor.position;
        const dd = Math.hypot(p.x - dummyNpc.motor.position.x, p.z - dummyNpc.motor.position.z);
        farthest.set(e, Math.max(farthest.get(e) ?? 0, dd));
      }
    });
    const p3 = describeSquad(enemies);
    const gaveUp = survivors.filter((e) => e.counters.retreats > 0 || e.state === 'surrendered');
    expect(gaveUp.length, p3).toBeGreaterThanOrEqual(1);
    const fledFar = survivors.some(
      (e) => e.counters.retreats > 0 && (farthest.get(e) ?? 0) > (start.get(e) ?? 0) + 5,
    );
    const surrendered = survivors.some((e) => e.state === 'surrendered');
    expect(fledFar || surrendered, p3).toBe(true);
    // Nobody fell through the world or went NaN.
    for (const e of enemies) {
      const p = e.npc.motor.position;
      expect(Number.isFinite(p.x + p.y + p.z)).toBe(true);
      expect(p.y).toBeGreaterThan(0);
    }
  }, 60_000);
});

describe('fist fighters of the opening mission', () => {
  /** One of Brack's cousins, face to face with a stand-in that only takes the punches. */
  function brawl() {
    const s = setup(['cousin']);
    s.setShooting(false);
    const cousin = s.enemies[0];
    const p = cousin.npc.motor.position;
    s.dummyNpc.motor.teleport(
      p.x + Math.sin(cousin.npc.motor.yaw) * 2,
      p.y,
      p.z + Math.cos(cousin.npc.motor.yaw) * 2,
    );
    return { ...s, cousin };
  }

  it('land punches with a pause between them and never floor the player', () => {
    const { cousin, dummyNpc, run } = brawl();
    const hits: number[] = [];
    let last = dummyNpc.health;
    let t = 0;
    let floored = false;
    run(20, () => {
      t += DT;
      if (dummyNpc.health < last) hits.push(t);
      last = dummyNpc.health;
      floored ||= dummyNpc.knockedDown;
    });
    const gap = cousin.def.strikeGap?.[0] ?? 0;
    expect(gap).toBeGreaterThan(0);
    expect(hits.length).toBeGreaterThanOrEqual(3);
    for (let i = 1; i < hits.length; i++) expect(hits[i] - hits[i - 1]).toBeGreaterThan(gap * 0.95);
    expect(floored).toBe(false);
  }, 30_000);

  it('get up after a knock-down and fight on; at their limit they give up instead of dying', () => {
    const { cousin, dummy, run } = brawl();
    run(1.5);
    const hit = emptyHit();
    const outcome = { dealt: 0, killed: false, knockedDown: false };
    hit.attacker = dummy.id;
    hit.attackerFaction = 'player';
    hit.dz = 1;
    hit.push = 3;
    hit.damage = 10;
    hit.knockdown = true;
    cousin.target.applyHit(hit, outcome);
    run(0.2);
    expect(cousin.npc.knockedDown).toBe(true);
    // Before: they lay there for good, and the fight could not be finished.
    run(7);
    expect(cousin.npc.knockedDown).toBe(false);
    expect(cousin.state).toBe('combat');

    cousin.npc.healthFloor = cousin.npc.maxHealth * 0.35;
    hit.knockdown = false;
    hit.damage = 500;
    cousin.target.applyHit(hit, outcome);
    expect(outcome.killed).toBe(false);
    expect(cousin.npc.health).toBeCloseTo(cousin.npc.healthFloor);
    cousin.surrender();
    run(1);
    expect(cousin.state).toBe('surrendered');
    expect(cousin.fighting).toBe(false);
    expect(cousin.alive).toBe(true);
  }, 30_000);
});
