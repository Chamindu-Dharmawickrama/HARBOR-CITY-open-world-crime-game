import { beforeEach, describe, expect, it } from 'vitest';
import { EventBus, type GameEvents } from '../core/events';
import type { ActorDef, MissionDef, StepDef } from './mission-def';
import { MissionRunner, RUNNER } from './mission-runner';
import type { MissionPlace } from './mission-world';
import { ScriptWorld } from './script-world';

const DT = 1 / 60;

function place(id: string, x: number, z: number, yaw = 0): MissionPlace {
  return { id, name: id, x, y: 0, z, yaw };
}

const PLACES = [
  place('start', 0, 0),
  place('meet', 0, 40),
  place('lot', 100, 0),
  place('yard', 400, 0),
  place('far', 2000, 0),
];

const car: ActorDef = {
  kind: 'vehicle',
  id: 'car',
  at: 'lot',
  model: 'sedan',
  label: 'the car',
  marker: 'vehicle',
};
const friend: ActorDef = {
  kind: 'person',
  id: 'dez',
  at: 'meet',
  character: 'dez',
  label: 'Dez',
  marker: 'friend',
};

function mission(steps: StepDef[], extra: Partial<MissionDef> = {}): MissionDef {
  return {
    id: 'test',
    title: 'Test',
    order: 1,
    giver: 'dez',
    district: 'meridian',
    start: 'start',
    requires: [],
    reward: 250,
    steps,
    ...extra,
  };
}

interface Rig {
  world: ScriptWorld;
  runner: MissionRunner;
  events: string[];
  /** Runs fixed ticks (world advances first, events flushed after each). */
  run(seconds: number): void;
}

function rig(): Rig {
  const world = new ScriptWorld(PLACES);
  const bus = new EventBus<GameEvents>();
  const runner = new MissionRunner(world, bus);
  const events: string[] = [];
  bus.on('mission:started', (e) => events.push(`started ${e.mission}`));
  bus.on('mission:objective', (e) => events.push(`objective ${e.step}`));
  bus.on('mission:checkpoint', (e) => events.push(`checkpoint ${e.step}`));
  bus.on('mission:passed', (e) => events.push(`passed ${e.reward}`));
  bus.on('mission:failed', (e) => events.push(`failed ${e.reason}`));
  bus.on('mission:retried', (e) => events.push(`retried ${e.step}`));
  bus.on('mission:abandoned', () => events.push('abandoned'));
  bus.on('dialogue:line', (e) => events.push(`line ${e.speaker}: ${e.text}`));
  const run = (seconds: number): void => {
    const n = Math.round(seconds / DT);
    for (let i = 0; i < n; i++) {
      world.advance(DT);
      runner.tick(DT);
      bus.flush();
    }
  };
  run(0);
  bus.flush();
  return { world, runner, events, run };
}

let r: Rig;
beforeEach(() => {
  r = rig();
});

function start(def: MissionDef): void {
  r.runner.start(def);
  r.run(DT);
}

describe('MissionRunner — objectives', () => {
  it('goTo completes inside the radius, on foot only when asked', () => {
    start(mission([{ kind: 'goTo', id: 'walk', place: 'meet', radius: 3, mode: 'foot', text: 'Go' }]));
    expect(r.runner.objective.text).toBe('Go');
    expect(r.runner.objective.destination).toMatchObject({ x: 0, z: 40, radius: 3 });
    r.world.movePlayer(0, 35);
    r.run(0.1);
    expect(r.runner.state).toBe('running');
    r.world.enterVehicle(null);
    r.world.movePlayer(0, 39);
    r.run(0.1);
    expect(r.runner.state).toBe('running');
    r.world.exitVehicle();
    r.run(0.1);
    expect(r.runner.state).toBe('passed');
    expect(r.world.money).toBe(250);
    expect(r.events).toContain('passed 250');
  });

  it('goTo with noHeat waits for the heat to go and warns near the place', () => {
    start(
      mission([{ kind: 'goTo', id: 'g', place: 'meet', radius: 3, noHeat: true, heatText: 'Lose them' }]),
    );
    r.world.heatLevel = 2;
    r.world.movePlayerTo('meet');
    r.run(0.2);
    expect(r.runner.state).toBe('running');
    expect(r.runner.objective.warning).toBe('Lose them');
    r.world.heatLevel = 0;
    r.run(DT);
    expect(r.runner.state).toBe('passed');
  });

  it('goTo an actor targets it where it is', () => {
    start(
      mission([{ kind: 'goTo', id: 'g', actor: 'car', radius: 10, start: [{ kind: 'spawn', actor: car }] }]),
    );
    r.world.setActor('car', { x: 150, z: 20 });
    r.run(DT);
    expect(r.runner.objective.target).toMatchObject({ x: 150, z: 20 });
    r.world.movePlayer(145, 20);
    r.run(DT);
    expect(r.runner.state).toBe('passed');
  });

  it('talk waits for every line, played one after another', () => {
    start(
      mission([
        {
          kind: 'talk',
          id: 't',
          start: [
            {
              kind: 'say',
              lines: [
                { speaker: 'dez', text: 'One.', seconds: 1 },
                { speaker: 'marla', text: 'Two.', seconds: 1 },
              ],
            },
          ],
        },
      ]),
    );
    expect(r.events).toContain('line dez: One.');
    expect(r.events).not.toContain('line marla: Two.');
    r.run(1.4);
    expect(r.events).toContain('line marla: Two.');
    expect(r.runner.state).toBe('running');
    r.run(1.1);
    expect(r.runner.state).toBe('passed');
  });

  it('enter needs the named vehicle unless any will do; a wrecked one fails', () => {
    start(
      mission([
        { kind: 'enter', id: 'e', vehicle: 'car', start: [{ kind: 'spawn', actor: car }] },
        { kind: 'exit', id: 'x' },
        { kind: 'enter', id: 'any', vehicle: 'car', any: true },
      ]),
    );
    expect(r.runner.objective.target).toMatchObject({ x: 100, z: 0 });
    r.world.enterVehicle(null);
    r.run(DT);
    expect(r.runner.step?.id).toBe('e');
    r.world.exitVehicle();
    r.world.enterVehicle('car');
    r.run(DT);
    expect(r.runner.step?.id).toBe('x');
    r.world.exitVehicle();
    r.run(DT);
    expect(r.runner.step?.id).toBe('any');
    r.world.enterVehicle(null);
    r.run(DT);
    expect(r.runner.state).toBe('passed');

    r.runner.reset();
    start(mission([{ kind: 'enter', id: 'e', vehicle: 'car', start: [{ kind: 'spawn', actor: car }] }]));
    r.world.setActor('car', { alive: false });
    r.run(DT);
    expect(r.runner.state).toBe('failed');
    expect(r.runner.failReason).toBe('The car was wrecked.');
  });

  it('deliver: the vehicle, inside the radius, stopped, without heat', () => {
    start(
      mission([
        { kind: 'enter', id: 'e', vehicle: 'car', start: [{ kind: 'spawn', actor: car }] },
        { kind: 'deliver', id: 'd', vehicle: 'car', place: 'yard', radius: 5, noHeat: true },
      ]),
    );
    r.world.enterVehicle('car');
    r.run(DT);
    expect(r.runner.objective.destination).toMatchObject({ x: 400, radius: 5 });
    r.world.movePlayer(398, 0, 10);
    r.run(DT);
    expect(r.runner.state).toBe('running');
    r.world.heatLevel = 1;
    r.world.movePlayer(398, 0, 0);
    r.run(DT);
    expect(r.runner.state).toBe('running');
    expect(r.runner.objective.warning).not.toBe('');
    r.world.exitVehicle();
    r.world.heatLevel = 0;
    r.run(DT);
    expect(r.runner.objective.text).toBe('Get back in the car');
    expect(r.runner.state).toBe('running');
    r.world.enterVehicle('car');
    r.run(DT);
    expect(r.runner.state).toBe('passed');
  });

  it('kill: a group counts dead, surrendered, gone and far-fled members', () => {
    const thug = (id: string, x: number): ActorDef => ({
      kind: 'enemy',
      id,
      at: 'yard',
      offset: [x, 0],
      enemy: 'gunman',
      group: 'crew',
    });
    start(
      mission([
        {
          kind: 'kill',
          id: 'k',
          targets: ['crew'],
          start: [
            { kind: 'spawn', actor: thug('a', 0) },
            { kind: 'spawn', actor: thug('b', 2) },
            { kind: 'spawn', actor: thug('c', 4) },
            { kind: 'spawn', actor: thug('d', 6) },
            { kind: 'attack', targets: ['crew'] },
          ],
        },
      ]),
    );
    expect(r.world.log).toContain('attack a,b,c,d');
    r.world.movePlayerTo('yard');
    r.world.setActor('a', { alive: false });
    r.world.setActor('b', { surrendered: true });
    r.world.remove('c');
    r.world.setActor('d', { fled: true });
    r.run(DT);
    expect(r.runner.state).toBe('running');
    r.world.setActor('d', { x: 400 + RUNNER.fledDistance + 5 });
    r.run(DT);
    expect(r.runner.state).toBe('passed');
  });

  it('kill waits for pending (streaming) targets to appear', () => {
    r.world.spawnDelay = 3;
    start(
      mission([
        {
          kind: 'kill',
          id: 'k',
          targets: ['solo'],
          start: [{ kind: 'spawn', actor: { kind: 'enemy', id: 'solo', at: 'yard', enemy: 'brawler' } }],
        },
      ]),
    );
    r.world.setActor('solo', { alive: false });
    r.run(DT);
    expect(r.runner.state).toBe('running');
    r.run(DT * 3);
    expect(r.runner.state).toBe('passed');
  });

  it('chase: disabled at the health threshold; escapes after staying away', () => {
    const fleeing: ActorDef = { ...car, id: 'nico', driver: 'nico', label: "Nico's car", health: 0.7 };
    const chase: StepDef = {
      kind: 'chase',
      id: 'c',
      vehicle: 'nico',
      disableAt: 0.3,
      escape: { distance: 150, seconds: 6, text: 'Nico got away.' },
      start: [{ kind: 'spawn', actor: fleeing }],
    };
    start(mission([chase]));
    r.world.movePlayerTo('lot', -20);
    r.world.setActor('nico', { health: 0.31 });
    r.run(0.5);
    expect(r.runner.state).toBe('running');
    r.world.setActor('nico', { health: 0.3 });
    r.run(DT);
    expect(r.runner.state).toBe('passed');

    r.runner.reset();
    start(mission([chase]));
    r.world.movePlayerTo('far');
    r.run(3);
    expect(r.runner.objective.warning).toBe("Nico's car is getting away!");
    expect(r.runner.objective.warningTime).toBeGreaterThan(2.5);
    r.run(3.1);
    expect(r.runner.state).toBe('failed');
    expect(r.runner.failReason).toBe('Nico got away.');
  });

  it('chase also ends when the driver bails or dies', () => {
    const fleeing: ActorDef = { ...car, id: 'nico', driver: 'nico', label: "Nico's car" };
    start(
      mission([
        {
          kind: 'chase',
          id: 'c',
          vehicle: 'nico',
          disableAt: 0.3,
          escape: { distance: 150, seconds: 6, text: 'Gone.' },
          start: [{ kind: 'spawn', actor: fleeing }],
        },
      ]),
    );
    r.world.movePlayerTo('lot');
    r.run(0.5);
    expect(r.runner.state).toBe('running');
    r.world.setActor('nico', { driverAlive: false });
    r.run(DT);
    expect(r.runner.state).toBe('passed');
  });

  it('escort: the vehicle drives to the place; leaving it behind fails after the grace', () => {
    const van: ActorDef = { ...car, id: 'van', driver: 'benny', label: "Benny's van", at: 'start' };
    const escort: StepDef = {
      kind: 'escort',
      id: 'e',
      vehicle: 'van',
      place: 'lot',
      radius: 6,
      maxDistance: 80,
      graceSeconds: 5,
      start: [
        { kind: 'spawn', actor: van },
        { kind: 'drive', vehicle: 'van', to: 'lot', speed: 10 },
      ],
    };
    start(mission([escort]));
    expect(r.world.log).toContain('drive van lot calm');
    r.run(5);
    expect(r.runner.state).toBe('running');
    r.run(6);
    expect(r.runner.state).toBe('passed');

    r.runner.reset();
    start(mission([escort]));
    r.world.movePlayerTo('far');
    r.run(4);
    expect(r.runner.objective.warning).toBe("Stay close to Benny's van");
    r.run(1.1);
    expect(r.runner.state).toBe('failed');
    expect(r.runner.failReason).toBe("You left Benny's van behind.");
    expect(r.world.log).toContain('halt');
  });

  it('escort fails when the vehicle is wrecked or loses its driver', () => {
    const van: ActorDef = { ...car, id: 'van', driver: 'benny', label: "Benny's van", at: 'start' };
    const escort: StepDef = {
      kind: 'escort',
      id: 'e',
      vehicle: 'van',
      place: 'lot',
      radius: 6,
      maxDistance: 80,
      start: [{ kind: 'spawn', actor: van }],
    };
    start(mission([escort]));
    r.world.setActor('van', { alive: false });
    r.run(DT);
    expect(r.runner.failReason).toBe("Benny's van was destroyed.");
    r.runner.reset();
    start(mission([escort]));
    r.world.setActor('van', { driverAlive: false });
    r.run(DT);
    expect(r.runner.failReason).toBe("Benny's van lost its driver.");
  });

  it('follow: too close or too far for the grace fails; arriving passes', () => {
    const mark: ActorDef = { ...car, id: 'mark', driver: 'random', label: 'the courier', at: 'start' };
    const follow: StepDef = {
      kind: 'follow',
      id: 'f',
      target: 'mark',
      place: 'lot',
      radius: 6,
      minDistance: 15,
      maxDistance: 90,
      graceSeconds: 3,
      start: [{ kind: 'spawn', actor: mark }],
    };
    const moving: StepDef = {
      ...follow,
      start: [...(follow.start ?? []), { kind: 'drive', vehicle: 'mark', to: 'lot', speed: 10 }],
    };

    start(mission([follow]));
    r.world.movePlayer(-5, 0);
    r.run(2);
    expect(r.runner.objective.warning).toBe('Too close to the courier');
    r.world.movePlayer(-30, 0);
    r.run(DT);
    expect(r.runner.objective.warning).toBe('');
    r.world.movePlayer(-500, 0);
    r.run(3.1);
    expect(r.runner.failReason).toBe('You lost the courier.');

    r.runner.reset();
    start(mission([moving]));
    for (let i = 0; i < 12; i++) {
      const s = r.world.actor('mark');
      r.world.movePlayer((s?.x ?? 0) - 30, 0);
      r.run(1);
    }
    expect(r.runner.state).toBe('passed');
  });

  it('survive and timed steps count down; collect needs every pickup', () => {
    start(mission([{ kind: 'survive', id: 's', seconds: 2 }]));
    r.run(1);
    expect(r.runner.objective.timer).toBeCloseTo(1, 1);
    r.run(1.05);
    expect(r.runner.state).toBe('passed');

    r.runner.reset();
    start(mission([{ kind: 'goTo', id: 'g', place: 'far', radius: 3, time: 2, timeoutText: 'Too slow.' }]));
    r.run(1);
    expect(r.runner.objective.timer).toBeCloseTo(1, 1);
    r.run(1.05);
    expect(r.runner.failReason).toBe('Too slow.');

    r.runner.reset();
    const pickup = (id: string): ActorDef => ({ kind: 'pickup', id, at: 'meet' });
    start(
      mission([
        {
          kind: 'collect',
          id: 'c',
          pickups: ['p1', 'p2'],
          start: [
            { kind: 'spawn', actor: pickup('p1') },
            { kind: 'spawn', actor: pickup('p2') },
          ],
        },
      ]),
    );
    r.world.setActor('p1', { collected: true });
    r.run(DT);
    expect(r.runner.state).toBe('running');
    r.world.setActor('p2', { collected: true });
    r.run(DT);
    expect(r.runner.state).toBe('passed');
  });

  it('evade is done at once without heat, else when it is gone', () => {
    start(
      mission([
        { kind: 'wait', id: 'w', seconds: 0.5, start: [{ kind: 'heat', level: 2 }] },
        { kind: 'evade', id: 'e' },
      ]),
    );
    expect(r.world.heatLevel).toBe(2);
    r.run(1);
    expect(r.runner.step?.id).toBe('e');
    r.world.heatLevel = 0;
    r.run(DT);
    expect(r.runner.state).toBe('passed');
  });
});

describe('MissionRunner — triggers, rules, checkpoints', () => {
  it('a trigger fires once, after its condition held long enough', () => {
    start(
      mission([
        {
          kind: 'goTo',
          id: 'g',
          place: 'far',
          radius: 3,
          triggers: [
            {
              when: { kind: 'near', who: 'player', place: 'meet', radius: 5 },
              for: 0.5,
              do: [{ kind: 'help', text: 'Hi' }],
            },
          ],
        },
      ]),
    );
    r.world.movePlayerTo('meet');
    r.run(0.3);
    r.world.movePlayerTo('start');
    r.run(0.3);
    r.world.movePlayerTo('meet');
    r.run(0.3);
    expect(r.world.helps).toEqual([]);
    r.run(0.3);
    expect(r.world.helps).toEqual(['Hi']);
    r.run(2);
    expect(r.world.helps).toEqual(['Hi']);
  });

  it('mission and step fail rules; a failure wins over a completion in the same tick', () => {
    start(
      mission(
        [
          {
            kind: 'goTo',
            id: 'g',
            place: 'meet',
            radius: 3,
            start: [{ kind: 'spawn', actor: friend }],
            fail: [
              {
                when: { kind: 'far', who: 'player', actor: 'dez', distance: 300 },
                for: 1,
                reason: 'Ran off.',
              },
            ],
          },
        ],
        { fail: [{ when: { kind: 'dead', actor: 'dez' }, reason: 'Dez died.' }] },
      ),
    );
    r.world.movePlayerTo('far');
    r.run(0.9);
    expect(r.runner.state).toBe('running');
    r.run(0.2);
    expect(r.runner.failReason).toBe('Ran off.');

    r.runner.reset();
    start(
      mission(
        [{ kind: 'goTo', id: 'g', place: 'meet', radius: 3, start: [{ kind: 'spawn', actor: friend }] }],
        {
          fail: [{ when: { kind: 'dead', actor: 'dez' }, reason: 'Dez died.' }],
        },
      ),
    );
    r.world.movePlayerTo('meet');
    r.world.setActor('dez', { alive: false });
    r.run(DT);
    expect(r.runner.state).toBe('failed');
    expect(r.runner.failReason).toBe('Dez died.');
    expect(r.world.money).toBe(0);
  });

  it('retry restarts at the last checkpoint with its actors and the player placed', () => {
    const steps: StepDef[] = [
      { kind: 'goTo', id: 'meet', place: 'meet', radius: 3, start: [{ kind: 'spawn', actor: friend }] },
      {
        kind: 'enter',
        id: 'enter',
        vehicle: 'car',
        start: [{ kind: 'spawn', actor: car }],
        checkpoint: { player: { place: 'meet' }, spawn: [friend] },
      },
      {
        kind: 'deliver',
        id: 'deliver',
        vehicle: 'car',
        place: 'yard',
        radius: 5,
        checkpoint: { player: { place: 'lot', vehicle: 'car' }, spawn: [car] },
      },
    ];
    start(mission(steps));
    r.world.movePlayerTo('meet');
    r.run(DT);
    expect(r.events).toContain('checkpoint enter');
    r.world.setActor('car', { alive: false });
    r.run(DT);
    expect(r.runner.state).toBe('failed');
    expect(r.runner.checkpoint).toBe(1);

    r.world.heatLevel = 3;
    r.world.movePlayerTo('far');
    expect(r.runner.retry()).toBe(true);
    r.run(DT);
    expect(r.runner.state).toBe('running');
    expect(r.runner.step?.id).toBe('enter');
    expect(r.world.heatLevel).toBe(0);
    expect(r.world.me).toMatchObject({ x: 0, z: 40 });
    expect(r.runner.actorIds().sort()).toEqual(['car', 'dez']);
    expect(r.events.filter((e) => e === 'checkpoint enter')).toHaveLength(1);
    expect(r.events).toContain('retried enter');

    r.world.enterVehicle('car');
    r.run(DT);
    expect(r.runner.step?.id).toBe('deliver');
    expect(r.runner.checkpoint).toBe(2);
    r.world.movePlayer(250, 0);
    r.world.setActor('car', { alive: false });
    r.run(DT);
    expect(r.runner.state).toBe('failed');
    r.runner.retry();
    r.run(DT);
    // The checkpoint seats the player in a fresh car.
    expect(r.world.me.vehicle).toBe('car');
    expect(r.world.actor('car')?.alive).toBe(true);
    r.world.movePlayerTo('yard');
    r.run(DT);
    expect(r.runner.state).toBe('passed');
    expect(r.runner.retries).toBe(2);
  });

  it('abandon releases the actors and goes idle', () => {
    start(
      mission([
        { kind: 'goTo', id: 'g', place: 'far', radius: 3, start: [{ kind: 'spawn', actor: friend }] },
      ]),
    );
    r.runner.fail('Test.');
    r.run(DT);
    expect(r.runner.objective.text).toBe('');
    r.runner.abandon();
    r.run(DT);
    expect(r.runner.state).toBe('idle');
    expect(r.world.log).toContain('release');
    expect(r.events).toContain('abandoned');
  });

  it('retry before any checkpoint restarts at the start marker', () => {
    start(mission([{ kind: 'goTo', id: 'g', place: 'far', radius: 3 }]));
    r.world.movePlayerTo('yard');
    r.runner.fail('Test.');
    r.runner.retry();
    expect(r.world.me).toMatchObject({ x: 0, z: 0 });
    expect(r.runner.step?.id).toBe('g');
  });

  it('skip and forcePass (debug)', () => {
    start(
      mission([
        { kind: 'goTo', id: 'a', place: 'far', radius: 3 },
        { kind: 'goTo', id: 'b', place: 'far', radius: 3 },
      ]),
    );
    expect(r.runner.skip()).toBe(true);
    expect(r.runner.step?.id).toBe('b');
    expect(r.runner.forcePass()).toBe(true);
    expect(r.runner.state).toBe('passed');
  });

  it('a mission survives a JSON round trip unchanged', () => {
    const def = mission([
      {
        kind: 'talk',
        id: 't',
        start: [
          { kind: 'spawn', actor: friend },
          { kind: 'say', lines: [{ speaker: 'dez', text: 'Go.', seconds: 1 }] },
        ],
      },
      { kind: 'goTo', id: 'g', place: 'meet', radius: 3 },
    ]);
    const copy = JSON.parse(JSON.stringify(def)) as MissionDef;
    expect(copy).toEqual(def);
    start(copy);
    r.run(1.5);
    r.world.movePlayerTo('meet');
    r.run(DT);
    expect(r.runner.state).toBe('passed');
  });
});
