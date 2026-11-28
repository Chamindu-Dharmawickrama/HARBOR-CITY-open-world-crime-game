import { describe, expect, it } from 'vitest';
import { weaponById, WEAPONS } from '../../content/weapons';
import { DEG2RAD } from '../../core/math';
import { Rng } from '../../core/rng';
import { blastDamage, bulletDamage, falloffFactor, zoneMultiplier } from './damage';
import { Inventory } from './inventory';
import { RecoilState } from './recoil';
import { bloomAfterShot, emptySpreadModifiers, recoverBloom, sampleCone, spreadAngle } from './spread';
import type { WeaponDef } from './weapon-def';
import { emptyTickResult, THROW_WINDUP, WeaponState, type TriggerInput } from './weapon-state';

function def(id: string): WeaponDef {
  const d = weaponById(id);
  if (!d) throw new Error(`missing weapon ${id}`);
  return d;
}

const DT = 1 / 60;

/** Runs a weapon for `seconds` with a trigger pattern; returns total shots and per-tick log. */
function run(
  w: WeaponState,
  seconds: number,
  trigger: (tick: number) => Partial<TriggerInput>,
  reserve = { n: 1000 },
): { shots: number; shotTicks: number[]; strikes: number; thrown: number } {
  const out = emptyTickResult();
  let shots = 0;
  let strikes = 0;
  let thrown = 0;
  const shotTicks: number[] = [];
  const ticks = Math.round(seconds / DT);
  for (let t = 0; t < ticks; t++) {
    const input = { pressed: false, held: false, reload: false, ...trigger(t) };
    w.update(DT, input, reserve.n, out);
    reserve.n -= out.loaded;
    if (out.shots > 0) {
      shots += out.shots;
      shotTicks.push(t);
    }
    if (out.strike) strikes++;
    if (out.thrown) thrown++;
  }
  return { shots, shotTicks, strikes, thrown };
}

describe('spread', () => {
  const pistol = def('pistol');
  it('aiming tightens, moving / jumping widen, crouching tightens', () => {
    const m = emptySpreadModifiers();
    const hip = spreadAngle(pistol.spread, 0, m);
    expect(hip).toBeCloseTo(pistol.spread.base * DEG2RAD);
    expect(spreadAngle(pistol.spread, 0, { ...m, aiming: true })).toBeLessThan(hip * 0.5);
    expect(spreadAngle(pistol.spread, 0, { ...m, speed: 4.6 })).toBeCloseTo(hip * pistol.spread.moving);
    expect(spreadAngle(pistol.spread, 0, { ...m, speed: 2.3 })).toBeLessThan(hip * pistol.spread.moving);
    expect(spreadAngle(pistol.spread, 0, { ...m, airborne: true })).toBeGreaterThan(hip * 2);
    expect(spreadAngle(pistol.spread, 0, { ...m, crouched: true })).toBeLessThan(hip);
  });

  it('blooms per shot up to the cap and recovers over time', () => {
    let bloom = 0;
    for (let i = 0; i < 20; i++) bloom = bloomAfterShot(pistol.spread, bloom);
    expect(bloom).toBe(pistol.spread.maxBloom);
    bloom = recoverBloom(pistol.spread, bloom, 0.2);
    expect(bloom).toBeCloseTo(pistol.spread.maxBloom - pistol.spread.recovery * 0.2);
    expect(recoverBloom(pistol.spread, bloom, 10)).toBe(0);
  });

  it('samples evenly inside the cone and never outside it', () => {
    const rng = new Rng(4);
    const out = { x: 0, y: 0, z: 0 };
    const half = 3 * DEG2RAD;
    let inner = 0;
    const n = 4000;
    for (let i = 0; i < n; i++) {
      sampleCone(0.6, 0, 0.8, half, rng, out);
      const len = Math.hypot(out.x, out.y, out.z);
      expect(len).toBeCloseTo(1, 6);
      const angle = Math.acos(Math.min(1, out.x * 0.6 + out.z * 0.8));
      expect(angle).toBeLessThanOrEqual(half + 1e-9);
      if (angle < half / Math.SQRT2) inner++;
    }
    // Uniform over the cap: half of the samples within 1/√2 of the radius.
    expect(inner / n).toBeGreaterThan(0.45);
    expect(inner / n).toBeLessThan(0.55);
    // Straight up works too (degenerate basis).
    sampleCone(0, 1, 0, half, rng, out);
    expect(out.y).toBeGreaterThan(Math.cos(half) - 1e-9);
  });
});

describe('recoil', () => {
  it('kicks up by the pattern, the camera drains it, and recovery pulls it back', () => {
    const rifle = def('rifle');
    const r = new RecoilState();
    const rng = new Rng(1);
    const delta = { pitch: 0, yaw: 0 };
    let total = 0;
    for (let i = 0; i < 5; i++) {
      r.fire(rifle.recoil, rng, 1);
      r.step(0.1);
      for (let f = 0; f < 6; f++) {
        r.consume(1 / 60, rifle.recoil.recovery, delta);
        total += delta.pitch;
      }
    }
    expect(total).toBeGreaterThan(rifle.recoil.pitch * DEG2RAD * 3);
    expect(r.shot).toBe(5);
    // Trigger rests: the climb comes back down.
    for (let f = 0; f < 120; f++) {
      r.step(1 / 60);
      r.consume(1 / 60, rifle.recoil.recovery, delta);
      total += delta.pitch;
    }
    expect(total).toBeLessThan(rifle.recoil.pitch * DEG2RAD * 0.5);
    expect(r.shot).toBe(0);
  });

  it('aiming scales the kick', () => {
    const pistol = def('pistol');
    const a = new RecoilState();
    const b = new RecoilState();
    a.fire(pistol.recoil, new Rng(2), 1);
    b.fire(pistol.recoil, new Rng(2), 0.5);
    expect(b.pendingPitch).toBeCloseTo(a.pendingPitch * 0.5);
  });
});

describe('damage', () => {
  it('falls off linearly between start and end', () => {
    const f = { start: 10, end: 30, min: 0.5 };
    expect(falloffFactor(f, 5)).toBe(1);
    expect(falloffFactor(f, 20)).toBeCloseTo(0.75);
    expect(falloffFactor(f, 99)).toBe(0.5);
  });

  it('applies the headshot and limb multipliers', () => {
    const pistol = def('pistol');
    expect(bulletDamage(pistol, 5, 'head')).toBeCloseTo(pistol.damage * pistol.headshot);
    expect(bulletDamage(pistol, 5, 'torso')).toBeCloseTo(pistol.damage);
    expect(bulletDamage(pistol, 5, 'leg')).toBeCloseTo(pistol.damage * pistol.limb);
    expect(zoneMultiplier(def('sniper'), 'head')).toBe(4);
    // A sniper headshot kills from full health; a body shot does not.
    expect(bulletDamage(def('sniper'), 100, 'head')).toBeGreaterThan(100);
    expect(bulletDamage(def('sniper'), 100, 'torso')).toBeLessThan(100);
  });

  it('blast damage falls off with distance and through cover', () => {
    expect(blastDamage(170, 9, 0, false)).toBe(170);
    expect(blastDamage(170, 9, 4.5, false)).toBeCloseTo(170 * 0.5 ** 1.5);
    expect(blastDamage(170, 9, 4.5, true)).toBeCloseTo(170 * 0.5 ** 1.5 * 0.25);
    expect(blastDamage(170, 9, 9.5, false)).toBe(0);
  });
});

describe('weapon state', () => {
  it('semi-auto fires once per press, never faster than its rate', () => {
    const w = new WeaponState(def('pistol'));
    // Mash the trigger every tick: still limited by the rate.
    const r = run(w, 1, () => ({ pressed: true, held: true }));
    expect(r.shots).toBeLessThanOrEqual(Math.ceil(def('pistol').rate / 60) + 1);
    // Holding without new presses fires nothing more.
    const w2 = new WeaponState(def('pistol'));
    const held = run(w2, 1, (t) => ({ pressed: t === 0, held: true }));
    expect(held.shots).toBe(1);
  });

  it('full-auto keeps its cadence while held', () => {
    const smg = def('smg');
    const w = new WeaponState(smg);
    const r = run(w, 1.2, () => ({ held: true }));
    // 30-round magazine empties at 820 rpm in ~2.2 s; in 1.2 s ≈ 16 shots.
    expect(r.shots).toBeGreaterThanOrEqual(15);
    expect(r.shots).toBeLessThanOrEqual(17);
    const gaps = r.shotTicks.slice(1).map((t, i) => t - r.shotTicks[i]);
    expect(Math.max(...gaps) - Math.min(...gaps)).toBeLessThanOrEqual(1);
  });

  it('empties the magazine, reloads from the reserve, and clicks when dry', () => {
    const pistol = def('pistol');
    const w = new WeaponState(pistol);
    const reserve = { n: 5 };
    const r = run(w, 6, (t) => ({ pressed: t % 15 === 0, held: false }), reserve);
    expect(r.shots).toBe(pistol.magazine + 5);
    expect(reserve.n).toBe(0);
    expect(w.mag).toBe(0);
    const out = emptyTickResult();
    w.update(DT, { pressed: true, held: true, reload: false }, 0, out);
    expect(out.dry).toBe(true);
  });

  it('reload takes the weapon’s reload time and can be requested early', () => {
    const rifle = def('rifle');
    const w = new WeaponState(rifle);
    run(w, 0.5, () => ({ held: true }));
    const before = w.mag;
    expect(before).toBeLessThan(rifle.magazine);
    const out = emptyTickResult();
    w.update(DT, { pressed: false, held: false, reload: true }, 100, out);
    expect(out.reloadStarted).toBe(true);
    let t = 0;
    let loaded = 0;
    while (loaded === 0 && t < 10) {
      w.update(DT, { pressed: false, held: false, reload: false }, 100, out);
      loaded = out.loaded;
      t += DT;
    }
    expect(t).toBeCloseTo(rifle.reload, 1);
    expect(loaded).toBe(rifle.magazine - before);
    expect(w.mag).toBe(rifle.magazine);
  });

  it('pump and bolt actions cycle slowly', () => {
    for (const id of ['shotgun', 'sniper']) {
      const d = def(id);
      const w = new WeaponState(d);
      const r = run(w, 3, () => ({ pressed: true, held: true }));
      expect(r.shots).toBeLessThanOrEqual(Math.floor((3 * d.rate) / 60) + 1);
      expect(r.shots).toBeGreaterThanOrEqual(Math.floor((3 * d.rate) / 60) - 1);
    }
  });

  it('melee: presses chain the combo; the finisher knocks down; then it restarts', () => {
    const fists = def('fists');
    const w = new WeaponState(fists);
    const out = emptyTickResult();
    const started: string[] = [];
    let delivered = 0;
    let knockdowns = 0;
    for (let t = 0; t < 120; t++) {
      // Press every 8 ticks (fast mashing).
      w.update(DT, { pressed: t % 8 === 0, held: false, reload: false }, 0, out);
      if (out.strikeStarted) started.push(out.strikeStarted.clip);
      if (out.strike) {
        delivered++;
        if (out.strike.knockdown) knockdowns++;
      }
    }
    expect(started.slice(0, 4)).toEqual(['jab', 'punch', 'hook', 'jab']);
    expect(delivered).toBeGreaterThanOrEqual(3);
    expect(knockdowns).toBeGreaterThanOrEqual(1);
    // A single press only throws the first strike.
    const w2 = new WeaponState(fists);
    const single = run(w2, 2, (t) => ({ pressed: t === 0 }));
    expect(single.strikes).toBe(1);
  });

  it('a pause longer than the combo window restarts the combo', () => {
    const bat = def('bat');
    const w = new WeaponState(bat);
    const out = emptyTickResult();
    const started: string[] = [];
    for (let t = 0; t < 240; t++) {
      w.update(DT, { pressed: t === 0 || t === 150, held: false, reload: false }, 0, out);
      if (out.strikeStarted) started.push(out.strikeStarted.clip);
    }
    expect(started).toEqual(['batSwing', 'batSwing']);
  });

  it('throws after the wind-up and takes the next one from the reserve', () => {
    const grenade = def('grenade');
    const w = new WeaponState(grenade, 1);
    const reserve = { n: 2 };
    const out = emptyTickResult();
    w.update(DT, { pressed: true, held: true, reload: false }, reserve.n, out);
    expect(out.throwStarted).toBe(true);
    let ticks = 1;
    while (!out.thrown && ticks < 100) {
      w.update(DT, { pressed: false, held: false, reload: false }, reserve.n, out);
      ticks++;
    }
    expect(out.thrown).toBe(true);
    expect(ticks * DT).toBeCloseTo(THROW_WINDUP, 1);
    expect(w.mag).toBe(0);
    const r = run(w, 5, (t) => ({ pressed: t % 30 === 0 }), reserve);
    expect(r.thrown).toBe(2);
    expect(reserve.n).toBe(0);
  });

  it('cannot fire while drawing the weapon', () => {
    const w = new WeaponState(def('rifle'));
    w.equip();
    const r = run(w, def('rifle').equipTime * 0.9, () => ({ pressed: true, held: true }));
    expect(r.shots).toBe(0);
  });
});

describe('inventory', () => {
  it('always has fists; give fills the magazine then the reserve (capped)', () => {
    const inv = new Inventory(def('fists'));
    expect(inv.current.def.id).toBe('fists');
    const p = inv.give(def('pistol'), 30);
    expect(p.mag).toBe(12);
    expect(inv.reserve('pistol')).toBe(18);
    inv.give(def('pistol'), 10_000);
    expect(inv.reserve('pistol')).toBe(def('pistol').maxAmmo);
  });

  it('orders by slot, selects slots and cycles, skipping empty weapons', () => {
    const inv = new Inventory(def('fists'));
    inv.give(def('rifle'), 60);
    inv.give(def('pistol'), 24);
    inv.give(def('bat'), 0);
    inv.give(def('grenade'), 0);
    expect(inv.weapons.map((w) => w.def.id)).toEqual(['fists', 'bat', 'pistol', 'rifle', 'grenade']);
    expect(inv.selectSlot(1)).toBe(true);
    expect(inv.current.def.id).toBe('bat');
    expect(inv.selectSlot(1)).toBe(true);
    expect(inv.current.def.id).toBe('fists');
    expect(inv.selectSlot(5)).toBe(true);
    expect(inv.current.def.id).toBe('rifle');
    // Grenades with no ammo are skipped.
    inv.cycle(1);
    expect(inv.current.def.id).toBe('fists');
    inv.cycle(-1);
    expect(inv.current.def.id).toBe('rifle');
    expect(inv.selectSlot(7)).toBe(false);
    const changes = inv.changes;
    inv.equip('pistol');
    expect(inv.changes).toBe(changes + 1);
    inv.clear();
    expect(inv.weapons.map((w) => w.def.id)).toEqual(['fists']);
    expect(inv.current.def.id).toBe('fists');
  });
});

describe('weapon content', () => {
  it('has the nine weapons with valid numbers', () => {
    expect(WEAPONS.map((w) => w.id)).toEqual([
      'fists',
      'bat',
      'pistol',
      'smg',
      'shotgun',
      'rifle',
      'sniper',
      'grenade',
      'molotov',
    ]);
    for (const w of WEAPONS) {
      expect(w.rate, w.id).toBeGreaterThan(0);
      expect(w.headshot, w.id).toBeGreaterThanOrEqual(1);
      expect(w.limb, w.id).toBeLessThanOrEqual(1);
      if (w.kind === 'firearm') {
        expect(w.magazine, w.id).toBeGreaterThan(0);
        expect(w.reload, w.id).toBeGreaterThan(0);
        expect(w.damage * w.pellets, w.id).toBeGreaterThan(0);
        expect(w.ammo, w.id).not.toBeNull();
        expect(w.falloff.end, w.id).toBeGreaterThan(w.falloff.start);
        expect(w.spread.aim, w.id).toBeLessThan(1);
        expect(w.spread.maxBloom, w.id).toBeGreaterThanOrEqual(w.spread.bloom);
        expect(w.recoil.yaw.length, w.id).toBeGreaterThan(0);
        expect(w.range, w.id).toBeGreaterThan(w.falloff.start);
        expect(w.loudness, w.id).toBeGreaterThan(0);
      }
      if (w.kind === 'melee') {
        expect(w.melee.length, w.id).toBeGreaterThan(0);
        expect(
          w.melee.some((s) => s.knockdown),
          w.id,
        ).toBe(true);
      }
      if (w.kind === 'thrown') expect(w.thrown, w.id).not.toBeNull();
    }
  });

  it('every firearm handles differently (fire mode, rate, magazine, spread, recoil)', () => {
    const guns = WEAPONS.filter((w) => w.kind === 'firearm');
    const differs = (a: number, b: number): boolean => Math.abs(a - b) > 0.15 * Math.max(a, b);
    for (let i = 0; i < guns.length; i++) {
      for (let j = i + 1; j < guns.length; j++) {
        const a = guns[i];
        const b = guns[j];
        const traits = [
          a.fireMode !== b.fireMode,
          differs(a.rate, b.rate),
          differs(a.magazine, b.magazine),
          differs(a.damage * a.pellets, b.damage * b.pellets),
          differs(a.spread.base, b.spread.base),
          differs(a.recoil.pitch, b.recoil.pitch),
          differs(a.range, b.range),
        ].filter(Boolean).length;
        expect(traits, `${a.id} vs ${b.id}`).toBeGreaterThanOrEqual(3);
      }
    }
  });

  it('time-to-kill (100 HP, torso, close range) orders as designed', () => {
    const ttk = (id: string): number => {
      const d = def(id);
      const perShot = d.damage * d.pellets * 0.85; // most pellets connect up close
      const shots = Math.ceil(100 / perShot);
      return (shots - 1) * (60 / d.rate);
    };
    expect(ttk('shotgun')).toBe(0);
    expect(ttk('sniper')).toBeGreaterThan(0);
    expect(ttk('rifle')).toBeLessThan(ttk('pistol'));
    expect(ttk('smg')).toBeLessThan(ttk('pistol'));
  });

  it('melee weapons: the bat hits harder and reaches farther than fists', () => {
    const f = def('fists');
    const b = def('bat');
    expect(Math.max(...b.melee.map((s) => s.damage))).toBeGreaterThan(
      Math.max(...f.melee.map((s) => s.damage)),
    );
    expect(b.melee[0].reach).toBeGreaterThan(f.melee[0].reach);
  });
});
