import * as THREE from 'three';
import type { Rng } from '../../core/rng';
import type { CasingRenderer } from '../../rendering/effects/casing-renderer';
import type { DecalRenderer } from '../../rendering/effects/decal-renderer';
import type { TracerRenderer } from '../../rendering/effects/tracer-renderer';
import { PARTICLES, type ParticleSpec, type ParticleSystem } from '../../rendering/particles/particle-system';
import type { ShotHitKind } from '../hitscan';

/** Combat particle looks (on top of the shared vehicle ones). */
export const COMBAT_PARTICLES = {
  muzzle: { size: 0.32, growth: 1.5, life: 0.06, r: 1, g: 0.78, b: 0.4, alpha: 1, buoyancy: 0, drag: 0 },
  muzzleSmoke: {
    size: 0.18,
    growth: 0.9,
    life: 0.7,
    r: 0.6,
    g: 0.6,
    b: 0.6,
    alpha: 0.18,
    buoyancy: 0.6,
    drag: 3,
  },
  blood: {
    size: 0.12,
    growth: 0.5,
    life: 0.45,
    r: 0.42,
    g: 0.03,
    b: 0.03,
    alpha: 0.85,
    buoyancy: -6,
    drag: 2.5,
  },
  splash: {
    size: 0.22,
    growth: 0.6,
    life: 0.7,
    r: 0.82,
    g: 0.9,
    b: 0.95,
    alpha: 0.7,
    buoyancy: -9.8,
    drag: 0.8,
  },
  chip: { size: 0.05, growth: 0, life: 0.6, r: 0.5, g: 0.48, b: 0.45, alpha: 0.9, buoyancy: -9.8, drag: 0.5 },
  ember: { size: 0.1, growth: -0.08, life: 0.9, r: 1, g: 0.55, b: 0.15, alpha: 0.9, buoyancy: 1.5, drag: 1 },
} satisfies Record<string, ParticleSpec>;

/**
 * All visible combat feedback, pooled: muzzle flashes (particles + one shared short-lived light),
 * tracers, material impacts (dust and chips on stone, sparks on metal, blood on people, splashes on
 * water), bullet-hole and scorch decals, ejected casings, grenade blasts and fire.
 */
export class CombatFx {
  /**
   * One point light shared by muzzle flashes and blasts (a constant light count means no shader
   * recompiles; a blast keeps it until it fades).
   */
  readonly light = new THREE.PointLight(0xffc070, 0, 14, 2);
  private lightTime = 0;
  private lightDuration = 0.05;
  private lightPeak = 0;
  /** Effects spawned (tests / stats). */
  readonly counts = { flashes: 0, tracers: 0, impacts: 0, decals: 0, casings: 0, blasts: 0 };
  /** Told about every bullet impact (the audio plays the material's sound). */
  readonly impactListeners: ((kind: ShotHitKind, x: number, y: number, z: number) => void)[] = [];

  constructor(
    scene: THREE.Scene,
    private readonly smoke: ParticleSystem,
    private readonly glow: ParticleSystem,
    readonly tracers: TracerRenderer,
    readonly decals: DecalRenderer,
    readonly casings: CasingRenderer,
    private readonly rng: Rng,
  ) {
    scene.add(this.light, tracers.mesh, decals.mesh, casings.mesh);
  }

  muzzleFlash(x: number, y: number, z: number, dx: number, dy: number, dz: number, strength: number): void {
    const g = this.glow;
    g.emit(x, y, z, dx * 2, dy * 2, dz * 2, COMBAT_PARTICLES.muzzle);
    g.emit(x + dx * 0.08, y + dy * 0.08, z + dz * 0.08, dx * 4, dy * 4, dz * 4, COMBAT_PARTICLES.muzzle);
    this.smoke.emit(x, y, z, dx * 0.6, dy * 0.6 + 0.2, dz * 0.6, COMBAT_PARTICLES.muzzleSmoke);
    this.counts.flashes++;
    // A fading blast keeps the light.
    if (this.lightDuration > 0.1 && this.lightTime > 0.05) return;
    this.light.position.set(x + dx * 0.15, y + dy * 0.15, z + dz * 0.15);
    this.light.distance = 14;
    this.lightPeak = 30 + 40 * strength;
    this.lightDuration = 0.05;
    this.lightTime = 0.05;
  }

  tracer(ax: number, ay: number, az: number, bx: number, by: number, bz: number): void {
    this.tracers.add(ax, ay, az, bx, by, bz);
    this.counts.tracers++;
  }

  /** A bullet hitting something at (x, y, z) with surface normal n; `decal` leaves a hole. */
  impact(
    kind: ShotHitKind,
    x: number,
    y: number,
    z: number,
    nx: number,
    ny: number,
    nz: number,
    decal: boolean,
  ): void {
    const r = (): number => this.rng.range(-1, 1);
    this.counts.impacts++;
    for (const listener of this.impactListeners) listener(kind, x, y, z);
    switch (kind) {
      case 'character':
        for (let i = 0; i < 5; i++)
          this.smoke.emit(
            x,
            y,
            z,
            nx * 1.5 + r() * 1.2,
            ny * 1.5 + r() * 1.2 + 0.5,
            nz * 1.5 + r() * 1.2,
            COMBAT_PARTICLES.blood,
          );
        return;
      case 'water':
        for (let i = 0; i < 7; i++)
          this.smoke.emit(
            x,
            y,
            z,
            r() * 0.9,
            2.5 + this.rng.next() * 2.5,
            r() * 0.9,
            COMBAT_PARTICLES.splash,
          );
        return;
      case 'vehicle':
      case 'prop':
        for (let i = 0; i < 6; i++)
          this.glow.emit(x, y, z, nx * 3 + r() * 3, ny * 3 + r() * 3 + 1, nz * 3 + r() * 3, PARTICLES.spark);
        this.smoke.emit(x, y, z, nx * 0.5, ny * 0.5 + 0.3, nz * 0.5, COMBAT_PARTICLES.muzzleSmoke);
        if (decal && kind === 'prop') this.addDecal(x, y, z, nx, ny, nz);
        return;
      case 'world':
        this.smoke.emit(
          x,
          y,
          z,
          nx * 1.2 + r() * 0.4,
          ny * 1.2 + r() * 0.4 + 0.2,
          nz * 1.2 + r() * 0.4,
          PARTICLES.dust,
        );
        for (let i = 0; i < 4; i++)
          this.smoke.emit(
            x,
            y,
            z,
            nx * 3 + r() * 2,
            ny * 3 + r() * 2 + 1,
            nz * 3 + r() * 2,
            COMBAT_PARTICLES.chip,
          );
        if (this.rng.chance(0.5))
          this.glow.emit(x, y, z, nx * 4 + r() * 2, ny * 4 + r() * 2, nz * 4 + r() * 2, PARTICLES.spark);
        if (decal) this.addDecal(x, y, z, nx, ny, nz);
        return;
      case 'none':
        return;
    }
  }

  private addDecal(x: number, y: number, z: number, nx: number, ny: number, nz: number): void {
    this.decals.add('bullet', x, y, z, nx, ny, nz, this.rng.range(0, Math.PI * 2));
    this.counts.decals++;
  }

  /** A shell casing from the ejection port, flung to the shooter's right. */
  casing(x: number, y: number, z: number, rightX: number, rightZ: number, floorY: number): void {
    const s = 1.6 + this.rng.next() * 1.2;
    this.casings.add(
      x,
      y,
      z,
      rightX * s + this.rng.range(-0.3, 0.3),
      1.6 + this.rng.next(),
      rightZ * s,
      floorY,
      this.rng.range(12, 30),
    );
    this.counts.casings++;
  }

  /** Grenade blast: fireball, flash, sparks, smoke, a scorch mark and a light. */
  explosion(x: number, y: number, z: number, radius: number, groundY: number | null): void {
    const r = (k: number): number => this.rng.range(-k, k);
    for (let i = 0; i < 6; i++) this.glow.emit(x, y, z, r(2), this.rng.range(1, 4), r(2), PARTICLES.fireball);
    this.glow.emit(x, y + 0.5, z, 0, 0, 0, PARTICLES.flash);
    for (let i = 0; i < 36; i++)
      this.glow.emit(x, y, z, r(12), this.rng.range(3, 14), r(12), PARTICLES.spark);
    for (let i = 0; i < 10; i++)
      this.smoke.emit(
        x + r(1),
        y + 0.6,
        z + r(1),
        r(1.2),
        this.rng.range(1.5, 4.5),
        r(1.2),
        PARTICLES.blackSmoke,
      );
    for (let i = 0; i < 8; i++)
      this.smoke.emit(x, y + 0.2, z, r(5), this.rng.range(0.5, 2), r(5), PARTICLES.dust);
    if (groundY !== null) {
      this.decals.add('scorch', x, groundY, z, 0, 1, 0, this.rng.range(0, Math.PI * 2));
      this.counts.decals++;
    }
    this.light.position.set(x, y + 1.5, z);
    this.light.distance = Math.max(30, radius * 5);
    this.lightPeak = 400;
    this.lightDuration = 0.5;
    this.lightTime = 0.5;
    this.counts.blasts++;
  }

  /** Flames of one burning patch (called a few times per second per patch). */
  flames(x: number, y: number, z: number, radius: number, strength: number): void {
    const r = (): number => this.rng.range(-radius, radius) * 0.8;
    this.glow.emit(x + r(), y + 0.05, z + r(), r() * 0.2, 0.9 + this.rng.next(), r() * 0.2, PARTICLES.fire);
    if (strength > 0.5) this.glow.emit(x + r(), y + 0.1, z + r(), 0, 1.2, 0, PARTICLES.fire);
    if (this.rng.chance(0.3)) this.glow.emit(x + r(), y + 0.2, z + r(), r(), 2, r(), COMBAT_PARTICLES.ember);
    if (this.rng.chance(0.35)) this.smoke.emit(x + r(), y + 1, z + r(), 0, 1.4, 0, PARTICLES.blackSmoke);
  }

  /** Glass bursting out of a window (shot). */
  glassBurst(x: number, y: number, z: number): void {
    for (let i = 0; i < 14; i++)
      this.smoke.emit(
        x,
        y,
        z,
        this.rng.range(-1.5, 1.5),
        this.rng.range(0.5, 2),
        this.rng.range(-1.5, 1.5),
        PARTICLES.glass,
      );
  }

  /** Render rate: tracers, casings and light fades. */
  update(dt: number, camera: THREE.Camera): void {
    this.tracers.update(dt, camera);
    this.casings.update(dt);
    if (this.lightTime > 0) {
      this.lightTime = Math.max(0, this.lightTime - dt);
      this.light.intensity = this.lightPeak * (this.lightTime / this.lightDuration) ** 2;
    } else this.light.intensity = 0;
  }
}
