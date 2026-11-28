import * as THREE from 'three';
import type { EventBus, GameEvents } from '../core/events';
import type { Rng } from '../core/rng';
import type { VehicleDamage } from '../vehicles/damage/vehicle-damage';
import type { VehicleInstance } from '../vehicles/vehicle-manager';
import type { CombatFx } from './effects/combat-fx';
import { emptyShotHit, type Hitscan } from './hitscan';
import { emptyHit, type CombatHit, type CombatTarget, type Faction, type HitOutcome } from './targets';
import { bulletDamage } from './weapons/damage';
import { sampleCone } from './weapons/spread';
import type { HitZone, WeaponDef } from './weapons/weapon-def';

/** One trigger pull's worth of bullets. */
export interface ShotRequest {
  weapon: WeaponDef;
  shooter: CombatTarget | null;
  faction: Faction;
  /** Ray origin (inside the shooter, so nothing between the eye and the gun is skipped). */
  ox: number;
  oy: number;
  oz: number;
  /** Aim direction (unit) before spread. */
  dx: number;
  dy: number;
  dz: number;
  /** Cone half-angle (rad). */
  spread: number;
  /** Visible muzzle (tracer start, flash). */
  mx: number;
  my: number;
  mz: number;
  /** Damage multiplier (difficulty, enemy accuracy tuning). */
  damageScale: number;
  /** Draw a tracer for this shot. */
  tracer: boolean;
}

export function emptyShotRequest(weapon: WeaponDef): ShotRequest {
  return {
    weapon,
    shooter: null,
    faction: 'player',
    ox: 0,
    oy: 0,
    oz: 0,
    dx: 0,
    dy: 0,
    dz: 1,
    spread: 0,
    mx: 0,
    my: 0,
    mz: 0,
    damageScale: 1,
    tracer: true,
  };
}

/** What one shot did (all pellets). */
export interface ShotSummary {
  hits: number;
  kills: number;
  headshots: number;
  /** Damage dealt to characters. */
  damage: number;
  /** Last character hit (or null) and the zone of its strongest pellet. */
  target: CombatTarget | null;
  zone: HitZone;
  /** Point the last pellet stopped at. */
  x: number;
  y: number;
  z: number;
}

/** Listener for every bullet path (combat AI uses it for near misses / suppression). */
export type ShotLineListener = (
  ax: number,
  ay: number,
  az: number,
  bx: number,
  by: number,
  bz: number,
  faction: Faction,
  shooter: number,
) => void;

const MAX_PELLETS = 16;
const dir = { x: 0, y: 0, z: 0 };
const local = new THREE.Vector3();
const quat = new THREE.Quaternion();

/** Engine damage per point of bullet damage on a vehicle. */
const VEHICLE_DAMAGE = 1.5;

/**
 * Fires weapons: samples each pellet in the spread cone, hitscans it, sums the damage per
 * character (one hit and one event per character per shot, with the most damaging zone), damages
 * vehicles (engine, then glass), and spawns muzzle, tracer and impact effects. Shared by the
 * player and AI shooters.
 */
export class Gunfire {
  readonly stats = { shots: 0, pellets: 0, hits: 0, headshots: 0, kills: 0 };
  readonly lineListeners: ShotLineListener[] = [];
  private readonly shot = emptyShotHit();
  private readonly hit = emptyHit();
  private readonly outcome: HitOutcome = { dealt: 0, killed: false, knockedDown: false };
  private readonly summary: ShotSummary = {
    hits: 0,
    kills: 0,
    headshots: 0,
    damage: 0,
    target: null,
    zone: 'torso',
    x: 0,
    y: 0,
    z: 0,
  };
  // Per-shot pellet aggregation (fixed scratch, no allocations).
  private readonly aggTarget: (CombatTarget | null)[] = new Array<CombatTarget | null>(MAX_PELLETS).fill(
    null,
  );
  private readonly aggDamage = new Float32Array(MAX_PELLETS);
  private readonly aggBest = new Float32Array(MAX_PELLETS);
  private readonly aggZone: HitZone[] = new Array<HitZone>(MAX_PELLETS).fill('torso');
  private readonly aggHitbox = new Int16Array(MAX_PELLETS);
  private readonly aggPoint = new Float32Array(MAX_PELLETS * 4);
  private readonly aggKnock = new Uint8Array(MAX_PELLETS);
  private aggCount = 0;

  constructor(
    private readonly hitscan: Hitscan,
    private readonly fx: CombatFx | null,
    private readonly vehicleDamage: VehicleDamage | null,
    private readonly bus: EventBus<GameEvents>,
    private readonly rng: Rng,
  ) {}

  fire(req: ShotRequest): ShotSummary {
    const def = req.weapon;
    const s = this.summary;
    s.hits = 0;
    s.kills = 0;
    s.headshots = 0;
    s.damage = 0;
    s.target = null;
    s.zone = 'torso';
    this.aggCount = 0;
    this.stats.shots++;
    const shooterId = req.shooter?.id ?? -1;
    const pellets = Math.max(1, Math.min(MAX_PELLETS, def.pellets));
    for (let p = 0; p < pellets; p++) {
      sampleCone(req.dx, req.dy, req.dz, req.spread, this.rng, dir);
      const kind = this.hitscan.cast(
        req.ox,
        req.oy,
        req.oz,
        dir.x,
        dir.y,
        dir.z,
        def.range,
        req.shooter,
        this.shot,
      );
      const h = this.shot;
      this.stats.pellets++;
      s.x = h.x;
      s.y = h.y;
      s.z = h.z;
      for (const listener of this.lineListeners)
        listener(req.mx, req.my, req.mz, h.x, h.y, h.z, req.faction, shooterId);
      if (req.tracer && (p === 0 || p % 3 === 0)) this.fx?.tracer(req.mx, req.my, req.mz, h.x, h.y, h.z);
      if (kind === 'character' && h.target) {
        const damage = bulletDamage(def, h.distance, h.zone) * req.damageScale;
        this.aggregate(h.target, damage, h.zone, h.hitbox, h.x, h.y, h.z, h.distance < def.knockdownRange);
        if (h.throughGlass) this.glassHit(h.throughGlass, h.x, h.y, h.z);
        this.fx?.impact('character', h.x, h.y, h.z, h.nx, h.ny, h.nz, false);
        continue;
      }
      if (kind === 'vehicle' && h.vehicle)
        this.vehicleHit(h.vehicle, def.damage * req.damageScale, h.x, h.y, h.z);
      if (kind !== 'none') this.fx?.impact(kind, h.x, h.y, h.z, h.nx, h.ny, h.nz, kind === 'world');
    }
    this.fx?.muzzleFlash(req.mx, req.my, req.mz, req.dx, req.dy, req.dz, def.recoil.kick);
    this.applyAggregated(req);
    this.bus.emit('combat:shot', {
      x: req.mx,
      y: req.my,
      z: req.mz,
      weapon: def.id,
      shooter: shooterId,
      loudness: def.loudness,
    });
    return s;
  }

  private aggregate(
    target: CombatTarget,
    damage: number,
    zone: HitZone,
    hitbox: number,
    x: number,
    y: number,
    z: number,
    knock: boolean,
  ): void {
    let i = 0;
    while (i < this.aggCount && this.aggTarget[i] !== target) i++;
    if (i === this.aggCount) {
      if (i >= MAX_PELLETS) return;
      this.aggCount++;
      this.aggTarget[i] = target;
      this.aggDamage[i] = 0;
      this.aggBest[i] = -1;
      this.aggKnock[i] = 0;
    }
    this.aggDamage[i] += damage;
    if (knock) this.aggKnock[i] = 1;
    if (damage > this.aggBest[i]) {
      this.aggBest[i] = damage;
      this.aggZone[i] = zone;
      this.aggHitbox[i] = hitbox;
      this.aggPoint[i * 4] = x;
      this.aggPoint[i * 4 + 1] = y;
      this.aggPoint[i * 4 + 2] = z;
    }
  }

  private applyAggregated(req: ShotRequest): void {
    const s = this.summary;
    const def = req.weapon;
    for (let i = 0; i < this.aggCount; i++) {
      const target = this.aggTarget[i];
      this.aggTarget[i] = null;
      if (!target) continue;
      const wasAlive = target.alive;
      const hit = this.hit;
      hit.kind = 'bullet';
      hit.weapon = def.id;
      hit.damage = this.aggDamage[i];
      hit.zone = this.aggZone[i];
      hit.hitbox = this.aggHitbox[i];
      hit.attacker = req.shooter?.id ?? -1;
      hit.attackerFaction = req.faction;
      hit.x = this.aggPoint[i * 4];
      hit.y = this.aggPoint[i * 4 + 1];
      hit.z = this.aggPoint[i * 4 + 2];
      hit.dx = req.dx;
      hit.dy = req.dy;
      hit.dz = req.dz;
      hit.push = def.push * (def.pellets > 1 ? 1.5 : 1);
      hit.knockdown = this.aggKnock[i] === 1;
      target.applyHit(hit, this.outcome);
      this.report(target, wasAlive, hit, this.outcome, req.faction === 'player');
      s.hits++;
      s.damage += this.outcome.dealt;
      s.target = target;
      s.zone = hit.zone;
      if (hit.zone === 'head') s.headshots++;
      if (this.outcome.killed) s.kills++;
    }
    this.aggCount = 0;
  }

  /** Raises hit / kill events for a hit that was applied (used by melee and blasts too). */
  report(
    target: CombatTarget,
    wasAlive: boolean,
    hit: CombatHit,
    outcome: HitOutcome,
    byPlayer: boolean,
  ): void {
    if (!wasAlive) return;
    this.stats.hits++;
    if (hit.zone === 'head') this.stats.headshots++;
    this.bus.emit('combat:hit', {
      target: target.id,
      attacker: hit.attacker,
      byPlayer,
      weapon: hit.weapon,
      damage: outcome.dealt,
      zone: hit.zone,
      killed: outcome.killed,
      x: hit.x,
      y: hit.y,
      z: hit.z,
    });
    if (outcome.killed) {
      this.stats.kills++;
      this.bus.emit('combat:killed', {
        victim: target.id,
        victimIsPlayer: target.kind === 'player',
        attacker: hit.attacker,
        byPlayer,
        weapon: hit.weapon,
        headshot: hit.zone === 'head',
        x: hit.x,
        y: hit.y,
        z: hit.z,
      });
    }
  }

  private vehicleHit(v: VehicleInstance, damage: number, x: number, y: number, z: number): void {
    this.vehicleDamage?.damage(v, damage * VEHICLE_DAMAGE);
    const root = v.view.root;
    quat.copy(root.quaternion).invert();
    local.set(x, y, z).sub(root.position).applyQuaternion(quat);
    if (local.y > v.def.height * 0.55) this.glassHit(v, x, y, z);
  }

  /** A bullet through a window: intact → cracked → shattered. */
  private glassHit(v: VehicleInstance, x: number, y: number, z: number): void {
    const view = v.view;
    if (view.glass === 'intact') view.setGlass('cracked');
    else if (view.glass === 'cracked' && this.rng.chance(0.4)) {
      view.setGlass('shattered');
      this.fx?.glassBurst(x, y, z);
    }
  }
}
