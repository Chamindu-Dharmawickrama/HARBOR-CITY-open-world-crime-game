import type { Rng } from '../../core/rng';
import type { MissionDef } from '../mission-def';
import { resolveJobPlaces, spotAround, type JobCity, type JobPlan } from './job-city';

/** Night Watch tuning: distances (m), money ($), time (s). */
export const VIGILANTE = {
  /** Calls tried before giving up. */
  attempts: 10,
  spawnMin: 160,
  spawnMax: 320,
  fleeMin: 900,
  fleeMax: 1600,
  base: 300,
  perLevel: 150,
  /** Suspect cars by level (the last repeats); faster cars later. */
  cars: ['brisa', 'meridian', 'brakker', 'vireo'],
  /** Engine health at the start: fragile early, tougher later. */
  health: [0.6, 0.75, 0.9, 1],
  speed: [17, 20, 23, 26],
  disableAt: 0.3,
  escape: { distance: 300, seconds: 20 },
  time: 240,
  outOfCar: 30,
} as const;

function byLevel<T>(list: readonly T[], level: number): T {
  return list[Math.min(list.length - 1, Math.max(0, level - 1))];
}

export function callReward(level: number): number {
  return VIGILANTE.base + VIGILANTE.perLevel * (level - 1);
}

/**
 * A call on the radio: a suspect's car turns up a few blocks away and runs for the far side of
 * the city. Wreck it, or stop its engine, before it gets away.
 */
export function vigilanteCall(city: JobCity, rng: Rng, x: number, z: number, level: number): JobPlan | null {
  for (let attempt = 0; attempt < VIGILANTE.attempts; attempt++) {
    const at = spotAround(city, rng, x, z, VIGILANTE.spawnMin, VIGILANTE.spawnMax);
    if (!at) return null;
    const to = spotAround(city, rng, at.x, at.z, VIGILANTE.fleeMin, VIGILANTE.fleeMax);
    if (!to) continue;
    const places = resolveJobPlaces(city, [
      {
        id: 'suspectAt',
        name: city.districtName(at.district),
        district: at.district,
        kind: 'lane',
        near: at,
      },
      {
        id: 'suspectTo',
        name: city.districtName(to.district),
        district: to.district,
        kind: 'lane',
        near: to,
      },
    ]);
    if (!places) continue;
    const def: MissionDef = {
      id: `vigilante-${level}`,
      title: 'Night Watch',
      order: 0,
      giver: 'cass',
      district: at.district,
      start: 'suspectAt',
      requires: [],
      reward: callReward(level),
      job: 'vigilante',
      fail: [
        {
          when: { kind: 'not', of: { kind: 'inVehicle' } },
          for: VIGILANTE.outOfCar,
          reason: 'You left the car. Watch over.',
        },
      ],
      steps: [
        {
          kind: 'chase',
          id: 'suspect',
          text: `Stop the suspect in ${city.districtName(at.district)}`,
          vehicle: 'suspect',
          disableAt: VIGILANTE.disableAt,
          escape: { ...VIGILANTE.escape, text: 'The suspect got away.' },
          time: VIGILANTE.time,
          timeoutText: 'The suspect went to ground.',
          start: [
            {
              kind: 'spawn',
              actor: {
                kind: 'vehicle',
                id: 'suspect',
                at: 'suspectAt',
                model: byLevel(VIGILANTE.cars, level),
                label: 'the suspect',
                marker: 'target',
                driver: 'random',
                engineOn: true,
                health: byLevel(VIGILANTE.health, level),
              },
            },
            {
              kind: 'drive',
              vehicle: 'suspect',
              to: 'suspectTo',
              speed: byLevel(VIGILANTE.speed, level),
              style: 'flee',
            },
          ],
        },
      ],
    };
    return { def, places: [...places.values()] };
  }
  return null;
}
