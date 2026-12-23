import type * as THREE from 'three';
import type { EventBus, GameEvents } from '../core/events';
import type { Rng } from '../core/rng';
import type { FixedSystem, RenderSystem } from '../ecs/scheduler';
import { Group, interactionGroups } from '../physics/collision-groups';
import { createRayHit, type PhysicsWorld } from '../physics/physics-world';
import { CasingRenderer } from '../rendering/effects/casing-renderer';
import { DecalRenderer } from '../rendering/effects/decal-renderer';
import { TracerRenderer } from '../rendering/effects/tracer-renderer';
import type { ParticleSystem } from '../rendering/particles/particle-system';
import type { VehicleDamage } from '../vehicles/damage/vehicle-damage';
import type { WaterQuery } from '../vehicles/sim/vehicle-sim';
import type { VehicleManager } from '../vehicles/vehicle-manager';
import { CombatFx } from './effects/combat-fx';
import { emptyBlast, Explosions } from './explosions';
import { FireSystem } from './fire/fire-system';
import { Gunfire } from './gunfire';
import { Hitscan } from './hitscan';
import { Melee } from './melee';
import { Projectiles, type Projectile } from './projectiles/projectiles';
import { TargetRegistry } from './targets';
import { CASING_COLOUR, createWeaponMaterial } from './weapons/weapon-models';

export interface CombatWorldDeps {
  physics: PhysicsWorld;
  scene: THREE.Scene;
  bus: EventBus<GameEvents>;
  rng: Rng;
  vehicles: VehicleManager | null;
  vehicleDamage: VehicleDamage | null;
  water: WaterQuery | null;
  smoke: ParticleSystem | null;
  glow: ParticleSystem | null;
  /** Pool sizes (lower on the Low preset). */
  decals: number;
  casings: number;
  tracers: number;
}

const GROUND = interactionGroups(0xffff, Group.WORLD | Group.PROP);

/**
 * Everything shared by every fighter: the target registry, hitscan, gunfire, melee, thrown
 * projectiles, explosions, molotov fire and the pooled effects — plus their fixed and render
 * systems.
 */
export class CombatWorld {
  readonly targets = new TargetRegistry();
  readonly hitscan: Hitscan;
  readonly gunfire: Gunfire;
  readonly melee: Melee;
  readonly explosions: Explosions;
  readonly projectiles: Projectiles;
  readonly fire: FireSystem;
  readonly fx: CombatFx | null;
  readonly weaponMaterial = createWeaponMaterial();
  private readonly ray = createRayHit();
  private readonly blast = emptyBlast();

  constructor(private readonly deps: CombatWorldDeps) {
    const { physics, scene, bus, rng } = deps;
    this.hitscan = new Hitscan(physics, this.targets, deps.vehicles, deps.water);
    this.fx =
      deps.smoke && deps.glow
        ? new CombatFx(
            scene,
            deps.smoke,
            deps.glow,
            new TracerRenderer(deps.tracers),
            new DecalRenderer(deps.decals),
            new CasingRenderer(deps.casings, CASING_COLOUR),
            rng,
          )
        : null;
    this.gunfire = new Gunfire(this.hitscan, this.fx, deps.vehicleDamage, bus, rng);
    this.melee = new Melee(this.targets, this.hitscan, this.gunfire);
    const groundAt = (x: number, y: number, z: number): number | null => this.groundBelow(x, y, z, 6);
    this.explosions = new Explosions(
      this.targets,
      this.hitscan,
      this.gunfire,
      deps.vehicleDamage,
      this.fx,
      bus,
      groundAt,
    );
    this.fire = new FireSystem(
      this.targets,
      this.gunfire,
      deps.vehicles,
      deps.vehicleDamage,
      this.fx,
      bus,
      rng,
      (x, z, fromY) => {
        const ground = this.groundBelow(x, fromY, z, 2.5);
        // Decks and piers over the harbour burn; the water (or a shallow sea floor) does not.
        if (
          ground !== null &&
          deps.water &&
          ground < deps.water.waterLevel + 0.05 &&
          deps.water.isWater(x, z)
        )
          return null;
        return ground;
      },
    );
    this.projectiles = new Projectiles(physics, scene, this.weaponMaterial, (p, x, y, z) =>
      this.detonate(p, x, y, z),
    );
  }

  /** Ground height below (x, y, z) within `maxDrop`, or null (walls and steep faces excluded). */
  groundBelow(x: number, y: number, z: number, maxDrop: number): number | null {
    if (!this.deps.physics.castRay(x, y, z, 0, -1, 0, maxDrop, this.ray, GROUND)) return null;
    return this.ray.ny > 0.5 ? this.ray.y : null;
  }

  private detonate(p: Projectile, x: number, y: number, z: number): void {
    const spec = p.def.thrown;
    if (!spec) return;
    if (spec.fire) {
      this.fx?.glassBurst(x, y, z);
      this.fire.ignite(x, y, z, p.thrower, p.faction, spec.damage);
      return;
    }
    const b = this.blast;
    b.x = x;
    b.y = y + 0.15;
    b.z = z;
    b.radius = spec.radius;
    b.damage = spec.damage;
    b.weapon = p.def.id;
    b.attacker = p.thrower;
    b.faction = p.faction;
    b.vehicles = true;
    b.effects = true;
    this.explosions.detonate(b);
  }

  createFixedSystem(): FixedSystem {
    return {
      name: 'combatWorld',
      phase: 'postPhysics',
      fixedUpdate: (ctx) => {
        this.projectiles.step(ctx.dt);
        this.fire.fixedUpdate(ctx.dt);
      },
    };
  }

  createRenderSystem(camera: THREE.Camera): RenderSystem {
    return {
      name: 'combatEffects',
      phase: 'ui',
      renderUpdate: (ctx) => {
        this.projectiles.sync(ctx.alpha);
        this.fire.renderUpdate(ctx.frameSeconds);
        this.fx?.update(ctx.frameSeconds, camera);
      },
    };
  }

  clear(): void {
    this.projectiles.clear();
    this.fire.clear();
    this.fx?.tracers.clear();
    this.fx?.decals.clear();
    this.fx?.casings.clear();
  }
}
