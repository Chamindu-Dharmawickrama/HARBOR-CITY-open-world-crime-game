import type { RigidBody } from '@dimforge/rapier3d-compat';
import type { HitReactZone } from '../characters/anim/animator';
import { reactionZone, type NpcCharacter } from '../characters/npc/npc-character';
import type { NpcManager } from '../characters/npc/npc-manager';
import type { PlayerCharacter } from '../characters/player/player-character';
import type { PlayerPresentation } from '../characters/player/player-systems';
import type { CharacterView } from '../characters/rig/character-view';
import type { BoneName } from '../characters/rig/skeleton-def';
import { ARMOR_ABSORB } from '../characters/stats/vitals';
import { clamp } from '../core/math';
import { hitboxBone, HitboxSet } from './hitboxes/hitbox-set';
import type { CombatHit, CombatTarget, Faction, HitOutcome } from './targets';

/** Velocity a body falls with after a hit: along the shot, plus a little lift. */
function knockVelocity(hit: CombatHit, scale: number, out: { x: number; y: number; z: number }): void {
  // A vehicle says exactly how fast they fly (`PeopleAndVehicles`).
  const push = hit.push * (hit.kind === 'vehicle' ? 1 : scale);
  out.x = hit.dx * push;
  out.y = hit.dy * push;
  if (hit.kind !== 'vehicle') out.y = Math.max(0.4, out.y + (hit.kind === 'blast' ? push * 0.6 : 0.6));
  out.z = hit.dz * push;
}

const vel = { x: 0, y: 0, z: 0 };

/** The bone a hit landed on (blasts and fire, which have no hitbox: the chest). */
/** Whoever goes down badly hurt sinks more than flies (m/s). */
const HELPLESS_PUSH = 1.2;

function hitBone(hit: CombatHit): BoneName {
  return hit.hitbox >= 0 ? hitboxBone(hit.hitbox) : hit.zone === 'head' ? 'head' : 'spine';
}

/** Where a hit does its harm. A vehicle gets the leg on its side. */
function hurtZone(npc: NpcCharacter, hit: CombatHit): HitReactZone {
  if (hit.kind !== 'vehicle' && hit.kind !== 'crash') return reactionZone(hitBone(hit));
  const { yaw } = npc.motor;
  return hit.dx * Math.cos(yaw) - hit.dz * Math.sin(yaw) > 0 ? 'legR' : 'legL';
}

/** Standing states in which a killing shot or blow plays the dying reaction before the fall. */
function canCrumple(npc: NpcCharacter, hit: CombatHit): boolean {
  if (hit.knockdown || hit.kind === 'blast' || hit.kind === 'vehicle') return false;
  if (npc.ragdoll || npc.seat || npc.motor.mode !== 'ground') return false;
  const s = npc.state;
  return s === 'idle' || s === 'walk' || s === 'stumble' || s === 'flee' || s === 'combat';
}

/**
 * An NPC as a combat target: armour soaks hits; every bullet or blow jolts the part it hit
 * (directional reaction), heavy ones stagger. Killed on its feet by a shot or a blow, it reacts and
 * crumples, then falls as a ragdoll pushed by the hit; blasts, vehicles and knockdowns ragdoll at
 * once. Killed at the wheel, it slumps.
 */
export class NpcTarget implements CombatTarget {
  readonly kind = 'npc' as const;
  readonly hitboxes: HitboxSet;
  /** Raised while it fights (lock-on scoring). */
  threat = 0;
  /** Called after every hit (the combat AI listens). */
  onHit: ((hit: CombatHit, outcome: HitOutcome) => void) | null = null;

  constructor(
    readonly npc: NpcCharacter,
    private readonly npcs: NpcManager,
    public faction: Faction,
  ) {
    const body = npc.appearance.body;
    this.hitboxes = new HitboxSet(npc.view, body.height, body.build, () => npc.poseNow());
  }

  get id(): number {
    return this.npc.entity;
  }
  get view(): CharacterView {
    return this.npc.view;
  }
  get height(): number {
    return this.npc.appearance.body.height;
  }
  get feet(): Readonly<{ x: number; y: number; z: number }> {
    return this.npc.feet;
  }
  get velocity(): Readonly<{ x: number; z: number }> {
    return this.npc.motor.velocity;
  }
  get alive(): boolean {
    return this.npc.alive;
  }
  get hittable(): boolean {
    return this.npc.view.root.parent !== null;
  }
  get vehicleId(): number {
    return this.npc.seat ? this.npc.vehicleId : -1;
  }
  get body(): RigidBody | null {
    return this.npc.motor.body;
  }
  get down(): boolean {
    return this.npc.knockedDown;
  }
  get liesStill(): boolean {
    return !this.npc.ragdoll && this.npc.liesStill;
  }
  get speed(): number {
    return this.npc.motor.speed;
  }
  get crouched(): boolean {
    return this.npc.motor.crouched;
  }

  applyHit(hit: CombatHit, out: HitOutcome): void {
    const npc = this.npc;
    out.dealt = 0;
    out.killed = false;
    out.knockedDown = false;
    if (!npc.alive) {
      // A body: shots and blasts still move it; someone still crumpling goes down at once.
      if (npc.ragdoll) {
        knockVelocity(hit, 0.6, vel);
        npc.ragdoll.pushPart(hitboxBone(Math.max(0, hit.hitbox)), vel.x, vel.y * 0.3, vel.z);
      } else if (npc.state === 'dying') npc.hurryDeath(hitBone(hit), hit.dx, hit.dz, hit.push);
      return;
    }
    let amount = hit.damage;
    if (npc.armor > 0 && hit.kind !== 'fire' && hit.kind !== 'crash') {
      const absorbed = Math.min(npc.armor, amount * ARMOR_ABSORB);
      npc.armor -= absorbed;
      amount -= absorbed;
      out.dealt += absorbed;
    }
    const dealt = Math.min(Math.max(0, npc.health - npc.healthFloor), amount);
    npc.health -= dealt;
    out.dealt += dealt;
    const killed = npc.health <= 0;
    out.killed = killed;
    const helpless = npc.hurt(hurtZone(npc, hit), dealt, hit.dx, hit.dz);
    if (npc.seat) {
      // In a vehicle: no ragdoll inside the cabin (the dead slump by themselves).
      if (!killed) npc.animator.flinch(1);
    } else if ((killed || helpless) && canCrumple(npc, hit)) {
      npc.die(hitBone(hit), hit.dx, hit.dz, hit.push);
      out.knockedDown = true;
    } else if (npc.state === 'dying' && !hit.knockdown) {
      // Going down already.
      npc.hurryDeath(hitBone(hit), hit.dx, hit.dz, hit.push);
      out.knockedDown = true;
    } else if (killed || hit.knockdown) {
      knockVelocity(hit, killed ? 1 : 0.8, vel);
      this.npcs.knockDown(npc, vel.x, vel.y, vel.z);
      if (npc.ragdoll && hit.hitbox >= 0)
        npc.ragdoll.pushPart(hitboxBone(hit.hitbox), hit.dx * hit.push * 1.5, 0, hit.dz * hit.push * 1.5);
      out.knockedDown = true;
    } else if (helpless && !npc.knockedDown) {
      // Badly hurt by a blast or a fire.
      const push = Math.min(hit.push, HELPLESS_PUSH);
      this.npcs.knockDown(npc, hit.dx * push, 0, hit.dz * push);
      npc.ragdoll?.pushPart(hitBone(hit), hit.dx * push, 0, hit.dz * push);
      out.knockedDown = true;
    } else {
      const strength = clamp(dealt / 30, 0.35, 1);
      if (hit.kind === 'bullet' || hit.kind === 'melee') npc.react(hitBone(hit), hit.dx, hit.dz, strength);
      else npc.animator.flinch(strength);
      // Heavy blows and slow cars rock people on their own feet back a step.
      if ((dealt >= 25 && hit.kind !== 'fire') || hit.kind === 'vehicle')
        npc.stagger(hit.dx, hit.dz, 0.25 + Math.min(0.3, dealt / 200));
    }
    this.onHit?.(hit, out);
  }

  shove(dx: number, dz: number): void {
    this.npc.motor.shift(dx, dz);
  }

  loosen(): void {
    this.npcs.loosen(this.npc);
  }
}

/** The player as a combat target (armour through the player's vitals; knockdowns ragdoll). */
export class PlayerTarget implements CombatTarget {
  readonly kind = 'player' as const;
  readonly faction = 'player' as const;
  readonly view: CharacterView;
  readonly hitboxes: HitboxSet;
  threat = 1;
  /** Damage taken from enemies is scaled by this (difficulty). */
  incomingScale = 1;

  constructor(
    private readonly player: PlayerCharacter,
    presentation: PlayerPresentation,
    readonly id: number,
    private readonly build: { height: number; build: number },
    private readonly vehicleOf: () => number,
  ) {
    this.view = presentation.view;
    this.hitboxes = new HitboxSet(this.view, build.height, build.build, () => presentation.poseNow());
  }

  get height(): number {
    return this.build.height;
  }
  get feet(): Readonly<{ x: number; y: number; z: number }> {
    return this.player.feet;
  }
  get velocity(): Readonly<{ x: number; z: number }> {
    return this.player.motor.velocity;
  }
  get alive(): boolean {
    return this.player.alive;
  }
  get hittable(): boolean {
    return !this.player.placing && this.view.root.visible !== false;
  }
  get vehicleId(): number {
    return this.player.seated ? this.vehicleOf() : -1;
  }
  get body(): RigidBody | null {
    return this.player.motor.body;
  }
  get down(): boolean {
    return this.player.knockedDown;
  }
  get liesStill(): boolean {
    return this.player.liesStill;
  }
  get speed(): number {
    return this.player.motor.speed;
  }
  get crouched(): boolean {
    return this.player.motor.crouched;
  }

  applyHit(hit: CombatHit, out: HitOutcome): void {
    const player = this.player;
    out.dealt = 0;
    out.killed = false;
    out.knockedDown = false;
    if (!player.alive) {
      if (player.ragdoll) {
        knockVelocity(hit, 0.6, vel);
        player.ragdoll.pushPart(hitboxBone(Math.max(0, hit.hitbox)), vel.x, vel.y * 0.3, vel.z);
      }
      return;
    }
    const scale = hit.attackerFaction === 'player' ? 1 : this.incomingScale;
    const before = player.vitals.health + player.vitals.armor;
    knockVelocity(hit, 1, vel);
    const cause =
      hit.kind === 'blast'
        ? 'explosion'
        : hit.kind === 'fire'
          ? 'fire'
          : hit.kind === 'melee'
            ? 'beaten'
            : hit.kind === 'vehicle'
              ? 'hit'
              : 'shot';
    player.damage(hit.damage * scale, cause, hit.kind === 'fire');
    out.dealt = before - (player.vitals.health + player.vitals.armor);
    out.killed = !player.alive;
    if (out.killed) {
      // The death ragdoll falls with the hit.
      player.ragdoll?.push(vel.x, vel.y * 0.5, vel.z);
      if (player.ragdoll && hit.hitbox >= 0)
        player.ragdoll.pushPart(hitboxBone(hit.hitbox), hit.dx * hit.push, 0, hit.dz * hit.push);
    } else if (hit.knockdown) out.knockedDown = player.knockdown(vel.x, vel.y, vel.z);
    else if (hit.kind === 'vehicle') player.stagger(hit.dx, hit.dz, 1);
    else if (out.dealt >= 30 && (hit.kind === 'bullet' || hit.kind === 'melee'))
      player.stagger(hit.dx, hit.dz, Math.min(1, out.dealt / 50));
  }

  shove(dx: number, dz: number): void {
    this.player.motor.shift(dx, dz);
  }

  loosen(): void {
    this.player.loosen();
  }
}
