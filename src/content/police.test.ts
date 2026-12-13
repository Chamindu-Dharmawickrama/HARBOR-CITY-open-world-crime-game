import { describe, expect, it } from 'vitest';
import { officersShoot, responseFor } from '../police/dispatch';
import type { CrimeId } from '../police/crime-def';
import { CITY } from './city';
import { CRIMES } from './crimes';
import { ECONOMY } from './economy';
import { POLICE_ECONOMY, POLICE_OFFICERS, POLICE_RESPONSE, POLICE_UNITS, SERVICES } from './police';
import { ALL_VEHICLES } from './vehicles';
import { WEAPONS } from './weapons';

const ALL_CRIMES: readonly CrimeId[] = [
  'assault',
  'shotsFired',
  'shooting',
  'murder',
  'carTheft',
  'carjacking',
  'hitAndRun',
  'vehicularHomicide',
  'explosion',
  'arson',
  'assaultOfficer',
  'officerDown',
  'evading',
];

describe('crime catalogue', () => {
  it('lists every crime once with sane heat and levels', () => {
    expect(CRIMES.map((c) => c.id).sort()).toEqual([...ALL_CRIMES].sort());
    for (const c of CRIMES) {
      expect(c.heat).toBeGreaterThan(0);
      expect(c.minLevel).toBeGreaterThanOrEqual(1);
      expect(c.minLevel).toBeLessThanOrEqual(6);
      expect(c.label.length).toBeGreaterThan(3);
    }
    const heat = (id: CrimeId): number => CRIMES.find((c) => c.id === id)?.heat ?? 0;
    // Worse crimes carry more heat.
    expect(heat('murder')).toBeGreaterThan(heat('shooting'));
    expect(heat('shooting')).toBeGreaterThan(heat('assault'));
    expect(heat('officerDown')).toBeGreaterThan(heat('assaultOfficer'));
    expect(heat('carjacking')).toBeGreaterThan(heat('carTheft'));
  });
});

describe('HCPD content', () => {
  it('officers carry existing weapons and units use existing vehicles and officers', () => {
    const weapons = new Set(WEAPONS.map((w) => w.id));
    const officers = new Set(POLICE_OFFICERS.map((o) => o.id));
    expect(officers.size).toBe(POLICE_OFFICERS.length);
    for (const o of POLICE_OFFICERS) {
      expect(weapons.has(o.weapon)).toBe(true);
      expect(o.surrenders).toBe(false);
    }
    for (const unit of [POLICE_UNITS.cruiser, POLICE_UNITS.swat, POLICE_UNITS.armored]) {
      const def = ALL_VEHICLES.find((v) => v.id === unit.vehicle);
      expect(def?.kind).toBe('car');
      if (unit !== POLICE_UNITS.armored) expect(def?.lightBar).toBe(true);
      for (const id of unit.crew) expect(officers.has(id)).toBe(true);
    }
    for (const id of [...POLICE_UNITS.foot, ...POLICE_UNITS.roadblock]) expect(officers.has(id)).toBe(true);
    expect(ALL_VEHICLES.find((v) => v.id === POLICE_UNITS.swat.vehicle)?.class).toBe('swat');
    expect(ALL_VEHICLES.find((v) => v.id === POLICE_UNITS.armored.vehicle)?.class).toBe('armored');
  });

  it('every level adds the units the plan lists', () => {
    const r = POLICE_RESPONSE;
    expect(r.length).toBe(7);
    expect(r[0].footCops + r[0].cruisers).toBe(0);
    expect(r[1].footCops).toBeGreaterThan(0);
    expect(r[1].cruisers).toBeGreaterThan(0);
    expect(r[1].engagement).toBe('arrest');
    expect(r[2].pursuit).toBe(true);
    expect(r[3].roadblocks).toBeGreaterThan(0);
    expect(r[3].spikes).toBe(true);
    expect(r[4].swatVans).toBeGreaterThan(0);
    expect(r[4].helicopters).toBeGreaterThan(0);
    expect(r[5].helicopters).toBeGreaterThan(r[4].helicopters);
    expect(r[5].sniper).toBe(true);
    expect(r[6].armoredTrucks).toBeGreaterThan(0);
    // Nothing disappears on the way up.
    for (let l = 2; l <= 6; l++) {
      expect(r[l].roadblocks).toBeGreaterThanOrEqual(r[l - 1].roadblocks);
      expect(r[l].helicopters).toBeGreaterThanOrEqual(r[l - 1].helicopters);
    }
  });

  it('scaled responses keep at least one of every unit type a level lists', () => {
    for (let l = 0; l <= 6; l++) {
      const full = responseFor(POLICE_RESPONSE, l);
      const low = responseFor(POLICE_RESPONSE, l, 0.5);
      for (const k of [
        'footCops',
        'cruisers',
        'roadblocks',
        'swatVans',
        'helicopters',
        'armoredTrucks',
      ] as const) {
        expect(low[k] > 0).toBe(full[k] > 0);
        expect(low[k]).toBeLessThanOrEqual(full[k]);
      }
    }
    expect(responseFor(POLICE_RESPONSE, 99).armoredTrucks).toBe(POLICE_RESPONSE[6].armoredTrucks);
  });

  it('rules of engagement: arrest at low heat, shoot when armed or provoked, lethal high', () => {
    expect(officersShoot('arrest', true, false, false)).toBe(false);
    expect(officersShoot('arrest', false, true, false)).toBe(true);
    expect(officersShoot('armed', false, false, false)).toBe(false);
    expect(officersShoot('armed', true, false, false)).toBe(true);
    expect(officersShoot('armed', true, false, true)).toBe(false);
    expect(officersShoot('lethal', false, false, true)).toBe(true);
  });

  it('every island has a station, a hospital and a Fresh Coat inside the city bounds', () => {
    for (const d of CITY.districts) {
      if (!['meridian', 'gantry', 'linden'].includes(d.id)) continue;
      for (const kind of ['station', 'hospital', 'freshCoat'] as const)
        expect(SERVICES.filter((s) => s.kind === kind && s.district === d.id).length).toBe(1);
    }
    const b = CITY.bounds;
    for (const s of SERVICES) {
      expect(s.near.x).toBeGreaterThan(b.minX);
      expect(s.near.x).toBeLessThan(b.maxX);
      expect(s.near.z).toBeGreaterThan(b.minZ);
      expect(s.near.z).toBeLessThan(b.maxZ);
    }
    expect(ECONOMY.startingCash).toBeGreaterThan(POLICE_ECONOMY.freshCoatFee);
  });
});
