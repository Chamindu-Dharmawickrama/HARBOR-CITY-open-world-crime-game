import { beforeAll, describe, expect, it } from 'vitest';
import type { Pedestrian } from '../../ai/pedestrians/crowd';
import type { StimulusKind } from '../../ai/senses/stimulus';
import { given } from '../../core/testing/known-bug';
import { loadRapier, type Rapier } from '../../physics/rapier';
import { CollisionRig, type Solid } from './collision-rig';
import { KMH } from './scenarios';

let rapier: Rapier;
beforeAll(async () => {
  rapier = await loadRapier();
});

/** A house between the road (x = 0) and the people on its far side. */
const HOUSE: Solid = { at: [-14, 6, 0], half: [4, 6, 25] };

interface Street {
  rig: CollisionRig;
  /** About 20 m from the place where it happens, facing it. */
  open: Pedestrian[];
  /** As far away, on the far side of the house. */
  hidden: Pedestrian[];
}

/** A street with people in plain view of (0, 0) and others behind a house. */
function street(people = 20, solids: readonly Solid[] = []): Street {
  const rig = new CollisionRig(rapier, {
    solids: [HOUSE, ...solids],
    crowd: { x: 0, z0: -60, z1: 60, people: 0 },
  });
  const crowd = rig.crowd;
  given(crowd !== null, 'the street has a crowd');
  const place = (x: number, z: number): Pedestrian => {
    const ped = crowd.pedestrianOf(rig.pedestrian({ x, z, yaw: Math.atan2(-x, -z) }));
    given(ped !== undefined, 'they belong to the crowd');
    return ped;
  };
  const spread = (i: number): number => (i - (people - 1) / 2) * 0.9;
  const open = Array.from({ length: people }, (_, i) => place(19, spread(i)));
  const hidden = Array.from({ length: people }, (_, i) => place(-20.5, spread(i)));
  rig.run(0.5);
  return { rig, open, hidden };
}

const share = (people: readonly Pedestrian[], test: (p: Pedestrian) => boolean): number =>
  people.filter(test).length / people.length;

/** What happens at (0, 0), 20 m in front of them. */
const EVENTS: Record<
  Exclude<StimulusKind, 'shot' | 'explosion' | 'bump' | 'struck'>,
  (rig: CollisionRig) => void
> = {
  crash: (rig) => {
    rig.park('meridian', { x: 0, z: 3, yaw: Math.PI / 2 });
    rig.roll('meridian', { x: 0, z: -6 }, 60 * KMH);
  },
  fire: (rig) => {
    const v = rig.park('meridian', { x: 0, z: 0 });
    v.engineHealth = v.def.durability * 0.05;
    v.onFire = true;
  },
  body: (rig) => {
    const npc = rig.person({ x: 0, z: 0 });
    rig.vehicles.npcs.knockDown(npc, 1.5, 0, 0);
    rig.runUntil(9, () => npc.state === 'down');
    npc.health = 0;
    npc.state = 'dead';
  },
  fight: (rig) => {
    const a = rig.person({ x: 0, z: 0 });
    const b = rig.person({ x: 0, z: 1, yaw: Math.PI });
    rig.engine.bus.emit('combat:hit', {
      target: b.entity,
      attacker: a.entity,
      byPlayer: false,
      weapon: 'fists',
      damage: 6,
      zone: 'torso',
      killed: false,
      x: 0,
      y: 1.3,
      z: 0.7,
    });
  },
  horn: (rig) => {
    const v = rig.park('meridian', { x: 0, z: 0 });
    rig.engine.bus.emit('vehicle:horn', { vehicle: v.id, siren: false });
  },
  gun: (rig) => {
    const npc = rig.person({ x: 0, z: 0 });
    npc.aim.aiming = true;
    npc.aim.style = 'pistol';
  },
};

describe('REG-N02: people notice what happens on the street', () => {
  for (const [kind, happen] of Object.entries(EVENTS) as [keyof typeof EVENTS, (typeof EVENTS)['crash']][]) {
    it(`${kind}: at least 80 % of those in plain view at 20 m notice it within 1.5 s`, () => {
      const { rig, open } = street();
      happen(rig);
      const { counts } = rig.vehicles.stimuli;
      given(
        rig.runUntil(2, () => (counts[kind] ?? 0) > 0),
        `there is a ${kind}`,
      );
      rig.run(1.5);
      expect(share(open, (p) => p.memory.knows(kind))).toBeGreaterThanOrEqual(0.8);
      rig.dispose();
    });
  }

  it('behind a building a crash is heard, not seen', () => {
    const { rig, open, hidden } = street();
    EVENTS.crash(rig);
    rig.run(2.5);
    expect(share(open, (p) => p.memory.knows('crash', true))).toBeGreaterThanOrEqual(0.8);
    expect(share(hidden, (p) => p.memory.knows('crash'))).toBeGreaterThanOrEqual(0.8);
    expect(share(hidden, (p) => p.memory.knows('crash', true))).toBe(0);
    rig.dispose();
  });
});

describe('REG-N01: people react to what they notice', () => {
  it('a shot moves 40 people one by one, 0.2 to 1.5 s later', () => {
    const { rig, open, hidden } = street();
    const people = [...open, ...hidden];
    const at = rig.step;
    rig.engine.bus.emit('combat:shot', { x: 0, y: 1.4, z: 0, weapon: 'pistol', shooter: -1, loudness: 70 });
    const reacted = new Map<Pedestrian, number>();
    rig.run(3, () => {
      for (const p of people)
        if (p.state !== 'dwell' && !reacted.has(p)) reacted.set(p, (rig.step - at) / 60);
    });
    expect(reacted.size).toBeGreaterThanOrEqual(35);
    const times = [...reacted.values()];
    expect(Math.min(...times)).toBeGreaterThanOrEqual(0.2);
    expect(Math.max(...times)).toBeLessThanOrEqual(1.6);
    // Not a street that jumps at once: at most a few in the same step.
    const together = new Map<number, number>();
    for (const t of times) together.set(t, (together.get(t) ?? 0) + 1);
    expect(Math.max(...together.values())).toBeLessThanOrEqual(5);
    // Who cannot see it only hears it.
    expect(hidden.every((p) => !p.memory.knows('shot', true))).toBe(true);
    rig.dispose();
  });
});

describe('who decides about a person', () => {
  it('is one at a time: the crowd lets go of whoever is taken over', () => {
    const { rig, open } = street(3);
    const { npc } = open[0];
    expect(npc.controlledBy).toBe('crowd');
    npc.handTo('mission');
    expect(rig.crowd?.pedestrianOf(npc)).toBeUndefined();
    rig.run(0.5);
    expect(npc.controlledBy).toBe('mission');
    expect(rig.crowd?.count).toBe(5);
    rig.dispose();
  });
});
