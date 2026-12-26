import type { VehicleDef } from '../vehicle-def';

/**
 * What goes wrong with a vehicle, and from which damage on. Blows are changes of its speed (km/h), as in
 * `DAMAGE`; zones and wheels are 0 (whole) … 1 (ruined).
 */
export const HARM = {
  /** The part that is hit is damaged from this blow on, and ruined by this one. */
  zoneFrom: 12,
  zoneFull: 90,
  /** Lamps break from this blow on, if they are no farther than this from where the vehicle is hit (m). */
  lampFrom: 14,
  lampReach: 0.4,
  /** What reaches a wheel bends its suspension from here on, as far as it goes here, and bursts its tyre here. */
  bendFrom: 20,
  bendFull: 55,
  burstFrom: 46,
  /** Story cars: their suspension bends this far at most, so that a drive against the clock can be won. */
  storyBend: 0.4,
  /** The radiator leaks from this damage to the front on; with a ruined one it is empty after `coolantLasts` (s). */
  leakFrom: 0.25,
  coolantLasts: 45,
  /** Below this share of its coolant the engine gets hot, within about `heatTime` (s); standing, it cools in `coolTime`. */
  coolantLow: 0.4,
  heatTime: 15,
  coolTime: 60,
  /** The tank leaks from this damage to the rear on; a ruined one is empty after `fuelLasts` (s). */
  tankFrom: 0.45,
  fuelLasts: 150,
  /** Power that is left with a boiling engine, with one that is about to burn, and while it burns. */
  boilingPower: 0.5,
  wornPower: 0.65,
  burningPower: 0.4,
  /** Bullets: damage that ruins the front or the rear. A lamp within `bulletLamp` (m) of one breaks. */
  bulletsToRuin: 900,
  bulletLamp: 0.28,
  /** A part bends from the first blow on and comes off at the second, or after several that add up to it. */
  parts: { door: [22, 60], bonnet: [20, 65], bumper: [15, 50] },
  /** It must be hit no farther than this from where it is (m). */
  partReach: 0.35,
} as const;

/** Places of the lamps: front left, front right, rear left, rear right. */
export const LAMPS = 4;

/** Where a vehicle is damaged besides the engine (`engineHealth`) and what it has lost. */
export interface Harm {
  /** How far each part is damaged, 0 … 1. Left and right as the driver sees them. */
  front: number;
  rear: number;
  left: number;
  right: number;
  roof: number;
  /** 1: the lamps of this corner are broken (front left, front right, rear left, rear right). */
  readonly lamps: [number, number, number, number];
  /** Bullet damage each tyre has taken. */
  readonly tyres: [number, number, number, number];
  /** Shares of coolant and fuel that are left, and how hot the engine is (1: it boils). */
  coolant: number;
  fuel: number;
  heat: number;
}

export function createHarm(): Harm {
  return {
    front: 0,
    rear: 0,
    left: 0,
    right: 0,
    roof: 0,
    lamps: [0, 0, 0, 0],
    tyres: [0, 0, 0, 0],
    coolant: 1,
    fuel: 1,
    heat: 0,
  };
}

/** As new. */
export function mendHarm(h: Harm): void {
  h.front = h.rear = h.left = h.right = h.roof = h.heat = 0;
  h.lamps.fill(0);
  h.tyres.fill(0);
  h.coolant = h.fuel = 1;
}

/** Where `value` lies between `from` (0) and `full` (1). */
export const share = (value: number, from: number, full: number): number =>
  Math.min(1, Math.max(0, (value - from) / (full - from)));

/** How much of a part a blow (km/h) ruins. */
/** How far a blow bends a part of the body, 0 … 1 (comes off). */
export const partBend = (kind: keyof typeof HARM.parts, blow: number): number =>
  share(blow, HARM.parts[kind][0], HARM.parts[kind][1]);

export const zoneDamage = (blow: number): number => share(blow, HARM.zoneFrom, HARM.zoneFull);

/** How far the part of a blow that reaches a wheel bends its suspension. */
export const wheelBend = (blow: number): number => share(blow, HARM.bendFrom, HARM.bendFull);

/**
 * `amount` of damage from a push along (x, y, z), in the vehicle's axes: pushed back it was hit in front, pushed to
 * the left (+X) on its right. A push from below hits none of the parts.
 */
export function harmFrom(h: Harm, x: number, y: number, z: number, amount: number): void {
  h.front = Math.min(1, h.front + amount * Math.max(0, -z));
  h.rear = Math.min(1, h.rear + amount * Math.max(0, z));
  h.left = Math.min(1, h.left + amount * Math.max(0, -x));
  h.right = Math.min(1, h.right + amount * Math.max(0, x));
  h.roof = Math.min(1, h.roof + amount * Math.max(0, -y));
}

/** Middle of the lamps at a corner, in the vehicle's axes. */
export function lampPlace(def: VehicleDef, corner: number, out: { x: number; y: number; z: number }): void {
  const rear = def.rearOverhang + def.wheelbase / 2;
  out.x = def.kind === 'bike' ? 0 : (corner % 2 === 0 ? 1 : -1) * def.width * 0.38;
  out.y = def.clearance + 0.42;
  out.z = corner < 2 ? def.length - rear : -rear;
}

/**
 * Leaks, and what they lead to, over `dt` seconds. `running`: the engine is on. The cars of a story (`story`) leak
 * nothing: nobody could finish a drive against the clock in one that boils or stops.
 */
export function stepHarm(h: Harm, running: boolean, story: boolean, dt: number): void {
  if (!story) {
    if (h.front > HARM.leakFrom && h.coolant > 0)
      h.coolant = Math.max(0, h.coolant - (share(h.front, HARM.leakFrom, 1) / HARM.coolantLasts) * dt);
    if (h.rear > HARM.tankFrom && h.fuel > 0)
      h.fuel = Math.max(0, h.fuel - (share(h.rear, HARM.tankFrom, 1) / HARM.fuelLasts) * dt);
  }
  if (h.heat === 0 && h.coolant >= HARM.coolantLow) return;
  const target = running ? 1 - Math.min(1, h.coolant / HARM.coolantLow) : 0;
  const time = target > h.heat ? HARM.heatTime : HARM.coolTime;
  h.heat += (target - h.heat) * Math.min(1, dt / time);
  if (target === 0 && h.heat < 1e-3) h.heat = 0;
}

/** Share of the engine's power that is left: `health` 0 … 1, `heat` 0 … 1. It smokes from `smokeAt` on. */
export function powerLeft(health: number, heat: number, smokeAt: number, fireAt: number): number {
  const worn = 1 - (1 - HARM.wornPower) * share(smokeAt - health, 0, smokeAt - fireAt);
  return worn * (1 - (1 - HARM.boilingPower) * heat);
}
