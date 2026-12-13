import { createLanePoint } from '../../ai/traffic/lane-network';
import { emptyLocation } from '../../police/lane-router';
import type { DistrictId } from '../../world/gen/types';
import type { ActorDef, MissionDef } from '../mission-def';
import type { MissionPlace } from '../mission-world';
import type { JobCity } from './job-city';

/** A street race: start, waypoints the course passes on the way (and back to the start for a loop). */
export interface TrackDef {
  readonly id: string;
  readonly name: string;
  readonly district: DistrictId;
  readonly start: { readonly x: number; readonly z: number };
  readonly via: readonly { readonly x: number; readonly z: number }[];
  /** Back to the start (laps), or point to point. */
  readonly loop: boolean;
  readonly laps: number;
  /** AI racers' vehicle models. */
  readonly racers: readonly string[];
}

export const RACE = {
  /** Checkpoint spacing along the course (m). */
  spacing: 260,
  radius: 12,
  /** AI racers' top speed (m/s). */
  speed: 40,
  /** Prize money by finishing position (1st, 2nd, 3rd; then nothing). */
  prizes: [1200, 500, 200],
  /** The race does not start until everyone is lined up; leaving the grid early is a false start. */
  countdown: 3,
  falseStart: 14,
  outOfCar: 12,
} as const;

export function racePrize(position: number): number {
  return RACE.prizes[position - 1] ?? 0;
}

/** A course laid along the lane network: grid, checkpoints (finish last) and its length. */
export interface BuiltTrack {
  readonly def: TrackDef;
  readonly grid: MissionPlace;
  readonly checkpoints: readonly MissionPlace[];
  readonly length: number;
}

const point = createLanePoint();

/**
 * Lays a track along the roads: routes start → each via point (→ start) over the lanes, then
 * drops a checkpoint every `RACE.spacing` m (never on a junction connector) and one at the
 * finish. Null if a leg has no route.
 */
export function buildTrack(def: TrackDef, city: JobCity): BuiltTrack | null {
  const { router, net } = city;
  const loc = emptyLocation();
  if (!router.locate(def.start.x, def.start.z, 60, loc, 0, 0, false)) return null;
  const startLane = loc.lane;
  const startS = loc.s;
  const lanes: number[] = [startLane];
  const route: number[] = [];
  const targets = def.loop ? [...def.via, def.start] : def.via;
  let prev = def.start;
  let endS = startS;
  for (const t of targets) {
    const dx = t.x - prev.x;
    const dz = t.z - prev.z;
    const len = Math.hypot(dx, dz) || 1;
    // Prefer the lane running onward; any lane near the point will do.
    if (
      !router.locate(t.x, t.z, 60, loc, dx / len, dz / len, false) &&
      !router.locate(t.x, t.z, 60, loc, 0, 0, false)
    )
      return null;
    if (!router.route(lanes[lanes.length - 1], loc.lane, route)) return null;
    for (let i = 1; i < route.length; i++) lanes.push(route[i]);
    endS = loc.s;
    prev = t;
  }
  // Walk the lanes, dropping checkpoints.
  const name = def.name;
  const checkpoints: MissionPlace[] = [];
  let travelled = 0;
  let nextAt = RACE.spacing;
  const place = (id: string, lane: number, s: number): MissionPlace => {
    net.sample(lane, s, point);
    return { id, name, x: point.x, y: point.y, z: point.z, yaw: Math.atan2(point.dx, point.dz) };
  };
  for (let i = 0; i < lanes.length; i++) {
    const lane = lanes[i];
    const from = i === 0 ? startS : 0;
    const to = i === lanes.length - 1 ? endS : net.length[lane];
    if (to <= from) continue;
    const span = to - from;
    if (!net.connector[lane]) {
      while (nextAt - travelled <= span) {
        const s = from + (nextAt - travelled);
        // Not too close to the finish.
        if (i < lanes.length - 1 || to - s > RACE.spacing / 3)
          checkpoints.push(place(`${def.id}-cp${checkpoints.length}`, lane, s));
        nextAt += RACE.spacing;
      }
    } else if (travelled + span >= nextAt) nextAt = travelled + span + 1;
    travelled += span;
  }
  const last = lanes[lanes.length - 1];
  checkpoints.push(place(`${def.id}-cp${checkpoints.length}`, last, Math.min(endS, net.length[last])));
  const grid = place(`${def.id}-grid`, startLane, startS);
  return { def, grid: { ...grid, name: def.name }, checkpoints, length: travelled };
}

/** Where the AI racers line up around the player on the grid (right, forward in metres). */
const GRID_SLOTS: readonly (readonly [number, number])[] = [
  [0, 10],
  [0, -10],
  [0, 20],
  [0, -20],
];

/**
 * The race as a job: line up on the grid, a short countdown (moving off is a false start), then
 * the race against the AI drivers. The finishing position is read from the runner; prizes are
 * paid by the activity.
 */
export function raceJob(track: BuiltTrack): MissionDef {
  const def = track.def;
  const racers: ActorDef[] = def.racers.slice(0, GRID_SLOTS.length).map((model, i) => ({
    kind: 'vehicle',
    id: `racer${i}`,
    at: track.grid.id,
    model,
    offset: GRID_SLOTS[i],
    driver: 'random',
    engineOn: true,
    label: 'a racer',
    marker: 'target',
    group: 'racers',
  }));
  return {
    id: `race-${def.id}`,
    title: def.name,
    order: 0,
    giver: 'cass',
    district: def.district,
    start: track.grid.id,
    requires: [],
    reward: 0,
    job: 'race',
    fail: [
      { when: { kind: 'not', of: { kind: 'inVehicle' } }, for: RACE.outOfCar, reason: 'You left the race.' },
    ],
    steps: [
      {
        kind: 'goTo',
        id: 'grid',
        text: 'Line up at the start',
        place: track.grid.id,
        radius: 8,
        mode: 'vehicle',
        stop: true,
        start: racers.map((actor) => ({ kind: 'spawn', actor })),
      },
      {
        kind: 'wait',
        id: 'countdown',
        text: 'Get ready…',
        seconds: RACE.countdown,
        fail: [
          {
            when: { kind: 'far', who: 'player', place: track.grid.id, distance: RACE.falseStart },
            reason: 'False start.',
          },
        ],
      },
      {
        kind: 'race',
        id: 'race',
        text: def.name,
        checkpoints: track.checkpoints.map((c) => c.id),
        racers: racers.map((r) => r.id),
        radius: RACE.radius,
        laps: def.loop ? def.laps : 1,
        speed: RACE.speed,
        start: [{ kind: 'help', text: 'GO!', seconds: 2 }],
      },
    ],
  };
}

/** Every place a built track uses (grid first). */
export function trackPlaces(track: BuiltTrack): MissionPlace[] {
  return [track.grid, ...track.checkpoints];
}
