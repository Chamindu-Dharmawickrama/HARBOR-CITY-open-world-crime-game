import type { RigidBody } from '@dimforge/rapier3d-compat';
import type { CharacterView } from '../characters/rig/character-view';
import type { HitboxSet } from './hitboxes/hitbox-set';
import type { HitZone } from './weapons/weapon-def';

/** Sides in a fight. Civilians are everyone's bystanders; gangs and the police fight the player. */
export type Faction = 'player' | 'civilian' | 'enemy' | 'police';

/** `vehicle`: run over by one; `crash`: inside one. */
export type HitKind = 'bullet' | 'melee' | 'blast' | 'fire' | 'vehicle' | 'crash';

/** One hit on a character, in world space. */
export interface CombatHit {
  kind: HitKind;
  weapon: string;
  damage: number;
  zone: HitZone;
  /** Hitbox index (−1 for blasts and fire). */
  hitbox: number;
  /** Attacker entity (−1 = nobody / the environment) and side. */
  attacker: number;
  attackerFaction: Faction | null;
  x: number;
  y: number;
  z: number;
  /** Direction the hit travels (unit). */
  dx: number;
  dy: number;
  dz: number;
  /** Velocity change for the body (m/s) if it goes down. */
  push: number;
  knockdown: boolean;
}

export function emptyHit(): CombatHit {
  return {
    kind: 'bullet',
    weapon: '',
    damage: 0,
    zone: 'torso',
    hitbox: -1,
    attacker: -1,
    attackerFaction: null,
    x: 0,
    y: 0,
    z: 0,
    dx: 0,
    dy: 0,
    dz: 1,
    push: 0,
    knockdown: false,
  };
}

/** What a hit did. */
export interface HitOutcome {
  /** Health (and armour) removed. */
  dealt: number;
  killed: boolean;
  knockedDown: boolean;
}

/**
 * Anything that can be shot, punched or blown up: the player, pedestrians, drivers, enemies.
 * Implemented by thin adapters around the character classes (see combat/target-adapters.ts).
 */
export interface CombatTarget {
  /** ECS entity of the character (stable while it lives). */
  readonly id: number;
  readonly kind: 'player' | 'npc';
  readonly faction: Faction;
  readonly view: CharacterView;
  readonly hitboxes: HitboxSet;
  /** Standing height (m). */
  readonly height: number;
  /**
   * Where they are in the simulation: the feet of someone standing, what is below the hips of someone lying or
   * tumbling, the seat in a vehicle. Rules go by this; the picture, `view`, is a moment behind.
   */
  readonly feet: { readonly x: number; readonly y: number; readonly z: number };
  /** How they move by themselves (m/s). */
  readonly velocity: { readonly x: number; readonly z: number };
  readonly alive: boolean;
  /** False while it cannot be hit at all (hidden, being placed). */
  readonly hittable: boolean;
  /** Vehicle id it sits in (−1 on foot): shots reach it only through the glass. */
  readonly vehicleId: number;
  /** Its movement body (excluded from the shooter's world ray casts). */
  readonly body: RigidBody | null;
  /** Lying on the ground or tumbling (ragdoll / down). */
  readonly down: boolean;
  /** Down and at rest, without a body that something could move (`loosen` gives them one). */
  readonly liesStill: boolean;
  /** Recently fired a weapon or is fighting (lock-on threat scoring). */
  readonly threat: number;
  /** Horizontal speed (m/s) and stance (how easy it is to notice). */
  readonly speed: number;
  readonly crouched: boolean;
  applyHit(hit: CombatHit, out: HitOutcome): void;
  /** Pushed aside by (dx, dz) m, as far as there is room. */
  shove(dx: number, dz: number): void;
  /** Someone who lies still is a body with weight and limbs again: something comes over them. */
  loosen(): void;
}

/** Every damageable character in the world. */
export class TargetRegistry {
  readonly list: CombatTarget[] = [];
  private readonly byId = new Map<number, CombatTarget>();

  add(target: CombatTarget): void {
    if (this.byId.has(target.id)) return;
    this.byId.set(target.id, target);
    this.list.push(target);
  }

  remove(target: CombatTarget): void {
    if (this.byId.get(target.id) !== target) return;
    this.byId.delete(target.id);
    const i = this.list.indexOf(target);
    if (i >= 0) this.list.splice(i, 1);
  }

  get(id: number): CombatTarget | undefined {
    return this.byId.get(id);
  }

  get size(): number {
    return this.list.length;
  }
}

/** Whether attacker side `a` treats side `b` as hostile (the player can hurt anyone). */
export function hostile(a: Faction | null, b: Faction): boolean {
  if (a === null) return true;
  if (a === 'player') return b !== 'player';
  if (a === 'enemy' || a === 'police') return b === 'player';
  return false;
}
