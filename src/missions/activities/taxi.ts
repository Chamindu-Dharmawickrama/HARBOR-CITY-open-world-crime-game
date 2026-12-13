import type { Rng } from '../../core/rng';
import type { MissionDef } from '../mission-def';
import {
  driveDistance,
  kerbside,
  resolveJobPlaces,
  roughDrive,
  spotAround,
  type JobCity,
  type JobPlan,
} from './job-city';

/** Fare Game tuning: distances (m), money ($), time (s). */
export const TAXI = {
  /**
   * Fares tried before giving up. From the harbour front about two trips in three cross the water
   * and drive too far; a rough route check (`roughMargin` × maxDrive) rejects those cheaply.
   */
  attempts: 24,
  roughMargin: 1.25,
  pickupMin: 90,
  pickupMax: 320,
  tripMin: 400,
  tripMax: 1500,
  /** Longest drive along the roads (m): no fares round the whole harbor. */
  maxDrive: 3200,
  base: 30,
  perKm: 110,
  secondsPerKm: 95,
  slack: 25,
  radius: 9,
  /** Tip as a share of the fare for arriving with the whole time limit left. */
  tipMax: 0.5,
  /** Every `streakEvery` fares in a row pay `streakBonus`. */
  streakEvery: 5,
  streakBonus: 250,
  /** Seconds out of the cab before the shift ends. */
  outOfCab: 25,
} as const;

export interface TaxiFare extends JobPlan {
  readonly fare: number;
  /** Seconds for the ride once the fare is in. */
  readonly limit: number;
}

/** Fare for a drive of `metres` along the roads. */
export function fareFor(metres: number): number {
  return Math.round(TAXI.base + (TAXI.perKm * metres) / 1000);
}

/** Time limit for a drive of `metres` along the roads. */
export function rideLimit(metres: number): number {
  return Math.round(TAXI.slack + (TAXI.secondsPerKm * metres) / 1000);
}

/** Tip for arriving with `timeLeft` of `limit` seconds to spare. */
export function fareTip(fare: number, limit: number, timeLeft: number): number {
  if (limit <= 0) return 0;
  return Math.round(fare * TAXI.tipMax * Math.min(1, Math.max(0, timeLeft / limit)));
}

/** Extra pay after `fares` fares in a row (0 unless it completes a streak). */
export function streakBonus(fares: number): number {
  return fares > 0 && fares % TAXI.streakEvery === 0 ? TAXI.streakBonus : 0;
}

/**
 * The next fare of a shift: someone waiting on a sidewalk near (x, z), going somewhere
 * 0.4–1.5 km away. Pick up at the kerb, wait for them to get in, drive them there in time.
 */
export function taxiFare(city: JobCity, rng: Rng, x: number, z: number, n: number): TaxiFare | null {
  for (let attempt = 0; attempt < TAXI.attempts; attempt++) {
    const from = spotAround(city, rng, x, z, TAXI.pickupMin, TAXI.pickupMax);
    if (!from) return null;
    const to = spotAround(city, rng, from.x, from.z, TAXI.tripMin, TAXI.tripMax);
    if (!to) continue;
    if (!(roughDrive(city, from.x, from.z, to.x, to.z) <= TAXI.maxDrive * TAXI.roughMargin)) continue;
    const toName = city.districtName(to.district);
    const places = resolveJobPlaces(city, [
      ...kerbside('fare', from, city.districtName(from.district)),
      ...kerbside('drop', to, toName),
    ]);
    if (!places) continue;
    const pick = places.get('fareStop');
    const drop = places.get('dropStop');
    if (!pick || !drop) continue;
    const metres = driveDistance(city, pick, drop);
    if (!(metres <= TAXI.maxDrive)) continue;
    const fare = fareFor(metres);
    const limit = rideLimit(metres);
    const def: MissionDef = {
      id: `taxi-${n}`,
      title: 'Fare Game',
      order: 0,
      giver: 'cass',
      district: from.district,
      start: 'fareStop',
      requires: [],
      reward: fare,
      job: 'taxi',
      fail: [
        { when: { kind: 'not', of: { kind: 'inVehicle' } }, for: TAXI.outOfCab, reason: 'You left the cab.' },
        { when: { kind: 'dead', actor: 'fare' }, reason: 'The fare is dead.' },
      ],
      steps: [
        {
          kind: 'goTo',
          id: 'pickup',
          text: `Pick up the fare in ${city.districtName(from.district)}`,
          place: 'fareStop',
          radius: TAXI.radius,
          mode: 'vehicle',
          stop: true,
          start: [
            {
              kind: 'spawn',
              actor: {
                kind: 'person',
                id: 'fare',
                at: 'fareWalk',
                character: 'random',
                label: 'the fare',
                marker: 'friend',
              },
            },
          ],
        },
        {
          kind: 'until',
          id: 'board',
          text: 'Wait for the fare to get in',
          when: { kind: 'aboard', actor: 'fare' },
          start: [{ kind: 'board', actor: 'fare' }],
          fail: [
            {
              when: { kind: 'far', who: 'player', place: 'fareStop', distance: 40 },
              reason: 'You drove off without the fare.',
            },
          ],
        },
        {
          kind: 'goTo',
          id: 'drop',
          text: `Take the fare to ${toName}`,
          place: 'dropStop',
          radius: TAXI.radius,
          mode: 'vehicle',
          stop: true,
          time: limit,
          timeoutText: 'Too slow. The fare got out at a red light.',
        },
        { kind: 'wait', id: 'pay', seconds: 1.5, start: [{ kind: 'alight', actor: 'fare' }] },
      ],
    };
    return { def, places: [...places.values()], fare, limit };
  }
  return null;
}
