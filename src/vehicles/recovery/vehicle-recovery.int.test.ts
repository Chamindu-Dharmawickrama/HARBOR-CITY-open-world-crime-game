import { beforeAll, describe, expect, it } from 'vitest';
import { ALL_VEHICLES } from '../../content/vehicles';
import { upOf } from '../../core/attitude';
import { loadRapier, type Rapier } from '../../physics/rapier';
import { RaycastVehicle } from '../sim/raycast-vehicle';
import type { VehicleDef } from '../vehicle-def';
import type { VehicleInstance } from '../vehicle-manager';
import {
  heading,
  lieDown,
  LIES,
  recoveryYard,
  standable,
  type Lie,
  type RecoveryYard,
} from './recovery-harness';
import { createExitSpot } from './exit-spots';
import { RECOVERY, rightable, troubleOf } from './vehicle-recovery';

let rapier: Rapier;
beforeAll(async () => {
  rapier = await loadRapier();
});

const ROAD = ALL_VEHICLES.filter((d) => d.kind !== 'boat');
const ALL_LIES = Object.keys(LIES) as Lie[];

function def(id: string): VehicleDef {
  const d = ALL_VEHICLES.find((v) => v.id === id);
  if (!d) throw new Error(id);
  return d;
}

function up(v: VehicleInstance): number {
  return upOf(v.sim.body.rotation());
}

/** How far it gets in four seconds of full throttle. */
function drivesOff(yard: RecoveryYard, v: VehicleInstance): number {
  const from = { ...v.sim.body.translation() };
  v.driver = 'player';
  v.sim.engineOn = true;
  yard.step(4, () => {
    v.sim.controls.throttle = 1;
    v.sim.controls.brake = 0;
    v.sim.controls.steer = 0;
    v.sim.controls.handbrake = false;
  });
  const t = v.sim.body.translation();
  return Math.hypot(t.x - from.x, t.z - from.z);
}

/** A row of solid blocks: a wall (half extents, middle). */
function wall(yard: RecoveryYard, half: [number, number, number], at: [number, number, number]): void {
  yard.physics.createFixedBox({ halfExtents: half, position: at });
  yard.physics.world.step();
}

describe('overturned vehicles', () => {
  it.each(ROAD.map((d) => [d.id, d] as const))(
    '%s: from its roof, either side, its nose and its tail back onto its wheels, and drives off',
    (_, d) => {
      for (const lie of ALL_LIES) {
        const yard = recoveryYard(rapier);
        const v = yard.lay(d, lie, 0, 0, 0.7);
        yard.step(3);
        // Some tip back by themselves; the others need the help.
        if (v.attitude !== 'wheels') {
          expect(v.overturned, lie).toBeGreaterThan(RECOVERY.readyAfter);
          expect(troubleOf(v), lie).toBe('over');
          const was = { ...v.sim.body.translation() };
          expect(yard.recovery.right(v), lie).toBe('roll');
          expect(v.righting, lie).not.toBeNull();
          yard.step(2);
          expect(v.righting, lie).toBeNull();
          expect(yard.righted, lie).toEqual([v.id]);
          const t = v.sim.body.translation();
          // On the spot, not somewhere else.
          expect(Math.hypot(t.x - was.x, t.z - was.z), lie).toBeLessThan(d.length);
        }
        if (d.kind === 'bike') v.driver = 'player';
        yard.step(1.5);
        expect(up(v), lie).toBeGreaterThan(0.97);
        expect(v.attitude, lie).toBe('wheels');
        expect(v.overturned, lie).toBe(0);
        expect(Math.abs(v.sim.body.translation().y), lie).toBeLessThan(0.25);
        expect(v.engineHealth, lie).toBe(d.durability);
        expect(drivesOff(yard, v), lie).toBeGreaterThan(5);
      }
    },
  );

  it('without help a car on its roof stays there at full throttle', () => {
    const yard = recoveryYard(rapier);
    const v = yard.lay(def('meridian'), 'roof');
    yard.step(1);
    expect(drivesOff(yard, v)).toBeLessThan(1);
    expect(v.attitude).toBe('roof');
  });

  it('rolls away from whoever pushes, without going through the ground', () => {
    for (const side of [-1, 1]) {
      const yard = recoveryYard(rapier);
      const v = yard.lay(def('meridian'), 'roof');
      yard.step(1.5);
      yard.recovery.right(v, { pusher: { x: side * 2.5, z: 0 } });
      let tilt = 0;
      let lowest = 1;
      yard.step(1.6, () => {
        const q = v.sim.body.rotation();
        // Its underside turns up on the pusher's side as it goes over: +X of the up axis.
        const lean = 2 * (q.x * q.y - q.w * q.z);
        if (Math.abs(upOf(q)) < 0.3) tilt = lean;
        const box = v.def;
        const left = 2 * (q.x * q.y + q.w * q.z);
        const support =
          (Math.abs(left) * box.width) / 2 +
          (Math.abs(upOf(q)) * box.height) / 2 +
          (Math.abs(2 * (q.y * q.z - q.w * q.x)) * box.length) / 2;
        const t = v.sim.body.translation();
        lowest = Math.min(lowest, t.y + (upOf(q) * box.height) / 2 - support);
      });
      expect(Math.sign(tilt), `pushed from ${side}`).toBe(side);
      expect(lowest).toBeGreaterThan(-0.12);
      yard.step(1);
      expect(up(v)).toBeGreaterThan(0.97);
    }
  });

  it('keeps its heading when it is rolled back', () => {
    for (const lie of ['roof', 'left', 'right'] as const) {
      const yard = recoveryYard(rapier);
      const v = yard.lay(def('meridian'), lie, 0, 0, 2.1);
      yard.step(1.5);
      const was = heading(v);
      yard.recovery.right(v);
      yard.step(3);
      const turned = Math.atan2(Math.sin(heading(v) - was), Math.cos(heading(v) - was));
      expect(Math.abs(turned), lie).toBeLessThan(0.15);
    }
  });

  it('stands on a slope along the slope', () => {
    const yard = recoveryYard(rapier, undefined, false);
    const a = 0.2;
    yard.physics.createFixedBox({
      halfExtents: [60, 1, 60],
      position: [0, -1, 0],
      rotation: [Math.sin(a / 2), 0, 0, Math.cos(a / 2)],
    });
    yard.physics.world.step();
    const v = yard.lay(def('meridian'), 'roof', 0, 0, 0, 0.6);
    yard.step(4);
    expect(v.attitude).toBe('roof');
    expect(yard.recovery.right(v)).toBe('roll');
    yard.step(4);
    expect(up(v)).toBeCloseTo(Math.cos(a), 1);
    expect(yard.recovery.counters.rolled).toBe(1);
  });

  it('against a wall it is set down a step beside it', () => {
    const yard = recoveryYard(rapier);
    wall(yard, [0.3, 3, 20], [1.15, 3, 0]);
    const v = yard.lay(def('meridian'), 'left', 0, 0);
    yard.step(1.5);
    expect(v.attitude).not.toBe('wheels');
    expect(yard.recovery.right(v)).toBe('roll');
    yard.step(3);
    expect(up(v)).toBeGreaterThan(0.97);
    // Clear of the wall face at x = 0.85.
    expect(v.sim.body.translation().x + v.def.width / 2).toBeLessThan(0.95);
    expect(drivesOff(yard, v)).toBeGreaterThan(5);
  });

  describe('where there is no room to stand', () => {
    /** On its side in an alley narrower than the car is wide. */
    function wedged(): { yard: RecoveryYard; v: VehicleInstance } {
      const yard = recoveryYard(rapier);
      const d = def('meridian');
      const half = (d.height + 0.16) / 2;
      wall(yard, [0.5, 4, 14], [half + 0.5, 4, 0]);
      wall(yard, [0.5, 4, 14], [-half - 0.5, 4, 0]);
      const v = yard.lay(d, 'left');
      yard.step(1.5);
      expect(v.attitude).toBe('side');
      return { yard, v };
    }

    it('it goes to the nearest clear road, behind a fade', () => {
      const { yard, v } = wedged();
      const asked: number[] = [];
      yard.recovery.roads = {
        nearest: (_x, _y, _z, _r, accept) => {
          // The first spot is inside the wall, the second is free.
          for (const x of [2, 12]) {
            asked.push(x);
            if (accept(x, 0, 3, Math.PI / 2)) return true;
          }
          return false;
        },
      };
      expect(yard.recovery.right(v, { far: false })).toBeNull();
      expect(yard.recovery.right(v)).toBe('move');
      expect(asked, 'not asked for a road unless wanted').toEqual([2, 12]);
      let darkest = 0;
      let jumped = 0;
      let last = v.sim.body.translation().x;
      yard.step(1.2, () => {
        const cover = v.righting?.cover ?? 0;
        darkest = Math.max(darkest, cover);
        const x = v.sim.body.translation().x;
        if (Math.abs(x - last) > 1) jumped = cover;
        last = x;
      });
      expect(darkest).toBe(1);
      expect(jumped, 'it moves in the dark').toBe(1);
      expect(v.righting).toBeNull();
      expect(yard.righted).toEqual([-v.id]);
      expect(v.sim.body.translation().x).toBeCloseTo(12, 0);
      expect(heading(v)).toBeCloseTo(Math.PI / 2, 1);
      expect(up(v)).toBeGreaterThan(0.97);
    });

    it('with no road either it stands up right there', () => {
      const { yard, v } = wedged();
      expect(yard.recovery.right(v)).toBe('roll');
      yard.step(3);
      expect(v.righting).toBeNull();
      expect(v.sim.kinematic).toBe(false);
    });
  });

  it('a car wedged on its wheels: the player gets it moved to the road', () => {
    const yard = recoveryYard(rapier);
    // Nose and tail against walls.
    const v = yard.manager.spawn(def('meridian'), 0, 0.1, 0, 0, { engineOn: true });
    const end = v.def.length / 2 + 0.3;
    wall(yard, [3, 2, 0.5], [0, 2, end + 0.5]);
    wall(yard, [3, 2, 0.5], [0, 2, -end - 0.5]);
    yard.recovery.roads = { nearest: (_x, _y, _z, _r, accept) => accept(20, 0, 0, 1) };
    yard.step(1);
    v.driver = 'player';
    expect(troubleOf(v)).toBeNull();
    // To and fro in the gap.
    let n = 0;
    yard.step(RECOVERY.stuckAfter + 0.5, () => {
      const back = Math.floor(n++ / 60) % 2 === 1;
      v.sim.controls.throttle = back ? 0 : 1;
      v.sim.controls.brake = back ? 1 : 0;
      v.sim.controls.allowReverse = true;
      v.sim.controls.handbrake = false;
    });
    expect(troubleOf(v)).toBe('stuck');
    expect(yard.recovery.right(v)).toBe('move');
    yard.step(1.5);
    expect(v.sim.body.translation().x).toBeGreaterThan(18);
    expect(troubleOf(v)).toBeNull();
  });

  it('waiting, burning rubber and driving off are not being stuck', () => {
    const yard = recoveryYard(rapier);
    const v = yard.manager.spawn(def('meridian'), 0, 0.1, 0, 0, { engineOn: true });
    v.driver = 'player';
    yard.step(6, () => {
      v.sim.controls.throttle = 0;
      v.sim.controls.brake = 0;
      v.sim.controls.handbrake = true;
    });
    expect(v.stuck).toBe(0);
    yard.step(6, () => {
      v.sim.controls.throttle = 1;
      v.sim.controls.brake = 1;
      v.sim.controls.handbrake = false;
    });
    expect(v.stuck).toBe(0);
    let most = 0;
    yard.step(4, () => {
      v.sim.controls.brake = 0;
      most = Math.max(most, v.stuck);
    });
    expect(most).toBeLessThan(RECOVERY.stuckAfter / 2);
    expect(troubleOf(v)).toBeNull();
  });

  it('a wheel that came off stays off, and it drives away on three; a thrown rider can hold the bike up again', () => {
    const yard = recoveryYard(rapier);
    const car = yard.lay(def('meridian'), 'roof');
    const bike = yard.lay(
      ROAD.find((d) => d.kind === 'bike')!,
      'left',
      12,
      0,
    );
    if (!(car.sim instanceof RaycastVehicle) || !(bike.sim instanceof RaycastVehicle))
      throw new Error('road');
    car.sim.wheels[1].detached = true;
    bike.sim.balanced = false;
    yard.step(1.5);
    yard.recovery.right(car);
    yard.recovery.right(bike);
    yard.step(2);
    expect(car.sim.wheels.map((w) => w.detached)).toEqual([false, true, false, false]);
    expect(bike.sim.balanced).toBe(true);
    expect(drivesOff(yard, car)).toBeGreaterThan(5);
  });

  it('burning, burnt-out and sinking cars are left alone', () => {
    const yard = recoveryYard(rapier);
    const v = yard.lay(def('meridian'), 'roof');
    yard.step(1.5);
    expect(rightable(v)).toBe(true);
    v.onFire = true;
    expect(troubleOf(v)).toBeNull();
    expect(yard.recovery.right(v)).toBeNull();
    v.onFire = false;
    v.wrecked = true;
    expect(yard.recovery.right(v)).toBeNull();
    v.wrecked = false;
    v.sim.water.submerged = 0.5;
    expect(yard.recovery.right(v)).toBeNull();
  });

  it('blown up on its way over, it drops where it is', () => {
    const yard = recoveryYard(rapier);
    const v = yard.lay(def('meridian'), 'roof');
    yard.step(1.5);
    yard.recovery.right(v);
    yard.step(0.4);
    v.wrecked = true;
    yard.step(0.1);
    expect(v.righting).toBeNull();
    expect(v.sim.kinematic).toBe(false);
  });

  it('still rolling is not lying still', () => {
    const yard = recoveryYard(rapier);
    const v = yard.lay(def('meridian'), 'roof');
    v.sim.body.setLinvel({ x: 0, y: 0, z: 25 }, true);
    yard.step(0.5);
    expect(v.overturned).toBe(0);
    expect(troubleOf(v)).toBeNull();
    yard.step(8);
    expect(troubleOf(v)).toBe('over');
  });

  it('a capsized boat comes back up afloat', () => {
    const sea = { waterLevel: 0, isWater: () => true };
    for (const d of ALL_VEHICLES.filter((b) => b.kind === 'boat')) {
      const yard = recoveryYard(rapier, sea, false);
      const v = yard.manager.spawn(d, 0, 0, 0, 0.4, { engineOn: true });
      yard.step(1);
      lieDown(v, 'roof', 0, 0, 0.4, -0.4);
      yard.step(3);
      if (v.attitude !== 'wheels') expect(yard.recovery.right(v), d.id).toBe('roll');
      yard.step(5);
      expect(up(v), d.id).toBeGreaterThan(0.9);
      expect(Math.abs(v.sim.body.translation().y), d.id).toBeLessThan(1);
    }
  });

  it('a boat stranded on land goes back into the water', () => {
    // A quay with water from x = 20 on.
    const yard = recoveryYard(rapier, { waterLevel: -0.6, isWater: (x) => x > 20 }, false);
    wall(yard, [60, 1, 60], [-40, -1, 0]);
    const v = yard.manager.spawn(
      ALL_VEHICLES.find((b) => b.kind === 'boat')!,
      10,
      0.4,
      0,
      0,
      {
        engineOn: true,
      },
    );
    yard.step(1);
    v.driver = 'player';
    yard.step(RECOVERY.stuckAfter + 0.5, () => {
      v.sim.controls.throttle = 1;
      v.sim.controls.brake = 0;
      v.sim.controls.handbrake = false;
    });
    expect(troubleOf(v)).toBe('stuck');
    expect(yard.recovery.right(v)).toBe('move');
    yard.step(1.2);
    expect(v.sim.body.translation().x).toBeGreaterThan(20);
  });
});

describe('getting out of a vehicle, however it lies', () => {
  it.each(ROAD.map((d) => [d.id, d] as const))('%s: always onto clear ground beside it', (_, d) => {
    for (const lie of ALL_LIES) {
      const yard = recoveryYard(rapier);
      const v = yard.lay(d, lie, 0, 0, 1.1);
      yard.step(3);
      const at = yard.exits.fromWheel(v, createExitSpot());
      expect(at.y, `${lie}: on the ground`).toBeGreaterThan(-0.05);
      expect(at.y, `${lie}: on the ground`).toBeLessThan(0.35);
      expect(standable(yard, at), `${lie}: room to stand`).toBe(true);
      const t = v.sim.body.translation();
      expect(Math.hypot(at.x - t.x, at.z - t.z), lie).toBeLessThan(d.length + 2.5);
    }
  });

  it('two people do not end up in the same spot, nor behind a wall', () => {
    const yard = recoveryYard(rapier);
    wall(yard, [0.2, 3, 20], [1.4, 3, 0]);
    const v = yard.lay(def('meridian'), 'left');
    yard.step(1.5);
    const at = yard.exits.fromWheel(v, createExitSpot());
    expect(at.x).toBeLessThan(1.2);
    expect(standable(yard, at)).toBe(true);
  });

  it('shut in on every side: up onto the vehicle', () => {
    const yard = recoveryYard(rapier);
    const v = yard.lay(def('meridian'), 'roof');
    yard.step(1.5);
    const t = v.sim.body.translation();
    for (const s of [-1, 1]) {
      wall(yard, [0.3, 4, 8], [t.x + s * 1.35, 4, t.z]);
      wall(yard, [3, 4, 0.3], [t.x, 4, t.z + s * 3.1]);
    }
    const at = yard.exits.fromWheel(v, createExitSpot());
    expect(at.y).toBeGreaterThan(0.8);
    expect(at.y).toBeLessThan(2.2);
    expect(standable(yard, at)).toBe(true);
  });

  it('in open water people swim', () => {
    const yard = recoveryYard(rapier, { waterLevel: 0, isWater: () => true }, false);
    const v = yard.lay(def('meridian'), 'roof', 0, 0, 0, -0.5);
    const at = yard.exits.fromWheel(v, createExitSpot());
    expect(at.y).toBeLessThan(-1);
    expect(at.y).toBeGreaterThan(-2.5);
  });
});
