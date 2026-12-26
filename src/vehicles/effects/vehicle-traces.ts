import type { Vector } from '@dimforge/rapier3d-compat';
import type * as THREE from 'three';
import type { Rng } from '../../core/rng';
import type { FixedSystem, RenderSystem } from '../../ecs/scheduler';
import type { Side, Touch } from '../../physics/contacts';
import type { PhysicsWorld } from '../../physics/physics-world';
import { GroundMarks, Trail, type Footprint } from '../../rendering/effects/ground-marks';
import { PARTICLES, type ParticleSpec, type ParticleSystem } from '../../rendering/particles/particle-system';
import { RaycastVehicle, type WheelState } from '../sim/raycast-vehicle';
import type { Road } from '../sim/road';
import type { VehicleInstance, VehicleManager } from '../vehicle-manager';
import { createWheelTrace, traceOf } from './wheel-traces';

export const TRACES = {
  /**
   * Vehicles farther than this from the camera leave no marks, and beyond the second distance nothing in the air (m).
   * On the way there it gets less and less: in rain and dense traffic the nearest ones come first.
   */
  marksWithin: 90,
  puffsWithin: 60,
  /** This share of the particle pools stays free for smoke, fire and explosions. */
  room: 0.35,
  /** A mark fades out at this rate (per second) when the slip ends: brakes and traction control work in pulses. */
  fades: 6,
  /** Length of the patch with which a tyre touches the ground, as a share of its radius. */
  patch: 0.6,
  /** Metal that slides along something hard: sparks per second for each m/s, at most `most`, from this speed on (m/s). */
  scrape: { from: 3, sparks: 30, most: 340 },
  /** Bits of soil per second from a body that slides over soft ground. */
  ploughs: 40,
  /** A vehicle this deep in the water throws nothing up. */
  afloat: 0.15,
} as const;

/** What a wheel has begun: its mark, and the parts of puffs that are still to come. */
class WheelTrail {
  readonly mark = new Trail();
  /** How dark the mark is now. */
  dark = 0;
  smoke = 0;
  dust = 0;
  soil = 0;
  spray = 0;
  sparks = 0;
}

/** Puffs are spread over the way of about two steps (s). */
const STEP = 1 / 30;

const trace = createWheelTrace();
const foot: Footprint = { x: 0, y: 0, z: 0, nx: 0, ny: 1, nz: 0, hx: 0, hz: 1, width: 0, length: 0 };
const rotation = { x: 0, y: 0, z: 0, w: 1 };
const position: Vector = { x: 0, y: 0, z: 0 };
const velocity: Vector = { x: 0, y: 0, z: 0 };
const place: Vector = { x: 0, y: 0, z: 0 };

/** How much has been thrown up and laid since the start (for the console and tests). */
interface Tally {
  smoke: number;
  dust: number;
  soil: number;
  spray: number;
  sparks: number;
}

/**
 * What vehicles leave behind on the ground and in the air: tyre marks and furrows, tyre smoke, dust, spray on wet
 * roads, and sparks wherever metal slides along something hard.
 */
export class VehicleTraces {
  readonly marks: GroundMarks;
  /** Off: nothing new appears (to measure what it costs). */
  enabled = true;
  readonly tally: Tally = { smoke: 0, dust: 0, soil: 0, spray: 0, sparks: 0 };
  private readonly trails = new Map<VehicleInstance, WheelTrail[]>();
  /** Share of the puffs and sparks that is shown of the vehicle in hand. */
  private shown = 1;
  /** Parts of sparks still to come, by touch. */
  private readonly begun = new WeakMap<Touch, number>();

  /** `pieces`: length of the memory for marks. `amount`: share of the puffs and sparks that is shown close by. */
  constructor(
    private readonly physics: PhysicsWorld,
    private readonly vehicles: VehicleManager,
    private readonly road: Road,
    private readonly camera: THREE.Camera,
    private readonly smoke: ParticleSystem,
    private readonly glow: ParticleSystem,
    private readonly rng: Rng,
    pieces: number,
    private readonly amount: number,
  ) {
    this.marks = new GroundMarks(pieces);
    vehicles.listeners.removed.push((v) => this.trails.delete(v));
  }

  createFixedSystem(): FixedSystem {
    return {
      name: 'vehicleTraces',
      phase: 'postPhysics',
      fixedUpdate: (ctx): void => {
        if (!this.enabled) return;
        for (const v of this.vehicles.vehicles) this.stepWheels(v, ctx.dt);
        for (const touch of this.physics.contacts.touches) this.stepScrape(touch, ctx.dt);
      },
    };
  }

  createRenderSystem(): RenderSystem {
    return { name: 'groundMarks', phase: 'ui', renderUpdate: () => this.marks.update() };
  }

  clear(): void {
    this.trails.clear();
    this.marks.clear();
  }

  /** A mark in front of the camera, for the shader warm-up. Returns its removal. */
  warmUp(): () => void {
    const { x, y, z } = this.camera.position;
    const trail = new Trail();
    foot.x = x;
    foot.y = y - 2;
    foot.width = foot.length = 0.2;
    for (let i = 0; i < 3; i++) {
      foot.z = z - 10 - i;
      this.marks.lay(trail, foot, 1, 'rubber');
    }
    this.marks.update();
    return () => this.marks.clear();
  }

  /** For the console and tests: pieces kept, metres laid, and what was thrown up so far. */
  probe(): Tally & { on: boolean; pieces: number; capacity: number; metres: number } {
    const { count, capacity, metres } = this.marks;
    return { on: this.enabled, pieces: count, capacity, metres, ...this.tally };
  }

  private distanceTo(x: number, y: number, z: number): number {
    const c = this.camera.position;
    return Math.hypot(x - c.x, y - c.y, z - c.z);
  }

  private stepWheels(v: VehicleInstance, dt: number): void {
    const { sim } = v;
    if (!(sim instanceof RaycastVehicle)) return;
    const { body, wheels } = sim;
    // Standing with its engine off, or carried by something other than its wheels.
    if (body.isSleeping() || (sim.speed < 0.3 && !sim.engineOn)) return;
    if (v.righting || sim.water.submerged > TRACES.afloat) return;
    body.translation(position);
    const distance = this.distanceTo(position.x, position.y, position.z);
    if (distance > TRACES.marksWithin) return;
    let trails = this.trails.get(v);
    if (!trails) this.trails.set(v, (trails = wheels.map(() => new WheelTrail())));
    body.rotation(rotation);
    body.linvel(velocity);
    const { x, y, z, w } = rotation;
    const fx = 2 * (x * z + w * y);
    const fz = 1 - 2 * (x * x + y * y);
    const { wetness } = this.road;
    const puffs = distance < TRACES.puffsWithin;
    this.shown = this.amount * (1 - distance / TRACES.puffsWithin);
    for (let i = 0; i < wheels.length; i++) {
      const wheel = wheels[i];
      const trail = trails[i];
      traceOf(wheel, sim.speed, wetness, v.def.wheelWidth, trace);
      if (!wheel.grounded) {
        this.marks.lift(trail.mark);
        trail.dark = 0;
        continue;
      }
      trail.dark = Math.max(trace.mark, trail.dark - TRACES.fades * dt);
      this.layMark(wheel, trail, fx, fz, v.def.wheelRadius);
      if (!puffs) continue;
      trail.smoke = this.puff(trail.smoke + trace.smoke * dt, wheel.at, 'smoke');
      trail.dust = this.puff(trail.dust + trace.dust * dt, wheel.at, 'dust');
      trail.soil = this.puff(trail.soil + trace.soil * dt, wheel.at, 'soil');
      trail.spray = this.puff(trail.spray + trace.spray * dt, wheel.at, 'spray');
      trail.sparks = this.spark(trail.sparks + trace.sparks * dt, wheel.at, wheel.nx, wheel.ny, wheel.nz);
    }
  }

  private layMark(wheel: WheelState, trail: WheelTrail, fx: number, fz: number, radius: number): void {
    const { at, steer } = wheel;
    foot.x = at.x;
    foot.y = at.y;
    foot.z = at.z;
    foot.nx = wheel.nx;
    foot.ny = wheel.ny;
    foot.nz = wheel.nz;
    // The wheels turn to the left with + (toward +X when heading for +Z).
    const cos = Math.cos(steer);
    const sin = Math.sin(steer);
    const hx = fx * cos + fz * sin;
    const hz = fz * cos - fx * sin;
    const length = Math.hypot(hx, hz) || 1;
    foot.hx = hx / length;
    foot.hz = hz / length;
    foot.width = trace.width;
    foot.length = Math.max(trace.width, radius * TRACES.patch);
    this.marks.lay(trail.mark, foot, trail.dark > 0.03 ? trail.dark : 0, trace.kind);
  }

  /** Throws up the whole puffs of `due` at a wheel. Returns what is left of it. */
  private puff(due: number, at: Vector, kind: 'smoke' | 'dust' | 'soil' | 'spray'): number {
    const { rng, smoke } = this;
    for (; due >= 1; due--) {
      if (smoke.room < TRACES.room || !rng.chance(this.shown)) continue;
      this.tally[kind]++;
      let spec: ParticleSpec = PARTICLES.tyreSmoke;
      // Share of the vehicle's speed it is carried along with, how far it scatters, and how fast it rises.
      let carried = 0.25;
      let wide = 0.5;
      let up = rng.range(0.2, 0.8);
      if (kind === 'dust') {
        spec = PARTICLES.wheelDust;
        up = rng.range(0.3, 1);
      } else if (kind === 'soil') {
        spec = PARTICLES.soil;
        wide = 1.4;
        up = rng.range(1.2, 3);
      } else if (kind === 'spray') {
        spec = PARTICLES.roadSpray;
        carried = 0.5;
        wide = 0.7;
        up = rng.range(0.5, 1.5);
      }
      // Anywhere on the way of this step: one behind the other they would look like beads.
      const back = rng.next() * STEP;
      smoke.emit(
        at.x - velocity.x * back + rng.range(-0.12, 0.12),
        at.y + 0.1,
        at.z - velocity.z * back + rng.range(-0.12, 0.12),
        velocity.x * carried + rng.range(-wide, wide),
        up,
        velocity.z * carried + rng.range(-wide, wide),
        spec,
      );
    }
    return due;
  }

  /** The whole sparks of `due`, thrown off a surface with the given normal along with `velocity`. */
  private spark(due: number, at: Vector, nx: number, ny: number, nz: number): number {
    const { rng, glow } = this;
    for (; due >= 1; due--) {
      if (glow.room < TRACES.room || !rng.chance(this.shown)) continue;
      this.tally.sparks++;
      // Slower than the vehicle, so that they stream back past it: at its front they would stay hidden.
      const off = rng.range(0.3, 2.6);
      const along = rng.range(-0.1, 0.5);
      glow.emit(
        at.x + nx * 0.03,
        at.y + ny * 0.03,
        at.z + nz * 0.03,
        velocity.x * along + nx * off + rng.range(-0.8, 0.8),
        velocity.y * along + ny * off + rng.range(0, 3.2),
        velocity.z * along + nz * off + rng.range(-0.8, 0.8),
        PARTICLES.scrapeSpark,
      );
    }
    return due;
  }

  /** Sparks where a vehicle slides along something hard, soil where it slides over soft ground. */
  private stepScrape(touch: Touch, dt: number): void {
    const { scrape } = TRACES;
    if (!touch.now || touch.slide < scrape.from || touch.points === 0) return;
    if (touch.scrape !== 'starts' && touch.scrape !== 'lasts') return;
    const { a, b } = touch;
    // Of two cars one side is enough.
    if (isMetalVehicle(a)) this.scrapeOf(a, b, touch, -1, dt);
    else if (isMetalVehicle(b)) this.scrapeOf(b, a, touch, 1, dt);
  }

  private scrapeOf(self: Side, other: Side, touch: Touch, away: 1 | -1, dt: number): void {
    const { material, kind } = other.thing;
    if (material !== 'stone' && material !== 'metal') return;
    const v = this.vehicles.byId(self.thing.id);
    if (!v || v.righting || v.sim.water.submerged > TRACES.afloat) return;
    const { body } = v.sim;
    body.translation(position);
    const distance = this.distanceTo(position.x, position.y, position.z);
    if (distance > TRACES.puffsWithin) return;
    this.shown = this.amount * (1 - distance / TRACES.puffsWithin);
    body.rotation(rotation);
    body.linvel(velocity);
    // One of the points where they touch, in the axes of the vehicle.
    const i = this.rng.int(0, touch.points) * 3;
    turn(self.at[i], self.at[i + 1], self.at[i + 2], place);
    place.x += position.x;
    place.y += position.y;
    place.z += position.z;
    const { scrape, ploughs } = TRACES;
    const { sound } = this.road.under(place.x, place.y, place.z, null);
    const due = this.begun.get(touch) ?? 0;
    if (kind === 'ground' && sound !== 'hard' && sound !== 'metal')
      this.begun.set(touch, this.puff(due + ploughs * dt, place, 'soil'));
    else {
      const perSecond = Math.min(scrape.most, scrape.sparks * touch.slide);
      const { nx, ny, nz } = touch;
      this.begun.set(touch, this.spark(due + perSecond * dt, place, nx * away, ny * away, nz * away));
    }
  }
}

function isMetalVehicle(side: Side): boolean {
  return side.thing.kind === 'vehicle' && side.thing.material === 'metal';
}

/** Turns a vector from the axes of the body (`rotation`) into those of the world. */
function turn(x: number, y: number, z: number, out: Vector): void {
  const { x: qx, y: qy, z: qz, w } = rotation;
  const tx = 2 * (qy * z - qz * y);
  const ty = 2 * (qz * x - qx * z);
  const tz = 2 * (qx * y - qy * x);
  out.x = x + w * tx + (qy * tz - qz * ty);
  out.y = y + w * ty + (qz * tx - qx * tz);
  out.z = z + w * tz + (qx * ty - qy * tx);
}
