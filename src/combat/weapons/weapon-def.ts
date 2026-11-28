/** Data model of a weapon (definitions live in src/content/weapons.ts). Units: m, s, degrees. */

export type WeaponKind = 'melee' | 'firearm' | 'thrown';
export type FireMode = 'semi' | 'auto' | 'burst' | 'pump' | 'bolt' | 'melee' | 'throw';
/** How the character holds it (selects aim / carry poses). */
export type HoldStyle = 'unarmed' | 'melee' | 'pistol' | 'rifle' | 'throw';
export type AmmoType = 'pistol' | 'smg' | 'shell' | 'rifle' | 'sniper' | 'grenade' | 'molotov';
/** Inventory slot (number key): 1 melee, 2 pistol, 3 SMG, 4 shotgun, 5 rifle, 6 sniper, 7 thrown. */
export type WeaponSlot = 1 | 2 | 3 | 4 | 5 | 6 | 7;
export const WEAPON_SLOTS: readonly WeaponSlot[] = [1, 2, 3, 4, 5, 6, 7];

/** Cone half-angle model: base + bloom, scaled by stance and movement. */
export interface SpreadModel {
  /** Half-angle (deg) from the hip, standing still, no bloom. */
  base: number;
  /** Bloom added per shot, its cap, and how fast it recovers (deg, deg, deg/s). */
  bloom: number;
  maxBloom: number;
  recovery: number;
  /** Multipliers: aiming (< 1), moving at run speed (> 1, scaled by speed), crouched, airborne. */
  aim: number;
  moving: number;
  crouch: number;
  air: number;
}

/** Camera kick per shot. */
export interface RecoilModel {
  /** Upward kick (deg). */
  pitch: number;
  /** Sideways kicks (deg, + = right) cycled shot by shot — a learnable pattern. */
  yaw: readonly number[];
  /** Random extra sideways kick (± deg). */
  jitter: number;
  /** Fraction of the accumulated kick pulled back per second after the trigger is released. */
  recovery: number;
  /** Visual weapon/arm kick strength (0..1). */
  kick: number;
}

/** Damage falloff: full damage up to `start`, linear down to `min` × damage at `end` and beyond. */
export interface Falloff {
  start: number;
  end: number;
  min: number;
}

/** One strike of a melee combo. */
export interface MeleeStrike {
  /** Upper-body clip played for the strike. */
  clip: string;
  damage: number;
  /** Seconds before the hit lands, how long it can connect, and the recovery after. */
  windup: number;
  active: number;
  recover: number;
  /** Reach from the chest (m) and arc width (deg). */
  reach: number;
  arc: number;
  /** Knocks the target down (ragdoll) instead of a flinch. */
  knockdown: boolean;
  /** Push applied to the victim (m/s of velocity change). */
  push: number;
}

/** Grenades and molotovs. */
export interface ThrowSpec {
  /** Launch speed (m/s). */
  speed: number;
  /** Seconds from the throw to detonation (null: breaks on impact). */
  fuse: number | null;
  /** Bounciness of the projectile. */
  bounce: number;
  /** Blast radius (grenade) or initial fire radius (molotov), metres. */
  radius: number;
  /** Damage at the blast centre (grenade) or damage per second standing in fire (molotov). */
  damage: number;
  /** Starts a spreading fire instead of exploding. */
  fire: boolean;
}

export interface WeaponDef {
  readonly id: string;
  readonly name: string;
  readonly kind: WeaponKind;
  readonly slot: WeaponSlot;
  readonly hold: HoldStyle;
  /** Procedural model id (null: fists). */
  readonly model: string | null;
  readonly ammo: AmmoType | null;
  /** Rounds per magazine (thrown: 1 in hand). */
  readonly magazine: number;
  /** Seconds to reload a magazine. */
  readonly reload: number;
  /** Seconds to draw the weapon. */
  readonly equipTime: number;
  readonly fireMode: FireMode;
  /** Rounds per minute (pump/bolt: including the cycle; melee/thrown: attacks per minute). */
  readonly rate: number;
  /** Rounds per trigger pull in burst mode. */
  readonly burst: number;
  /** Damage per pellet (firearms). */
  readonly damage: number;
  readonly pellets: number;
  /** Maximum hitscan range (m). */
  readonly range: number;
  readonly falloff: Falloff;
  /** Damage multipliers for head and limb hits (torso = 1). */
  readonly headshot: number;
  readonly limb: number;
  readonly spread: SpreadModel;
  readonly recoil: RecoilModel;
  /** Push on the victim per hit (m/s of velocity change on a ragdoll). */
  readonly push: number;
  /** Hits closer than this knock the target down (shotgun blasts); 0 = never. */
  readonly knockdownRange: number;
  /** Hearing radius of a shot for people and AI (m); 0 = silent. */
  readonly loudness: number;
  /** Reserve ammo cap. */
  readonly maxAmmo: number;
  /** Camera FOV while aiming (scope), or null for the default aim FOV. */
  readonly aimFov: number | null;
  readonly melee: readonly MeleeStrike[];
  /** Seconds after a strike's active window in which another press continues the combo. */
  readonly comboWindow: number;
  readonly thrown: ThrowSpec | null;
}

/** Seconds between shots (or attacks). */
export function shotInterval(def: WeaponDef): number {
  return 60 / def.rate;
}

/** Body region a hit landed on. */
export type HitZone = 'head' | 'torso' | 'pelvis' | 'arm' | 'leg';
