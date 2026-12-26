import * as THREE from 'three';
import type { EventBus, GameEvents } from '../../core/events';
import type { Rng } from '../../core/rng';
import type { FixedSystem, RenderContext, RenderSystem } from '../../ecs/scheduler';
import type { Side, Touch } from '../../physics/contacts';
import type { PhysicsWorld } from '../../physics/physics-world';
import { PARTICLES, type ParticleSystem } from '../../rendering/particles/particle-system';
import { rehearseCrash, type PartInfo } from '../body/vehicle-mesh';
import { RaycastVehicle } from '../sim/raycast-vehicle';
import type { VehicleInstance, VehicleManager } from '../vehicle-manager';
import {
  HARM,
  harmFrom,
  lampPlace,
  LAMPS,
  mendHarm,
  partBend,
  powerLeft,
  share,
  stepHarm,
  wheelBend,
  zoneDamage,
} from './harm';
import { LooseParts } from './loose-parts';

/**
 * A crash is as hard as the change it makes to the vehicle's speed (km/h): a wall at 50 km/h changes it by
 * 50, an equal car standing in the way by 25, a litter bin by 2.
 */
export const DAMAGE = {
  /** The engine takes damage from here on, evenly more up to `maxCrash` of its durability. */
  engineFrom: 10,
  engineFull: 120,
  maxCrash: 0.6,
  crackFrom: 15,
  shatterFrom: 30,
  /** Contacts within this window belong to the same crash (only a harder hit adds damage). */
  crashWindow: 0.3,
  /** A dead engine still burns this long before it blows (time to bail out). */
  minFuse: 2.2,
  /** A blow this hard tears off a wheel, if the vehicle is hit no farther from its tyre than `wheelReach` (m). */
  wheelFrom: 55,
  wheelReach: 0.9,
  /** The body gives way from `dentFrom` on, at `dentFull` by `dentMax` (m; how it spreads: `DENT`). */
  dentFrom: 6,
  dentFull: 80,
  dentMax: 0.36,
  /** Engine health fractions where smoke and fire start; seconds of fire before it blows. */
  smokeAt: 0.4,
  fireAt: 0.15,
  fuse: 5,
  explosionRadius: 11,
  explosionImpulse: 9,
  /** Chain reaction: engine damage (× durability) to vehicles at the centre of a blast. */
  chainDamage: 1.15,
  /** Engine damage per point of bullet damage. */
  bullets: 1.5,
  /** Share of the hull under water that puts a fire out (and stops engine smoke). */
  dousedAt: 0.45,
} as const;

/** How much darker smoke, steam and dust are at night. */
const SMOKE_AT_NIGHT = 0.92;
/** Above this heat a boiling engine steams. */
const STEAM_FROM = 0.25;
/** A blast this strong (0 … 1) breaks all lamps, or bursts the tyres that are not tougher than this. */
const BLAST = { lamps: 0.3, tyres: 0.55, toughest: 100 } as const;

const point = new THREE.Vector3();
const inward = new THREE.Vector3();
const area = new THREE.Box3();
const quat = new THREE.Quaternion();
const vec = new THREE.Vector3();

/** How far the body is pushed in where it is hit (m; `blow` in km/h). */
const dentDepth = (blow: number): number => DAMAGE.dentMax * share(blow, DAMAGE.dentFrom, DAMAGE.dentFull);

/** Share of the durability that one crash costs (`blow` in km/h). */
export const engineDamage = (blow: number): number =>
  DAMAGE.maxCrash * share(blow, DAMAGE.engineFrom, DAMAGE.engineFull);

/** Distance between two boxes (m). */
const boxGap = (a: THREE.Box3, b: THREE.Box3): number =>
  Math.hypot(
    Math.max(0, a.min.x - b.max.x, b.min.x - a.max.x),
    Math.max(0, a.min.y - b.max.y, b.min.y - a.max.y),
    Math.max(0, a.min.z - b.max.z, b.min.z - a.max.z),
  );

/** A car that a story is about: it must still be driven afterwards. */
const isStory = (v: VehicleInstance): boolean => v.owner === 'mission';

/**
 * Turns crashes into vehicle damage: dents where the vehicle is hit, cracked then shattered glass, damage to the part
 * that is hit (`harm.ts`: cooling, tank, lamps), bent and lost doors, bonnets and bumpers, bent, flat and lost wheels,
 * engine damage → smoke → fire → explosion with a radial impulse, chain reactions and a burnt-out
 * wreck.
 */
export class VehicleDamage {
  /** Per vehicle: hardest blow (km/h) of the current crash, and seconds left in its window. */
  private readonly crashes = new Map<VehicleInstance, { peak: number; left: number }>();
  private readonly loose: LooseParts;
  private readonly flash = new THREE.PointLight(0xffb060, 0, 40, 1.6);
  private flashTime = 0;
  private emitTimer = 0;
  /** Explosions so far (tests / stats). */
  explosions = 0;

  constructor(
    private readonly physics: PhysicsWorld,
    private readonly vehicles: VehicleManager,
    scene: THREE.Scene,
    private readonly smoke: ParticleSystem,
    private readonly glow: ParticleSystem,
    private readonly bus: EventBus<GameEvents>,
    private readonly rng: Rng,
  ) {
    this.loose = new LooseParts(physics, scene, vehicles.materials, glow, rng);
    scene.add(this.flash);
    vehicles.listeners.removed.push((v) => this.crashes.delete(v));
  }

  createFixedSystem(): FixedSystem {
    return {
      name: 'vehicleDamage',
      phase: 'postPhysics',
      fixedUpdate: (ctx): void => {
        for (const [v, crash] of this.crashes) {
          crash.left -= ctx.dt;
          if (crash.left <= 0) this.crashes.delete(v);
        }
        for (const touch of this.physics.contacts.touches) {
          this.feel(touch, touch.a, touch.b, -1);
          this.feel(touch, touch.b, touch.a, 1);
        }
        const list = this.vehicles.vehicles;
        for (let i = 0; i < list.length; i++) this.stepVehicle(list[i], ctx.dt);
        this.loose.step(ctx.dt);
      },
    };
  }

  /** Render: smoke/fire emitters, loose parts, explosion light. */
  createRenderSystem(camera: THREE.PerspectiveCamera, viewportHeight: () => number): RenderSystem {
    return {
      name: 'vehicleEffects',
      phase: 'ui',
      renderUpdate: (ctx: RenderContext): void => {
        const dt = ctx.frameSeconds;
        this.emitTimer += dt;
        const emitNow = this.emitTimer > 0.05;
        if (emitNow) this.emitTimer = 0;
        for (const v of this.vehicles.vehicles) {
          const health = v.engineHealth / v.def.durability;
          const steams = v.harm.heat > STEAM_FROM && v.sim.engineOn;
          if (!emitNow || (health > DAMAGE.smokeAt && !steams && !v.onFire && !v.wrecked)) continue;
          if (v.sim.water.submerged > DAMAGE.dousedAt) continue;
          const root = v.view.root;
          point.set(
            0,
            v.def.height * 0.75,
            v.def.kind === 'boat' ? -v.def.length * 0.4 : v.def.length * 0.32,
          );
          point.applyQuaternion(root.quaternion).add(root.position);
          const j = (): number => this.rng.range(-0.25, 0.25);
          if (v.onFire) {
            this.glow.emit(point.x + j(), point.y, point.z + j(), j(), 0.8, j(), PARTICLES.fire);
            this.glow.emit(point.x + j(), point.y + 0.1, point.z + j(), j(), 1.1, j(), PARTICLES.fire);
            this.smoke.emit(point.x, point.y + 0.6, point.z, j(), 1.5, j(), PARTICLES.blackSmoke);
          } else if (v.wrecked) {
            this.smoke.emit(point.x, point.y, point.z, j(), 0.8, j(), PARTICLES.blackSmoke);
          } else if (steams) {
            const up = 0.6 + 1.2 * v.harm.heat;
            this.smoke.emit(point.x + 2 * j(), point.y, point.z + 2 * j(), j(), up, j(), PARTICLES.steam);
          }
          if (!v.onFire && !v.wrecked && health <= DAMAGE.smokeAt) {
            this.smoke.emit(
              point.x + j(),
              point.y,
              point.z + j(),
              j(),
              0.6,
              j(),
              health < DAMAGE.fireAt * 1.8 ? PARTICLES.blackSmoke : PARTICLES.smoke,
            );
          }
        }
        this.loose.draw(ctx.alpha);
        if (this.flashTime > 0) {
          this.flashTime = Math.max(0, this.flashTime - dt);
          this.flash.intensity = 250 * (this.flashTime / 0.5) ** 2;
        }
        this.smoke.light = 1 - SMOKE_AT_NIGHT * this.vehicles.night;
        this.smoke.update(dt, camera, viewportHeight());
        this.glow.update(dt, camera, viewportHeight());
      },
    };
  }

  /** Rehearses a crash and shows samples of what may come off a vehicle, for the shader warm-up. Returns their removal. */
  warmUp(at: THREE.Vector3): () => void {
    rehearseCrash();
    return this.loose.warmUp(at.x, at.y, at.z);
  }

  /** Everything that has come off and still lies about. */
  get loosePartCount(): number {
    return this.loose.count;
  }

  /** Takes `blow` from the health of the engine (crashes, weapons, fire, console). */
  damage(v: VehicleInstance, blow: number): void {
    if (v.wrecked) return;
    const amount = blow * v.frailty;
    v.engineHealth = Math.max(0, v.engineHealth - amount);
    this.bus.emit('vehicle:damaged', { vehicle: v.id, engineHealth: v.engineHealth, amount });
    if (v.engineHealth <= v.def.durability * DAMAGE.fireAt && !v.onFire) this.ignite(v);
  }

  /** Mends everything but the engine: what a body shop does. */
  mend(v: VehicleInstance): void {
    mendHarm(v.harm);
    v.view.setLamps(v.harm.lamps);
    if (v.sim instanceof RaycastVehicle) {
      for (const w of v.sim.wheels) {
        w.detached = w.flat = false;
        w.bend = 0;
      }
    }
  }

  repair(v: VehicleInstance): void {
    this.mend(v);
    v.engineHealth = v.def.durability;
    v.onFire = false;
    v.fireTime = 0;
    v.view.mend();
    if (v.sim instanceof RaycastVehicle) v.sim.balanced = true;
    v.sim.enginePower = 1;
  }

  /**
   * A bullet hits a vehicle at `at` (in its axes), or one of its wheels (else −1). The cars of a story keep their
   * tyres, unless the player shoots at them.
   */
  shot(v: VehicleInstance, at: THREE.Vector3, damage: number, wheel: number, byPlayer: boolean): void {
    const { harm, def, sim } = v;
    if (wheel >= 0 && sim instanceof RaycastVehicle && !sim.wheels[wheel].flat) {
      if (isStory(v) && !byPlayer) return;
      harm.tyres[wheel] += damage;
      if (harm.tyres[wheel] >= def.tyreToughness) this.burst(v, sim, wheel, byPlayer);
      return;
    }
    this.damage(v, damage * DAMAGE.bullets);
    if (def.kind === 'boat' || v.wrecked) return;
    const ruin = (damage * v.frailty) / HARM.bulletsToRuin;
    const nose = def.length - def.rearOverhang - def.wheelbase / 2;
    if (at.z > nose - def.length * 0.25) harm.front = Math.min(1, harm.front + ruin);
    else if (at.z < nose - def.length * 0.75) harm.rear = Math.min(1, harm.rear + ruin);
    area.set(at, at);
    this.breakLamps(v, HARM.bulletLamp);
  }

  /** The tyre loses its air. */
  private burst(v: VehicleInstance, sim: RaycastVehicle, wheel: number, byPlayer: boolean): void {
    const w = sim.wheels[wheel];
    if (w.flat || w.detached) return;
    w.flat = true;
    this.bus.emit('vehicle:tyreBurst', { vehicle: v.id, wheel, byPlayer });
  }

  /** Breaks the lamps within `reach` (m) of the place that is hit (`area`). */
  private breakLamps(v: VehicleInstance, reach: number): void {
    const { lamps } = v.harm;
    let broken = false;
    for (let i = 0; i < LAMPS; i++) {
      if (lamps[i] === 1) continue;
      lampPlace(v.def, i, point);
      if (area.distanceToPoint(point) > reach) continue;
      lamps[i] = 1;
      broken = true;
    }
    if (broken) v.view.setLamps(lamps);
  }

  /** Blows a vehicle up now (debug, chain reactions, weapons). */
  explode(v: VehicleInstance): void {
    if (v.wrecked) return;
    v.wrecked = true;
    v.onFire = true;
    v.fireTime = 0;
    v.engineHealth = 0;
    v.sim.engineOn = false;
    v.sim.enginePower = 0;
    v.siren = false;
    v.view.setBurnt();
    if (v.occupant) {
      v.occupant.seat = null;
      v.occupant = null;
    }
    const t = v.sim.body.translation();
    const cx = t.x;
    const cy = t.y + v.def.height * 0.5;
    const cz = t.z;
    this.explosions++;
    // Fireball, flash, smoke, sparks.
    for (let i = 0; i < 6; i++)
      this.glow.emit(
        cx,
        cy,
        cz,
        this.rng.range(-2, 2),
        this.rng.range(1, 4),
        this.rng.range(-2, 2),
        PARTICLES.fireball,
      );
    this.glow.emit(cx, cy + 0.5, cz, 0, 0, 0, PARTICLES.flash);
    for (let i = 0; i < 40; i++) {
      this.glow.emit(
        cx,
        cy,
        cz,
        this.rng.range(-12, 12),
        this.rng.range(4, 16),
        this.rng.range(-12, 12),
        PARTICLES.spark,
      );
    }
    for (let i = 0; i < 10; i++) {
      this.smoke.emit(
        cx + this.rng.range(-1, 1),
        cy + 1,
        cz + this.rng.range(-1, 1),
        this.rng.range(-1, 1),
        this.rng.range(2, 5),
        this.rng.range(-1, 1),
        PARTICLES.blackSmoke,
      );
    }
    this.flash.position.set(cx, cy + 1.5, cz);
    this.flashTime = 0.5;
    this.blowApart(v);
    // The wreck jumps and spins.
    const body = v.sim.body;
    body.applyImpulse({ x: 0, y: v.def.mass * 5.5, z: 0 }, true);
    body.applyTorqueImpulse(
      {
        x: v.def.mass * this.rng.range(-1.2, 1.2),
        y: v.def.mass * this.rng.range(-0.6, 0.6),
        z: v.def.mass * this.rng.range(-1.2, 1.2),
      },
      true,
    );
    // Push and damage everything around (chain reactions).
    this.blast(cx, cy, cz, DAMAGE.explosionRadius, 1, v);
    this.bus.emit('vehicle:exploded', { vehicle: v.id, x: cx, y: cy, z: cz });
  }

  /**
   * A blast at (cx, cy, cz): vehicles within `radius` are pushed away and damaged (`strength` 1 =
   * a car exploding: chain reactions at the centre), and their glass breaks when close.
   */
  blast(
    cx: number,
    cy: number,
    cz: number,
    radius: number,
    strength: number,
    except: VehicleInstance | null = null,
  ): void {
    for (const other of this.vehicles.vehicles) {
      if (other === except) continue;
      const o = other.sim.body.translation();
      const dx = o.x - cx;
      const dy = o.y - cy;
      const dz = o.z - cz;
      const dist = Math.hypot(dx, dy, dz);
      if (dist > radius) continue;
      const falloff = 1 - dist / radius;
      const k = (DAMAGE.explosionImpulse * other.def.mass * falloff * strength) / Math.max(1, dist);
      other.sim.body.applyImpulse(
        { x: dx * k, y: Math.abs(dy) * k + other.def.mass * 3 * falloff * strength, z: dz * k },
        true,
      );
      this.damage(other, other.def.durability * DAMAGE.chainDamage * falloff * falloff * strength);
      if (falloff > 0.3) this.breakGlass(other, 'shattered');
      this.batter(
        other,
        dx / Math.max(1, dist),
        dy / Math.max(1, dist),
        dz / Math.max(1, dist),
        falloff * strength,
      );
    }
  }

  /** A blast from the side opposite to (dx, dy, dz), 0 … 1 strong: the parts facing it, lamps, tyres. */
  private batter(v: VehicleInstance, dx: number, dy: number, dz: number, force: number): void {
    const { sim, harm } = v;
    if (!(sim instanceof RaycastVehicle)) return;
    inward.set(dx, dy, dz).applyQuaternion(quat.copy(sim.body.rotation()).invert());
    harmFrom(harm, inward.x, inward.y, inward.z, force * v.frailty);
    if (force <= BLAST.lamps) return;
    // The side that faces the blast is pushed in.
    const reach = Math.min(
      v.def.width / 2 / Math.max(1e-3, Math.abs(inward.x)),
      v.def.length / 2 / Math.max(1e-3, Math.abs(inward.z)),
    );
    point.set(-inward.x * reach, v.def.height * 0.4, -inward.z * reach);
    v.view.dent(area.set(point, point), inward, DAMAGE.dentMax * 0.6 * force);
    harm.lamps.fill(1);
    v.view.setLamps(harm.lamps);
    if (force <= BLAST.tyres || isStory(v)) return;
    for (let i = 0; i < sim.wheels.length; i++)
      if (v.def.tyreToughness < BLAST.toughest) this.burst(v, sim, i, false);
  }

  private ignite(v: VehicleInstance): void {
    v.onFire = true;
    v.fireTime = 0;
    this.bus.emit('vehicle:onFire', { vehicle: v.id });
  }

  /** Leaks, heat, what is left of the engine's power, and fire. */
  private stepVehicle(v: VehicleInstance, dt: number): void {
    const { harm, sim } = v;
    stepHarm(harm, sim.engineOn, isStory(v), dt);
    if (harm.fuel <= 0) sim.engineOn = false;
    sim.enginePower = v.wrecked
      ? 0
      : v.onFire
        ? HARM.burningPower
        : powerLeft(v.engineHealth / v.def.durability, harm.heat, DAMAGE.smokeAt, DAMAGE.fireAt);
    if (!v.onFire) return;
    if (v.sim.water.submerged > DAMAGE.dousedAt) {
      // The water puts the fire out (a drowned engine cannot burn or blow up any more).
      v.onFire = false;
      v.fireTime = 0;
      return;
    }
    v.fireTime += dt;
    if (!v.wrecked) {
      v.engineHealth = Math.max(0, v.engineHealth - v.def.durability * 0.02 * dt);
      const fuse = v.engineHealth <= 0 ? DAMAGE.minFuse : DAMAGE.fuse;
      if (v.fireTime >= fuse) this.explode(v);
    } else if (v.fireTime > 9) v.onFire = false;
  }

  /** One side of a touch, if it is a vehicle: tells the game about crashes and scrapes, and does the damage. */
  private feel(touch: Touch, self: Side, other: Side, push: 1 | -1): void {
    if (self.thing.kind !== 'vehicle') return;
    const { impact, scrape } = touch;
    if (!impact && scrape !== 'starts' && scrape !== 'ended') return;
    const v = this.vehicles.byId(self.thing.id);
    if (!v || v.spawnGrace > 0) return;
    const { kind, id, material } = other.thing;
    const { x, y, z } = touch;
    const met = { vehicle: v.id, other: kind, otherId: id, material, x, y, z };
    if (impact) {
      this.bus.emit('vehicle:impact', {
        ...met,
        speed: touch.speed,
        slide: touch.slide,
        dv: self.dv,
        nx: touch.nx * push,
        ny: touch.ny * push,
        nz: touch.nz * push,
      });
      this.crash(v, touch, self, push);
    }
    if (scrape === 'starts' || scrape === 'ended')
      this.bus.emit('vehicle:scrape', {
        ...met,
        on: scrape === 'starts',
        speed: touch.slide,
        seconds: touch.scrapeSeconds,
      });
  }

  /** What a crash does to the vehicle that is hit at `self`. */
  private crash(v: VehicleInstance, touch: Touch, self: Side, push: 1 | -1): void {
    const blow = self.dv * 3.6;
    // A crash into several things at once: only a harder blow than the hardest so far adds damage.
    const crash = this.crashes.get(v);
    const before = crash?.peak ?? 0;
    if (crash) crash.left = DAMAGE.crashWindow;
    if (blow <= before) return;
    if (crash) crash.peak = blow;
    else this.crashes.set(v, { peak: blow, left: DAMAGE.crashWindow });
    const amount = engineDamage(blow) - engineDamage(before);
    if (amount > 0) this.damage(v, v.def.durability * amount);
    if (v.wrecked) return;
    if (blow >= DAMAGE.crackFrom) this.breakGlass(v, blow >= DAMAGE.shatterFrom ? 'shattered' : 'cracked');
    const { x, y, z, w } = v.sim.body.rotation();
    quat.set(-x, -y, -z, w);
    inward.set(touch.nx, touch.ny, touch.nz).multiplyScalar(push).applyQuaternion(quat);
    if (touch.points > 0) {
      this.touchedArea(self.at, touch.points);
      const depth = dentDepth(blow) - dentDepth(before);
      if (depth > 0) v.view.dent(area, inward, depth, before > 0);
      this.hitParts(v, blow, before);
    }
    if (v.def.kind === 'boat') return;
    harmFrom(v.harm, inward.x, inward.y, inward.z, (zoneDamage(blow) - zoneDamage(before)) * v.frailty);
    if (touch.points === 0) return;
    if (blow >= HARM.lampFrom) this.breakLamps(v, HARM.lampReach);
    if (blow >= HARM.bendFrom) this.hitWheels(v, self.at, touch.points, blow);
  }

  /** The box around the points where the vehicle is touched, in `area`. */
  private touchedArea(at: Float32Array, count: number): void {
    area.makeEmpty();
    for (let i = 0; i < count; i++) area.expandByPoint(point.fromArray(at, i * 3));
  }

  /** Cracks or shatters the windows, if they are not worse already. */
  breakGlass(v: VehicleInstance, state: 'cracked' | 'shattered'): void {
    const { glass } = v.view;
    if (v.view.burnt || glass === 'shattered' || glass === state) return;
    v.view.setGlass(state);
    const t = v.sim.body.translation();
    this.bus.emit('vehicle:glass', { vehicle: v.id, state, x: t.x, y: t.y + v.def.height * 0.75, z: t.z });
    if (state === 'cracked') return;
    for (let i = 0; i < 24; i++) {
      this.smoke.emit(
        t.x + this.rng.range(-0.8, 0.8),
        t.y + v.def.height * 0.75,
        t.z + this.rng.range(-1, 1),
        this.rng.range(-2, 2),
        this.rng.range(0.5, 2.5),
        this.rng.range(-2, 2),
        PARTICLES.glass,
      );
    }
  }

  /**
   * Bends what is hit (`area`, pushed along `inward`): bumpers and bonnet from before or behind, doors from the side. What
   * is bent too far comes off; the cars of a story keep their parts, because scenes are played round them.
   */
  private hitParts(v: VehicleInstance, blow: number, before: number): void {
    const { view } = v;
    view.model.parts.forEach(({ kind, box }, i) => {
      const part = view.parts[i];
      if (part.lost) return;
      const centre = box.getCenter(point);
      const facing = kind === 'door' ? -inward.x * Math.sign(centre.x) : -inward.z * Math.sign(centre.z);
      if (facing < 0.5 || boxGap(box, area) > HARM.partReach) return;
      const more = (partBend(kind, blow) - partBend(kind, before)) * v.frailty;
      if (more <= 0) return;
      const bent = Math.min(1, part.bent + more);
      if (bent >= 1 && !isStory(v)) {
        this.comeOff(v, i);
        return;
      }
      // It hangs on the side that was hit; after a hit in the middle on either.
      const side = area.getCenter(vec).x / (v.def.width * 0.35);
      const lean = Math.abs(side) > 0.3 ? Math.max(-1, Math.min(1, side)) : v.id % 2 === 0 ? 0.6 : -0.6;
      view.bendPart(i, bent, lean);
    });
  }

  /** Bends the first part of this kind that is still there, or takes it off (`bent` 1). False if there is none (console, tests). */
  bend(v: VehicleInstance, kind: PartInfo['kind'], bent: number): boolean {
    const i = v.view.model.parts.findIndex((part, k) => part.kind === kind && !v.view.parts[k].lost);
    if (i < 0) return false;
    if (bent >= 1) this.comeOff(v, i);
    else v.view.bendPart(i, bent, 0.8);
    return true;
  }

  /** A door, the bonnet or a bumper falls off. */
  private comeOff(v: VehicleInstance, part: number): void {
    this.loose.part(v, part);
    v.view.losePart(part);
  }

  /** What a vehicle looks like after it has blown up: bulged, on bare rims, most of its parts gone. */
  private blowApart(v: VehicleInstance): void {
    const { view, sim, def } = v;
    if (sim instanceof RaycastVehicle) for (const w of sim.wheels) w.flat = true;
    const side = def.width / 2;
    for (const [x, y, z, nx, ny] of [
      [0, def.height, -0.2, 0, 1],
      [side, def.height * 0.45, this.rng.range(-1, 0.5), 1, 0],
      [-side, def.height * 0.45, this.rng.range(-1, 0.5), -1, 0],
    ] as const) {
      point.set(x, y, z);
      view.dent(area.set(point, point), vec.set(nx, ny, 0), this.rng.range(0.1, 0.2));
    }
    view.model.parts.forEach(({ kind }, i) => {
      if (view.parts[i].lost) return;
      if (kind === 'bonnet' || this.rng.chance(0.5)) this.comeOff(v, i);
      else view.bendPart(i, 1, this.rng.chance(0.5) ? 1 : -1);
    });
  }

  /**
   * Bends the suspension next to where the vehicle is hit; a harder blow bursts the tyre, or tears the wheel off. A
   * blow that is spread over the whole front reaches each wheel with its share of the points only. The cars of a
   * story keep their wheels and tyres: nobody could finish a drive against the clock on three.
   */
  private hitWheels(v: VehicleInstance, at: Float32Array, count: number, blow: number): void {
    const { sim } = v;
    if (!(sim instanceof RaycastVehicle) || v.def.kind === 'bike') return;
    for (let k = 0; k < sim.wheels.length; k++) {
      const wheel = sim.wheels[k];
      if (wheel.detached) continue;
      let near = 0;
      for (let i = 0; i < count; i++) {
        const dx = Math.max(0, Math.abs(at[i * 3] - wheel.hx) - v.def.wheelWidth / 2);
        const dz = Math.max(0, Math.abs(at[i * 3 + 2] - wheel.hz) - v.def.wheelRadius);
        if (Math.hypot(dx, dz) <= DAMAGE.wheelReach) near++;
      }
      const part = (blow * near) / count;
      const bend = wheelBend(part) * v.frailty;
      wheel.bend = Math.max(wheel.bend, isStory(v) ? Math.min(HARM.storyBend, bend) : bend);
      if (isStory(v)) continue;
      if (part >= DAMAGE.wheelFrom) this.tearOff(v, wheel);
      else if (part >= HARM.burstFrom) this.burst(v, sim, k, v.driver === 'player');
    }
  }

  /** The wheel becomes a loose thing of its own. */
  private tearOff(v: VehicleInstance, wheel: RaycastVehicle['wheels'][number]): void {
    wheel.detached = true;
    this.loose.wheel(v, wheel);
  }

  get looseWheelCount(): number {
    return this.loose.wheels;
  }
}
