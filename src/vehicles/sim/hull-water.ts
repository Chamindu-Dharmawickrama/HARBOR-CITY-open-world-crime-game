import type { RigidBody, Rotation, Vector } from '@dimforge/rapier3d-compat';
import type { VehicleDef } from '../vehicle-def';
import type { WaterContact, WaterQuery } from './vehicle-sim';

/** Cars and motorbikes in water (SI units). */
export const HULL_WATER = {
  density: 1000,
  gravity: 9.81,
  /** Effective density of a vehicle's solid parts (steel, glass, rubber, trim), kg/m³. */
  solidDensity: 3000,
  /** Share of each hull section's box that the rounded body really encloses. */
  shapeFill: 0.72,
  /**
   * Air in each compartment relative to its share of the box — engine bay (the block, open to
   * the grille), cabin, boot — and in a motorbike (a tank and little else).
   */
  air: [0.5, 1, 0.75],
  bikeAir: 0.12,
  /** Share of a compartment's air that water replaces per second when it is fully immersed. */
  floodRate: [0.16, 0.1, 0.12],
  bikeFloodRate: 1.5,
  /** Broken windows let the cabin fill this many times faster. */
  brokenGlass: 3,
  /** Once a compartment is completely under, the pressure pushes water in this much faster. */
  underPressure: 2.5,
  /** Drag coefficient of the bluff body (per m² of area facing the flow). */
  drag: 1.05,
  /** Linear damping at full immersion (1/s): viscous losses. */
  linearDamping: 0.5,
  /**
   * Vertical damping (1/s) of sections that cross the surface: the waves a bobbing hull makes carry
   * its energy away, so it settles after a bob or two.
   */
  heaveDamping: 3,
  /** Angular damping added at full immersion (1/s, on top of the body's own). */
  angularDamping: 2.4,
  /** Immersion of the engine bay at which water reaches the intake: the engine stops for good. */
  drownAt: 0.6,
  /** Downward speed (m/s) that counts as hitting the water (a splash). */
  splashSpeed: 2.5,
  /** Depth (m) per extra atmosphere: trapped air shrinks as the hull goes down. */
  atmosphereDepth: 10,
  /**
   * A flooded wreck tipped past this (|up.y| below it) rolls off its bumper or side: real noses and
   * flanks are round, the colliders are boxes. Lever arm (m) of the toppling torque.
   */
  toppleBelow: 0.5,
  toppleArm: 0.3,
} as const;

/** Compartments a hull section belongs to (index into `HULL_WATER.air` / `floodRate`). */
export const ENGINE_BAY = 0;
export const CABIN = 1;
export const BOOT = 2;

/** Body boxes the hull is made of (the same ones as its colliders), in the vehicle's local frame. */
export interface HullShape {
  /** Height of the lower body box above its underside (at `def.clearance`). */
  readonly bodyHeight: number;
  /** Centre of the body along +Z (forward) and its half width. */
  readonly centreZ: number;
  readonly halfWidth: number;
  /** Cabin box on top of the body: length, centre along +Z, height (0: none). */
  readonly cabinLength: number;
  readonly cabinCentre: number;
  readonly cabinHeight: number;
}

/** One vertical column of the hull: a box section with its own air and flooding. */
interface Column {
  /** At the engine end (its immersion drowns the engine). */
  readonly engine: boolean;
  readonly x: number;
  readonly z: number;
  readonly bottom: number;
  readonly top: number;
  /** Footprint (m²) and areas that face the flow along local up / forward / left. */
  readonly topArea: number;
  readonly frontArea: number;
  readonly sideArea: number;
  /** Volume of solid parts and of air while dry (m³). */
  readonly solid: number;
  readonly air: number;
  readonly compartment: number;
  readonly floodRate: number;
  flood: number;
}

function rotate(q: Rotation, x: number, y: number, z: number, out: Vector): Vector {
  const { x: qx, y: qy, z: qz, w: qw } = q;
  const tx = 2 * (qy * z - qz * y);
  const ty = 2 * (qz * x - qx * z);
  const tz = 2 * (qx * y - qy * x);
  out.x = x + qw * tx + (qy * tz - qz * ty);
  out.y = y + qw * ty + (qz * tx - qx * tz);
  out.z = z + qw * tz + (qx * ty - qy * tx);
  return out;
}

/**
 * Builds the hull columns: 6 sections along × 2 across for cars, 3 × 1 for motorbikes (short
 * sections, so the lift moves along the hull as the waterline does, and small pitch changes balance it).
 */
function buildColumns(def: VehicleDef, shape: HullShape): Column[] {
  const bike = def.kind === 'bike';
  const along = bike ? 3 : 6;
  const across = bike ? 1 : 2;
  const length = def.length / along;
  const width = bike ? Math.min(def.width, 0.6) : def.width;
  const colWidth = width / across;
  // The heavy, airless end: front-engined unless the centre of mass sits behind the middle.
  const engineFront = def.comForward >= -0.05;
  const cabinLo = shape.cabinCentre - shape.cabinLength / 2;
  const cabinHi = shape.cabinCentre + shape.cabinLength / 2;
  const sections: { z: number; top: number; compartment: number; engine: boolean }[] = [];
  for (let k = 0; k < along; k++) {
    const hi = shape.centreZ + def.length / 2 - k * length;
    const lo = hi - length;
    const mid = (lo + hi) / 2;
    const overlap =
      shape.cabinHeight > 0 ? Math.max(0, Math.min(hi, cabinHi) - Math.max(lo, cabinLo)) / length : 0;
    const front = mid > shape.cabinCentre;
    const compartment = bike || overlap >= 0.5 ? CABIN : front === engineFront ? ENGINE_BAY : BOOT;
    sections.push({
      z: mid,
      top: def.clearance + shape.bodyHeight + shape.cabinHeight * overlap,
      compartment,
      engine: engineFront ? k === 0 : k === along - 1,
    });
  }
  const volumes: number[] = [];
  for (const s of sections)
    for (let j = 0; j < across; j++)
      volumes.push(colWidth * length * (s.top - def.clearance) * HULL_WATER.shapeFill);
  const envelope = volumes.reduce((a, b) => a + b, 0);
  const solidTotal = def.mass / HULL_WATER.solidDensity;
  const columns: Column[] = [];
  let i = 0;
  for (const s of sections) {
    for (let j = 0; j < across; j++) {
      const volume = volumes[i++];
      const solid = (solidTotal * volume) / envelope;
      const airShare = bike ? HULL_WATER.bikeAir : HULL_WATER.air[s.compartment];
      const height = s.top - def.clearance;
      columns.push({
        engine: s.engine,
        x: across === 1 ? 0 : (j === 0 ? 1 : -1) * (colWidth / 2),
        z: s.z,
        bottom: def.clearance,
        top: s.top,
        topArea: colWidth * length,
        frontArea: (colWidth * height) / along,
        sideArea: (length * height) / across,
        solid,
        air: Math.max(0, volume - solid) * airShare,
        compartment: s.compartment,
        floodRate: bike ? HULL_WATER.bikeFloodRate : HULL_WATER.floodRate[s.compartment],
        flood: 0,
      });
    }
  }
  return columns;
}

/**
 * Water acting on a car or motorbike body: buoyancy of the solid parts (at the centre of mass) and
 * per column of whatever air is left inside, compartments that flood at their own rate — the open
 * engine bay at once, the boot and the sealed cabin slowly (faster through broken glass, faster
 * again once under) — air squeezed by depth, and quadratic drag on the area facing the flow
 * (applied implicitly, so a car hitting the water at speed stops hard but never bounces back).
 * The airless engine end goes down first. Water at the intake drowns the engine.
 */
export class HullWater {
  readonly contact: WaterContact;
  private readonly columns: Column[];
  private readonly totalVolume: number;
  private readonly totalAir: number;
  /** Bounding radius about the body origin: farther above the surface than this is dry. */
  private readonly reach: number;
  private readonly cabinTop: { x: number; y: number; z: number };
  private readonly columnMass: number;
  /** Per column: its bottom and top end rotated into world axes (6 floats). */
  private readonly ends: Float32Array;
  private wasWet = false;
  private checkedX = Infinity;
  private checkedZ = Infinity;
  private checkedWater = false;
  private readonly a: Vector = { x: 0, y: 0, z: 0 };
  private readonly b: Vector = { x: 0, y: 0, z: 0 };
  private readonly p: Vector = { x: 0, y: 0, z: 0 };
  private readonly up: Vector = { x: 0, y: 0, z: 0 };
  private readonly fwd: Vector = { x: 0, y: 0, z: 0 };
  private readonly left: Vector = { x: 0, y: 0, z: 0 };
  private readonly impulse: Vector = { x: 0, y: 0, z: 0 };

  constructor(
    private readonly def: VehicleDef,
    private readonly water: WaterQuery,
    shape: HullShape,
    contact: WaterContact,
  ) {
    this.contact = contact;
    this.columns = buildColumns(def, shape);
    this.ends = new Float32Array(this.columns.length * 6);
    let volume = 0;
    let air = 0;
    for (const c of this.columns) {
      volume += c.solid + c.air;
      air += c.air;
    }
    this.totalVolume = volume;
    this.totalAir = Math.max(1e-6, air);
    this.columnMass = def.mass / this.columns.length;
    this.reach = Math.hypot(def.length / 2 + Math.abs(shape.centreZ), def.height, def.width / 2);
    this.cabinTop =
      shape.cabinHeight > 0
        ? { x: 0, y: def.height, z: shape.cabinCentre }
        : { x: 0, y: def.clearance + shape.bodyHeight, z: shape.centreZ };
  }

  /** Buoyancy the hull could give fully immersed now, as a share of its weight (> 1 floats). */
  get floatRatio(): number {
    let v = 0;
    for (const c of this.columns) v += c.solid + c.air * (1 - c.flood);
    return (v * HULL_WATER.density) / this.def.mass;
  }

  /** Dry and empty again (spawns, teleports). */
  reset(): void {
    for (const c of this.columns) c.flood = 0;
    const w = this.contact;
    w.submerged = 0;
    w.flooded = 0;
    w.cabinUnder = 0;
    w.drowned = false;
    this.wasWet = false;
    this.checkedX = Infinity;
  }

  /**
   * Applies this step's water impulses to `body` (pose `pos`/`rot`, velocities `lv`/`av`, centre of
   * mass `com`, all world) and updates the contact. Returns the extra angular damping (1/s) the
   * body should have.
   */
  step(
    body: RigidBody,
    pos: Vector,
    rot: Rotation,
    lv: Vector,
    av: Vector,
    com: Vector,
    glassBroken: boolean,
    dt: number,
  ): number {
    const w = this.contact;
    const level = this.water.waterLevel;
    if (pos.y - this.reach > level) return this.dry();
    // Column ends in world space (relative to the body origin); dry unless one is below the surface.
    const ends = this.ends;
    let lowest = Infinity;
    for (let i = 0; i < this.columns.length; i++) {
      const c = this.columns[i];
      rotate(rot, c.x, c.bottom, c.z, this.a);
      rotate(rot, c.x, c.top, c.z, this.b);
      const o = i * 6;
      ends[o] = this.a.x;
      ends[o + 1] = this.a.y;
      ends[o + 2] = this.a.z;
      ends[o + 3] = this.b.x;
      ends[o + 4] = this.b.y;
      ends[o + 5] = this.b.z;
      lowest = Math.min(lowest, this.a.y, this.b.y);
    }
    if (pos.y + lowest >= level || !this.inOpenWater(pos.x, pos.z)) return this.dry();
    const { density, gravity } = HULL_WATER;
    rotate(rot, 0, 1, 0, this.up);
    rotate(rot, 0, 0, 1, this.fwd);
    rotate(rot, 1, 0, 0, this.left);
    let wetVolume = 0;
    let solidWet = 0;
    let allUnder = true;
    let engineWet = 0;
    for (let i = 0; i < this.columns.length; i++) {
      const c = this.columns[i];
      const o = i * 6;
      this.a.x = ends[o];
      this.a.y = ends[o + 1];
      this.a.z = ends[o + 2];
      this.b.x = ends[o + 3];
      this.b.y = ends[o + 4];
      this.b.z = ends[o + 5];
      const ay = this.a.y + pos.y;
      const by = this.b.y + pos.y;
      const lo = Math.min(ay, by);
      const hi = Math.max(ay, by);
      const f = Math.max(0, Math.min(1, (level - lo) / Math.max(1e-3, hi - lo)));
      if (f < 1) allUnder = false;
      if (c.engine) engineWet = Math.max(engineWet, f);
      if (f <= 0) continue;
      wetVolume += f * (c.solid + c.air);
      solidWet += f * c.solid;
      // Middle of the immersed part of the column, from its lower end up.
      const low = ay <= by ? this.a : this.b;
      const high = ay <= by ? this.b : this.a;
      const k = f / 2;
      const p = this.p;
      p.x = pos.x + low.x + (high.x - low.x) * k;
      p.y = pos.y + low.y + (high.y - low.y) * k;
      p.z = pos.z + low.z + (high.z - low.z) * k;
      const depth = Math.max(0, level - p.y);

      // Buoyancy of the air still inside, squeezed by the depth, where the column is wet.
      const air = (c.air * (1 - c.flood)) / (1 + depth / HULL_WATER.atmosphereDepth);
      const imp = this.impulse;
      imp.x = 0;
      imp.y = density * gravity * f * air * dt;
      imp.z = 0;
      if (imp.y > 0) body.applyImpulseAtPoint(imp, p, true);

      // Flooding: faster the deeper the compartment sits, through broken glass and once under.
      let rate = c.floodRate * f;
      if (c.compartment === CABIN && glassBroken) rate *= HULL_WATER.brokenGlass;
      if (f >= 1) rate *= HULL_WATER.underPressure;
      c.flood = Math.min(1, c.flood + rate * dt);

      // Drag on the column's area facing the flow, implicit so it can never reverse the motion.
      const rx = p.x - com.x;
      const ry = p.y - com.y;
      const rz = p.z - com.z;
      const vx = lv.x + (av.y * rz - av.z * ry);
      const vy = lv.y + (av.z * rx - av.x * rz);
      const vz = lv.z + (av.x * ry - av.y * rx);
      const speed = Math.hypot(vx, vy, vz);
      if (speed < 1e-4) continue;
      const u = this.up;
      const fw = this.fwd;
      const le = this.left;
      const area =
        (Math.abs(vx * u.x + vy * u.y + vz * u.z) * c.topArea +
          Math.abs(vx * fw.x + vy * fw.y + vz * fw.z) * c.frontArea +
          Math.abs(vx * le.x + vy * le.y + vz * le.z) * c.sideArea) /
        speed;
      const quadratic = (0.5 * density * HULL_WATER.drag * area * f * speed) / this.columnMass;
      const decay = quadratic + HULL_WATER.linearDamping * f;
      const keep = 1 / (1 + decay * dt);
      const keepY = f < 1 ? 1 / (1 + (decay + HULL_WATER.heaveDamping) * dt) : keep;
      const m = this.columnMass * (keep - 1);
      imp.x = vx * m;
      imp.y = vy * this.columnMass * (keepY - 1);
      imp.z = vz * m;
      body.applyImpulseAtPoint(imp, p, true);
    }

    // The solid parts' buoyancy acts where their mass is (the engine end is heavy because that is
    // where the metal is): at the centre of mass, so a flooded wreck has no reason to stand on its
    // nose — only the air left inside turns it (cabin up).
    if (solidWet > 0) {
      const imp = this.impulse;
      imp.x = 0;
      imp.y = density * gravity * solidWet * dt;
      imp.z = 0;
      body.applyImpulseAtPoint(imp, com, true);
    }

    let floodedAir = 0;
    for (const c of this.columns) floodedAir += c.flood * c.air;
    w.flooded = floodedAir / this.totalAir;
    const u = this.up;
    if (w.flooded > 0.97 && Math.abs(u.y) < HULL_WATER.toppleBelow) {
      // Toward the nearer of wheels-down / roof-down: rotate `up` about up × (0, ±1, 0).
      const s = u.y >= 0 ? 1 : -1;
      const k =
        this.def.mass * gravity * HULL_WATER.toppleArm * (1 - Math.abs(u.y) / HULL_WATER.toppleBelow) * dt;
      const imp = this.impulse;
      imp.x = -u.z * s * k;
      imp.y = 0;
      imp.z = u.x * s * k;
      body.applyTorqueImpulse(imp, true);
    }
    w.submerged = wetVolume / this.totalVolume;
    if (this.def.kind === 'bike' ? w.submerged >= 0.5 : engineWet >= HULL_WATER.drownAt) w.drowned = true;
    rotate(rot, this.cabinTop.x, this.cabinTop.y, this.cabinTop.z, this.a);
    w.cabinUnder = allUnder || this.a.y + pos.y < level ? w.cabinUnder + dt : 0;
    const wet = w.submerged > 0.02;
    if (wet && !this.wasWet && -lv.y > HULL_WATER.splashSpeed) {
      w.entries++;
      w.entrySpeed = Math.hypot(lv.x, lv.y, lv.z);
    }
    this.wasWet = wet;
    return HULL_WATER.angularDamping * w.submerged;
  }

  private dry(): number {
    const w = this.contact;
    w.submerged = 0;
    w.cabinUnder = 0;
    this.wasWet = false;
    return 0;
  }

  /** The open-water test, reused while the vehicle stays within 2 m of where it last ran. */
  private inOpenWater(x: number, z: number): boolean {
    const dx = x - this.checkedX;
    const dz = z - this.checkedZ;
    if (dx * dx + dz * dz > 4) {
      this.checkedX = x;
      this.checkedZ = z;
      this.checkedWater = this.water.isWater(x, z);
    }
    return this.checkedWater;
  }
}
