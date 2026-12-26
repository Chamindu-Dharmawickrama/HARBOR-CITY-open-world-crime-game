import { beforeAll, describe, expect, it } from 'vitest';
import { CITY } from '../../content/city';
import { Rng } from '../../core/rng';
import { given } from '../../core/testing/known-bug';
import { generateCity } from '../../world/gen/city-layout';
import { LaneNetwork } from './lane-network';
import { ObstacleField } from './obstacles';
import { TrafficSim, type DriverProfile } from './traffic-sim';

let net: LaneNetwork;
const CARS = 160;

beforeAll(() => {
  net = new LaneNetwork(generateCity(CITY, 74613).layout);
});

function profile(rng: Rng): DriverProfile {
  return {
    speedFactor: rng.range(0.85, 1.08),
    idm: {
      a: rng.range(1.6, 2.4),
      b: rng.range(2.4, 3.2),
      T: rng.range(1.1, 1.7),
      s0: rng.range(2, 3),
      delta: 4,
    },
    gap: rng.range(3, 4.5),
  };
}

function populate(sim: TrafficSim, count: number, rng: Rng): void {
  let guard = 0;
  while (sim.cars.length < count && guard++ < count * 50) {
    const lane = net.spawnLanes[rng.int(0, net.spawnLanes.length)];
    const s = rng.range(5, Math.max(6, net.length[lane] - 20));
    const length = rng.chance(0.1) ? 7 : rng.range(4, 5);
    if (!sim.isClear(lane, s, length, 12)) continue;
    sim.addCar(lane, s, rng.range(0, net.speed[lane] * 0.8), length, 1.9, profile(rng));
  }
}

/** Cars currently on two conflicting connectors at once (must never happen). */
function conflictPairs(sim: TrafficSim): number {
  let pairs = 0;
  const onConnector = new Map<number, number>();
  for (const c of sim.cars)
    if (net.connector[c.lane]) onConnector.set(c.lane, (onConnector.get(c.lane) ?? 0) + 1);
  for (const [lane] of onConnector) for (const k of net.conflicts[lane]) if (onConnector.has(k)) pairs++;
  return pairs;
}

/** Same-lane cars overlapping bumpers. */
function overlaps(sim: TrafficSim): number {
  let n = 0;
  const byLane = new Map<number, typeof sim.cars>();
  for (const c of sim.cars) byLane.set(c.lane, [...(byLane.get(c.lane) ?? []), c]);
  for (const list of byLane.values()) {
    list.sort((a, b) => a.s - b.s);
    for (let i = 1; i < list.length; i++) {
      if (list[i].s - list[i].length / 2 < list[i - 1].s + list[i - 1].length / 2 - 0.05) n++;
    }
  }
  return n;
}

/** Pairs of cars whose bodies are in each other, whatever lanes they are on. */
function bodiesTouching(sim: TrafficSim): string[] {
  const at = { x: 0, y: 0, z: 0, dx: 0, dz: 1 };
  const boxes = sim.cars.map((car) => {
    const back = { ...sim.lookahead(car, -car.length / 4, at) };
    const front = { ...sim.lookahead(car, car.length / 4, at) };
    const [dx, dz] = [front.x - back.x, front.z - back.z];
    const d = Math.hypot(dx, dz) || 1;
    const [x, y, z] = [(front.x + back.x) / 2, (front.y + back.y) / 2, (front.z + back.z) / 2];
    return { car, x, y, z, ax: dx / d, az: dz / d, l: car.length / 2, w: car.width / 2 };
  });
  type Box = (typeof boxes)[number];
  /** Does an axis of `a` separate the two? */
  const apart = (a: Box, b: Box): boolean => {
    const [ex, ez] = [b.x - a.x, b.z - a.z];
    const along = Math.abs(b.ax * a.ax + b.az * a.az);
    const across = Math.abs(b.ax * -a.az + b.az * a.ax);
    return (
      Math.abs(ex * a.ax + ez * a.az) > a.l + b.l * along + b.w * across ||
      Math.abs(ex * -a.az + ez * a.ax) > a.w + b.l * across + b.w * along
    );
  };
  const found: string[] = [];
  for (let i = 0; i < boxes.length; i++)
    for (let k = i + 1; k < boxes.length; k++) {
      const [a, b] = [boxes[i], boxes[k]];
      if (Math.abs(a.x - b.x) > 12 || Math.abs(a.z - b.z) > 12 || Math.abs(a.y - b.y) > 2.5) continue;
      if (!apart(a, b) && !apart(b, a))
        found.push(`${a.car.id} on ${a.car.lane}, ${b.car.id} on ${b.car.lane}`);
    }
  return found;
}

describe('traffic simulation (headless, whole city)', () => {
  it('runs 10 minutes with no red-light running, no junction conflicts and no gridlock', () => {
    const rng = new Rng(4242);
    const sim = new TrafficSim(net, 99);
    // About the in-game High density (45 cars near the player), spread over the whole city.
    populate(sim, CARS, rng);
    expect(sim.cars.length).toBe(CARS);
    const dt = 1 / 20;
    let conflicts = 0;
    let bumperOverlaps = 0;
    for (let tick = 0; tick < 10 * 60 * 20; tick++) {
      sim.step(dt, tick * dt);
      if (tick % 10 === 0) {
        conflicts += conflictPairs(sim);
        bumperOverlaps += overlaps(sim);
      }
    }
    const s = sim.stats;
    expect(s.redLightViolations).toBe(0);
    expect(s.forcedEntries).toBe(0);
    expect(conflicts).toBe(0);
    expect(bumperOverlaps).toBe(0);
    // No gridlock: nobody stands still for a minute unless held by a red light, and even at the
    // busiest three-phase junctions no car waits much more than one cycle.
    expect(s.maxStalled).toBeLessThan(60);
    expect(s.gridlocked).toBe(0);
    expect(s.maxStationary).toBeLessThan(100);
    // Traffic actually flows: signals are crossed and the fleet averages a city speed.
    expect(s.greenCrossings).toBeGreaterThan(1500);
    expect(s.amberCrossings).toBeGreaterThan(20);
    expect(s.admissions).toBeGreaterThan(4000);
    expect(s.distance / (CARS * 600)).toBeGreaterThan(4);
    expect(s.laneChanges).toBeGreaterThan(10);
  }, 120_000);

  // Cars knew only who drove on their own lane and through their own junction. The next three met in ten
  // minutes of traffic with real cars (`city-traffic.int.test`).
  it('REG-K15: paths of two junctions close to each other know that they cross', () => {
    const missing: string[] = [];
    const [a, b] = [0, 1].map(() => ({ x: 0, y: 0, z: 0, dx: 0, dz: 1 }));
    let crossings = 0;
    for (let c = 0; c < net.count; c++) {
      if (!net.connector[c] || net.junction[c] < 0) continue;
      const near = new Set<number>();
      for (let s = 1; s < net.length[c] - 1; s += 1) {
        net.sample(c, s, a);
        for (const o of net.lanesNear(a.x, a.z, 1, [])) {
          if (o <= c || !net.connector[o] || net.junction[o] < 0 || net.junction[o] === net.junction[c])
            continue;
          const at = net.project(o, a.x, a.z, { s: 0, lat: 0, dist: 0 });
          net.sample(o, at.s, b);
          if (at.dist < 0.6 && Math.abs(a.y - b.y) < 2) near.add(o);
        }
      }
      for (const o of near) {
        // One after the other on the same way.
        if (net.next[net.next[c][0]]?.includes(o) || net.next[net.next[o][0]]?.includes(c)) continue;
        crossings++;
        if (!net.conflicts[c].includes(o)) missing.push(`${c} and ${o}`);
      }
    }
    given(crossings > 20, `there are such junctions (${crossings})`);
    expect(missing).toEqual([]);
  });

  it('REG-K15: nobody cuts off the tail of a car that turns off', () => {
    const touching = new Set<string>();
    let tried = 0;
    for (const lane of net.spawnLanes) {
      const turns = net.next[lane].filter((c) => net.tightest[c] < 8);
      const straight = net.next[lane].filter((c) => net.tightest[c] > 40);
      if (net.signal[lane] >= 0 || turns.length === 0 || straight.length === 0 || tried >= 60) continue;
      tried++;
      const sim = new TrafficSim(net, 3);
      const end = net.length[lane];
      const ahead = sim.addCar(lane, end - 8, 6, 5, 1.9, profile(new Rng(lane)));
      const behind = sim.addCar(lane, end - 17, 8, 4.5, 1.9, profile(new Rng(lane + 1)));
      ahead.route.splice(0, Infinity, turns[0]);
      behind.route.splice(0, Infinity, straight[0]);
      for (let tick = 0; tick < 200; tick++) {
        sim.step(1 / 20, tick / 20);
        for (const pair of bodiesTouching(sim)) touching.add(pair);
      }
    }
    given(tried > 20, `there are such junctions (${tried})`);
    expect([...touching]).toEqual([]);
  });

  it('REG-K15: nobody touches the car they pull out to pass', () => {
    const touching = new Set<string>();
    let passed = 0;
    for (const lane of net.spawnLanes)
      for (const gap of [3, 6, 10]) {
        if (net.length[lane] < 120 || (net.inner[lane] < 0 && net.outer[lane] < 0)) continue;
        const sim = new TrafficSim(net, 3);
        const slow = profile(new Rng(lane));
        slow.speedFactor = 0.3;
        sim.addCar(lane, 30 + gap, 4, 4.5, 1.9, slow);
        sim.addCar(lane, 25.5, 9, 4.5, 1.9, profile(new Rng(lane + 1)));
        for (let tick = 0; tick < 200; tick++) {
          sim.step(1 / 20, tick / 20);
          for (const pair of bodiesTouching(sim)) touching.add(`${pair}, ${gap} m`);
        }
        passed += sim.stats.laneChanges;
      }
    given(passed > 10, `cars pass each other (${passed})`);
    expect([...touching]).toEqual([]);
  });

  it('P3-08: rain makes them slower, above all in bends, and they brake earlier', () => {
    const drive = (grip: number): { metres: number; hardest: number; sideways: number } => {
      const sim = new TrafficSim(net, 99);
      sim.grip = grip;
      populate(sim, CARS, new Rng(4242));
      const dt = 1 / 20;
      let hardest = 0;
      let sideways = 0;
      for (let tick = 0; tick < 3 * 60 * 20; tick++) {
        sim.step(dt, tick * dt);
        if (tick < 200) continue;
        for (const { lane, s, v, accel } of sim.cars) {
          hardest = Math.max(hardest, -accel);
          for (let i = net.bendFirst[lane]; i < net.bendFirst[lane + 1]; i++)
            if (s >= net.bendFrom[i] && s <= net.bendTo[i])
              sideways = Math.max(sideways, (v * v) / net.bendRadius[i]);
        }
      }
      expect(sim.stats.redLightViolations).toBe(0);
      expect(sim.stats.forcedEntries).toBe(0);
      expect(sim.stats.gridlocked).toBe(0);
      return { metres: sim.stats.distance, hardest, sideways };
    };
    const dry = drive(1);
    const wet = drive(0.6);
    expect(wet.metres).toBeLessThan(dry.metres * 0.95);
    expect(wet.metres).toBeGreaterThan(dry.metres * 0.6);
    // Ordinary drivers use a third of what the tyres can do sideways.
    expect(dry.sideways).toBeLessThan(3.4);
    expect(wet.sideways).toBeLessThan(3.4 * 0.6);
    // Nobody counts on brakes that a wet road does not give.
    expect(wet.hardest).toBeLessThanOrEqual(9 * 0.6);
  }, 120_000);

  it('REG-K14: a car is never left behind at the end of a lane', () => {
    const at = { x: 0, y: 0, z: 0, dx: 0, dz: 1 };
    const lost: number[] = [];
    for (const [lane, side] of net.spawnLanes.flatMap((l) => [
      [l, -0.2],
      [l, 0.2],
    ])) {
      const sim = new TrafficSim(net, 5);
      const car = sim.addCar(lane, net.length[lane] - 2, 5, 4.5, 1.9, profile(new Rng(lane)));
      // Along the way it wants to go, a hand's breadth beside the line.
      const way = [car.lane, ...car.route.slice(0, 2)];
      let [k, s] = [0, car.s];
      for (let i = 0; i < 40; i++) {
        s += 0.25;
        while (s > net.length[way[k]] && k < way.length - 1) s -= net.length[way[k++]];
        net.sample(way[k], s, at);
        sim.track(car, at.x - at.dz * side, at.z + at.dx * side, 5, 0.05);
      }
      if (car.lane === lane) lost.push(lane);
    }
    expect(lost).toEqual([]);
  });

  it('stops for an obstacle on its path and drives on when it clears', () => {
    const field = new ObstacleField();
    const sim = new TrafficSim(net, 7, field);
    const lane = net.spawnLanes.find((l) => net.length[l] > 120 && net.speed[l] > 10) ?? net.spawnLanes[0];
    const car = sim.addCar(lane, 5, 8, 4.5, 1.9, profile(new Rng(1)));
    const at = { x: 0, y: 0, z: 0, dx: 0, dz: 1 };
    net.sample(lane, 70, at);
    const dt = 1 / 60;
    for (let t = 0; t < 20; t += dt) {
      field.clear();
      field.add(at.x, at.y, at.z, 0.4, 0, 0, false);
      sim.step(dt, t);
    }
    expect(car.lane).toBe(lane);
    expect(car.v).toBeLessThan(0.1);
    expect(car.front).toBeLessThan(70);
    expect(car.front).toBeGreaterThan(60);
    expect(car.reason).toBe('obstacle');
    for (let t = 20; t < 30; t += dt) {
      field.clear();
      sim.step(dt, t);
    }
    expect(car.v).toBeGreaterThan(3);
  });

  /** Speed of a car after 12 s, with a person beside whom the road leads `height` m higher or lower. */
  const speedPast = (height: number): number => {
    const field = new ObstacleField();
    const sim = new TrafficSim(net, 7, field);
    const lane = net.spawnLanes.find((l) => net.length[l] > 120 && net.speed[l] > 10) ?? -1;
    given(lane >= 0, 'there is a long street');
    const car = sim.addCar(lane, 5, 8, 4.5, 1.9, profile(new Rng(1)));
    const at = net.sample(lane, 70, { x: 0, y: 0, z: 0, dx: 0, dz: 1 });
    let slowest = Infinity;
    for (let t = 0; t < 12; t += 1 / 60) {
      field.clear();
      field.add(at.x, at.y + height, at.z, 0.4, 0, 0, false);
      sim.step(1 / 60, t);
      if (car.lane === lane && car.s < 72) slowest = Math.min(slowest, car.v);
    }
    return slowest;
  };

  it('REG-N05: stops for a person on the road', () => {
    expect(speedPast(0)).toBeLessThan(0.3);
  });

  it('REG-N05: drives on when the person is on a bridge above or in the tunnel below', () => {
    expect(speedPast(8), 'above').toBeGreaterThan(5);
    expect(speedPast(-8), 'below').toBeGreaterThan(5);
  });

  it('a held car stops and the queue behind it waits', () => {
    const sim = new TrafficSim(net, 3);
    // A lane without neighbours: the follower cannot simply change lanes to pass.
    const lane =
      net.spawnLanes.find((l) => net.length[l] > 150 && net.inner[l] < 0 && net.outer[l] < 0) ??
      net.spawnLanes[0];
    const lead = sim.addCar(lane, 60, 8, 4.5, 1.9, profile(new Rng(2)));
    const follower = sim.addCar(lane, 30, 8, 4.5, 1.9, profile(new Rng(3)));
    lead.hold = true;
    for (let t = 0; t < 12; t += 1 / 60) sim.step(1 / 60, t);
    expect(lead.v).toBeLessThan(0.05);
    expect(follower.v).toBeLessThan(0.05);
    expect(lead.s - follower.s).toBeGreaterThan(4.5);
  });
});
