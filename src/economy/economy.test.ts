import { describe, expect, it } from 'vitest';
import { PLAYER_APPEARANCE } from '../characters/rig/appearance';
import { Garage } from './garage';
import { dress, type OutfitDef } from './outfits';
import { PICKUP_TUNING, PickupField, type Pickup } from './pickups';
import { formatStat, StatLedger, STATS } from './play-stats';
import { offerFor, type ShopCustomer, type ShopItem } from './shop';

function customer(
  over: Partial<ShopCustomer> & { weapons?: string[]; outfits?: string[] } = {},
): ShopCustomer {
  const weapons = new Set(over.weapons ?? []);
  const outfits = new Set(over.outfits ?? ['']);
  return {
    money: over.money ?? 1000,
    armor: over.armor ?? 0,
    maxArmor: over.maxArmor ?? 100,
    owns: over.owns ?? ((w) => weapons.has(w)),
    ammoRoom: over.ammoRoom ?? (() => 100),
    ownsOutfit: over.ownsOutfit ?? ((o) => outfits.has(o)),
    wearing: over.wearing ?? ((o) => o === ''),
    passed: over.passed ?? (() => false),
  };
}

const pistol: ShopItem = { kind: 'weapon', id: 'w-pistol', weapon: 'pistol', price: 400, rounds: 36 };
const pistolAmmo: ShopItem = { kind: 'ammo', id: 'a-pistol', weapon: 'pistol', price: 60, rounds: 24 };
const sniper: ShopItem = {
  kind: 'weapon',
  id: 'w-sniper',
  weapon: 'sniper',
  price: 4000,
  rounds: 10,
  unlock: 'precious-cargo',
};
const vest: ShopItem = { kind: 'armor', id: 'armor', price: 250, amount: 100 };
const jacket: ShopItem = { kind: 'outfit', id: 'o-dock', outfit: 'dockhand', price: 300 };

describe('shop offers', () => {
  it('sells a weapon once, then only its ammo', () => {
    expect(offerFor(pistol, customer())).toEqual({ status: 'buy', price: 400, rounds: 36 });
    expect(offerFor(pistol, customer({ weapons: ['pistol'] })).status).toBe('owned');
    expect(offerFor(pistolAmmo, customer()).status).toBe('needsWeapon');
    expect(offerFor(pistolAmmo, customer({ weapons: ['pistol'] }))).toEqual({
      status: 'buy',
      price: 60,
      rounds: 24,
    });
  });

  it('scales a partial ammo pack and refuses a full reserve', () => {
    const c = customer({ weapons: ['pistol'], ammoRoom: () => 6 });
    expect(offerFor(pistolAmmo, c)).toEqual({ status: 'buy', price: 15, rounds: 6 });
    expect(offerFor(pistolAmmo, customer({ weapons: ['pistol'], ammoRoom: () => 0 })).status).toBe('full');
  });

  it('needs the money and the story unlock', () => {
    expect(offerFor(pistol, customer({ money: 399 })).status).toBe('broke');
    expect(offerFor(sniper, customer()).status).toBe('locked');
    expect(offerFor(sniper, customer({ money: 5000, passed: (m) => m === 'precious-cargo' })).status).toBe(
      'buy',
    );
  });

  it('sells armour unless the vest is full', () => {
    expect(offerFor(vest, customer({ armor: 20 })).status).toBe('buy');
    expect(offerFor(vest, customer({ armor: 100 })).status).toBe('full');
  });

  it('lets owned outfits be worn for free', () => {
    expect(offerFor(jacket, customer())).toEqual({ status: 'buy', price: 300, rounds: 0 });
    expect(offerFor(jacket, customer({ outfits: ['', 'dockhand'] }))).toEqual({
      status: 'wear',
      price: 0,
      rounds: 0,
    });
    expect(
      offerFor(jacket, customer({ outfits: ['dockhand'], wearing: (o) => o === 'dockhand' })).status,
    ).toBe('wearing');
    // Wearing or swapping into something owned does not need money.
    expect(offerFor(jacket, customer({ money: 0, outfits: ['dockhand'] })).status).toBe('wear');
  });
});

describe('PickupField', () => {
  it('collects a pickup in reach and respawns a placed one', () => {
    const f = new PickupField();
    f.place({ kind: 'health', x: 10, y: 0, z: 0, amount: 50, respawn: 5 });
    expect(f.step(0.1, 0, 0, 0, PICKUP_TUNING.radius, () => true)).toHaveLength(0);
    const got = f.step(0.1, 9.5, 0.5, 0, PICKUP_TUNING.radius, () => true);
    expect(got.map((p) => p.kind)).toEqual(['health']);
    expect(f.pickups[0].active).toBe(false);
    // Not again while it is away.
    expect(f.step(4.9, 10, 0, 0, PICKUP_TUNING.radius, () => true)).toHaveLength(0);
    f.step(0.2, 100, 0, 0, PICKUP_TUNING.radius, () => true);
    expect(f.pickups[0].active).toBe(true);
    expect(f.taken.health).toBe(1);
  });

  it('leaves a pickup the player cannot use', () => {
    const f = new PickupField();
    f.place({ kind: 'armor', x: 0, y: 0, z: 0, amount: 50 });
    expect(f.step(0.1, 0, 0, 0, 1, () => false)).toHaveLength(0);
    expect(f.pickups[0].active).toBe(true);
  });

  it('ignores pickups on another level', () => {
    const f = new PickupField();
    f.place({ kind: 'cash', x: 0, y: 8, z: 0, amount: 10 });
    expect(f.step(0.1, 0, 0, 0, 1, () => true)).toHaveLength(0);
  });

  it('expires dropped pickups and caps how many lie around', () => {
    const f = new PickupField();
    f.drop({ kind: 'cash', x: 0, y: 0, z: 0, amount: 25, ttl: 2 });
    f.step(1.5, 50, 0, 0, 1, () => true);
    expect(f.pickups).toHaveLength(1);
    f.step(0.6, 50, 0, 0, 1, () => true);
    expect(f.pickups).toHaveLength(0);
    for (let i = 0; i < PICKUP_TUNING.maxDropped + 5; i++)
      f.drop({ kind: 'cash', x: i, y: 0, z: 0, amount: i });
    expect(f.pickups).toHaveLength(PICKUP_TUNING.maxDropped);
    expect(f.pickups[0].amount).toBe(5);
  });

  it('removes a dropped pickup when taken, and reset clears drops but keeps placed ones', () => {
    const f = new PickupField();
    f.place({ kind: 'weapon', x: 0, y: 0, z: 0, amount: 24, weapon: 'pistol' });
    f.drop({ kind: 'cash', x: 30, y: 0, z: 0, amount: 40 });
    const got: Pickup[] = [...f.step(0.1, 30, 0, 0, 1, () => true)];
    expect(got.map((p) => p.amount)).toEqual([40]);
    expect(f.pickups).toHaveLength(1);
    f.drop({ kind: 'cash', x: 60, y: 0, z: 0, amount: 1 });
    f.step(0.1, 0, 0, 0, 1, () => true);
    expect(f.pickups[0].active).toBe(false);
    f.reset();
    expect(f.pickups).toHaveLength(1);
    expect(f.pickups[0].active).toBe(true);
  });
});

describe('Garage', () => {
  it('stores up to three cars and gives them back', () => {
    const g = new Garage('linden');
    expect(g.store({ model: 'arbor', colour: 1 })).toBe(true);
    expect(g.store({ model: 'vortex', colour: 2 })).toBe(true);
    expect(g.store({ model: 'mule', colour: 3 })).toBe(true);
    expect(g.full).toBe(true);
    expect(g.store({ model: 'extra', colour: 4 })).toBe(false);
    expect(g.take(1)).toEqual({ model: 'vortex', colour: 2 });
    expect(g.cars.map((c) => c.model)).toEqual(['arbor', 'mule']);
    expect(g.take(5)).toBeNull();
    g.restore([
      { model: 'a', colour: 0 },
      { model: 'b', colour: 0 },
      { model: 'c', colour: 0 },
      { model: 'd', colour: 0 },
    ]);
    expect(g.cars.map((c) => c.model)).toEqual(['a', 'b', 'c']);
  });
});

describe('StatLedger', () => {
  it('adds totals, keeps maxima and derives accuracy', () => {
    const s = new StatLedger();
    s.add('shotsFired', 10);
    s.add('shotsHit', 4);
    s.max('topSpeed', 120);
    s.max('topSpeed', 90);
    expect(s.get('accuracy')).toBeCloseTo(0.4);
    expect(s.get('topSpeed')).toBe(120);
    const snap = s.snapshot();
    expect(snap).toEqual({ shotsFired: 10, shotsHit: 4, topSpeed: 120 });
    const t = new StatLedger();
    t.restore({ ...snap, accuracy: 0.9 });
    expect(t.get('accuracy')).toBeCloseTo(0.4);
    expect(t.snapshot()).toEqual(snap);
  });

  it('formats every statistic', () => {
    expect(new Set(STATS.map((d) => d.id)).size).toBe(STATS.length);
    expect(formatStat('metres', 640)).toBe('640 m');
    expect(formatStat('metres', 12_340)).toBe('12.3 km');
    expect(formatStat('money', 1250)).toBe('$1,250');
    expect(formatStat('percent', 0.537)).toBe('54%');
    expect(formatStat('speed', 187.4)).toBe('187 km/h');
    expect(formatStat('time', 7500)).toBe('2 h 05 min');
    expect(formatStat('count', 3)).toBe('3');
  });
});

describe('outfits', () => {
  it('changes clothes and keeps the body', () => {
    const outfit: OutfitDef = {
      id: 'dockhand',
      name: 'Dockhand',
      price: 300,
      top: 0xc48a2c,
      topStyle: 'tee',
      bottom: 0x2e3b2c,
      bottomStyle: 'trousers',
      shoes: 0x4a3122,
      hairStyle: 'cap',
    };
    const look = dress(PLAYER_APPEARANCE, outfit);
    expect(look.body).toEqual(PLAYER_APPEARANCE.body);
    expect(look.skin).toBe(PLAYER_APPEARANCE.skin);
    expect(look.top).toBe(0xc48a2c);
    expect(look.hairStyle).toBe('cap');
    expect(dress(PLAYER_APPEARANCE, { ...outfit, hairStyle: undefined }).hairStyle).toBe(
      PLAYER_APPEARANCE.hairStyle,
    );
  });
});
