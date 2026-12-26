import * as THREE from 'three';
import { beforeAll, describe, expect, it } from 'vitest';
import type { NpcCharacter } from '../../characters/npc/npc-character';
import { BONE_INDEX } from '../../characters/rig/skeleton-def';
import { VEHICLES } from '../../content/vehicles';
import type { GameEvents } from '../../core/events';
import { given } from '../../core/testing/known-bug';
import { loadRapier, type Rapier } from '../../physics/rapier';
import { OCCUPANTS } from '../../vehicles/damage/occupant-injury';
import type { VehicleInstance } from '../../vehicles/vehicle-manager';
import { CollisionRig } from './collision-rig';
import { crash, KMH, type CrashReport, type CrashSpec } from './scenarios';
import { testCity } from './test-city';

let rapier: Rapier;
beforeAll(async () => {
  rapier = await loadRapier();
});

/** A crash with somebody at the wheel. */
function ride(
  kmh: number,
  more: Partial<CrashSpec> = {},
): CrashReport & { driver: NpcCharacter; lost: number } {
  const r = crash(rapier, { speed: kmh * KMH, into: { kind: 'wall' }, seconds: 0.5, driver: true, ...more });
  const { driver } = r;
  given(r.felt && driver !== null, 'somebody is in the car that is hit');
  return { ...r, driver, lost: 100 - driver.health };
}

/** How far the head hangs forward of the hips, in the axes of the body (m). */
function headForward(npc: NpcCharacter): number {
  npc.poseNow();
  const { view } = npc;
  const at = (bone: 'head' | 'hips'): THREE.Vector3 =>
    view.root.worldToLocal(view.bonePosition(BONE_INDEX[bone], new THREE.Vector3()));
  return at('head').z - at('hips').z;
}

/** The game is told of a blow of this many km/h to `v`, from in front or along (x, z) in its own axes. */
function blow(rig: CollisionRig, v: VehicleInstance, kmh: number, x = 0, z = -1): void {
  const { x: qx, y: qy, z: qz, w } = v.sim.body.rotation();
  const n = new THREE.Vector3(x, 0, z).normalize().applyQuaternion(new THREE.Quaternion(qx, qy, qz, w));
  const at = v.sim.body.translation();
  const impact: GameEvents['vehicle:impact'] = {
    ...{ vehicle: v.id, other: 'structure', otherId: -1, material: 'stone', speed: kmh * KMH, slide: 0 },
    ...{ dv: kmh * KMH, x: at.x, y: at.y, z: at.z, nx: n.x, ny: n.y, nz: n.z },
  };
  rig.engine.bus.emit('vehicle:impact', impact);
}

describe('REG-V09: a crash hurts the people inside', () => {
  it('against a wall: nothing at 30 km/h, bad above 100, and never less with more speed', () => {
    const lost = [30, 45, 60, 80, 100, 130].map((kmh) => ride(kmh).lost);
    expect(lost[0]).toBe(0);
    expect(lost[2]).toBeGreaterThan(5);
    expect(lost[2]).toBeLessThan(25);
    expect(lost[4]).toBeGreaterThanOrEqual(45);
    expect(lost).toEqual([...lost].sort((a, b) => a - b));
    expect(lost[5]).toBeGreaterThan(lost[4]);
  });

  it.each(VEHICLES.filter((v) => v.kind === 'car').map((v) => [v.id, v] as const))(
    '%s protects as its class does',
    (model, def) => {
      const [slow, fast] = [30, 100].map((kmh) => ride(kmh, { model }).lost);
      const sedan = ride(100).lost;
      expect(slow).toBe(0);
      expect(fast).toBeGreaterThan(20);
      expect(Math.round(sedan - fast) * Math.sign(def.protection - 1)).toBeGreaterThanOrEqual(0);
      expect(Math.abs(sedan - fast) > 0.5).toBe(def.protection !== 1);
    },
  );

  it('a small car against a bus: it is worse in the small one', () => {
    const small = ride(70, { model: 'brisa', into: { kind: 'car', model: 'linewalker', yaw: 90 } });
    const large = ride(70, { model: 'linewalker', into: { kind: 'car', model: 'brisa', yaw: 90 } });
    expect(small.lost).toBeGreaterThan(10);
    expect(large.lost).toBe(0);
  });

  it('a blow into their own door is worse than one from the other side', () => {
    const [near, far] = [-1, 1].map((x) => {
      const rig = new CollisionRig(rapier);
      const v = rig.park('meridian', { x: 0, z: 0 });
      const npc = rig.driver(v);
      v.harm.left = v.harm.right = 1;
      blow(rig, v, 60, x, 0);
      rig.run(0.1);
      return 100 - npc.health;
    });
    expect(near).toBeGreaterThan(far * 1.4);
  });

  it('several blows in one crash count once, as the worst of them', () => {
    const rig = new CollisionRig(rapier);
    const v = rig.park('meridian', { x: 0, z: 0 });
    const npc = rig.driver(v);
    for (const kmh of [60, 70, 65]) {
      blow(rig, v, kmh);
      rig.run(0.1);
    }
    expect(100 - npc.health).toBeCloseTo(ride(70 / 1.055).lost, -1);
    const once = npc.health;
    rig.run(1);
    blow(rig, v, 70);
    rig.run(0.1);
    expect(npc.health).toBeLessThan(once);
  });
});

describe('Dazed and knocked out', () => {
  it('at 75 km/h they hang over the wheel for a few seconds, then sit up again', () => {
    const { rig, driver } = ride(75);
    expect(driver.awake).toBe(false);
    const upright = headForward(rig.driver(rig.park('meridian', { x: 20, z: 0 })));
    expect(headForward(driver)).toBeGreaterThan(upright + 0.2);
    expect(rig.runUntil(OCCUPANTS.dazedFor[1], () => driver.awake)).toBe(true);
    rig.run(1.2);
    expect(headForward(driver)).toBeLessThan(upright + 0.05);
    expect(driver.alive).toBe(true);
  });

  it('at 100 km/h they are out for most of a minute, and spare a leg afterwards', () => {
    const { rig, driver } = ride(100);
    rig.run(OCCUPANTS.outFor[0] - 2);
    expect(driver.awake).toBe(false);
    expect(driver.alive).toBe(true);
    expect(rig.runUntil(OCCUPANTS.outFor[1], () => driver.awake)).toBe(true);
    expect(driver.injury.severe).toBe(false);
    expect(driver.injury.limp).not.toBe(0);
  });

  it('pulled out while they are out, they lie beside the car', () => {
    const { rig, driver } = ride(100);
    driver.ejectAndFlee(3, 0.1, 0, 0, 0, 0);
    rig.run(3);
    expect(driver.seat).toBeNull();
    expect(driver.knockedDown).toBe(true);
    expect(driver.alive).toBe(true);
  });

  it('the people of a story only get the jolt: no scene is lost through a crash', () => {
    for (const how of ['person', 'car'] as const) {
      const rig = new CollisionRig(rapier);
      const v = rig.park('meridian', { x: 0, z: 0 });
      const npc = rig.driver(v);
      if (how === 'person') npc.handTo('mission');
      else v.owner = 'mission';
      blow(rig, v, 130);
      rig.run(0.2);
      expect([npc.health, npc.awake]).toEqual([100, true]);
      expect(rig.eventsOf('occupant:hurt')).toHaveLength(0);
    }
  });
});

describe('Drivers in traffic after a crash', () => {
  /** A car of the traffic with somebody at the wheel. */
  function traffic(): { rig: CollisionRig; v: VehicleInstance; npc: NpcCharacter } {
    const { graph, terrain } = testCity().model;
    const { x, z } = graph.nodes.reduce((a, b) => (Math.hypot(b.x, b.z) < Math.hypot(a.x, a.z) ? b : a));
    const rig = new CollisionRig(rapier, {
      ground: { kind: 'city', x, z, radius: 230 },
      population: true,
      hour: 17,
    });
    rig.engine.gfx.camera.position.set(x, terrain.heightAt(x, z) + 1.7, z);
    const manager = rig.population?.traffic;
    const found = rig.runUntil(20, () =>
      (manager?.entries ?? []).some((e) => e.mode === 'physics' && e.vehicle.occupant !== null),
    );
    given(found, 'somebody drives by');
    const v = manager!.entries.find((e) => e.mode === 'physics' && e.vehicle.occupant !== null)!.vehicle;
    return { rig, v, npc: v.occupant! };
  }

  it('dazed they stand with their hazard lights on, and drive on later', () => {
    const { rig, v, npc } = traffic();
    blow(rig, v, 65);
    rig.run(3);
    expect([npc.awake, v.hazard]).toEqual([false, true]);
    expect(v.sim.speed).toBeLessThan(0.5);
    given(
      rig.runUntil(15, () => npc.awake),
      'they come round',
    );
    expect(rig.runUntil(20, () => v.sim.speed > 1.5)).toBe(true);
    expect(v.owner).toBe('traffic');
  });

  it('knocked out they stay in the car, then get out and limp away', () => {
    const { rig, v, npc } = traffic();
    blow(rig, v, 104);
    rig.run(20);
    expect([npc.awake, v.occupant === npc]).toEqual([false, true]);
    expect(rig.runUntil(40, () => npc.seat === null)).toBe(true);
    expect(npc.injury.limp).not.toBe(0);
    expect(v.occupant).toBeNull();
  });

  it('killed, they leave the car where it rolls to', () => {
    const { rig, v, npc } = traffic();
    blow(rig, v, 170);
    rig.run(1);
    expect([npc.alive, v.occupant === npc, v.owner]).toEqual([false, true, 'free']);
  });
});
