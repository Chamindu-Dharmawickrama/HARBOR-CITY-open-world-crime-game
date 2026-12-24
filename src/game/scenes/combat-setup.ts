import * as THREE from 'three';
import type { Crowd } from '../../ai/pedestrians/crowd';
import type { TrafficManager } from '../../ai/traffic/traffic-manager';
import { HandItems } from '../../characters/npc/hand-items';
import type { NpcCharacter } from '../../characters/npc/npc-character';
import { randomAppearance } from '../../characters/rig/appearance';
import { CombatWorld } from '../../combat/combat-world';
import { emptyBlast } from '../../combat/explosions';
import { PlayerCombat } from '../../combat/player/player-combat';
import { NpcTarget, PlayerTarget } from '../../combat/target-adapters';
import { emptyHit, type CombatTarget, type HitOutcome } from '../../combat/targets';
import { PeopleAndVehicles } from '../../combat/people-and-vehicles';
import type { WeaponDef } from '../../combat/weapons/weapon-def';
import { PLAYER_APPEARANCE } from '../../characters/rig/appearance';
import { BONE_INDEX } from '../../characters/rig/skeleton-def';
import { weaponById, WEAPONS } from '../../content/weapons';
import type { EventBus, GameEvents } from '../../core/events';
import { CommandError, numberArg, toggleArg } from '../../debug/command-registry';
import { CombatHud, type CombatHudState } from '../../ui/hud/combat-hud';
import type { PlayerVehicleController } from '../../vehicles/player/player-vehicle-controller';
import type { WaterQuery } from '../../vehicles/sim/vehicle-sim';
import type { Engine } from '../engine';
import type { PlayerHandle } from './player-setup';
import type { VehicleWorld } from './vehicle-setup';

export interface CombatHandle {
  readonly world: CombatWorld;
  readonly player: PlayerCombat;
  readonly playerTarget: PlayerTarget;
  /** Combat adapter of an NPC (every NPC has one while it exists). */
  readonly targetOf: (npc: NpcCharacter) => NpcTarget | undefined;
  /** Spawns a standing target NPC `distance` m in front of the player. */
  spawnDummy(distance: number, sideways: number): NpcTarget;
}

/** How long `aimat` keeps the crosshair on its target (simulated seconds). */
const AIM_HOLD_SECONDS = 1;

/** Exploding vehicles: damage radius and centre damage for the people around them. */
const VEHICLE_BLAST = { radius: 10, damage: 150 } as const;

/**
 * Shader warm-up for every combat material (tracers, bullet holes, casings, weapons and thrown
 * projectiles, the throw arc), so the first shot, hole or grenade does not stall a frame on shader
 * compilation. Returns the clean-up.
 */
function warmUpCombatShaders(engine: Engine, world: CombatWorld, player: PlayerCombat): () => void {
  const { gfx } = engine;
  const at = gfx.camera.position;
  const fx = world.fx;
  fx?.tracers.add(at.x, at.y, at.z - 4, at.x, at.y, at.z - 30);
  fx?.tracers.update(0.001, gfx.camera);
  fx?.decals.add('bullet', at.x, at.y - 1, at.z - 6, 0, 1, 0, 0);
  fx?.casings.add(at.x, at.y, at.z - 4, 0, 0, 0, at.y - 3, 0);
  fx?.casings.update(0.001);
  const held = player.held;
  held.setModel('rifle');
  held.mesh.position.set(at.x, at.y, at.z - 3);
  const arc = player.arc;
  arc.visible = true;
  arc.geometry.setDrawRange(0, 2);
  return () => {
    arc.visible = false;
    held.setModel(null);
    fx?.tracers.clear();
    fx?.decals.clear();
    fx?.casings.clear();
  };
}

function weapon(id: string): WeaponDef {
  const def = weaponById(id);
  if (!def) throw new CommandError(`Unknown weapon "${id}". Options: ${WEAPONS.map((w) => w.id).join(', ')}`);
  return def;
}

/** Whoever of the crowd is attacked runs away from the attacker (or from the blow, if nobody knows where it came from). */
export function frightenVictims(bus: EventBus<GameEvents>, world: CombatWorld, crowd: Crowd): void {
  bus.on('combat:hit', ({ target, attacker, killed, x, z }) => {
    if (killed) return;
    const npc = (world.targets.get(target) as Partial<NpcTarget> | undefined)?.npc;
    if (!npc) return;
    const from = world.targets.get(attacker)?.feet;
    crowd.scare(npc, from?.x ?? x, from?.z ?? z);
  });
}

/** The part of combat that needs no page: who can be hurt, shots, blasts, fire, cars hitting people. */
export interface CombatCore {
  readonly world: CombatWorld;
  /** Combat adapter of an NPC (every NPC has one while it exists). */
  readonly targetOf: (npc: NpcCharacter) => NpcTarget | undefined;
  /** Adds the player as a target. */
  addPlayer(target: PlayerTarget): void;
  /** People struck by vehicles so far. */
  strikes(): number;
}

/**
 * Combat world, a target per NPC and the systems that step them. Separate from `setupCombat` (weapons
 * in hand, HUD, commands) so that the collision rig tests the wiring the game uses.
 */
export function setupCombatCore(engine: Engine, vw: VehicleWorld, water: WaterQuery): CombatCore {
  const { gfx, physics, scheduler, bus, rngs } = engine;
  const quality = gfx.settings;
  const low = quality.name === 'low';
  const world = new CombatWorld({
    physics,
    scene: gfx.scene,
    bus,
    rng: rngs.get('combat'),
    vehicles: vw.manager,
    vehicleDamage: vw.damage,
    water,
    smoke: vw.smoke,
    glow: vw.glow,
    decals: low ? 64 : quality.name === 'medium' ? 160 : 256,
    casings: low ? 24 : 48,
    tracers: low ? 32 : 64,
  });

  const npcTargets = new Map<NpcCharacter, NpcTarget>();
  const addNpc = (npc: NpcCharacter): void => {
    const t = new NpcTarget(npc, vw.npcs, 'civilian');
    npcTargets.set(npc, t);
    world.targets.add(t);
  };
  for (const npc of vw.npcs.npcs) addNpc(npc);
  vw.npcs.listeners.spawned.push(addNpc);
  vw.npcs.listeners.removed.push((npc) => {
    const t = npcTargets.get(npc);
    if (t) world.targets.remove(t);
    npcTargets.delete(npc);
  });

  vw.stimuli.watch((board) => {
    for (const { x, y, z } of world.fire.field.patches) board.raise('fire', x, y, z);
  });

  let playerTarget: PlayerTarget | null = null;
  scheduler.addFixed(world.createFixedSystem());
  const onOwnFeet = (t: CombatTarget): boolean => {
    if (t === playerTarget) return true;
    const npc = (t as NpcTarget).npc;
    return npc !== undefined && !npc.driven && !npc.seat;
  };
  const { targets, gunfire } = world;
  const people = new PeopleAndVehicles(physics, bus, vw.manager, targets, gunfire, onOwnFeet);
  scheduler.addFixed({
    name: 'peopleAndVehicles',
    phase: 'prePhysics',
    fixedUpdate: (ctx) => people.fixedUpdate(ctx.dt),
  });
  scheduler.addRender(world.createRenderSystem(gfx.camera));
  scheduler.addRender(new HandItems(vw.npcs, gfx.scene, world.weaponMaterial).createRenderSystem());
  return {
    world,
    targetOf: (npc) => npcTargets.get(npc),
    addPlayer: (target) => {
      playerTarget = target;
      world.targets.add(target);
    },
    strikes: () => people.strikes,
  };
}

/** Weapons, damage, effects and the combat HUD for the on-foot player and every NPC. */
export function setupCombat(
  engine: Engine,
  vw: VehicleWorld,
  handle: PlayerHandle,
  driving: PlayerVehicleController,
  water: WaterQuery,
  traffic: TrafficManager | null,
  crowd: Crowd | null,
): CombatHandle {
  const { gfx, scheduler, commands, probes, bus, input, rngs, root } = engine;
  const core = setupCombatCore(engine, vw, water);
  const { world } = core;
  const { player, presentation } = handle;
  const playerTarget = new PlayerTarget(
    player,
    presentation,
    handle.entity,
    PLAYER_APPEARANCE.body,
    () => driving.vehicle?.id ?? -1,
  );
  core.addPlayer(playerTarget);

  // ---- the player's weapons ----------------------------------------------------------------------
  const playerCombat = new PlayerCombat(
    player,
    presentation,
    handle.camera,
    input,
    world,
    playerTarget,
    gfx.camera,
    bus,
    rngs.get('playerWeapons'),
    weapon('fists'),
    gfx.scene,
    () => driving.busy,
  );
  engine.gfx.addWarmUp(() => warmUpCombatShaders(engine, world, playerCombat));
  scheduler.addFixed({
    name: 'playerCombat',
    phase: 'gameplay',
    fixedUpdate: (ctx) => playerCombat.fixedUpdate(ctx),
  });

  // A firearm in the hand is seen, and more so when it is pointed at somebody.
  vw.stimuli.watch((board) => {
    if (
      playerCombat.weapon.def.kind !== 'firearm' ||
      playerCombat.holstered ||
      player.seated ||
      !player.alive
    )
      return;
    const { x, y, z } = player.motor.position;
    board.raise('gun', x, y, z, { source: handle.entity, strength: player.aiming ? 1 : 0.4 });
  });

  // Aim assist for the test commands: hold the view on a body part for a moment. It follows the
  // target: a person standing still sways by more than a head's margin at pistol range.
  let aimHold: { target: CombatTarget; hitbox: number; point: THREE.Vector3; until: number } | null = null;
  scheduler.addRender({
    name: 'playerWeapons',
    phase: 'animation',
    renderUpdate: (ctx) => {
      playerCombat.renderUpdate(ctx);
      if (aimHold) {
        const t = aimHold.target;
        if (t.alive && !t.down) {
          t.hitboxes.update();
          t.hitboxes.centre(aimHold.hitbox, aimHold.point);
        }
        handle.camera.lookTarget = aimHold.point;
        handle.camera.lookTargetRate = 60;
        if (ctx.time >= aimHold.until) {
          aimHold = null;
          handle.camera.lookTarget = null;
          handle.camera.lookTargetRate = 14;
        }
      }
    },
  });
  // Debug view of the player from another angle (the player keeps control and keeps aiming).
  let showcase: { angle: number; distance: number; height: number } | null = null;
  scheduler.addRender({
    name: 'playerShowcase',
    phase: 'camera',
    renderUpdate: () => {
      if (!showcase) return;
      const p = presentation.interpolated;
      const a = presentation.yaw + showcase.angle;
      const cam = gfx.camera;
      cam.position.set(
        p.x + Math.sin(a) * showcase.distance,
        p.y + showcase.height,
        p.z + Math.cos(a) * showcase.distance,
      );
      cam.lookAt(p.x, p.y + 1.25, p.z);
    },
  });

  // ---- HUD --------------------------------------------------------------------------------------
  const hud = new CombatHud(root);
  const projected = new THREE.Vector3();
  const hudState: CombatHudState = {
    weaponName: '',
    mag: null,
    reserve: null,
    reloading: 0,
    crosshair: false,
    gap: 0,
    melee: true,
    scoped: false,
    sinceHit: 99,
    sinceKill: 99,
    headshot: false,
    lockX: null,
    lockY: 0,
  };
  scheduler.addRender({
    name: 'combatHud',
    phase: 'ui',
    renderUpdate: (ctx) => {
      const v = playerCombat.view;
      const onFoot = !driving.busy && player.alive;
      hud.setVisible(onFoot);
      if (!onFoot) return;
      hudState.weaponName = v.weapon.name;
      const ranged = v.weapon.kind !== 'melee';
      hudState.mag = ranged ? v.mag : null;
      hudState.reserve = ranged ? v.reserve : null;
      hudState.reloading = v.reloading;
      hudState.crosshair = v.crosshair;
      hudState.melee = !ranged;
      hudState.scoped = v.scoped;
      const cam = gfx.camera;
      const height = gfx.viewHeight;
      hudState.gap = (Math.tan(v.spread) / Math.tan((cam.fov * Math.PI) / 360)) * (height / 2);
      hudState.sinceHit = v.sinceHit;
      hudState.sinceKill = v.sinceKill;
      hudState.headshot = v.lastHeadshot;
      if (v.lock) {
        projected.copy(v.lock).project(cam);
        hudState.lockX = ((projected.x + 1) / 2) * gfx.viewWidth;
        hudState.lockY = ((1 - projected.y) / 2) * height;
      } else hudState.lockX = null;
      hud.update(hudState, ctx.frameSeconds);
    },
  });

  // ---- world reactions ----------------------------------------------------------------------------
  // Exploding vehicles hurt the people around them (sitting inside one is fatal).
  const blast = emptyBlast();
  bus.on('vehicle:exploded', ({ vehicle, x, y, z }) => {
    if (driving.vehicle?.id === vehicle && driving.busy && player.alive)
      player.damage(250, 'explosion', true);
    blast.x = x;
    blast.y = y;
    blast.z = z;
    blast.radius = VEHICLE_BLAST.radius;
    blast.damage = VEHICLE_BLAST.damage;
    blast.weapon = 'vehicle';
    blast.attacker = -1;
    blast.faction = null;
    blast.vehicles = false;
    blast.effects = false;
    world.explosions.detonate(blast);
  });
  bus.on('combat:hit', ({ target, killed }) => {
    const t = world.targets.get(target);
    if (!t || t === playerTarget) return;
    const npc = (t as NpcTarget).npc;
    if (killed && npc.seat) {
      // Killed at the wheel: the car leaves traffic and rolls to a stop.
      const v = vw.manager.vehicles.find((c) => c.occupant === npc);
      if (v) traffic?.driverKilled(v);
    }
  });
  if (crowd) frightenVictims(bus, world, crowd);

  // ---- debug commands -----------------------------------------------------------------------------
  const spawnDummy = (distance: number, sideways: number): NpcTarget => {
    const m = player.motor;
    const p = m.position;
    const yaw = m.yaw;
    const fx = Math.sin(yaw);
    const fz = Math.cos(yaw);
    const x = p.x + fx * distance + Math.cos(yaw) * sideways;
    const z = p.z + fz * distance - Math.sin(yaw) * sideways;
    const npc = vw.npcs.spawn(randomAppearance(engine.rngs.get('dummies')), x, p.y + 0.1, z);
    npc.pinned = true;
    npc.sturdy = true;
    npc.motor.yaw = yaw + Math.PI;
    const t = core.targetOf(npc);
    if (!t) throw new CommandError('dummy has no combat target');
    return t;
  };
  commands.register({
    name: 'give',
    usage: `give <${WEAPONS.map((w) => w.id).join('|')}|all> [rounds]`,
    help: 'Give weapons and ammo (and equip the weapon)',
    run: (args) => {
      const id = args[0] ?? 'all';
      const list = id === 'all' ? WEAPONS : [weapon(id)];
      for (const def of list) {
        const rounds = numberArg(args, 1, 'rounds', def.maxAmmo);
        playerCombat.give(def, rounds, id !== 'all');
      }
      if (id === 'all') playerCombat.inventory.equip('pistol');
      return `Gave ${list.map((d) => d.id).join(', ')}.`;
    },
  });
  commands.register({
    name: 'weapon',
    usage: 'weapon <id>',
    help: 'Equip an owned weapon',
    run: (args) => {
      const def = weapon(args[0] ?? '');
      if (!playerCombat.inventory.equip(def.id)) throw new CommandError(`Not carrying ${def.id}.`);
      return `Equipped ${def.name}.`;
    },
  });
  commands.register({
    name: 'ammo',
    usage: 'ammo [rounds]',
    help: 'Refill ammo for every weapon carried',
    run: (args) => {
      for (const w of playerCombat.inventory.weapons) {
        if (w.def.ammo)
          playerCombat.inventory.addAmmo(
            w.def.ammo,
            numberArg(args, 0, 'rounds', w.def.maxAmmo),
            w.def.maxAmmo,
          );
        w.mag = w.def.magazine;
      }
      return 'Ammo refilled.';
    },
  });
  commands.register({
    name: 'god',
    usage: 'god [on|off]',
    help: 'Player takes no damage',
    run: (args) => {
      player.invulnerable = toggleArg(args, 0, player.invulnerable);
      return `God mode ${player.invulnerable ? 'on' : 'off'}.`;
    },
  });
  commands.register({
    name: 'aimassist',
    usage: 'aimassist [lockon|soft] [on|off]',
    help: 'Gamepad lock-on (default on) and mouse soft assist (default off)',
    run: (args) => {
      const which = args[0];
      if (which === 'lockon') playerCombat.options.lockOn = toggleArg(args, 1, playerCombat.options.lockOn);
      else if (which === 'soft')
        playerCombat.options.softAssist = toggleArg(args, 1, playerCombat.options.softAssist);
      return JSON.stringify(playerCombat.options);
    },
  });
  commands.register({
    name: 'dummy',
    usage: 'dummy [count] [distance]',
    help: 'Spawn standing target people in front of the player',
    run: (args) => {
      const count = Math.round(Math.min(8, Math.max(1, numberArg(args, 0, 'count', 1))));
      const distance = numberArg(args, 1, 'distance', 8);
      const ids: number[] = [];
      for (let i = 0; i < count; i++) ids.push(spawnDummy(distance, (i - (count - 1) / 2) * 2.2).id);
      return `Dummies ${ids.join(', ')}.`;
    },
  });
  const nearestPeople = (count: number): NpcCharacter[] => {
    const from = player.motor.position;
    const away = (n: NpcCharacter): number =>
      (n.motor.position.x - from.x) ** 2 + (n.motor.position.z - from.z) ** 2;
    return vw.npcs.npcs
      .filter((n) => n.alive && !n.knockedDown && n.state !== 'seated')
      .sort((a, b) => away(a) - away(b))
      .slice(0, count);
  };
  commands.register({
    name: 'knock',
    usage: 'knock [count] [m/s] [dead] | knock player [m/s]',
    help: 'Throw the nearest people over, away from the player (or the player, backward)',
    run: (args) => {
      const speed = numberArg(args, 1, 'm/s', 5);
      const from = player.motor.position;
      if (args[0] === 'player') {
        const { yaw } = player.motor;
        player.knockdown(-Math.sin(yaw) * speed, 2, -Math.cos(yaw) * speed);
        return 'Down you go.';
      }
      const people = nearestPeople(numberArg(args, 0, 'count', 1));
      for (const n of people) {
        const { x, z } = n.motor.position;
        const d = Math.hypot(x - from.x, z - from.z) || 1;
        if (args[2] === 'dead') n.health = 0;
        vw.npcs.knockDown(n, ((x - from.x) / d) * speed, 2, ((z - from.z) / d) * speed);
      }
      return `${people.length} thrown over at ${speed} m/s.`;
    },
  });
  commands.register({
    name: 'injure',
    usage: 'injure <left|right|badly> [count]',
    help: 'Hurt a leg of the nearest people, or hurt them so badly that they lie down',
    run: (args) => {
      const what = args[0];
      if (what !== 'left' && what !== 'right' && what !== 'badly')
        throw new CommandError('usage: injure <left|right|badly> [count]');
      const people = nearestPeople(numberArg(args, 1, 'count', 1));
      for (const n of people) {
        n.injury.blow(what === 'right' ? 'legR' : 'legL', 0.3);
        if (what !== 'badly') continue;
        n.injury.severe = true;
        n.sinkDown(0, 0);
      }
      return `${people.length} hurt.`;
    },
  });
  const nearestTarget = (filter: (t: CombatTarget) => boolean): CombatTarget | null => {
    const p = player.motor.position;
    let best: CombatTarget | null = null;
    let bestD = Infinity;
    for (const t of world.targets.list) {
      if (t === playerTarget || !filter(t)) continue;
      const q = t.feet;
      const d = (q.x - p.x) ** 2 + (q.z - p.z) ** 2;
      if (d < bestD) {
        bestD = d;
        best = t;
      }
    }
    return best;
  };
  commands.register({
    name: 'aimat',
    usage: 'aimat [head|torso|legs] [targetId]',
    help: 'Point the crosshair at the nearest standing person (test fixture)',
    run: (args) => {
      const part = args[0] ?? 'torso';
      const id = args[1] !== undefined ? numberArg(args, 1, 'targetId') : -1;
      const t =
        id >= 0
          ? (world.targets.get(id) ?? null)
          : nearestTarget((c) => c.alive && !c.down && c.vehicleId < 0);
      if (!t) throw new CommandError('No target.');
      const hitbox = part === 'head' ? 0 : part === 'legs' ? 8 : 1;
      t.hitboxes.update();
      const point = new THREE.Vector3();
      t.hitboxes.centre(hitbox, point);
      aimHold = { target: t, hitbox, point, until: engine.clock.time + AIM_HOLD_SECONDS };
      return `Aiming at ${part} of #${t.id}.`;
    },
  });
  const hit = emptyHit();
  const outcome: HitOutcome = { dealt: 0, killed: false, knockedDown: false };
  commands.register({
    name: 'hurt',
    usage: 'hurt <amount> [targetId|nearest]',
    help: 'Damage a person through the combat pipeline',
    run: (args) => {
      const amount = numberArg(args, 0, 'amount');
      const id = args[1] !== undefined && args[1] !== 'nearest' ? numberArg(args, 1, 'targetId') : -1;
      const t = id >= 0 ? (world.targets.get(id) ?? null) : nearestTarget((c) => c.alive);
      if (!t) throw new CommandError('No target.');
      hit.kind = 'bullet';
      hit.weapon = 'debug';
      hit.damage = amount;
      hit.zone = 'torso';
      hit.hitbox = 1;
      hit.attacker = playerTarget.id;
      hit.attackerFaction = 'player';
      const p = t.feet;
      const q = player.motor.position;
      const len = Math.hypot(p.x - q.x, p.z - q.z) || 1;
      hit.x = p.x;
      hit.y = p.y + 1.2;
      hit.z = p.z;
      hit.dx = (p.x - q.x) / len;
      hit.dy = 0;
      hit.dz = (p.z - q.z) / len;
      hit.push = 2;
      hit.knockdown = false;
      const was = t.alive;
      t.applyHit(hit, outcome);
      world.gunfire.report(t, was, hit, outcome, true);
      return `#${t.id}: dealt ${outcome.dealt.toFixed(0)}${outcome.killed ? ' (killed)' : ''}.`;
    },
  });
  commands.register({
    name: 'viewplayer',
    usage: 'viewplayer <angleDeg|off> [distance] [height]',
    help: 'Look at the player from an angle (0 = in front) while keeping control',
    run: (args) => {
      if (args[0] === 'off' || args[0] === undefined) {
        showcase = null;
        handle.camera.enabled = true;
        return 'Player camera.';
      }
      showcase = {
        angle: (numberArg(args, 0, 'angle') * Math.PI) / 180,
        distance: numberArg(args, 1, 'distance', 2.6),
        height: numberArg(args, 2, 'height', 1.4),
      };
      handle.camera.enabled = false;
      return 'Showcase camera.';
    },
  });
  commands.register({
    name: 'combat',
    help: 'Combat statistics',
    run: () =>
      JSON.stringify({
        player: playerCombat.stats,
        gunfire: world.gunfire.stats,
        explosions: world.explosions.count,
        fires: world.fire.field.patches.length,
        projectiles: world.projectiles.active.length,
        ragdolls: vw.npcs.activeRagdolls,
      }),
  });

  // ---- probes ---------------------------------------------------------------------------------------
  probes.register('combat', () => {
    const w = playerCombat.weapon;
    const v = playerCombat.view;
    return {
      weapon: w.def.id,
      owned: playerCombat.inventory.weapons.map((o) => o.def.id),
      mag: w.mag,
      reserve: playerCombat.inventory.reserve(w.def.ammo),
      reloading: w.reloading > 0,
      bloom: w.bloom,
      spread: v.spread,
      crosshair: v.crosshair,
      scoped: v.scoped,
      aiming: player.aiming,
      armed: playerCombat.armedState,
      stats: { ...playerCombat.stats },
      lastHit: playerCombat.lastHit,
      lock: playerCombat.lockTarget?.id ?? null,
      lockOn: playerCombat.options.lockOn,
      gunfire: { ...world.gunfire.stats },
      melee: world.melee.hits,
      takedowns: world.melee.takedowns,
      explosions: world.explosions.count,
      fires: world.fire.field.patches.length,
      ignitions: world.fire.field.ignitions,
      projectiles: world.projectiles.active.length,
      thrown: world.projectiles.thrown,
      fx: world.fx ? { ...world.fx.counts, decals: world.fx.decals.count } : null,
      impacts: core.strikes(),
      ragdolls: vw.npcs.activeRagdolls,
      playerDown: player.downState,
      playerKnockdowns: player.knockdowns,
      invulnerable: player.invulnerable,
      targets: world.targets.size,
    };
  });
  const hipsWorld = new THREE.Vector3();
  probes.register('targets', () => {
    const p = player.motor.position;
    return world.targets.list
      .map((t) => {
        const q = t.feet;
        const npc = (t as NpcTarget).npc as NpcCharacter | undefined;
        return {
          id: t.id,
          kind: t.kind,
          faction: t.faction,
          x: q.x,
          y: q.y,
          z: q.z,
          d: Math.hypot(q.x - p.x, q.z - p.z),
          alive: t.alive,
          down: t.down,
          seated: t.vehicleId >= 0,
          health: npc ? npc.health : player.vitals.health,
          state: npc ? npc.state : player.downState,
          ragdoll: npc ? npc.ragdoll !== null : player.ragdoll !== null,
          finite: Number.isFinite(q.x + q.y + q.z),
          // Still drawn, and where the body is (a body must not vanish or sink through the ground).
          inScene: t.view.root.parent !== null && t.view.root.visible,
          hipsY: t.view.bonePosition(BONE_INDEX.hips, hipsWorld).y,
        };
      })
      .sort((a, b) => a.d - b.d)
      .slice(0, 16);
  });
  engine.overlayLines.push(() => {
    const w = playerCombat.weapon;
    const g = world.gunfire.stats;
    return `weapon ${w.def.id} ${w.mag}/${playerCombat.inventory.reserve(w.def.ammo)}  shots ${g.shots} hits ${g.hits} kills ${g.kills}  fires ${world.fire.field.patches.length}  projectiles ${world.projectiles.active.length}  targets ${world.targets.size}`;
  });

  return {
    world,
    player: playerCombat,
    playerTarget,
    targetOf: core.targetOf,
    spawnDummy,
  };
}
