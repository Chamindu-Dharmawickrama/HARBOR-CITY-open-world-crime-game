import { beforeAll, describe, expect, it } from 'vitest';
import { given } from '../../core/testing/known-bug';
import { loadRapier, type Rapier } from '../../physics/rapier';
import { DRIVE } from '../../vehicles/player/player-vehicle-controller';
import type { VehicleInstance } from '../../vehicles/vehicle-manager';
import { CollisionRig, vehicleModel, type Solid } from './collision-rig';
import { crash, crowdPast, KMH, noseOf, stateOf, type CrashReport, type Obstacle } from './scenarios';

let rapier: Rapier;
beforeAll(async () => {
  rapier = await loadRapier();
});

describe('REG-K03: people cannot push vehicles', () => {
  for (const panic of [false, true]) {
    it(`24 people ${panic ? 'run' : 'walk'} past a car parked across the sidewalk`, () => {
      const r = crowdPast(rapier, { model: 'meridian', people: 24, seconds: panic ? 20 : 60, panic });
      given(r.people > 12, 'the sidewalk is full');
      expect(r.moved, 'the car was moved').toBeLessThan(0.05);
      expect(r.end.engine).toBe(1);
      expect(r.end.glass).toBe('intact');
      expect(r.passed, 'people who got past it').toBeGreaterThan(5);
      expect(r.inside, 'share of the time inside the car').toBeLessThan(0.005);
    });
  }

  it('round the nose of a bus whose tail stands against a wall', () => {
    const tail = vehicleModel('linewalker').length - noseOf('linewalker');
    const wall: Solid = { at: [-tail - 0.75, 2, 0], half: [0.5, 2, 20] };
    const r = crowdPast(rapier, { model: 'linewalker', people: 24, seconds: 40, solids: [wall] });
    expect(r.moved, 'the bus was moved').toBeLessThan(0.05);
    expect(r.passed, 'people who got past it').toBeGreaterThan(3);
    expect(r.inside, 'share of the time inside the bus').toBeLessThan(0.005);
  });

  for (const crowd of [true, false]) {
    it(`a car at 11 km/h pushes ${crowd ? 'a pedestrian' : 'an officer'} aside and rolls on`, () => {
      const r = crash(rapier, { speed: 11 * KMH, into: { kind: 'person', crowd }, seconds: 1.5 });
      given(r.before.speed > 2.5, 'the car reaches the person');
      expect(r.after.speed, 'speed of the car after the touch').toBeGreaterThan(0.7 * r.before.speed);
      expect(r.struck?.moved, 'the person makes way').toBeGreaterThan(0.3);
      expect([r.end.engine, r.end.glass]).toEqual([1, 'intact']);
    });
  }

  it('the player stands on the roof of a car', () => {
    const roof = vehicleModel('meridian').height;
    const rig = new CollisionRig(rapier, { player: { x: -4, z: 0 } });
    const car = rig.park('meridian', { x: 0, z: 0 });
    rig.run(1);
    const { player } = rig;
    given(player !== null, 'the rig has a player');
    player.motor.teleport(0, roof + 0.3, -0.4);
    rig.run(3);
    expect(player.motor.grounded).toBe(true);
    expect(player.motor.position.y).toBeGreaterThan(roof - 0.25);
    expect(stateOf(car).speed).toBeLessThan(0.05);
  });

  it('REG-S02: whoever hides behind a car stands in the open once it has driven away', () => {
    const half = vehicleModel('meridian').width / 2;
    const rig = new CollisionRig(rapier, { player: { x: 0, z: -half - 1.2 } });
    // It stands across the view of the player, who looks toward +Z.
    const car = rig.park('meridian', { x: 0, z: 0, yaw: Math.PI / 2 });
    rig.run(1);
    const { player, engine } = rig;
    given(player !== null, 'the rig has a player');
    const tap = (): void => {
      engine.virtualInput.keyDown('KeyQ');
      rig.run(0.1);
      engine.virtualInput.keyUp('KeyQ');
    };
    tap();
    rig.run(4);
    expect(player.cover, 'in cover for as long as the car stands there').not.toBeNull();
    given(player.motor.crouched, 'the player crouches behind it');
    const drivesOff = car.sim.body.translation();
    for (let i = 0; i < 90; i++) {
      drivesOff.x += 0.1;
      car.sim.body.setTranslation(drivesOff, true);
      rig.run(1 / 60);
    }
    rig.run(0.5);
    expect(player.cover).toBeNull();
    expect(player.motor.crouched).toBe(false);
  });

  it('the side of a car stops the player', () => {
    const half = vehicleModel('meridian').width / 2;
    const rig = new CollisionRig(rapier, { player: { x: -3, z: 0, yaw: Math.PI / 2 } });
    const car = rig.park('meridian', { x: 0, z: 0 });
    rig.run(1);
    const { player } = rig;
    given(player !== null, 'the rig has a player');
    const start = player.motor.position.x;
    rig.engine.virtualInput.keyDown('KeyW');
    rig.run(3);
    const { x } = player.motor.position;
    given(x > start + 0.5, 'the player walks toward the car');
    expect(x).toBeLessThan(stateOf(car).position.x - half + 0.1);
  });

  it('a player who walks against a car does not move it', () => {
    const rig = new CollisionRig(rapier, { player: { x: -3, z: 0, yaw: Math.PI / 2 } });
    const car = rig.park('meridian', { x: 0, z: 0 });
    rig.run(1);
    const start = stateOf(car).position;
    rig.engine.virtualInput.keyDown('KeyW');
    rig.run(5);
    const { player } = rig;
    given(player !== null && player.motor.position.x > -2, 'the player walks toward the car');
    const end = stateOf(car).position;
    expect(Math.hypot(end.x - start.x, end.z - start.z)).toBeLessThan(0.05);
  });
});

describe('REG-K05: one rule for everybody who is hit by a car', () => {
  const kinds: readonly { name: string; into: Obstacle }[] = [
    { name: 'pedestrian', into: { kind: 'person', crowd: true } },
    { name: 'officer, fighter, story character', into: { kind: 'person' } },
    { name: 'player', into: { kind: 'player' } },
  ];

  for (const speed of [3, 5, 10]) {
    it(`the same damage and the same kind of fall at ${speed} m/s`, () => {
      const results = kinds.map(({ name, into }) => {
        const { struck } = crash(rapier, { speed, into, seconds: 0.8 });
        given(struck !== null, `someone stands in the way (${name})`);
        return { name, healthLost: Math.round(struck.healthLost), fell: struck.fell };
      });
      const [first] = results;
      for (const r of results) expect({ ...r, name: first.name }, r.name).toEqual(first);
    });
  }

  it('20 m/s is deadly for everybody', () => {
    for (const { name, into } of kinds)
      expect(crash(rapier, { speed: 20, into }).struck, name).toMatchObject({ healthLost: 100, fell: true });
  });

  it('nobody slips through a car at 200 km/h', () => {
    for (const { name, into } of kinds)
      for (const offset of [0, 0.7])
        expect(crash(rapier, { model: 'vireo', speed: 200 * KMH, into, offset }).struck, name).toMatchObject({
          healthLost: 100,
          fell: true,
        });
  });

  it('the blame goes to the car that pushed the other one', () => {
    const rig = new CollisionRig(rapier);
    const { length } = vehicleModel('meridian');
    const pushed = rig.park('meridian', { x: 0, z: 0 });
    const npc = rig.person({ x: 0, z: noseOf('meridian') + 1.2 });
    rig.run(1);
    const first = rig.roll('meridian', { x: 0, z: -length - 6 }, 60 * KMH);
    rig.run(1.5);
    given(npc.knockdowns > 0, 'the pushed car throws the person');
    const [hit] = rig.eventsOf('person:struck');
    expect(hit.data).toMatchObject({ person: npc.entity, vehicle: pushed.id, cause: first.id });
  });

  it('each hit is one event that names the person, the vehicle and the speed', () => {
    for (const { name, into } of kinds) {
      const r = crash(rapier, { speed: 10, into, seconds: 0.8 });
      given(r.struck?.fell === true, `the car hits the ${name}`);
      const events = r.events.filter((e) => 'vehicle' in e.data && 'person' in e.data && 'speed' in e.data);
      expect(events, name).toHaveLength(1);
    }
  });
});

describe('REG-K06: a car that moves away hurts nobody', () => {
  it('a player who sprints into a parked car', () => {
    const rig = new CollisionRig(rapier, { player: { x: -8, z: 0, yaw: Math.PI / 2 } });
    rig.park('meridian', { x: 0, z: 0 });
    rig.run(1);
    rig.engine.virtualInput.keyDown('KeyW');
    rig.engine.virtualInput.keyDown('ShiftLeft');
    rig.run(3);
    const { player } = rig;
    given(player !== null && player.motor.position.x > -2, 'the player reaches the car');
    expect(player.vitals.health).toBe(100);
    expect(rig.eventsOf('person:struck')).toHaveLength(0);
  });

  it('a car that drives past somebody at arm’s length', () => {
    const offset = vehicleModel('meridian').width / 2 + 0.4;
    for (const crowd of [true, false]) {
      const r = crash(rapier, { speed: 50 * KMH, into: { kind: 'person', crowd }, offset, seconds: 0.5 });
      expect(r.struck).toMatchObject({ healthLost: 0, fell: false });
      expect(r.eventsOf('person:struck')).toHaveLength(0);
    }
  });

  it('someone right behind a car that sets off at 3 m/s', () => {
    const { length } = vehicleModel('meridian');
    const rear = length - noseOf('meridian');
    const rig = new CollisionRig(rapier);
    const npc = rig.person({ x: 0, z: 0 });
    rig.run(0.5);
    // Their back touches the bumper: a capsule is 0.3 m from its middle to its side.
    rig.roll('meridian', { x: 0, z: rear + 0.31 }, 3);
    rig.run(2);
    expect(npc.health).toBe(100);
    expect(rig.eventsOf('combat:hit')).toHaveLength(0);
  });
});

describe('drivers who wait in a parked car', () => {
  const waiting = (): { rig: CollisionRig; car: VehicleInstance } => {
    const parking = Array.from({ length: 60 }, (_, index) => ({
      index,
      kind: 'curb' as const,
      district: 'meridian' as const,
      x: (index % 12) * 8 - 44,
      y: 0,
      z: Math.floor(index / 12) * 8 - 16,
      yaw: 0,
    }));
    const rig = new CollisionRig(rapier, { parking });
    rig.run(4);
    const car = rig.vehicles.manager.vehicles.find((v) => v.occupant !== null);
    given(car !== undefined, 'somebody waits at the wheel');
    return { rig, car };
  };

  it('climb out when it lies on its roof', () => {
    const { rig, car } = waiting();
    const who = car.occupant;
    const { x, y, z } = car.sim.body.translation();
    car.sim.body.setTranslation({ x, y: y + 1.8, z }, true);
    car.sim.body.setRotation({ x: 0, y: 0, z: 1, w: 0 }, true);
    rig.runUntil(6, () => car.occupant === null);
    expect(car.occupant).toBeNull();
    expect(car.attitude).toBe('roof');
    rig.run(1);
    expect(who?.alive).toBe(true);
    expect(who?.seat).toBeNull();
  });

  it('get out when it burns', () => {
    const { rig, car } = waiting();
    car.onFire = true;
    rig.runUntil(2, () => car.occupant === null);
    expect(car.occupant).toBeNull();
    expect(car.driver).toBe('none');
  });
});

describe('REG-K07: the vehicle feels a person', () => {
  /** Speed lost through the hit alone: compared with the same vehicle on a free road. */
  const lost = (model: string, into: Obstacle): { hit: CrashReport; speed: number } => {
    const hit = crash(rapier, { model, speed: 50 * KMH, into, seconds: 0.3 });
    const free = crash(rapier, { model, speed: 50 * KMH, into, seconds: 0.3, offset: 6 });
    given(!free.struck?.fell, 'the vehicle on the free road hits nobody');
    return { hit, speed: free.end.speed - hit.end.speed };
  };

  for (const crowd of [true, false]) {
    it(`a sedan at 50 km/h loses 0.7 m/s on ${crowd ? 'a pedestrian' : 'an officer'}`, () => {
      const { hit, speed } = lost('meridian', { kind: 'person', crowd });
      given(hit.struck?.fell === true, 'the person is hit');
      expect(speed).toBeGreaterThan(0.56);
      expect(speed).toBeLessThan(0.84);
      expect(hit.eventsOf('vehicle:impact')).toHaveLength(1);
    });
  }

  it('a motorbike at 50 km/h is hit hard enough to throw its rider', () => {
    const { hit } = lost('sprint', { kind: 'person' });
    given(hit.struck?.fell === true, 'the person is hit');
    const dv = Math.max(0, ...hit.eventsOf('vehicle:impact').map((e) => e.data.dv));
    expect(dv).toBeGreaterThan(DRIVE.bikeThrow);
  });
});
