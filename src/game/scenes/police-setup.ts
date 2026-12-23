import * as THREE from 'three';
import { EnemyManager } from '../../ai/combat/enemy-manager';
import { PERCEPTION } from '../../ai/combat/perception';
import type { Population } from './population-setup';
import type { NpcTarget } from '../../combat/target-adapters';
import { Wallet } from '../../characters/stats/wallet';
import { crimeById, CRIMES } from '../../content/crimes';
import { ECONOMY } from '../../content/economy';
import {
  POLICE_ECONOMY,
  POLICE_OFFICERS,
  POLICE_RESPONSE,
  POLICE_UNITS,
  SERVICES,
} from '../../content/police';
import { ALL_VEHICLES } from '../../content/vehicles';
import { weaponById } from '../../content/weapons';
import { CommandError, numberArg, toggleArg } from '../../debug/command-registry';
import { arrestPenalty, ARREST, deathPenalty } from '../../police/arrest';
import { placeCctv, createCctvMesh, type CctvCamera } from '../../police/cctv';
import type { CrimeId } from '../../police/crime-def';
import { resprayOutcome, FRESH_COAT } from '../../police/fresh-coat';
import { createHeliMaterials, HeliView, type Skyline } from '../../police/helicopter';
import { emptyLocation, LaneRouter } from '../../police/lane-router';
import { PoliceManager, type PolicePlayer } from '../../police/police-manager';
import { nearestService, placeServices, type ServiceSpot } from '../../police/services';
import { SpikeStrips } from '../../police/spike-strips';
import { WantedState } from '../../police/wanted';
import { Witnesses, type CrimeEvent, type Observer, type WitnessWorld } from '../../police/witnesses';
import { HeatHud, type HeatHudState } from '../../ui/hud/heat-hud';
import { createRayHit } from '../../physics/physics-world';
import { Group, interactionGroups } from '../../physics/collision-groups';
import { RaycastVehicle } from '../../vehicles/sim/raycast-vehicle';
import type { VehicleInstance } from '../../vehicles/vehicle-manager';
import type { CityModel } from '../../world/gen/city-layout';
import type { TrafficView } from '../../ai/traffic/traffic-manager';
import type { Engine } from '../engine';
import type { CombatHandle } from './combat-setup';
import type { EnemyHandle } from './enemy-setup';
import type { PlayerHandle } from './player-setup';
import { officerAppearance } from './police-looks';
import type { VehicleWorld } from './vehicle-setup';
import type { PlayerVehicleController } from '../../vehicles/player/player-vehicle-controller';

/** Melee weapons: hitting someone with them is assault (guns: shooting). */
const MELEE = new Set(['fists', 'bat']);
/** The same crime again within this long (s) is the same incident (no new witness check). */
const REPEAT = 1.5;

/** Rooftop heights on a coarse grid (helicopters fly over them). */
function createSkyline(model: CityModel, waterLevel: number): Skyline {
  const cell = 32;
  const { layout, terrain } = model;
  let minX = Infinity;
  let minZ = Infinity;
  let maxX = -Infinity;
  let maxZ = -Infinity;
  for (const b of layout.buildings)
    for (const p of b.tiers[0]?.footprint ?? []) {
      minX = Math.min(minX, p.x);
      minZ = Math.min(minZ, p.z);
      maxX = Math.max(maxX, p.x);
      maxZ = Math.max(maxZ, p.z);
    }
  if (!Number.isFinite(minX)) {
    minX = minZ = 0;
    maxX = maxZ = 1;
  }
  const nx = Math.ceil((maxX - minX) / cell) + 1;
  const nz = Math.ceil((maxZ - minZ) / cell) + 1;
  const grid = new Float32Array(nx * nz).fill(-1e9);
  for (const b of layout.buildings) {
    const fp = b.tiers[0]?.footprint ?? [];
    let x0 = Infinity;
    let z0 = Infinity;
    let x1 = -Infinity;
    let z1 = -Infinity;
    for (const p of fp) {
      x0 = Math.min(x0, p.x);
      z0 = Math.min(z0, p.z);
      x1 = Math.max(x1, p.x);
      z1 = Math.max(z1, p.z);
    }
    const top = b.baseY + b.height;
    for (let i = Math.floor((x0 - minX) / cell); i <= Math.floor((x1 - minX) / cell); i++)
      for (let k = Math.floor((z0 - minZ) / cell); k <= Math.floor((z1 - minZ) / cell); k++) {
        if (i < 0 || k < 0 || i >= nx || k >= nz) continue;
        grid[k * nx + i] = Math.max(grid[k * nx + i], top);
      }
  }
  const groundAt = (x: number, z: number): number => Math.max(waterLevel, terrain.heightAt(x, z));
  return {
    groundAt,
    ceilingAt: (x, z) => {
      const ci = Math.floor((x - minX) / cell);
      const ck = Math.floor((z - minZ) / cell);
      let top = groundAt(x, z);
      for (let i = ci - 1; i <= ci + 1; i++)
        for (let k = ck - 1; k <= ck + 1; k++) {
          if (i < 0 || k < 0 || i >= nx || k >= nz) continue;
          top = Math.max(top, grid[k * nx + i]);
        }
      return top;
    },
  };
}

/** A glowing column and ground ring marking a Fresh Coat bay (visible from down the street). */
function freshCoatMarker(spot: ServiceSpot): THREE.Group {
  const g = new THREE.Group();
  const beam = new THREE.Mesh(
    new THREE.CylinderGeometry(FRESH_COAT.radius * 0.8, FRESH_COAT.radius * 0.8, 26, 24, 1, true),
    new THREE.MeshBasicMaterial({
      color: 0x3fe0b0,
      transparent: true,
      opacity: 0.14,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
      side: THREE.DoubleSide,
    }),
  );
  beam.position.y = 13;
  const ring = new THREE.Mesh(
    new THREE.RingGeometry(FRESH_COAT.radius - 0.5, FRESH_COAT.radius, 40),
    new THREE.MeshBasicMaterial({ color: 0x5ff5c8, transparent: true, opacity: 0.7, depthWrite: false }),
  );
  ring.rotation.x = -Math.PI / 2;
  ring.position.y = 0.06;
  g.add(beam, ring);
  g.position.set(spot.x, spot.y, spot.z);
  g.name = `freshCoat:${spot.def.name}`;
  return g;
}

export interface PoliceHandle {
  readonly manager: PoliceManager;
  /** Officers on foot (the combat AI on the police side). */
  readonly officers: EnemyManager;
  readonly wanted: WantedState;
  readonly wallet: Wallet;
  /** Lane routes (shared with mission drivers). */
  readonly router: LaneRouter;
  /** Heat to at least `level` with the police knowing where the player is (scripted). */
  raiseHeat(level: number): void;
  /** Heat, pending witness calls and every unit gone (a mission retry starts clean). */
  clearHeat(reason: string): void;
  /** Pays the player (missions) and tells the HUD. */
  pay(amount: number, reason: string): void;
  /** Takes up to `amount` from the player (shops, bills); returns what was paid. */
  charge(amount: number, reason: string): number;
  /** Police stations, hospitals and Fresh Coat bays in this city. */
  readonly services: readonly ServiceSpot[];
  /** Shows a short message under the heat badges. */
  message(text: string, seconds?: number): void;
  /** While this returns true nothing the player does counts as a crime (scripted fights, cutscenes). */
  truce: (() => boolean) | null;
}

/**
 * The law: crimes from gameplay events, witnesses (people, officers, cameras), heat, the HCPD
 * response, arrests (CUFFED) and hospital respawns (FLATLINED) with their penalties, Fresh Coat
 * resprays, the heat HUD, and the police debug surface.
 */
export function setupPolice(
  engine: Engine,
  model: CityModel,
  waterLevel: number,
  vw: VehicleWorld,
  handle: PlayerHandle,
  driving: PlayerVehicleController,
  combat: CombatHandle,
  enemies: EnemyHandle,
  population: Population,
): PoliceHandle {
  const { gfx, physics, scheduler, commands, probes, bus, params, root } = engine;
  const { layout } = model;
  const { player, presentation } = handle;
  const playerTarget = combat.playerTarget;
  const quality = gfx.settings;
  const wanted = new WantedState();
  const wallet = new Wallet(ECONOMY.startingCash);
  const router = new LaneRouter(population.net);
  const services = placeServices(SERVICES, layout, router);
  const cameras: CctvCamera[] = placeCctv(layout, ['meridian']);
  if (cameras.length > 0) gfx.scene.add(createCctvMesh(cameras));
  for (const s of services) if (s.def.kind === 'freshCoat') gfx.scene.add(freshCoatMarker(s));
  const strips = new SpikeStrips(gfx.scene);
  const heliMaterials = createHeliMaterials();
  // Helicopter, beam and spike-strip shaders at load (the first unit would stall a frame).
  gfx.addWarmUp(() => {
    const at = gfx.camera.position;
    const heli = new HeliView(heliMaterials);
    heli.root.position.set(at.x, at.y - 40, at.z - 30);
    gfx.scene.add(heli.root, heli.cone);
    const strip = strips.add(at.x, at.y - 40, at.z - 20, 1, 0, 4);
    return () => {
      strips.remove(strip);
      heli.dispose();
    };
  });
  const rng = engine.rngs.get('police');
  const sidewalks = layout.sidewalks.filter((n) => n.links.length >= 2);

  // ---- officers on foot: the combat AI on the police side ------------------------------------------
  const officerById = (id: string) => POLICE_OFFICERS.find((o) => o.id === id);
  const officers = new EnemyManager({
    npcs: vw.npcs,
    combat: combat.world,
    physics,
    bus,
    scene: gfx.scene,
    seed: params.seed,
    coverNear: enemies.coverNear,
    light: enemies.light,
    foe: () => (wanted.level > 0 && player.alive && !player.cuffed ? playerTarget : null),
    targetOf: (npc) => combat.targetOf(npc),
    weapon: (id) => weaponById(id),
    appearance: officerAppearance,
    faction: 'police',
    name: 'officers',
  });

  // ---- what the police know about the player ---------------------------------------------------------
  const pp: PolicePlayer = {
    alive: true,
    x: 0,
    y: 0,
    z: 0,
    vx: 0,
    vz: 0,
    speed: 0,
    onFoot: true,
    down: false,
    crouched: false,
    armed: false,
    cuffed: false,
    vehicle: null,
    target: playerTarget,
  };
  const playerVehicle = (): VehicleInstance | null => (player.seated ? driving.vehicle : null);
  const readPlayer = (): PolicePlayer => {
    const v = playerVehicle();
    const m = player.motor;
    if (v) {
      const t = v.sim.body.translation();
      const lv = v.sim.body.linvel();
      pp.x = t.x;
      pp.y = t.y;
      pp.z = t.z;
      pp.vx = lv.x;
      pp.vz = lv.z;
      pp.speed = v.sim.speed;
    } else {
      pp.x = m.position.x;
      pp.y = m.position.y;
      pp.z = m.position.z;
      pp.vx = m.velocity.x;
      pp.vz = m.velocity.z;
      pp.speed = m.speed;
    }
    pp.alive = player.alive;
    pp.onFoot = v === null;
    pp.down = player.knockedDown || player.stunned > 0;
    pp.crouched = m.crouched;
    pp.armed = v === null && combat.player.weapon.def.kind === 'firearm';
    pp.cuffed = player.cuffed;
    pp.vehicle = v;
    return pp;
  };
  const camera = gfx.camera;
  const dir = new THREE.Vector3();
  const view: TrafficView = { x: 0, y: 0, z: 0, fx: 0, fz: 1, cosHalfFov: 0.5 };
  const readView = (): TrafficView => {
    camera.getWorldDirection(dir);
    const len = Math.hypot(dir.x, dir.z) || 1;
    view.x = camera.position.x;
    view.y = camera.position.y;
    view.z = camera.position.z;
    view.fx = dir.x / len;
    view.fz = dir.z / len;
    const halfV = THREE.MathUtils.degToRad(camera.fov) / 2;
    const halfH = Math.atan(Math.tan(halfV) * camera.aspect);
    view.cosHalfFov = Math.cos(Math.min(Math.PI * 0.9, halfH + 0.25));
    return view;
  };

  const caps =
    quality.name === 'low'
      ? { cars: 3, officers: 6, helicopters: 2, scale: 0.7 }
      : quality.name === 'medium'
        ? { cars: 5, officers: 10, helicopters: 2, scale: 1 }
        : { cars: 6, officers: 14, helicopters: 2, scale: 1 };
  let pendingArrest: { timer: number; level: number; x: number; z: number } | null = null;
  const police = new PoliceManager({
    vehicles: vw.manager,
    npcs: vw.npcs,
    officers,
    combat: combat.world,
    physics,
    exits: vw.exits,
    bus,
    net: population.net,
    router,
    wanted,
    scene: gfx.scene,
    seed: params.seed,
    table: POLICE_RESPONSE,
    units: POLICE_UNITS,
    officerDef: officerById,
    vehicleDef: (id) => ALL_VEHICLES.find((d) => d.id === id),
    appearance: officerAppearance,
    sniper: weaponById('sniper') ?? null,
    evading: crimeById('evading'),
    skyline: createSkyline(model, waterLevel),
    sidewalks,
    player: readPlayer,
    view: readView,
    light: enemies.light,
    strips,
    heliMaterials,
    caps,
    ring: quality.nearRing,
    onArrest: () => startArrest(),
    patrolCars: () =>
      population.traffic.entries.filter((e) => e.vehicle.def.class === 'police').map((e) => e.vehicle),
    takeOver: (v) => population.traffic.handOver(v),
    // Seated officers are officers for combat too (shooting one is assaulting an officer).
    markOfficer: (npc) => {
      const t = combat.targetOf(npc);
      if (t) t.faction = 'police';
    },
  });
  scheduler.addFixed(officers.createFixedSystem());
  scheduler.addRender(officers.createRenderSystem());
  scheduler.addFixed(police.createFixedSystem());
  scheduler.addRender(police.createRenderSystem());
  // Combat cover for the AI includes stopped police cars already (vehicles are cover).

  // ---- witnesses ------------------------------------------------------------------------------------
  const witnessWorld: WitnessWorld = {
    observers: (x, z, radius, out) => {
      let n = 0;
      const r2 = radius * radius;
      const put = (
        id: number,
        kind: Observer['kind'],
        ex: number,
        ey: number,
        ez: number,
        yaw: number,
        fov: number,
      ) => {
        if (n >= out.length) return;
        const o = out[n++];
        o.id = id;
        o.kind = kind;
        o.x = ex;
        o.y = ey;
        o.z = ez;
        o.yaw = yaw;
        o.fov = fov;
      };
      for (const t of combat.world.targets.list) {
        if (t === playerTarget || !t.alive || t.down) continue;
        const q = t.view.root.position;
        if ((q.x - x) ** 2 + (q.z - z) ** 2 > r2) continue;
        const npc = (t as NpcTarget).npc;
        const seated = t.vehicleId >= 0;
        const kind = t.faction === 'police' ? 'police' : t.faction === 'civilian' ? 'civilian' : null;
        if (!kind) continue;
        put(
          t.id,
          kind,
          q.x,
          q.y + t.height * 0.93,
          q.z,
          npc.motor.yaw,
          seated ? Math.PI : PERCEPTION.peripheral,
        );
      }
      for (const v of vw.manager.vehicles) {
        if (v.def.class !== 'police' && v.def.class !== 'swat' && v.def.class !== 'armored') continue;
        if (!v.occupant) continue;
        const t = v.sim.body.translation();
        if ((t.x - x) ** 2 + (t.z - z) ** 2 > r2) continue;
        put(-1000 - v.id, 'police', t.x, t.y + v.def.height + 0.2, t.z, 0, Math.PI);
      }
      for (let i = 0; i < cameras.length; i++) {
        const c = cameras[i];
        if ((c.x - x) ** 2 + (c.z - z) ** 2 > r2) continue;
        put(-10 - i, 'camera', c.x, c.y, c.z, c.yaw, c.fov);
      }
      return n;
    },
    lineOfSight: (ax, ay, az, bx, by, bz) => {
      const v = playerVehicle();
      return combat.world.hitscan.clear(
        ax,
        ay,
        az,
        bx,
        by,
        bz,
        v ? v.sim.body : (playerTarget.body ?? undefined),
      );
    },
    light: enemies.light,
    able: (id, kind) => {
      if (kind !== 'civilian') return true;
      const t = combat.world.targets.get(id);
      return t !== undefined && t.alive && !t.down;
    },
  };
  const witnesses = new Witnesses(witnessWorld);
  const hud = new HeatHud(root);
  let serial = 0;
  const lastCrime = new Map<CrimeId, number>();
  let time = 0;
  const commit = (id: CrimeId, victim = -1): void => {
    if (!player.alive || player.cuffed || result.truce?.()) return;
    const def = crimeById(id);
    const repeat = time - (lastCrime.get(id) ?? -Infinity) < REPEAT;
    lastCrime.set(id, time);
    const p = readPlayer();
    const v = p.vehicle;
    const y = v ? p.y + v.def.height * 0.8 : p.y + (p.crouched ? 0.8 : 1.3);
    bus.emit('crime:committed', { crime: id, x: p.x, z: p.z });
    if (repeat && def.minLevel <= wanted.level) return;
    const e: CrimeEvent = {
      serial: ++serial,
      crime: def,
      x: p.x,
      y,
      z: p.z,
      crouched: p.crouched,
      speed: p.speed,
      victim,
    };
    const r = witnesses.check(e, rng);
    if (r.police) {
      wanted.commit(def, p.x, p.z, true);
      bus.emit('crime:witnessed', { crime: id, by: 'police', x: p.x, z: p.z });
    }
    if (r.calls > 0) {
      const pending = witnesses.pending[witnesses.pending.length - 1];
      bus.emit('crime:calling', { crime: id, witness: pending?.witness ?? -1, delay: pending?.timer ?? 0 });
    }
  };
  scheduler.addFixed({
    name: 'witnesses',
    phase: 'gameplay',
    fixedUpdate: (ctx) => {
      time += ctx.dt;
      witnesses.step(
        ctx.dt,
        (e, by) => {
          if (!player.alive || player.cuffed) return;
          wanted.commit(e.crime, e.x, e.z, false);
          bus.emit('crime:reported', { crime: e.crime.id, by, x: e.x, z: e.z });
          hud.message(by === 'camera' ? `Camera caught you: ${e.crime.label}` : `Reported: ${e.crime.label}`);
        },
        (p) => bus.emit('crime:callStopped', { crime: p.event.crime.id, witness: p.witness }),
      );
    },
  });

  // ---- crimes from gameplay events -------------------------------------------------------------------
  const stolen = new Set<number>();
  bus.on('combat:shot', ({ shooter }) => {
    if (shooter === playerTarget.id) commit('shotsFired');
  });
  /** Was a vehicle hit at (x, z) the player's car? (Impacts carry no attacker.) */
  const byPlayerCar = (x: number, z: number): boolean => {
    const v = playerVehicle();
    if (!v) return false;
    const p = v.sim.body.translation();
    return (p.x - x) ** 2 + (p.z - z) ** 2 < 8 * 8;
  };
  bus.on('combat:hit', ({ target, byPlayer, weapon, killed, x, z }) => {
    if (killed || weapon === 'debug') return;
    const t = combat.world.targets.get(target);
    if (!t || t === playerTarget) return;
    const officer = t.faction === 'police';
    if (weapon === 'vehicle') {
      // Run over by the player's car (people the crowd does not move: officers, drivers who ran).
      if (!byPlayerCar(x, z)) return;
      if (officer) police.provoke();
      commit(officer ? 'assaultOfficer' : 'hitAndRun', target);
      return;
    }
    if (!byPlayer) return;
    if (officer) {
      police.provoke();
      commit('assaultOfficer', target);
    } else commit(MELEE.has(weapon) ? 'assault' : 'shooting', target);
  });
  bus.on('combat:killed', ({ victim, byPlayer, weapon, victimIsPlayer, x, z }) => {
    if (victimIsPlayer || weapon === 'debug') return;
    if (weapon === 'vehicle' ? !byPlayerCar(x, z) : !byPlayer) return;
    const officer = combat.world.targets.get(victim)?.faction === 'police';
    if (officer) {
      police.provoke(40);
      commit('officerDown', victim);
    } else commit(weapon === 'vehicle' ? 'vehicularHomicide' : 'murder', victim);
  });
  bus.on('combat:explosion', ({ attacker }) => {
    if (attacker === playerTarget.id) commit('explosion');
  });
  bus.on('combat:fire', ({ attacker }) => {
    if (attacker === playerTarget.id) commit('arson');
  });
  bus.on('ped:hitByVehicle', ({ vehicle, killed }) => {
    if (driving.vehicle?.id !== vehicle || !player.seated) return;
    commit(killed ? 'vehicularHomicide' : 'hitAndRun');
  });
  bus.on('vehicle:windowSmashed', ({ vehicle }) => {
    stolen.add(vehicle);
    commit('carTheft');
  });
  bus.on('vehicle:entered', ({ vehicle, jacked }) => {
    const v = vw.manager.vehicles.find((c) => c.id === vehicle);
    if (wanted.level > 0 && !wanted.seen) wanted.switchedUnseen();
    if (jacked) {
      stolen.add(vehicle);
      commit('carjacking');
      return;
    }
    if (!v || stolen.has(vehicle)) return;
    const police = v.def.class === 'police' || v.def.class === 'swat' || v.def.class === 'armored';
    if (v.spot >= 0 || police) {
      stolen.add(vehicle);
      commit('carTheft');
    }
  });

  // ---- CUFFED ------------------------------------------------------------------------------------------
  function startArrest(): void {
    if (pendingArrest || !player.alive) return;
    const level = wanted.level;
    if (driving.busy) driving.forceExit();
    player.cuff();
    presentation.handsUp = true;
    const p = player.motor.position;
    const fine = arrestPenalty(level, POLICE_ECONOMY.finePerLevel, wallet.money).charge;
    handle.status.show('CUFFED', `Fine $${fine} · weapons confiscated`, 'arrest');
    bus.emit('player:arrested', { level, x: p.x, y: p.y, z: p.z });
    pendingArrest = { timer: ARREST.holdTime, level, x: p.x, z: p.z };
    wanted.clear('arrested');
    witnesses.clear();
  }
  const charge = (amount: number, reason: string): number => {
    const paid = wallet.pay(amount);
    if (paid > 0) bus.emit('player:money', { amount: -paid, balance: wallet.money, reason });
    return paid;
  };
  scheduler.addFixed({
    name: 'arrests',
    phase: 'gameplay',
    fixedUpdate: (ctx) => {
      const a = pendingArrest;
      if (!a) return;
      a.timer -= ctx.dt;
      if (a.timer > 0) return;
      pendingArrest = null;
      const penalty = arrestPenalty(a.level, POLICE_ECONOMY.finePerLevel, wallet.money);
      charge(penalty.charge, 'fine');
      if (penalty.loseWeapons) combat.player.inventory.clear();
      presentation.handsUp = false;
      police.clear();
      const station = nearestService(services, 'station', a.x, a.z);
      player.respawn(station ? { x: station.x, y: station.y, z: station.z, yaw: station.yaw } : undefined);
      hud.message(`Released from ${station?.def.name ?? 'HCPD'} · fined $${penalty.charge}`, 5);
    },
  });

  // ---- FLATLINED: the nearest hospital, a bill, no armour ---------------------------------------------
  let deathAt: { x: number; z: number } | null = null;
  bus.on('player:died', ({ x, z }) => {
    deathAt = { x, z };
  });
  handle.setRespawnPoint(() => {
    const at = deathAt ?? player.motor.position;
    const h = nearestService(services, 'hospital', at.x, at.z);
    return h ? { x: h.x, y: h.y, z: h.z, yaw: h.yaw } : handle.spawn;
  });
  bus.on('player:respawned', () => {
    if (!deathAt) return;
    const at = deathAt;
    deathAt = null;
    const penalty = deathPenalty(POLICE_ECONOMY.medicalBill, wallet.money);
    charge(penalty.charge, 'medical');
    if (penalty.loseArmor) player.vitals.armor = 0;
    wanted.clear('flatlined');
    witnesses.clear();
    police.clear();
    const h = nearestService(services, 'hospital', at.x, at.z);
    hud.message(`${h?.def.name ?? 'Hospital'} · bill $${penalty.charge}`, 5);
  });

  // ---- Fresh Coat ----------------------------------------------------------------------------------------
  let inBay: ServiceSpot | null = null;
  let resprays = 0;
  scheduler.addFixed({
    name: 'freshCoat',
    phase: 'gameplay',
    fixedUpdate: () => {
      const v = playerVehicle();
      if (!v || v.def.kind === 'boat' || !driving.driving) {
        inBay = null;
        return;
      }
      const t = v.sim.body.translation();
      let here: ServiceSpot | null = null;
      for (const s of services) {
        if (s.def.kind !== 'freshCoat') continue;
        if ((s.x - t.x) ** 2 + (s.z - t.z) ** 2 < FRESH_COAT.radius ** 2 && Math.abs(s.y - t.y) < 3) here = s;
      }
      if (here === inBay) return;
      inBay = here;
      if (!here || v.sim.speed > FRESH_COAT.maxSpeed) {
        if (here) hud.message('Fresh Coat: slow down to pull in');
        inBay = here && v.sim.speed > FRESH_COAT.maxSpeed ? null : here;
        return;
      }
      const level = wanted.level;
      const outcome = resprayOutcome(level, wanted.seen, wallet.money, POLICE_ECONOMY.freshCoatFee);
      if (outcome === 'seen') {
        hud.message('Fresh Coat: they saw you pull in. Lose them first.', 4);
        return;
      }
      if (outcome === 'broke') {
        hud.message(`Fresh Coat: $${POLICE_ECONOMY.freshCoatFee} needed`, 4);
        return;
      }
      charge(POLICE_ECONOMY.freshCoatFee, 'freshCoat');
      const palette =
        v.def.colours.length > 1 ? v.def.colours : [0x8c2d2d, 0x2f4f6f, 0xd9d4c7, 0x2d5a3c, 0x3a3a3f];
      const options = palette.filter((c) => c !== v.colour);
      const colour = options[rng.int(0, options.length)] ?? palette[0];
      vw.manager.repaint(v, colour);
      if (v.sim instanceof RaycastVehicle) for (const w of v.sim.wheels) w.flat = false;
      resprays++;
      if (outcome === 'cleared') {
        wanted.clear('freshCoat');
        witnesses.clear();
      }
      bus.emit('vehicle:resprayed', { vehicle: v.id, colour, heatCleared: outcome === 'cleared' });
      hud.message(
        outcome === 'cleared'
          ? `Fresh Coat: new paint, heat gone · $${POLICE_ECONOMY.freshCoatFee}`
          : `Fresh Coat: new paint · $${POLICE_ECONOMY.freshCoatFee}`,
        4,
      );
    },
  });

  // ---- HUD ---------------------------------------------------------------------------------------------
  const hudState: HeatHudState = {
    level: 0,
    seen: false,
    evade: 0,
    money: 0,
    arrest: 0,
    calls: 0,
    clock: '',
  };
  let clockMinute = -1;
  bus.on('wanted:changed', ({ level, previous, reason }) => {
    if (level < previous && reason === 'evaded')
      hud.message(level === 0 ? 'You lost them.' : 'The heat is cooling.');
  });
  bus.on('crime:calling', () => hud.message('A witness is calling HCPD — stop them or get away'));
  scheduler.addRender({
    name: 'heatHud',
    phase: 'ui',
    renderUpdate: (ctx) => {
      hudState.level = wanted.level;
      hudState.seen = wanted.seen;
      hudState.evade = wanted.stepTime > 0 ? wanted.evade / wanted.stepTime : 0;
      hudState.money = wallet.money;
      hudState.arrest = police.arrest.progress;
      hudState.calls = witnesses.calls;
      const minute = Math.floor(engine.timeOfDay.hours * 60);
      if (minute !== clockMinute) {
        clockMinute = minute;
        hudState.clock = engine.timeOfDay.format();
      }
      hud.update(hudState, ctx.frameSeconds);
    },
  });

  // ---- debug surface ----------------------------------------------------------------------------------
  commands.register({
    name: 'heat',
    usage: 'heat <0..6>',
    help: 'Set the heat level (the police know where the player is)',
    run: (args) => {
      const level = numberArg(args, 0, 'level');
      const p = readPlayer();
      wanted.force(level);
      wanted.sighting(p.x, p.z);
      return `Heat ${wanted.level}.`;
    },
  });
  commands.register({
    name: 'police',
    usage: 'police [on|off|clear|hold [on|off]]',
    help: 'Pause the police, remove every unit, or hold new units back (sightings and evasion go on)',
    run: (args) => {
      if (args[0] === 'clear') {
        police.clear();
        wanted.clear('debug');
        return 'Police cleared.';
      }
      if (args[0] === 'hold') {
        police.dispatching = !toggleArg(args, 1, !police.dispatching);
        return `Dispatch ${police.dispatching ? 'on' : 'held'}.`;
      }
      police.enabled = toggleArg(args, 0, police.enabled);
      officers.enabled = police.enabled;
      return `Police ${police.enabled ? 'on' : 'off'}.`;
    },
  });
  commands.register({
    name: 'crime',
    usage: `crime <${CRIMES.map((c) => c.id).join('|')}>`,
    help: 'Commit a crime where the player stands (witness checks run as usual)',
    run: (args) => {
      const id = (args[0] ?? '') as CrimeId;
      if (!CRIMES.some((c) => c.id === id)) throw new CommandError(`Unknown crime "${id}".`);
      commit(id);
      return `Crime ${id}: heat ${Math.round(wanted.heat)} (level ${wanted.level}), ${witnesses.pending.length} calls pending.`;
    },
  });
  commands.register({
    name: 'money',
    usage: 'money [amount]',
    help: 'Set the player’s cash',
    run: (args) => {
      if (args[0] !== undefined) wallet.money = Math.max(0, Math.round(numberArg(args, 0, 'amount')));
      return `$${wallet.money}`;
    },
  });
  commands.register({
    name: 'services',
    help: 'List police stations, hospitals and Fresh Coat shops',
    run: () =>
      JSON.stringify(
        services.map((s) => ({ kind: s.def.kind, name: s.def.name, x: Math.round(s.x), z: Math.round(s.z) })),
      ),
  });
  commands.register({
    name: 'freshcoat',
    usage: 'freshcoat [distance] [meridian|gantry|linden]',
    help: 'Put the player’s vehicle on the street `distance` m before a Fresh Coat bay (test fixture)',
    run: (args) => {
      const v = playerVehicle();
      if (!v) throw new CommandError('Get in a vehicle first.');
      const t = v.sim.body.translation();
      const district = args[1];
      const s = district
        ? (services.find((c) => c.def.kind === 'freshCoat' && c.def.district === district) ?? null)
        : nearestService(services, 'freshCoat', t.x, t.z);
      if (!s) throw new CommandError('No Fresh Coat in this city.');
      const back = numberArg(args, 0, 'distance', 16);
      const x = s.x - Math.sin(s.yaw) * back;
      const z = s.z - Math.cos(s.yaw) * back;
      v.sim.teleport(x, s.y + 0.4, z, s.yaw);
      return `${s.def.name} ahead (${back} m).`;
    },
  });
  commands.register({
    name: 'spikes',
    usage: 'spikes [distance]',
    help: 'Lay a spike strip across the road ahead of the player (test fixture)',
    run: (args) => {
      const p = readPlayer();
      const d = numberArg(args, 0, 'distance', 20);
      const v = p.vehicle;
      let fx = Math.sin(player.motor.yaw);
      let fz = Math.cos(player.motor.yaw);
      if (v) {
        const q = v.sim.body.rotation();
        fx = 2 * (q.x * q.z + q.w * q.y);
        fz = 1 - 2 * (q.x * q.x + q.y * q.y);
        const len = Math.hypot(fx, fz) || 1;
        fx /= len;
        fz /= len;
      }
      const s = strips.add(p.x + fx * d, p.y, p.z + fz * d, -fz, fx, 7);
      return `Spike strip ${s.id} at ${d} m.`;
    },
  });
  commands.register({
    name: 'roadblock',
    usage: 'roadblock [distance]',
    help: 'Set up a roadblock with a spike strip on the road ahead of the player’s vehicle (test fixture)',
    run: (args) => {
      const p = readPlayer();
      if (!p.vehicle) throw new CommandError('Get in a vehicle first.');
      // Line the vehicle up with its lane first (a straight run at the block).
      const loc = emptyLocation();
      const q = p.vehicle.sim.body.rotation();
      const hx = 2 * (q.x * q.z + q.w * q.y);
      const hz = 1 - 2 * (q.x * q.x + q.y * q.y);
      if (!router.locate(p.x, p.z, 12, loc, hx, hz, false) && !router.locate(p.x, p.z, 25, loc, 0, 0, false))
        throw new CommandError('No road here.');
      const lp = { x: 0, y: 0, z: 0, dx: 0, dz: 1 };
      population.net.sample(loc.lane, loc.s, lp);
      p.vehicle.sim.teleport(lp.x, lp.y + 0.4, lp.z, Math.atan2(lp.dx, lp.dz));
      const d = numberArg(args, 0, 'distance', 60);
      // The teleport takes effect at the next step: plan from the lane point.
      pp.x = lp.x;
      pp.z = lp.z;
      pp.vx = lp.dx;
      pp.vz = lp.dz;
      pp.speed = 1;
      if (!police.roadblockAhead(pp, d, true)) throw new CommandError('No site for a roadblock ahead.');
      const b = police.roadblocks[police.roadblocks.length - 1];
      // A straight run-up: the vehicle 22 m before the strip, pointing along the road at it.
      const strip = b?.strip;
      if (b && strip) {
        const bx = strip.x - b.plan.dx * 22;
        const bz = strip.z - b.plan.dz * 22;
        const hit = createRayHit();
        if (physics.castRay(bx, strip.y + 4, bz, 0, -1, 0, 10, hit, interactionGroups(0xffff, Group.WORLD)))
          p.vehicle.sim.teleport(bx, hit.y + 0.4, bz, Math.atan2(b.plan.dx, b.plan.dz));
      }
      return `Roadblock at (${b?.plan.x.toFixed(0)}, ${b?.plan.z.toFixed(0)}), ${b?.cars.length} cars, strip ${b?.strip ? 'yes' : 'no'}.`;
    },
  });
  probes.register('police', () => ({
    ...police.describe(),
    money: wallet.money,
    cuffed: player.cuffed,
    witnesses: {
      pending: witnesses.pending.map((p) => ({ crime: p.event.crime.id, kind: p.kind, timer: p.timer })),
      totals: { ...witnesses.totals },
    },
    cctv: cameras.length,
    resprays,
    message: hud.messageText,
  }));
  probes.register('services', () =>
    services.map((s) => ({ kind: s.def.kind, name: s.def.name, x: s.x, y: s.y, z: s.z, yaw: s.yaw })),
  );
  engine.overlayLines.push(() => {
    if (wanted.level === 0 && police.cars.length === 0 && police.officers.length === 0) return '';
    const u = police.describe()['units'] as Record<string, number>;
    return `police L${wanted.level}${wanted.seen ? ' seen' : ' search'} heat ${Math.round(wanted.heat)} evade ${wanted.evade.toFixed(1)}/${wanted.stepTime}  cars ${u['cruisers']}+${u['swat']}+${u['armored']}  officers ${u['officers']}  heli ${u['helicopters']}  blocks ${u['roadblocks']}  arrest ${police.arrest.progress.toFixed(2)}`;
  });
  const result: PoliceHandle = {
    manager: police,
    officers,
    wanted,
    wallet,
    router,
    raiseHeat: (level) => {
      if (wanted.level >= level) return;
      const p = readPlayer();
      wanted.force(level, 'mission');
      wanted.sighting(p.x, p.z);
    },
    clearHeat: (reason) => {
      wanted.clear(reason);
      witnesses.clear();
      police.clear();
    },
    pay: (amount, reason) => {
      if (amount <= 0) return;
      wallet.add(amount);
      bus.emit('player:money', { amount, balance: wallet.money, reason });
    },
    charge,
    services,
    message: (text, seconds) => hud.message(text, seconds),
    truce: null,
  };
  return result;
}
