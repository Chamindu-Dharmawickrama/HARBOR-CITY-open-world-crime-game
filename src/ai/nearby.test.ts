import { describe, expect, it } from 'vitest';
import type { NpcCharacter } from '../characters/npc/npc-character';
import type { NpcManager } from '../characters/npc/npc-manager';
import { Rng } from '../core/rng';
import type { VehicleInstance, VehicleManager } from '../vehicles/vehicle-manager';
import { Nearby } from './nearby';

describe('who is near', () => {
  it('finds the same people as looking at everybody, for any radius', () => {
    const rng = new Rng('nearby');
    const npcs = Array.from({ length: 300 }, () => ({
      seat: null,
      feet: { x: rng.range(-90, 90), y: 0, z: rng.range(-90, 90) },
    })) as unknown as NpcCharacter[];
    const cars = Array.from({ length: 200 }, () => {
      const at = { x: rng.range(-90, 90), y: 0, z: rng.range(-90, 90) };
      return { at, sim: { body: { translation: () => at } } };
    });
    const vehicles = cars as unknown as VehicleInstance[];
    const nearby = new Nearby({ npcs } as NpcManager, { vehicles } as VehicleManager);
    nearby.refresh(1);
    const people: NpcCharacter[] = [];
    const found: VehicleInstance[] = [];
    for (let i = 0; i < 200; i++) {
      const x = rng.range(-100, 100);
      const z = rng.range(-100, 100);
      const r = rng.range(0.5, 40);
      const near = (p: { x: number; z: number }): boolean => Math.hypot(p.x - x, p.z - z) <= r;
      nearby.peopleWithin(x, z, r, people);
      expect(new Set(people)).toEqual(new Set(npcs.filter((n) => near(n.feet))));
      expect(people).toHaveLength(new Set(people).size);
      nearby.vehiclesWithin(x, z, r, found);
      expect(found).toHaveLength(cars.filter((c) => near(c.at)).length);
    }
  });
});
