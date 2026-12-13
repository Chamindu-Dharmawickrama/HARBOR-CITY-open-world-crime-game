import { beforeAll, describe, expect, it } from 'vitest';
import { placeSafehouses, placeShops, sidewalkNear } from '../economy/places';
import { generateCity, type CityModel } from '../world/gen/city-layout';
import { generateParkingSpots } from '../world/gen/parking';
import { CITY } from './city';
import { ARMS_ITEMS, DROPS, ECONOMY, OUTFITS, PICKUP_PLACEMENTS, SAFEHOUSES, SHOPS } from './economy';
import { MISSIONS } from './missions/catalog';
import { WEAPONS } from './weapons';

const weaponIds = new Set(WEAPONS.map((w) => w.id));
const missionIds = new Set(MISSIONS.map((m) => m.id));

describe('economy content', () => {
  it('sells real weapons, with ammo only for weapons that use it', () => {
    const ids = new Set<string>();
    for (const item of ARMS_ITEMS) {
      expect(ids.has(item.id), item.id).toBe(false);
      ids.add(item.id);
      expect(item.price, item.id).toBeGreaterThan(0);
      if (item.kind === 'weapon' || item.kind === 'ammo') {
        expect(weaponIds.has(item.weapon), item.weapon).toBe(true);
        if (item.unlock) expect(missionIds.has(item.unlock), item.unlock).toBe(true);
        const def = WEAPONS.find((w) => w.id === item.weapon);
        if (item.kind === 'ammo') {
          expect(def?.ammo, item.id).not.toBeNull();
          expect(item.rounds).toBeGreaterThan(0);
          // Every ammo pack has its weapon on sale too.
          expect(ARMS_ITEMS.some((w) => w.kind === 'weapon' && w.weapon === item.weapon)).toBe(true);
        }
        if (def && def.ammo !== null) expect(item.rounds).toBeLessThanOrEqual(def.maxAmmo);
      }
    }
    expect(ARMS_ITEMS.some((i) => i.kind === 'armor')).toBe(true);
  });

  it('has unique outfits, starting with the free arrival clothes', () => {
    expect(OUTFITS[0]?.id).toBe('');
    expect(OUTFITS[0]?.price).toBe(0);
    expect(new Set(OUTFITS.map((o) => o.id)).size).toBe(OUTFITS.length);
    for (const o of OUTFITS.slice(1)) expect(o.price, o.id).toBeGreaterThan(0);
  });

  it('has one safehouse per district and both kinds of shop', () => {
    expect(new Set(SAFEHOUSES.map((s) => s.district))).toEqual(new Set(['meridian', 'gantry', 'linden']));
    expect(new Set(SHOPS.map((s) => s.id)).size).toBe(SHOPS.length);
    expect(SHOPS.some((s) => s.kind === 'arms')).toBe(true);
    expect(SHOPS.some((s) => s.kind === 'clothes')).toBe(true);
  });

  it('uses sane pickups and drops', () => {
    for (const p of PICKUP_PLACEMENTS) {
      expect(p.respawn).toBeGreaterThan(10);
      if (p.kind === 'weapon') expect(weaponIds.has(p.weapon ?? ''), p.weapon).toBe(true);
      else expect(p.amount).toBeGreaterThan(0);
    }
    expect(DROPS.civilianCash.min).toBeLessThanOrEqual(DROPS.civilianCash.max);
    expect(DROPS.fighterCash.min).toBeLessThanOrEqual(DROPS.fighterCash.max);
    expect(ECONOMY.startingCash).toBeGreaterThan(0);
  });

  describe('in the default city', () => {
    let model: CityModel;
    beforeAll(() => {
      model = generateCity(CITY, 74613);
    }, 60_000);

    it('places every shop near its spot', () => {
      const placed = placeShops(SHOPS, model.layout);
      expect(placed).toHaveLength(SHOPS.length);
      for (const s of placed)
        expect(Math.hypot(s.x - s.def.near.x, s.z - s.def.near.z), s.def.id).toBeLessThan(80);
    });

    it('places every safehouse with a garage bay close to its door', () => {
      const parking = generateParkingSpots(model.layout, model.terrain);
      const placed = placeSafehouses(SAFEHOUSES, model.layout, parking);
      expect(placed).toHaveLength(SAFEHOUSES.length);
      for (const s of placed) {
        expect(Math.hypot(s.door.x - s.def.near.x, s.door.z - s.def.near.z), s.def.id).toBeLessThan(80);
        expect(s.bay, s.def.id).not.toBeNull();
        if (s.bay) expect(Math.hypot(s.bay.x - s.door.x, s.bay.z - s.door.z)).toBeLessThan(70);
      }
      expect(new Set(placed.map((s) => s.bay?.spot)).size).toBe(placed.length);
    });

    it('finds a sidewalk for every pickup', () => {
      for (const p of PICKUP_PLACEMENTS) {
        const spot = sidewalkNear(model.layout, p.near.x, p.near.z);
        expect(spot, `${p.kind} ${p.near.x},${p.near.z}`).not.toBeNull();
        if (spot) expect(Math.hypot(spot.x - p.near.x, spot.z - p.near.z)).toBeLessThan(80);
      }
    });
  });
});
