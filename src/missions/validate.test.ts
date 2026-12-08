import { describe, expect, it } from 'vitest';
import type { MissionDef, PlaceDef } from './mission-def';
import { type MissionCatalog, validateMission, validateMissions, validatePlaces } from './validate';

const catalog: MissionCatalog = {
  places: new Set(['start', 'meet', 'lot', 'yard']),
  characters: new Set(['dez', 'marla']),
  vehicles: new Set(['sedan', 'van']),
  enemies: new Set(['gunman']),
  weapons: new Set(['pistol']),
  missions: new Set(['m1', 'm2']),
};

function mission(over: Partial<MissionDef> = {}): MissionDef {
  return {
    id: 'm2',
    title: 'Two',
    order: 2,
    giver: 'marla',
    district: 'gantry',
    start: 'start',
    requires: ['m1'],
    reward: 100,
    steps: [
      {
        kind: 'talk',
        id: 'brief',
        start: [
          { kind: 'spawn', actor: { kind: 'person', id: 'dez', at: 'meet', character: 'dez' } },
          { kind: 'say', lines: [{ speaker: 'dez', text: 'Car is on the lot.' }] },
          { kind: 'give', weapon: 'pistol', ammo: 30 },
        ],
      },
      {
        kind: 'enter',
        id: 'enter',
        vehicle: 'car',
        start: [
          {
            kind: 'spawn',
            actor: { kind: 'vehicle', id: 'car', at: 'lot', model: 'sedan', label: 'the car', driver: 'dez' },
          },
        ],
        checkpoint: {
          player: { place: 'meet' },
          spawn: [{ kind: 'person', id: 'dez', at: 'meet', character: 'dez' }],
        },
      },
      {
        kind: 'kill',
        id: 'fight',
        targets: ['crew'],
        start: [
          { kind: 'spawn', actor: { kind: 'enemy', id: 'g1', at: 'yard', enemy: 'gunman', group: 'crew' } },
          { kind: 'attack', targets: ['crew'] },
          { kind: 'drive', vehicle: 'car', to: 'yard', speed: 10 },
        ],
      },
    ],
    fail: [{ when: { kind: 'dead', actor: 'dez' }, reason: 'Dez died.' }],
    ...over,
  };
}

describe('validateMission', () => {
  it('accepts a sound mission', () => {
    expect(validateMission(mission(), catalog)).toEqual([]);
  });

  it('reports unknown ids of every catalogue', () => {
    const def = mission({
      giver: 'nobody',
      start: 'moon',
      requires: ['m9'],
      steps: [
        {
          kind: 'talk',
          id: 'a',
          start: [
            { kind: 'spawn', actor: { kind: 'vehicle', id: 'v', at: 'lot', model: 'tank', label: 'v' } },
            { kind: 'spawn', actor: { kind: 'enemy', id: 'e', at: 'mars', enemy: 'ninja' } },
            { kind: 'say', lines: [{ speaker: 'ghost', text: 'Boo.' }] },
            { kind: 'give', weapon: 'laser', ammo: 1 },
          ],
        },
      ],
    });
    const errors = validateMission(def, catalog).join('\n');
    for (const bad of ['nobody', 'moon', 'm9', 'tank', 'mars', 'ninja', 'ghost', 'laser'])
      expect(errors).toContain(bad);
  });

  it('checks actors exist where they are used, also after a checkpoint', () => {
    const base = mission();
    // After the "enter" checkpoint only Dez is respawned: the car the next step drives is gone.
    const def = mission({
      steps: [base.steps[0], { ...base.steps[1], start: [] }, base.steps[2]],
    });
    const errors = validateMission(def, catalog);
    expect(errors.some((e) => e.includes('enter') && e.includes('"car" does not exist'))).toBe(true);
    expect(errors.some((e) => e.includes('fight') && e.includes('"car" does not exist'))).toBe(true);
  });

  it('checks actor kinds, labels, drivers and duplicate spawns', () => {
    const def = mission({
      steps: [
        {
          kind: 'enter',
          id: 'e',
          vehicle: 'dez',
          start: [
            { kind: 'spawn', actor: { kind: 'person', id: 'dez', at: 'meet', character: 'dez' } },
            { kind: 'spawn', actor: { kind: 'person', id: 'dez', at: 'meet', character: 'dez' } },
            { kind: 'spawn', actor: { kind: 'vehicle', id: 'empty', at: 'lot', model: 'sedan' } },
            { kind: 'drive', vehicle: 'empty', to: 'yard', speed: 5 },
          ],
        },
      ],
    });
    const errors = validateMission(def, catalog).join('\n');
    expect(errors).toContain('is a person, expected vehicle');
    expect(errors).toContain('needs a label');
    expect(errors).toContain('spawned while it already exists');
    expect(errors).toContain('"empty" has no driver');
  });

  it('checks numbers and duplicate step ids', () => {
    const def = mission({
      reward: -5,
      steps: [
        { kind: 'wait', id: 'w', seconds: 0 },
        { kind: 'goTo', id: 'w', place: 'yard', radius: 0, time: -1 },
      ],
    });
    const errors = validateMission(def, catalog).join('\n');
    expect(errors).toContain('reward');
    expect(errors).toContain('duplicate step id');
    expect(errors).toContain('seconds must be > 0');
    expect(errors).toContain('radius must be > 0');
    expect(errors).toContain('time must be > 0');
  });
});

describe('validateMissions', () => {
  it('finds duplicate ids, orders and requirement cycles', () => {
    const a = mission({ id: 'm1', order: 1, requires: ['m2'] });
    const b = mission({ id: 'm2', order: 1, requires: ['m1'] });
    const errors = validateMissions([a, b, b], catalog).join('\n');
    expect(errors).toContain('duplicate mission id');
    expect(errors).toContain('duplicate story order');
    expect(errors).toContain('requirement cycle');
  });
});

describe('validatePlaces', () => {
  it('needs unique ids and earlier `from` places', () => {
    const p = (id: string, from?: string): PlaceDef => ({
      id,
      name: id,
      district: 'gantry',
      kind: 'sidewalk',
      near: { x: 0, z: 0 },
      ...(from ? { from: { place: from, min: 0, max: 10 } } : {}),
    });
    expect(validatePlaces([p('a', 'spawn'), p('b', 'a')])).toEqual([]);
    const errors = validatePlaces([p('a', 'b'), p('b'), p('b')]).join('\n');
    expect(errors).toContain('not an earlier place');
    expect(errors).toContain('duplicate id');
  });
});
