import type { Falloff, HitZone, WeaponDef } from './weapon-def';

/** Damage factor at `distance` (1 up to the falloff start, `min` at and beyond its end). */
export function falloffFactor(falloff: Falloff, distance: number): number {
  if (distance <= falloff.start) return 1;
  if (distance >= falloff.end) return falloff.min;
  const t = (distance - falloff.start) / (falloff.end - falloff.start);
  return 1 + (falloff.min - 1) * t;
}

/** Multiplier for the body region: head → headshot, limbs → limb, pelvis slightly less than torso. */
export function zoneMultiplier(def: WeaponDef, zone: HitZone): number {
  switch (zone) {
    case 'head':
      return def.headshot;
    case 'torso':
      return 1;
    case 'pelvis':
      return 0.9;
    case 'arm':
    case 'leg':
      return def.limb;
  }
}

/** Damage of one bullet / pellet of `def` hitting `zone` at `distance` metres. */
export function bulletDamage(def: WeaponDef, distance: number, zone: HitZone): number {
  return def.damage * falloffFactor(def.falloff, distance) * zoneMultiplier(def, zone);
}

/**
 * Explosion damage at `distance` from the centre of a blast of `radius` with `centre` damage:
 * a smooth (1 − d/r)^1.5 falloff; cover between blast and victim cuts it to a quarter.
 */
export function blastDamage(centre: number, radius: number, distance: number, covered: boolean): number {
  if (distance >= radius) return 0;
  const f = (1 - distance / radius) ** 1.5;
  return centre * f * (covered ? 0.25 : 1);
}
