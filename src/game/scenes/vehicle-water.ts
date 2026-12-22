import type { NpcManager } from '../../characters/npc/npc-character';
import type { EventBus, GameEvents } from '../../core/events';
import type { Rng } from '../../core/rng';
import type { FixedSystem, RenderSystem } from '../../ecs/scheduler';
import { PARTICLES, type ParticleSystem } from '../../rendering/particles/particle-system';
import type { VehicleInstance, VehicleManager } from '../../vehicles/vehicle-manager';

/** Tuning of what water does to vehicles and the people in them (beyond the hull physics). */
export const VEHICLE_WATER = {
  /** Seconds with the cabin under water before the people still inside drown. */
  occupantsDrownAfter: 2.5,
  /** Splash particles per m/s of entry speed (capped), and the spray share. */
  splashPerSpeed: 9,
  splashMax: 140,
  /** Foam flecks per second around a flooding hull at the surface, bubbles per second below. */
  foamRate: 26,
  bubbleRate: 40,
  /** Bubbles rise ~2.6 m in their life: only emitted this deep, so none pop out above the surface. */
  bubbleDepth: 2.8,
} as const;

/**
 * Vehicles in the water, game side: `vehicle:splashed` + spray when one hits the surface,
 * `vehicle:drowned` when the water reaches its engine, NPCs drowning in a flooded cabin, and
 * foam / rising air bubbles while a hull fills. The physics (buoyancy, flooding) is `HullWater`.
 */
export function createVehicleWaterSystems(
  manager: VehicleManager,
  npcs: NpcManager,
  smoke: ParticleSystem,
  bus: EventBus<GameEvents>,
  rng: Rng,
): { fixed: FixedSystem; render: RenderSystem } {
  /** Splash entries already reported, per vehicle id. */
  const splashes = new Map<number, number>();
  const drowned = new Set<number>();
  manager.listeners.removed.push((v) => {
    splashes.delete(v.id);
    drowned.delete(v.id);
  });

  const splash = (v: VehicleInstance, speed: number): void => {
    const p = v.sim.body.translation();
    const level = manager.water.waterLevel;
    bus.emit('vehicle:splashed', { vehicle: v.id, x: p.x, y: level, z: p.z, speed });
    const lv = v.sim.body.linvel();
    const n = Math.min(VEHICLE_WATER.splashMax, Math.round(speed * VEHICLE_WATER.splashPerSpeed));
    const half = Math.max(v.def.length, v.def.width) * 0.5;
    const up = Math.min(9, 1.5 + speed * 0.45);
    for (let i = 0; i < n; i++) {
      const a = rng.range(0, Math.PI * 2);
      const r = rng.range(0.3, 1) * half;
      const out = rng.range(0.6, 1.8) + speed * 0.12;
      smoke.emit(
        p.x + Math.sin(a) * r,
        level + 0.1,
        p.z + Math.cos(a) * r,
        Math.sin(a) * out + lv.x * 0.25,
        up * rng.range(0.5, 1.1),
        Math.cos(a) * out + lv.z * 0.25,
        i % 4 === 0 ? PARTICLES.spray : PARTICLES.splash,
      );
    }
  };

  const drownOccupants = (v: VehicleInstance): void => {
    const occupant = v.occupant;
    if (occupant?.alive) {
      occupant.health = 0;
      occupant.slump();
    }
    for (const npc of npcs.npcs) {
      if (npc.vehicleId !== v.id || !npc.seat || !npc.alive) continue;
      npc.health = 0;
      npc.slump();
    }
  };

  const fixed: FixedSystem = {
    name: 'vehicleWater',
    phase: 'postPhysics',
    fixedUpdate: () => {
      for (const v of manager.vehicles) {
        const w = v.sim.water;
        if (w.entries !== (splashes.get(v.id) ?? 0)) {
          splashes.set(v.id, w.entries);
          splash(v, w.entrySpeed);
        }
        if (w.drowned && !drowned.has(v.id)) {
          drowned.add(v.id);
          bus.emit('vehicle:drowned', { vehicle: v.id });
        }
        if (w.cabinUnder > VEHICLE_WATER.occupantsDrownAfter) drownOccupants(v);
      }
    },
  };

  const foamCarry = new Map<number, number>();
  manager.listeners.removed.push((v) => foamCarry.delete(v.id));
  const render: RenderSystem = {
    name: 'vehicleWaterFx',
    phase: 'ui',
    renderUpdate: (ctx) => {
      const dt = ctx.frameSeconds;
      if (dt <= 0) return;
      const level = manager.water.waterLevel;
      for (const v of manager.vehicles) {
        const w = v.sim.water;
        if (v.def.kind === 'boat' || w.submerged <= 0.02 || w.flooded >= 0.985) continue;
        const p = v.view.root.position;
        // Air still leaving the hull: more while it is fuller of air.
        const air = 1 - w.flooded;
        const top = p.y + v.def.height;
        const under = level - top;
        const rate = under > VEHICLE_WATER.bubbleDepth ? VEHICLE_WATER.bubbleRate : VEHICLE_WATER.foamRate;
        let carry = (foamCarry.get(v.id) ?? 0) + rate * air * dt;
        const half = v.def.length * 0.4;
        const side = v.def.width * 0.45;
        while (carry >= 1) {
          carry -= 1;
          const ox = rng.range(-side, side);
          const oz = rng.range(-half, half);
          if (under > VEHICLE_WATER.bubbleDepth) {
            smoke.emit(p.x + ox, top + 0.1, p.z + oz, 0, rng.range(0.3, 1), 0, PARTICLES.bubble);
          } else {
            smoke.emit(
              p.x + ox * 1.3,
              level + 0.03,
              p.z + oz * 1.2,
              rng.range(-0.3, 0.3),
              0,
              rng.range(-0.3, 0.3),
              PARTICLES.foam,
            );
          }
        }
        foamCarry.set(v.id, carry);
      }
    },
  };
  return { fixed, render };
}
