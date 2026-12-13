import type { Rng } from '../../core/rng';
import type { MissionDef, PlaceDef, StepDef } from '../mission-def';
import type { MissionPlace } from '../mission-world';
import { driveDistance, resolveJobPlaces, spotAround, type JobCity, type JobPlan } from './job-city';

/** Rush Delivery tuning: distances (m), money ($), time (s). */
export const COURIER = {
  /** Rounds tried before giving up. */
  attempts: 10,
  /** Drops at level 1; one more per level up to `maxDrops`. */
  drops: 3,
  maxDrops: 8,
  legMin: 250,
  legMax: 700,
  /** Longest leg along the roads (m), and the padding of the first (straight-line) leg. */
  maxLeg: 2200,
  firstLegDetour: 1.6,
  secondsPerKm: 80,
  slack: 18,
  /** Each level is a little tighter. */
  tighten: 0.04,
  perDrop: 120,
  levelBonus: 150,
  radius: 7,
  outOfVan: 20,
} as const;

export function dropsFor(level: number): number {
  return Math.min(COURIER.maxDrops, COURIER.drops + Math.max(0, level - 1));
}

/** Seconds for one leg of `metres` along the roads at a level. */
export function legLimit(metres: number, level: number): number {
  const tight = Math.max(0.6, 1 - COURIER.tighten * (level - 1));
  return Math.round((COURIER.slack + (COURIER.secondsPerKm * metres) / 1000) * tight);
}

/** Paid at the end of a completed round. */
export function roundBonus(level: number): number {
  return COURIER.levelBonus * level;
}

/**
 * A round of parcels: drop after drop across the district, each leg on its own clock. Every
 * parcel pays as it is dropped; a finished round pays a level bonus.
 */
export function courierRound(city: JobCity, rng: Rng, x: number, z: number, level: number): JobPlan | null {
  const count = dropsFor(level);
  for (let attempt = 0; attempt < COURIER.attempts; attempt++) {
    const defs: PlaceDef[] = [];
    let at = { x, z };
    let ok = true;
    for (let i = 0; i < count && ok; i++) {
      const s = spotAround(city, rng, at.x, at.z, COURIER.legMin, COURIER.legMax);
      if (!s) {
        ok = false;
        break;
      }
      defs.push({
        id: `drop${i}`,
        name: city.districtName(s.district),
        district: s.district,
        kind: 'curb',
        near: { x: s.x, z: s.z },
      });
      at = s;
    }
    if (!ok) continue;
    const places = resolveJobPlaces(city, defs);
    if (!places) continue;
    const steps: StepDef[] = [];
    let prev: MissionPlace | null = null;
    for (let i = 0; i < count; i++) {
      const p = places.get(`drop${i}`);
      if (!p) break;
      // The first leg starts wherever the van is: the straight line, padded for the streets.
      const metres = prev
        ? driveDistance(city, prev, p)
        : Math.hypot(p.x - x, p.z - z) * COURIER.firstLegDetour;
      if (!(metres <= COURIER.maxLeg)) break;
      const limit = legLimit(metres, level);
      prev = p;
      steps.push({
        kind: 'goTo',
        id: `drop${i}`,
        text: `Deliver parcel ${i + 1} of ${count} in ${p.name}`,
        place: `drop${i}`,
        radius: COURIER.radius,
        mode: 'vehicle',
        stop: true,
        time: limit,
        timeoutText: 'The parcel is late. The client cancelled the round.',
        done: [
          {
            kind: 'bonus',
            amount: COURIER.perDrop,
            text: `Parcel ${i + 1}/${count} delivered: +$${COURIER.perDrop}`,
          },
        ],
      });
    }
    if (steps.length !== count) continue;
    const def: MissionDef = {
      id: `courier-${level}`,
      title: 'Rush Delivery',
      order: 0,
      giver: 'cass',
      district: defs[0].district,
      start: 'drop0',
      requires: [],
      reward: roundBonus(level),
      job: 'courier',
      fail: [
        {
          when: { kind: 'not', of: { kind: 'inVehicle' } },
          for: COURIER.outOfVan,
          reason: 'You left the van.',
        },
      ],
      steps,
    };
    return { def, places: [...places.values()] };
  }
  return null;
}
