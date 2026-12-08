import { describe, expect, it } from 'vitest';
import type { MissionDef } from './mission-def';
import { BOARD, MissionBoard, type BoardPlayer } from './mission-board';
import type { MissionPlace } from './mission-world';

const places = new Map<string, MissionPlace>([
  ['a', { id: 'a', name: 'a', x: 0, y: 0, z: 0, yaw: 0 }],
  ['b', { id: 'b', name: 'b', x: 100, y: 0, z: 0, yaw: 0 }],
]);

function def(id: string, order: number, start: string, requires: string[] = []): MissionDef {
  return {
    id,
    title: id.toUpperCase(),
    order,
    giver: 'x',
    district: 'meridian',
    start,
    requires,
    reward: 0,
    steps: [],
  };
}

const at = (x: number, inVehicle = false, speed = 0): BoardPlayer => ({ x, y: 0, z: 0, inVehicle, speed });

describe('MissionBoard', () => {
  const missions = [def('one', 1, 'a'), def('two', 2, 'b', ['one']), def('three', 3, 'a', ['two'])];

  it('offers missions whose requirements are passed', () => {
    const b = new MissionBoard(missions, (id) => places.get(id));
    expect(b.available.map((m) => m.mission.id)).toEqual(['one']);
    b.pass('one');
    expect(b.available.map((m) => m.mission.id)).toEqual(['two']);
    b.unlock(null);
    expect(b.available).toEqual([]);
  });

  it('starts when the player walks in without heat; needs to leave and come back', () => {
    const b = new MissionBoard(missions, (id) => places.get(id));
    // Standing in it from the start does nothing.
    expect(b.step(at(0), 0).start).toBeNull();
    expect(b.step(at(10), 0).start).toBeNull();
    expect(b.step(at(BOARD.radius - 0.2), 2).prompt).toContain('Lose the heat');
    expect(b.step(at(0), 0).start?.id).toBe('one');
    // Fired: not again while still inside.
    expect(b.step(at(0), 0).start).toBeNull();
    b.disarm();
    expect(b.step(at(0), 0).start).toBeNull();
    b.step(at(10), 0);
    expect(b.step(at(0), 0).start?.id).toBe('one');
  });

  it('in a vehicle: a wider marker, but stop first', () => {
    const b = new MissionBoard(missions, (id) => places.get(id));
    b.step(at(20), 0);
    expect(b.step(at(3.5, true, 12), 0).prompt).toContain('Stop');
    expect(b.step(at(3.5, true, 1), 0).start?.id).toBe('one');
  });

  it('unlocking one mission passes its requirements; broken missions are not offered', () => {
    const b = new MissionBoard(missions, (id) => places.get(id), new Set(['two']));
    b.unlock('three');
    expect([...b.passed].sort()).toEqual(['one', 'two']);
    expect(b.available.map((m) => m.mission.id)).toEqual(['three']);
    const c = new MissionBoard(missions, (id) => places.get(id), new Set(['two']));
    c.pass('one');
    expect(c.available).toEqual([]);
  });
});
