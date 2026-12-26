import * as THREE from 'three';
import { beforeAll, describe, expect, it } from 'vitest';
import { PlayerCharacter } from '../../characters/player/player-character';
import type { PlayerCameraSystem, PlayerPresentation } from '../../characters/player/player-systems';
import { ALL_VEHICLES } from '../../content/vehicles';
import type { GameEvents } from '../../core/events';
import type { InputSystem } from '../../core/input/input-system';
import { given } from '../../core/testing/known-bug';
import { loadRapier, type Rapier } from '../../physics/rapier';
import type { CrashInjuries } from '../../save/settings-store';
import { lieDown, recoveryYard } from '../recovery/recovery-harness';
import type { VehicleInstance } from '../vehicle-manager';
import { PlayerVehicleController } from './player-vehicle-controller';

let rapier: Rapier;
beforeAll(async () => {
  rapier = await loadRapier();
});

/** The player at the wheel with the pedal down. */
function atTheWheel(injuries: CrashInjuries, model = 'meridian') {
  const yard = recoveryYard(rapier);
  const { physics, manager, bus } = yard;
  const water = { waterLevel: -20, isWater: () => false };
  const held = new Map([['throttle', 1]]);
  const input = {
    activeDevice: 'keyboardMouse',
    pressed: () => false,
    down: () => false,
    axis: (a: string) => held.get(a) ?? 0,
    consume: () => false,
  } as unknown as InputSystem;
  const home = { x: 60, y: 0, z: 0, yaw: 0 };
  const player = new PlayerCharacter(physics, water, input, bus, { yaw: 0, pitch: 0 }, 5, 0, 0, () => home);
  const driving = new PlayerVehicleController(
    player,
    { seat: null } as unknown as PlayerPresentation,
    { enabled: true, snapBehind: () => undefined } as unknown as PlayerCameraSystem,
    manager,
    yard.recovery,
    yard.exits,
    input,
    bus,
    new THREE.PerspectiveCamera(),
    { ignore: null } as never,
  );
  driving.crashInjuries = injuries;
  const def = ALL_VEHICLES.find((v) => v.id === model);
  given(def !== undefined, 'the model exists');
  const v: VehicleInstance = manager.spawn(def, 0, 0.1, 0, 0, { engineOn: true });
  let tick = 0;
  const run = (seconds: number): void =>
    yard.step(seconds, () => {
      const ctx = { dt: 1 / 60, tick: ++tick, time: tick / 60 };
      driving.fixedUpdate(ctx);
      player.step(ctx.dt);
    });
  const blow = (kmh: number): void => {
    const { x, y, z } = v.sim.body.translation();
    const met = { other: 'structure', otherId: -1, material: 'stone', speed: kmh / 3.6, slide: 0 };
    const impact: GameEvents['vehicle:impact'] = {
      ...{ ...met, vehicle: v.id, dv: kmh / 3.6 },
      ...{ x, y, z, nx: 0, ny: 0, nz: -1 },
    };
    bus.emit('vehicle:impact', impact);
    bus.flush();
  };
  run(0.5);
  driving.enterImmediately(v);
  run(0.5);
  given(v.sim.controls.throttle > 0.5, 'the player drives');
  return { player, driving, v, run, blow, lost: () => 100 - player.vitals.health };
}

describe('The player in a crash', () => {
  it('the setting decides how badly it hurts', () => {
    const lost = (injuries: CrashInjuries, kmh: number): number => {
      const g = atTheWheel(injuries);
      g.blow(kmh);
      return g.lost();
    };
    for (const kmh of [32, 63, 106, 138]) expect(lost('off', kmh)).toBe(0);
    expect(lost('mild', 32)).toBe(0);
    expect(lost('mild', 63)).toBeGreaterThan(5);
    expect(lost('mild', 63)).toBeLessThan(25);
    expect(lost('real', 63)).toBeGreaterThan(lost('mild', 63) * 1.5);
    // In good health nobody dies of one crash, unless they asked for it.
    expect(lost('mild', 250)).toBeLessThan(90);
    expect(lost('real', 138)).toBe(100);
  });

  it('missions stay winnable: five crashes at 60 km/h on the way are survived', () => {
    const { player, run, blow } = atTheWheel('mild');
    for (let i = 0; i < 5; i++) {
      blow(63);
      run(3);
    }
    expect(player.alive).toBe(true);
    expect(player.vitals.health).toBeGreaterThan(30);
  });

  it('dazed they let go of the wheel for a moment, then drive on', () => {
    const { player, v, run, blow } = atTheWheel('mild');
    blow(85);
    run(0.2);
    expect(player.dazed).toBeGreaterThan(0.5);
    expect(v.sim.controls.throttle).toBe(0);
    run(2.5);
    expect(player.dazed).toBe(0);
    expect(v.sim.controls.throttle).toBeGreaterThan(0.5);
  });

  it('killed they stay in the seat until they come back somewhere else', () => {
    const { player, driving, v, run, blow } = atTheWheel('real');
    blow(150);
    run(1);
    expect([player.dead, player.deathCause, player.seated]).toEqual([true, 'crash', true]);
    expect(v.sim.controls.throttle).toBe(0);
    run(8);
    expect([player.dead, player.seated, driving.vehicle]).toEqual([false, false, null]);
  });

  it('a motorbike throws them off, whatever the setting; that costs health only when it is on', () => {
    for (const injuries of ['off', 'mild'] as const) {
      const { player, driving, blow, lost } = atTheWheel(injuries, 'sprint');
      blow(60);
      expect([player.seated, driving.vehicle]).toEqual([false, null]);
      expect(lost() > 0).toBe(injuries === 'mild');
      expect(player.alive).toBe(true);
    }
  });

  it('nobody is dazed in a car that lies on its roof for good: it still comes back onto its wheels', () => {
    const { player, v, run, blow } = atTheWheel('mild');
    lieDown(v, 'roof', 0, 0, 0, 0);
    blow(80);
    run(12);
    expect(player.dazed).toBe(0);
    expect(v.attitude).toBe('wheels');
  });
});
