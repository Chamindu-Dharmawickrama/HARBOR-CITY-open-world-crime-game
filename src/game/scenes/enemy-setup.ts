import { CoverIndex, coverFromBox, coverFromFootprint, type CoverPoint } from '../../ai/combat/cover-points';
import { EnemyManager } from '../../ai/combat/enemy-manager';
import { randomAppearance } from '../../characters/rig/appearance';
import { isBehind } from '../../combat/melee';
import { emptyHit, type HitOutcome } from '../../combat/targets';
import { COMBAT_ARENA } from '../../content/combat-arena';
import { ARENA_SQUAD, ENEMIES, enemyById, FIGHT_BACK, SCRAPPER } from '../../content/enemies';
import type { Crowd } from '../../ai/pedestrians/crowd';
import type { NpcTarget } from '../../combat/target-adapters';
import { weaponById } from '../../content/weapons';
import { smoothstep } from '../../core/math';
import { CommandError, numberArg, toggleArg } from '../../debug/command-registry';
import type { TerrainModel } from '../../world/gen/islands';
import type { CityLayout } from '../../world/gen/types';
import type { Engine } from '../engine';
import { CombatArena } from './combat-arena';
import type { CombatHandle } from './combat-setup';
import type { PlayerHandle } from './player-setup';
import { findOpenWater } from './test-course';
import type { VehicleWorld } from './vehicle-setup';

export interface EnemySceneContext {
  terrain: TerrainModel;
  layout: CityLayout;
  waterLevel: number;
  /** The arena is searched for in open water near this point, away from the obstacle course. */
  arenaNear: { x: number; z: number };
  courseNear: { x: number; z: number };
}

export interface EnemyHandle {
  readonly manager: EnemyManager;
  /** Cover points (buildings, arena, stopped vehicles) within a radius. */
  readonly coverNear: (x: number, z: number, radius: number, out: CoverPoint[]) => void;
  /** Daylight 0..1 (sight ranges). */
  readonly light: () => number;
}

/** Hostile fighters: cover from buildings and vehicles, the test arena, spawn commands, probes. */
export function setupEnemies(
  engine: Engine,
  ctx: EnemySceneContext,
  vw: VehicleWorld,
  handle: PlayerHandle,
  combat: CombatHandle,
  crowd: Crowd | null,
): EnemyHandle {
  const { gfx, physics, scheduler, commands, probes, bus, params, timeOfDay } = engine;
  // ---- cover: building corners (static) + parked or stopped vehicles (rebuilt per query) ---------
  const cover = new CoverIndex(16);
  const corners: CoverPoint[] = [];
  for (const b of ctx.layout.buildings) {
    const footprint = b.tiers[0]?.footprint;
    if (footprint && b.height >= 2.2) coverFromFootprint(footprint, b.baseY, corners);
  }
  cover.add(corners);
  const coverNear = (x: number, z: number, radius: number, out: CoverPoint[]): void => {
    cover.near(x, z, radius, out);
    for (const v of vw.manager.vehicles) {
      if (v.sim.speed > 0.8 || v.def.kind === 'boat' || v.wrecked) continue;
      const t = v.sim.body.translation();
      if ((t.x - x) ** 2 + (t.z - z) ** 2 > (radius + 4) ** 2) continue;
      const q = v.sim.body.rotation();
      const fx = 2 * (q.x * q.z + q.w * q.y);
      const fz = 1 - 2 * (q.x * q.x + q.y * q.y);
      const yaw = Math.atan2(fx, fz);
      const centre = v.def.length / 2 - v.def.rearOverhang - v.def.wheelbase / 2;
      coverFromBox(
        t.x + fx * centre,
        t.z + fz * centre,
        t.y,
        v.def.width / 2,
        v.def.length / 2,
        yaw,
        v.def.height,
        out,
        true,
      );
    }
  };
  // Daylight for sight range and time to notice.
  const light = (): number => {
    const h = timeOfDay.hours;
    return 0.15 + 0.85 * smoothstep(5.5, 7.5, h) * (1 - smoothstep(18.5, 20.5, h));
  };

  const manager = new EnemyManager({
    npcs: vw.npcs,
    combat: combat.world,
    physics,
    bus,
    scene: gfx.scene,
    seed: params.seed,
    coverNear,
    light,
    foe: () => (handle.player.alive ? combat.playerTarget : null),
    targetOf: (npc) => combat.targetOf(npc),
    weapon: (id) => weaponById(id),
    appearance: (def, rng) => ({
      ...randomAppearance(rng),
      top: def.top,
      bottom: def.bottom,
      topStyle: def.armor > 0 ? 'jacket' : 'longsleeve',
      hairStyle: rng.chance(0.4) ? 'cap' : 'short',
    }),
  });
  scheduler.addFixed(manager.createFixedSystem());
  scheduler.addRender(manager.createRenderSystem());

  // Sneak takedowns: a fighter who has not noticed the player, struck from behind.
  combat.world.melee.sneak = (target, swing) => {
    const list = manager.enemies;
    for (let i = 0; i < list.length; i++) {
      const e = list[i];
      if (e.npc.entity !== target.id) continue;
      if (!e.alive || (e.state !== 'idle' && e.state !== 'investigate')) return false;
      const p = e.npc.motor.position;
      return isBehind(p.x, p.z, e.npc.motor.yaw, swing.x, swing.z);
    }
    return false;
  };
  let cleanupTimer = 0;
  scheduler.addFixed({
    name: 'enemyCleanup',
    phase: 'late',
    fixedUpdate: (c) => {
      cleanupTimer -= c.dt;
      if (cleanupTimer > 0) return;
      cleanupTimer = 3;
      const p = handle.player.motor.position;
      manager.cleanup(p.x, p.z, 140);
    },
  });

  // ---- people fight back --------------------------------------------------------------------------
  // Punched pedestrians of some kinds turn on the player with their fists (and calm down later).
  const fightRng = engine.rngs.get('fightBack');
  bus.on('combat:hit', ({ target, byPlayer, weapon, killed }) => {
    if (!byPlayer || killed || !crowd || (weapon !== 'fists' && weapon !== 'bat')) return;
    const t = combat.world.targets.get(target) as NpcTarget | undefined;
    const npc = t?.npc;
    if (!npc || !npc.alive || manager.enemies.some((e) => e.npc === npc)) return;
    const ped = crowd.pedestrianOf(npc);
    if (!ped || !fightRng.chance(FIGHT_BACK[ped.archetype.id] ?? 0)) return;
    crowd.release(npc);
    const enemy = manager.adopt(SCRAPPER, npc, manager.newSquad());
    const p = handle.player.motor.position;
    enemy.told(p.x, p.y, p.z);
  });

  // ---- the test arena ----------------------------------------------------------------------------
  let arena: CombatArena | null = null;
  const ensureArena = (): CombatArena => {
    if (arena) return arena;
    const keepOut = ctx.layout.edges
      .filter((e) => e.cls === 'bridge' || e.cls === 'tunnel')
      .flatMap((e) => [ctx.layout.nodes[e.a], ctx.layout.nodes[e.b]])
      .filter((n): n is NonNullable<typeof n> => n !== undefined)
      .map((n) => ({ x: n.x, z: n.z, radius: 70 }));
    // Keep clear of the obstacle course (built on demand around its own search point).
    keepOut.push({ x: ctx.courseNear.x, z: ctx.courseNear.z, radius: 230 });
    const at = findOpenWater(ctx.terrain, ctx.arenaNear.x, ctx.arenaNear.z, keepOut, {
      x0: 0,
      x1: COMBAT_ARENA.width,
      z0: 0,
      z1: COMBAT_ARENA.depth,
    });
    arena = new CombatArena(physics, gfx.scene, COMBAT_ARENA, at.x, at.z, ctx.waterLevel);
    cover.add(arena.physics.cover);
    return arena;
  };
  const spawnSquad = (
    ids: readonly string[],
    spot: (i: number) => { x: number; y: number; z: number; yaw: number },
  ): number => {
    const squad = manager.newSquad();
    ids.forEach((id, i) => {
      const def = enemyById(id);
      if (!def)
        throw new CommandError(`Unknown enemy "${id}". Options: ${ENEMIES.map((e) => e.id).join(', ')}`);
      const s = spot(i);
      manager.spawn(def, s.x, s.y + 0.05, s.z, s.yaw, squad);
    });
    return squad.id;
  };

  commands.register({
    name: 'arena',
    usage: `arena [${ENEMIES.map((e) => e.id).join('|')} …]`,
    help: 'Build the combat test arena, go there and face a squad (default: a mixed squad of four)',
    run: (args) => {
      const a = ensureArena();
      manager.clear();
      const start = a.world(COMBAT_ARENA.playerStart.x, COMBAT_ARENA.playerStart.z);
      handle.placePlayer({ ...start, yaw: COMBAT_ARENA.playerStart.yaw });
      const ids = args.length > 0 ? args : ARENA_SQUAD;
      const id = spawnSquad(ids, (i) => {
        const s = COMBAT_ARENA.enemySpawns[i % COMBAT_ARENA.enemySpawns.length];
        const w = a.world(s.x + Math.floor(i / COMBAT_ARENA.enemySpawns.length) * 1.5, s.z);
        return { ...w, yaw: s.yaw };
      });
      return `Arena at (${a.physics.originX.toFixed(0)}, ${a.physics.originZ.toFixed(0)}): squad ${id} of ${ids.length}.`;
    },
  });
  commands.register({
    name: 'enemies',
    usage: `enemies <${ENEMIES.map((e) => e.id).join('|')} …> | enemies clear`,
    help: 'Spawn a squad 25 m in front of the player (or remove every fighter)',
    run: (args) => {
      if (args[0] === 'clear') {
        manager.clear();
        return 'Enemies cleared.';
      }
      if (args.length === 0) throw new CommandError('Name at least one fighter type.');
      const m = handle.player.motor;
      const p = m.position;
      const yaw = m.yaw;
      const id = spawnSquad(args, (i) => {
        const side = (i - (args.length - 1) / 2) * 2.5;
        return {
          x: p.x + Math.sin(yaw) * 25 + Math.cos(yaw) * side,
          y: p.y + 1,
          z: p.z + Math.cos(yaw) * 25 - Math.sin(yaw) * side,
          yaw: yaw + Math.PI,
        };
      });
      return `Squad ${id}: ${args.join(', ')}.`;
    },
  });
  commands.register({
    name: 'enemyai',
    usage: 'enemyai [on|off]',
    help: 'Pause or resume the combat AI',
    run: (args) => {
      manager.enabled = toggleArg(args, 0, manager.enabled);
      return `Enemy AI ${manager.enabled ? 'on' : 'off'}.`;
    },
  });
  const hit = emptyHit();
  const outcome: HitOutcome = { dealt: 0, killed: false, knockedDown: false };
  commands.register({
    name: 'hurtenemies',
    usage: 'hurtenemies <amount> [count]',
    help: 'Damage fighters through the combat pipeline (test fixture: `count` of them, nearest first)',
    run: (args) => {
      const amount = numberArg(args, 0, 'amount');
      const count = numberArg(args, 1, 'count', 99);
      const p = handle.player.motor.position;
      const list = manager.enemies
        .filter((e) => e.fighting)
        .sort((a, b) => {
          const pa = a.npc.motor.position;
          const pb = b.npc.motor.position;
          return (pa.x - p.x) ** 2 + (pa.z - p.z) ** 2 - ((pb.x - p.x) ** 2 + (pb.z - p.z) ** 2);
        })
        .slice(0, count);
      let killed = 0;
      for (const e of list) {
        const q = e.npc.motor.position;
        const len = Math.hypot(q.x - p.x, q.z - p.z) || 1;
        hit.kind = 'bullet';
        hit.weapon = 'debug';
        hit.damage = amount;
        hit.zone = 'torso';
        hit.hitbox = 1;
        hit.attacker = combat.playerTarget.id;
        hit.attackerFaction = 'player';
        hit.x = q.x;
        hit.y = q.y + 1.2;
        hit.z = q.z;
        hit.dx = (q.x - p.x) / len;
        hit.dy = 0;
        hit.dz = (q.z - p.z) / len;
        hit.push = 1.5;
        hit.knockdown = false;
        const was = e.target.alive;
        e.target.applyHit(hit, outcome);
        combat.world.gunfire.report(e.target, was, hit, outcome, true);
        if (outcome.killed) killed++;
      }
      return `Hurt ${list.length}, killed ${killed}.`;
    },
  });

  probes.register('enemies', () => {
    const p = handle.player.motor.position;
    return {
      count: manager.enemies.length,
      fighting: manager.enemies.filter((e) => e.fighting).length,
      totals: { ...manager.totals },
      counters: manager.counters(),
      arena: arena
        ? { x: arena.physics.originX, z: arena.physics.originZ, deckY: arena.physics.deckY }
        : null,
      coverPoints: cover.points.length,
      scrappers: manager.enemies.filter((e) => e.def.id === SCRAPPER.id).length,
      plannerProbes: manager.planner.probes,
      list: manager.enemies.map((e) => {
        const q = e.npc.motor.position;
        return {
          id: e.npc.entity,
          type: e.def.id,
          state: e.state,
          tactic: e.tactic,
          health: e.npc.health,
          morale: e.morale.value,
          inCover: e.inCover,
          exposed: e.exposed,
          spotted: e.awareness.spotted,
          visible: e.awareness.visible,
          awareness: e.awareness.level,
          suppression: e.suppression,
          x: q.x,
          y: q.y,
          z: q.z,
          d: Math.hypot(q.x - p.x, q.z - p.z),
          counters: { ...e.counters },
          finite: Number.isFinite(q.x + q.y + q.z),
        };
      }),
    };
  });
  engine.overlayLines.push(() => {
    if (manager.enemies.length === 0) return '';
    const c = manager.counters();
    return `enemies ${c.fighting}/${manager.enemies.length}  cover ${c.inCover}  flanks ${c.flanksCompleted}/${c.flanksStarted}  retreats ${c.retreats}  grenades ${c.grenades}  surrendered ${manager.totals.surrendered}`;
  });
  return { manager, coverNear, light };
}
