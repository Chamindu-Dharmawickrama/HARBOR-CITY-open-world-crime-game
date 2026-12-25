import type * as THREE from 'three';
import type { NpcCharacter } from '../../characters/npc/npc-character';
import type { NpcManager } from '../../characters/npc/npc-manager';
import type { CharacterAppearance } from '../../characters/rig/appearance';
import type { CombatWorld } from '../../combat/combat-world';
import type { CombatTarget, Faction } from '../../combat/targets';
import type { NpcTarget } from '../../combat/target-adapters';
import type { WeaponDef } from '../../combat/weapons/weapon-def';
import { WeaponState } from '../../combat/weapons/weapon-state';
import { pointSegmentDistanceSq } from '../../combat/hitboxes/ray-shapes';
import type { EventBus, GameEvents } from '../../core/events';
import { Rng } from '../../core/rng';
import type { FixedSystem, RenderSystem } from '../../ecs/scheduler';
import { createRayHit, type PhysicsWorld } from '../../physics/physics-world';
import type { CoverPoint } from './cover-points';
import type { EnemyDef } from './enemy-def';
import { Enemy, type EnemyCounters, type EnemyWorld, type SquadLink } from './enemy';
import { LocalPlanner } from './local-planner';
import { PERCEPTION } from './perception';
import { Group, interactionGroups } from '../../physics/collision-groups';

const WALK_GROUPS = interactionGroups(0xffff, Group.WORLD | Group.PROP | Group.VEHICLE);
const GROUND_GROUPS = interactionGroups(0xffff, Group.WORLD | Group.PROP);

/** A group of fighters sharing what they know, a flanking budget and a grenade cooldown. */
export class Squad implements SquadLink {
  readonly members: Enemy[] = [];
  flankers = 0;
  grenadeCooldown = 0;
  private readonly pending: { enemy: Enemy; x: number; y: number; z: number; delay: number }[] = [];

  constructor(readonly id: number) {}

  alert(from: Enemy, x: number, y: number, z: number): void {
    const p = from.npc.motor.position;
    for (const m of this.members) {
      if (m === from || !m.fighting) continue;
      const q = m.npc.motor.position;
      if ((q.x - p.x) ** 2 + (q.z - p.z) ** 2 > 45 * 45) continue;
      if (m.awareness.spotted) m.awareness.remember(x, y, z, false);
      else if (!this.pending.some((a) => a.enemy === m)) this.pending.push({ enemy: m, x, y, z, delay: 0.5 });
    }
  }

  claimed(by: Enemy, x: number, z: number): boolean {
    for (const m of this.members) {
      if (m === by || !m.fighting || !m.cover) continue;
      if ((m.cover.x - x) ** 2 + (m.cover.z - z) ** 2 < 1.2 * 1.2) return true;
    }
    return false;
  }

  step(dt: number): void {
    this.grenadeCooldown = Math.max(0, this.grenadeCooldown - dt);
    for (let i = this.pending.length - 1; i >= 0; i--) {
      const a = this.pending[i];
      a.delay -= dt;
      if (a.delay > 0) continue;
      this.pending.splice(i, 1);
      a.enemy.told(a.x, a.y, a.z);
    }
  }

  get alive(): number {
    return this.members.filter((m) => m.alive).length;
  }
}

export interface EnemyManagerDeps {
  npcs: NpcManager;
  combat: CombatWorld;
  physics: PhysicsWorld;
  bus: EventBus<GameEvents>;
  scene: THREE.Scene;
  seed: number;
  /** Cover points within a radius (static + vehicles). */
  coverNear: (x: number, z: number, radius: number, out: CoverPoint[]) => void;
  /** 0 (night) .. 1 (day). */
  light: () => number;
  /** Who the fighters are after (the player). */
  foe: () => CombatTarget | null;
  /** Combat adapter of an NPC. */
  targetOf: (npc: NpcCharacter) => NpcTarget | undefined;
  weapon: (id: string) => WeaponDef | undefined;
  appearance: (def: EnemyDef, rng: Rng) => CharacterAppearance;
  /** Side the fighters are on (default 'enemy'; the police use their own manager). */
  faction?: Faction;
  /** System names in the profiler (default 'enemies' / 'enemyWeapons'). */
  name?: string;
}

/**
 * Hostile fighters: spawns squads, runs their brains each tick, lets them hear gunshots and
 * explosions, feels near misses (suppression), shares sightings within a squad, places their
 * weapons after animation, and clears the dead away once out of the fight.
 */
export class EnemyManager {
  readonly enemies: Enemy[] = [];
  readonly squads: Squad[] = [];
  readonly totals = { spawned: 0, killed: 0, surrendered: 0, calmed: 0 };
  /** Fighters that were bystanders (released when things calm down). */
  private readonly adopted = new Set<Enemy>();
  readonly planner: LocalPlanner;
  enabled = true;
  private nextSquad = 1;
  private readonly world: EnemyWorld;
  private readonly surrenderedSeen = new Set<Enemy>();

  constructor(private readonly deps: EnemyManagerDeps) {
    const physics = deps.physics;
    const ray = createRayHit();
    /** Ground to stand on near the walking height (no walking off quays and decks). */
    const ground = (x: number, y: number, z: number): boolean =>
      physics.castRay(x, y + 0.6, z, 0, -1, 0, 1.8, ray, GROUND_GROUPS) && ray.ny > 0.6;
    this.planner = new LocalPlanner({
      blocked: (x, y, z) => physics.overlapsSphere(x, y + 0.9, z, 0.36, WALK_GROUPS) || !ground(x, y, z),
      walkable: (ax, y, az, bx, bz) => {
        const dx = bx - ax;
        const dz = bz - az;
        const len = Math.hypot(dx, dz);
        if (len < 0.05) return true;
        if (physics.castSphere(ax, y + 0.9, az, dx, 0, dz, 0.34, len, WALK_GROUPS) < len - 0.05) return false;
        // Ground all the way (every 1.5 m and at the end).
        const n = Math.max(1, Math.ceil(len / 1.5));
        for (let i = 1; i <= n; i++) if (!ground(ax + (dx * i) / n, y, az + (dz * i) / n)) return false;
        return true;
      },
    });
    this.world = {
      combat: deps.combat,
      physics: deps.physics,
      coverNear: deps.coverNear,
      light: deps.light,
      planner: this.planner,
    };
    deps.bus.on('combat:shot', ({ x, y, z, shooter, loudness }) => this.onShot(x, y, z, shooter, loudness));
    deps.bus.on('combat:explosion', ({ x, y, z, radius }) => {
      for (const e of this.enemies) {
        const p = e.npc.motor.position;
        const d = Math.hypot(p.x - x, p.z - z);
        if (d < radius * 12) e.hear(x, y, z, Math.max(0.3, 1 - d / (radius * 12)), false);
        if (d < radius * 1.5) e.nearMiss();
      }
    });
    deps.combat.gunfire.lineListeners.push((ax, ay, az, bx, by, bz, faction) =>
      this.onShotLine(ax, ay, az, bx, by, bz, faction),
    );
    deps.npcs.listeners.removed.push((npc) => {
      const i = this.enemies.findIndex((e) => e.npc === npc);
      if (i >= 0) this.forget(this.enemies[i]);
    });
  }

  newSquad(): Squad {
    const s = new Squad(this.nextSquad++);
    this.squads.push(s);
    return s;
  }

  /** Spawns one fighter standing at (x, y, z) facing `yaw`, guarding there until it notices trouble. */
  spawn(
    def: EnemyDef,
    x: number,
    y: number,
    z: number,
    yaw: number,
    squad: Squad,
    patrol = true,
    look: CharacterAppearance | null = null,
  ): Enemy {
    const rng = new Rng(`${this.deps.seed}:${this.deps.name ?? 'enemy'}:${this.totals.spawned}`);
    const npc = this.deps.npcs.spawn(look ?? this.deps.appearance(def, rng), x, y, z);
    npc.motor.yaw = yaw;
    npc.maxHealth = def.health;
    npc.health = def.health;
    npc.armor = def.armor;
    const enemy = this.arm(def, npc, rng, squad);
    if (patrol) {
      // A short beat across the post: here and a few metres to one side.
      const side = (squad.members.length % 2 === 0 ? 1 : -1) * rng.range(3, 5);
      enemy.patrol.push({ x, z }, { x: x + Math.cos(yaw) * side, z: z - Math.sin(yaw) * side });
    }
    return enemy;
  }

  /**
   * Turns an existing NPC (a pedestrian who was punched) into a fighter. It calms down and is
   * released again once the target is gone or far away.
   */
  adopt(def: EnemyDef, npc: NpcCharacter, squad: Squad): Enemy {
    const enemy = this.arm(def, npc, new Rng(`${this.deps.seed}:adopted:${this.totals.spawned}`), squad);
    this.adopted.add(enemy);
    return enemy;
  }

  /** An adopted fighter goes back to being a bystander (the crowd picks it up again). */
  release(enemy: Enemy): void {
    const npc = enemy.npc;
    this.forget(enemy);
    enemy.target.faction = 'civilian';
    enemy.target.onHit = null;
    enemy.target.threat = 0;
    if (npc.alive) {
      npc.controller = null;
      npc.handTo('nobody');
      if (!npc.knockedDown) npc.state = 'idle';
      npc.pinned = false;
      npc.aim.aiming = false;
      npc.aim.handsUp = false;
      npc.aim.carry = 'none';
      npc.aim.style = 'unarmed';
    }
  }

  private arm(def: EnemyDef, npc: NpcCharacter, rng: Rng, squad: Squad): Enemy {
    const target = this.deps.targetOf(npc);
    const wdef = this.deps.weapon(def.weapon);
    if (!target || !wdef) throw new Error(`EnemyManager: cannot arm ${def.id}`);
    target.faction = this.deps.faction ?? 'enemy';
    const enemy = new Enemy(def, npc, target, new WeaponState(wdef), this.world, rng, this.deps.foe);
    npc.handTo(this.deps.faction === 'police' ? 'police' : 'fight');
    enemy.grenadeDef = this.deps.weapon('grenade') ?? null;
    enemy.squad = squad;
    squad.members.push(enemy);
    this.deps.scene.add(enemy.held.mesh);
    target.onHit = (hit, outcome) => {
      const attacker = this.deps.combat.targets.get(hit.attacker);
      const from = attacker ? attacker.feet : { x: hit.x - hit.dx * 15, y: hit.y, z: hit.z - hit.dz * 15 };
      enemy.onHurt(outcome.dealt / Math.max(1, npc.maxHealth), from.x, from.y, from.z);
    };
    this.enemies.push(enemy);
    this.totals.spawned++;
    return enemy;
  }

  createFixedSystem(): FixedSystem {
    return {
      name: this.deps.name ?? 'enemies',
      phase: 'ai',
      fixedUpdate: (ctx) => {
        if (!this.enabled) return;
        this.planner.tick(ctx.dt);
        for (const s of this.squads) s.step(ctx.dt);
        for (let i = this.enemies.length - 1; i >= 0; i--) {
          const e = this.enemies[i];
          const wasDead = e.state === 'dead';
          e.step(ctx.dt);
          if (!wasDead && e.state === 'dead') this.totals.killed++;
          if (this.adopted.has(e) && e.alive && this.calm(e)) {
            this.release(e);
            this.totals.calmed++;
            continue;
          }
          if (e.state === 'surrendered' && !this.surrenderedSeen.has(e)) {
            this.surrenderedSeen.add(e);
            this.totals.surrendered++;
            const p = e.npc.motor.position;
            this.deps.bus.emit('enemy:surrendered', { enemy: e.npc.entity, x: p.x, z: p.z });
          }
        }
      },
    };
  }

  /** Render (after NPC animation): weapons in hands. */
  createRenderSystem(): RenderSystem {
    return {
      name: `${this.deps.name ?? 'enemy'}Weapons`,
      phase: 'animation',
      renderUpdate: () => {
        for (const e of this.enemies) {
          const npc = e.npc;
          const visible = e.alive && !npc.knockedDown && npc.view.root.visible && e.state !== 'surrendered';
          e.held.setVisible(visible && e.held.modelId !== null);
          if (!visible || e.held.modelId === null) continue;
          const def = e.weaponState.def;
          const aim = npc.animator.aimBlend;
          const acting = npc.animator.actionName;
          const support =
            acting === null
              ? def.hold === 'rifle'
                ? Math.max(aim, 0.85)
                : def.hold === 'pistol'
                  ? aim
                  : 0
              : 0;
          e.held.update(
            npc.view,
            npc.appearance.body.height / 1.8,
            aim,
            npc.view.root.rotation.y,
            npc.aim.pitch,
            support,
          );
        }
      },
    };
  }

  /** Aggregated counters (tests and probes). */
  counters(): EnemyCounters & { inCover: number; fighting: number; retreating: number } {
    const out = {
      coverTaken: 0,
      flanksStarted: 0,
      flanksCompleted: 0,
      grenades: 0,
      retreats: 0,
      rushes: 0,
      shots: 0,
      stuck: 0,
      inCover: 0,
      fighting: 0,
      retreating: 0,
    };
    for (const e of this.enemies) {
      const c = e.counters;
      out.coverTaken += c.coverTaken;
      out.flanksStarted += c.flanksStarted;
      out.flanksCompleted += c.flanksCompleted;
      out.grenades += c.grenades;
      out.retreats += c.retreats;
      out.rushes += c.rushes;
      out.shots += c.shots;
      out.stuck += c.stuck;
      if (e.inCover) out.inCover++;
      if (e.fighting) out.fighting++;
      if (e.tactic === 'retreat') out.retreating++;
    }
    return out;
  }

  /** Removes every fighter (and their bodies). */
  clear(): void {
    for (const e of [...this.enemies]) this.deps.npcs.remove(e.npc, 'cleared');
    this.squads.length = 0;
  }

  /** The dead and those who gave up are cleared once they are away from the fight and out of sight (call now and then). */
  cleanup(x: number, z: number, radius: number): void {
    for (const e of [...this.enemies]) {
      if (e.alive && e.state !== 'surrendered') continue;
      const p = e.npc.motor.position;
      if ((p.x - x) ** 2 + (p.z - z) ** 2 > radius * radius && !this.deps.npcs.inSight(e.npc))
        this.deps.npcs.remove(e.npc, 'dead');
    }
  }

  /** An adopted fighter has had enough: its target is gone, far away or long out of sight. */
  private calm(e: Enemy): boolean {
    const foe = this.deps.foe();
    if (!foe || !foe.alive) return true;
    const p = e.npc.motor.position;
    const q = foe.feet;
    const d2 = (p.x - q.x) ** 2 + (p.z - q.z) ** 2;
    // Out of sight and without news for a while, or far away (a beaten fighter runs off).
    const a = e.awareness;
    return d2 > 40 * 40 || (a.sinceSeen > 15 && a.age > 15);
  }

  private forget(e: Enemy): void {
    this.adopted.delete(e);
    const i = this.enemies.indexOf(e);
    if (i >= 0) this.enemies.splice(i, 1);
    e.held.dispose();
    this.surrenderedSeen.delete(e);
    for (const s of this.squads) {
      const k = s.members.indexOf(e);
      if (k >= 0) s.members.splice(k, 1);
    }
    for (let k = this.squads.length - 1; k >= 0; k--)
      if (this.squads[k].members.length === 0) this.squads.splice(k, 1);
  }

  private onShot(x: number, y: number, z: number, shooter: number, loudness: number): void {
    const foe = this.deps.foe();
    const byFoe = foe !== null && shooter === foe.id;
    for (const e of this.enemies) {
      if (!e.fighting || e.npc.entity === shooter) continue;
      const p = e.npc.motor.position;
      const d = Math.hypot(p.x - x, p.y - y, p.z - z);
      if (d > loudness) continue;
      // A shooter close by with a clear line of sight is seen doing it.
      const spotted =
        byFoe &&
        d < PERCEPTION.shotSpotRange &&
        this.deps.combat.hitscan.clear(p.x, p.y + 1.6, p.z, x, y, z, e.npc.motor.body);
      const own = this.enemies.some((o) => o.npc.entity === shooter);
      if (own && e.state === 'combat') continue;
      e.hear(x, y, z, 1 - d / loudness, spotted);
    }
  }

  /** Bullets from the player passing close to a fighter's head suppress it. */
  private onShotLine(
    ax: number,
    ay: number,
    az: number,
    bx: number,
    by: number,
    bz: number,
    faction: Faction,
  ): void {
    if (faction !== 'player') return;
    for (const e of this.enemies) {
      if (!e.fighting) continue;
      const p = e.npc.motor.position;
      const d2 = pointSegmentDistanceSq(p.x, p.y + 1.5, p.z, ax, ay, az, bx, by, bz);
      if (d2 < 1.6 * 1.6) e.nearMiss();
    }
  }
}
