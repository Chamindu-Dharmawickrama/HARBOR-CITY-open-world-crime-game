import type { EnemyDef } from '../../ai/combat/enemy-def';
import { randomAppearance, type CharacterAppearance } from '../../characters/rig/appearance';
import { POLICE_OFFICERS } from '../../content/police';
import type { Rng } from '../../core/rng';
import type { VehicleDef } from '../../vehicles/vehicle-def';

/** An officer in uniform: the type's colours, cap, dark shoes; face and build vary. */
export function officerAppearance(def: EnemyDef, rng: Rng): CharacterAppearance {
  const a = randomAppearance(rng);
  return {
    ...a,
    body: { height: rng.range(1.7, 1.92), build: rng.range(1, 1.2) },
    top: def.top,
    bottom: def.bottom,
    topStyle: def.armor >= 60 ? 'jacket' : 'longsleeve',
    bottomStyle: 'trousers',
    hairStyle: 'cap',
    hair: 0x1b1b22,
    shoes: 0x141414,
  };
}

/** Traffic drivers: officers at the wheel of patrol cars, anyone else otherwise. */
export function trafficDriverAppearance(rng: Rng, def: VehicleDef): CharacterAppearance {
  const patrol = POLICE_OFFICERS[0];
  if (def.class === 'police' && patrol) return officerAppearance(patrol, rng);
  return randomAppearance(rng);
}
