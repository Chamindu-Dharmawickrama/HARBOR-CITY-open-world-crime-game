import * as THREE from 'three';
import { beforeAll, describe, expect, it } from 'vitest';
import { buildClipLibrary } from '../characters/anim/clip-library';
import { NpcManager } from '../characters/npc/npc-character';
import { randomAppearance } from '../characters/rig/appearance';
import { createCharacterMaterial } from '../characters/rig/character-mesh';
import { ANIMATION_CLIPS, PROCEDURAL_MOTION } from '../content/animations';
import { PARKING_RULES } from '../content/parking';
import { ALL_VEHICLES } from '../content/vehicles';
import { EventBus, type GameEvents } from '../core/events';
import { Rng } from '../core/rng';
import { World } from '../ecs/world';
import { PhysicsWorld } from '../physics/physics-world';
import { loadRapier, type Rapier } from '../physics/rapier';
import { ParticleSystem } from '../rendering/particles/particle-system';
import type { ParkingSpot } from '../world/gen/parking';
import { createVehicleMaterials } from './body/vehicle-materials';
import { DAMAGE, VehicleDamage } from './damage/vehicle-damage';
import { ExitSpots } from './recovery/exit-spots';
import { ParkedVehicles } from './parked/parked-vehicles';
import { RaycastVehicle } from './sim/raycast-vehicle';
import type { VehicleDef } from './vehicle-def';
import { VehicleManager, type VehicleInstance } from './vehicle-manager';

const DT = 1 / 60;
let rapier: Rapier;
beforeAll(async () => {
  rapier = await loadRapier();
});

function def(id: string): VehicleDef {
  const d = ALL_VEHICLES.find((v) => v.id === id);
  if (!d) throw new Error(id);
  return d;
}

function setup(): {
  physics: PhysicsWorld;
  manager: VehicleManager;
  damage: VehicleDamage;
  npcs: NpcManager;
  bus: EventBus<GameEvents>;
  events: string[];
  step: (seconds: number) => void;
} {
  const physics = new PhysicsWorld(rapier);
  physics.createFixedBox({ halfExtents: [400, 1, 400], position: [0, -1, 0] });
  physics.createFixedBox({ halfExtents: [10, 2, 0.5], position: [0, 2, 80] }); // crash wall
  physics.world.step();
  const world = new World(4096);
  const scene = new THREE.Scene();
  const water = { waterLevel: -20, isWater: () => false };
  const manager = new VehicleManager(physics, world, scene, createVehicleMaterials(), water);
  const bus = new EventBus<GameEvents>();
  const events: string[] = [];
  for (const type of ['vehicle:impact', 'vehicle:onFire', 'vehicle:exploded', 'vehicle:damaged'] as const) {
    bus.on(type, () => events.push(type));
  }
  const damage = new VehicleDamage(
    physics,
    manager,
    scene,
    new ParticleSystem(64, false, 'smoke'),
    new ParticleSystem(64, true, 'glow'),
    bus,
    new Rng('test'),
  );
  const npcs = new NpcManager(
    physics,
    water,
    world,
    scene,
    buildClipLibrary(ANIMATION_CLIPS, PROCEDURAL_MOTION),
    createCharacterMaterial(),
  );
  const fixedVehicles = manager.createFixedSystem();
  const fixedDamage = damage.createFixedSystem();
  let tick = 0;
  const step = (seconds: number): void => {
    for (let i = 0; i < Math.round(seconds / DT); i++) {
      tick++;
      const ctx = { dt: DT, tick, time: tick * DT };
      fixedVehicles.fixedUpdate(ctx);
      physics.step();
      fixedDamage.fixedUpdate(ctx);
      bus.flush();
    }
  };
  return { physics, manager, damage, npcs, bus, events, step };
}

function rig(v: VehicleInstance): RaycastVehicle {
  if (!(v.sim instanceof RaycastVehicle)) throw new Error(`${v.def.id} is not a road vehicle`);
  return v.sim;
}

/** Held with the engine running: first gear, idle revs, no throttle, every wheel still. */
function expectIdlingAtRest(v: VehicleInstance): void {
  const sim = rig(v);
  expect(sim.drivetrain.gear, v.def.id).toBeGreaterThan(0);
  expect(sim.telemetry.throttle, v.def.id).toBe(0);
  expect(sim.rpm, v.def.id).toBeLessThan(v.def.engine.idleRpm * 1.05);
  for (const w of sim.wheels) expect(Math.abs(w.omega), v.def.id).toBeLessThan(0.1);
  expect(Math.abs(sim.telemetry.forwardSpeed), v.def.id).toBeLessThan(0.05);
}

describe('vehicles in the world (Rapier)', () => {
  it('a parked car settles on its wheels, holds still and goes to sleep', () => {
    const { manager, step } = setup();
    const v = manager.spawn(def('meridian'), 0, 0.1, 0, 0);
    const start = v.sim.body.translation();
    const x0 = start.x;
    const z0 = start.z;
    step(4);
    const t = v.sim.body.translation();
    expect(Math.hypot(t.x - x0, t.z - z0)).toBeLessThan(0.05);
    expect(t.y).toBeGreaterThan(-0.05);
    expect(t.y).toBeLessThan(0.1);
    expect(v.sim.body.isSleeping()).toBe(true);
    expect(v.engineHealth).toBe(v.def.durability);
  });

  // Mission cars wait at the kerb with a driver and the engine running; the player steps out of
  // a running car. Held by the brakes, they once engaged arcade reverse and drove against the
  // handbrake: engine at the limiter, a rear wheel spinning (RWD), the car backing away (FWD).
  it('a held car with its engine running idles with every wheel still (RWD, FWD, AWD)', () => {
    const { manager, step } = setup();
    const cars = ['brakker', 'meridian', 'brisa', 'vireo'].map((id, i) =>
      manager.spawn(def(id), i * 20 - 30, 0.1, -40, 0, { engineOn: true }),
    );
    step(1);
    const start = cars.map((v) => ({ ...v.sim.body.translation() }));
    step(4);
    cars.forEach((v, i) => {
      expectIdlingAtRest(v);
      const t = v.sim.body.translation();
      expect(Math.hypot(t.x - start[i].x, t.z - start[i].z), v.def.id).toBeLessThan(0.02);
    });
  });

  it('a car left in reverse gear holds still instead of reversing away', () => {
    const { manager, step } = setup();
    const cars = ['brisa', 'brakker'].map((id, i) =>
      manager.spawn(def(id), i * 20, 0.1, -40, 0, { engineOn: true }),
    );
    for (const v of cars) rig(v).drivetrain.shiftTo(-1);
    step(3);
    cars.forEach((v, i) => {
      expectIdlingAtRest(v);
      const t = v.sim.body.translation();
      expect(Math.hypot(t.x - i * 20, t.z + 40), v.def.id).toBeLessThan(0.05);
    });
  });

  it('the player reverses a parked car, bails out: it coasts to a stop and stays there', () => {
    const { manager, step } = setup();
    const v = manager.spawn(def('brisa'), 0, 0.1, 0, 0); // parked: engine off, held
    step(1);
    // The player gets in and holds the brake: arcade reverse.
    v.driver = 'player';
    v.sim.engineOn = true;
    const c = v.sim.controls;
    c.allowReverse = true;
    c.throttle = 0;
    c.brake = 1;
    c.handbrake = false;
    step(2.5);
    expect(rig(v).drivetrain.gear).toBe(-1);
    expect(v.sim.telemetry.forwardSpeed).toBeLessThan(-2);
    // Out at speed, still in reverse gear, engine running.
    v.driver = 'none';
    step(12);
    expectIdlingAtRest(v);
    const t0 = { ...v.sim.body.translation() };
    step(2);
    const t = v.sim.body.translation();
    expect(Math.hypot(t.x - t0.x, t.z - t0.z)).toBeLessThan(0.02);
  });

  it('a hard crash dents the body and hurts the engine, but one crash is never fatal', () => {
    const { manager, step, events } = setup();
    const v = manager.spawn(def('meridian'), 0, 0.1, 0, 0);
    v.driver = 'player';
    v.sim.engineOn = true;
    v.sim.controls.throttle = 1;
    v.sim.controls.brake = 0;
    v.sim.controls.handbrake = false;
    step(8);
    expect(events).toContain('vehicle:impact');
    expect(v.view.hasOwnGeometry).toBe(true);
    expect(v.engineHealth).toBeLessThan(v.def.durability * 0.95);
    expect(v.engineHealth).toBeGreaterThanOrEqual(v.def.durability * (1 - DAMAGE.maxCrash) - 1);
    expect(v.wrecked).toBe(false);
    expect(v.view.glass).not.toBe('intact');
  });

  it('a car with a small frailty feels that share of the same crash', () => {
    const lost = (frailty: number): number => {
      const { manager, step } = setup();
      const v = manager.spawn(def('meridian'), 0, 0.1, 0, 0);
      v.frailty = frailty;
      v.driver = 'player';
      v.sim.engineOn = true;
      v.sim.controls.throttle = 1;
      v.sim.controls.brake = 0;
      v.sim.controls.handbrake = false;
      step(8);
      return v.def.durability - v.engineHealth;
    };
    const full = lost(1);
    const story = lost(0.35);
    expect(full).toBeGreaterThan(50);
    expect(story).toBeGreaterThan(0);
    expect(story).toBeLessThan(full * 0.6);
  });

  it('spawning on top of another vehicle does no damage (spawn grace)', () => {
    const { manager, step } = setup();
    const a = manager.spawn(def('brisa'), 30, 0.1, 0, 0);
    const b = manager.spawn(def('brisa'), 30.5, 0.6, 0.5, 0.3);
    step(1);
    expect(a.engineHealth).toBe(a.def.durability);
    expect(b.engineHealth).toBe(b.def.durability);
  });

  it('a burning engine explodes after the fuse; the blast pushes and damages neighbours', () => {
    const { manager, damage, step, events } = setup();
    const v = manager.spawn(def('meridian'), -40, 0.1, 0, 0);
    const near = manager.spawn(def('brisa'), -37, 0.1, 0, 0); // parked alongside
    const nearStart = near.sim.body.translation().x;
    const far = manager.spawn(def('brisa'), -40, 0.1, 60, 0);
    step(2);
    damage.damage(v, v.def.durability * 0.9);
    expect(v.onFire).toBe(true);
    step(DT);
    expect(events).toContain('vehicle:onFire');
    step(DAMAGE.fuse + 0.5);
    expect(v.wrecked).toBe(true);
    expect(damage.explosions).toBeGreaterThanOrEqual(1);
    expect(events).toContain('vehicle:exploded');
    expect(v.view.burnt).toBe(true);
    expect(near.engineHealth).toBeLessThan(near.def.durability * 0.6);
    expect(near.sim.body.translation().x).toBeGreaterThan(nearStart + 0.3); // shoved away
    expect(far.engineHealth).toBe(far.def.durability);
  });

  it('repair restores health, glass and dents', () => {
    const { manager, damage, step } = setup();
    const v = manager.spawn(def('meridian'), 0, 0.1, 0, 0);
    v.driver = 'player';
    v.sim.engineOn = true;
    v.sim.controls.throttle = 1;
    v.sim.controls.brake = 0;
    v.sim.controls.handbrake = false;
    step(8);
    damage.repair(v);
    expect(v.engineHealth).toBe(v.def.durability);
    expect(v.view.glass).toBe('intact');
  });

  it('parked vehicles: deterministic per spot, spawn near the centre within the budget, leave when far', () => {
    const { manager, physics, npcs, step } = setup();
    const spots: ParkingSpot[] = [];
    const exits = new ExitSpots(physics, { waterLevel: -20, isWater: () => false });
    for (let i = 0; i < 40; i++)
      spots.push({ index: i, kind: 'curb', district: 'meridian', x: -100 + i * 7, y: 0, z: -60, yaw: 0 });
    const make = (): ParkedVehicles =>
      new ParkedVehicles(
        spots,
        ALL_VEHICLES,
        PARKING_RULES,
        manager,
        physics,
        npcs,
        exits,
        42,
        randomAppearance,
        {
          maxVehicles: 6,
          spawnRadius: 120,
          despawnRadius: 160,
          solidRadius: 260,
          minSpawnDistance: 0,
        },
      );
    const parked = make();
    const plans = spots.map((s) => parked.plan(s)?.def.id ?? null);
    expect(spots.map((s) => make().plan(s)?.def.id ?? null)).toEqual(plans);
    expect(plans.filter((p) => p !== null).length).toBeGreaterThan(5);
    for (let i = 0; i < 10; i++) parked.update(0, -60, 1);
    expect(parked.parkedCount).toBe(6);
    step(2);
    parked.update(5000, 5000, 1);
    expect(parked.parkedCount).toBe(0);
    expect(manager.vehicles).toHaveLength(0);
  });
});
