import { beforeAll, describe, expect, it } from 'vitest';
import { STASH_REWARDS } from '../content/activities';
import { CITY } from '../content/city';
import { generateCity, type CityModel } from '../world/gen/city-layout';
import { pointInPolygon } from '../world/gen/geometry2d';
import { ExportBoard, EXPORT, type ExportModel } from './export-board';
import {
  placeStashes,
  STASHES,
  stashCount,
  stashFound,
  stashMilestone,
  stashUnlocks,
  withStash,
  type StashSpot,
} from './stashes';

describe('Stashes', () => {
  let model: CityModel;
  let spots: StashSpot[];
  beforeAll(() => {
    model = generateCity(CITY, 74613);
    spots = placeStashes(model, 74613);
  });

  it('places 50, spread out, hidden from the sidewalks, outside buildings, on land', () => {
    expect(spots.length).toBe(STASHES.count);
    const districts = new Set(spots.map((s) => s.district));
    expect(districts.size).toBe(CITY.districts.length);
    for (const s of spots) {
      expect(model.terrain.isLand(s.x, s.z)).toBe(true);
      expect(
        model.layout.buildings.some(
          (b) => b.tiers[0] && pointInPolygon({ x: s.x, z: s.z }, b.tiers[0].footprint),
        ),
      ).toBe(false);
      for (const n of model.layout.sidewalks)
        expect(Math.hypot(n.x - s.x, n.z - s.z)).toBeGreaterThanOrEqual(STASHES.hidden);
      for (const o of spots) if (o !== s) expect(Math.hypot(o.x - s.x, o.z - s.z)).toBeGreaterThan(40);
    }
  });

  it('is the same for a seed and differs between seeds', () => {
    expect(placeStashes(model, 74613)).toEqual(spots);
    expect(placeStashes(model, 1)).not.toEqual(spots);
  });

  it('keeps found stashes in a bitset and unlocks rewards at milestones', () => {
    let words: number[] = [];
    words = withStash(words, 0);
    words = withStash(words, 33);
    words = withStash(words, 49);
    expect(stashFound(words, 0)).toBe(true);
    expect(stashFound(words, 1)).toBe(false);
    expect(stashFound(words, 33)).toBe(true);
    expect(stashCount(words, 50)).toBe(3);
    expect(words.every((w) => w >= 0)).toBe(true);
    expect(stashUnlocks(STASH_REWARDS, 9)).toEqual([]);
    expect(stashUnlocks(STASH_REWARDS, 25).map((r) => r.weapon)).toEqual(['pistol', 'smg']);
    expect(stashMilestone(STASH_REWARDS, 30)?.weapon).toBe('shotgun');
    expect(stashMilestone(STASH_REWARDS, 31)).toBeNull();
    expect(STASH_REWARDS[STASH_REWARDS.length - 1].count).toBe(STASHES.count);
  });
});

describe('Export Board', () => {
  const models: ExportModel[] = [
    { id: 'a', value: 1000, colours: [1, 2] },
    { id: 'b', value: 500, colours: [3] },
    { id: 'c', value: 800, colours: [4, 5] },
    { id: 'd', value: 2000, colours: [6] },
    { id: 'e', value: 700, colours: [] },
  ];

  it('posts a seeded list of different models', () => {
    const one = new ExportBoard(models, 7);
    const two = new ExportBoard(models, 7);
    expect(one.wants).toEqual(two.wants);
    expect(one.wants.length).toBe(EXPORT.slots);
    expect(new Set(one.wants.map((w) => w.model)).size).toBe(EXPORT.slots);
    for (const w of one.wants) {
      const m = models.find((x) => x.id === w.model) as ExportModel;
      if (w.colour !== null) expect(m.colours).toContain(w.colour);
      expect(w.payout).toBeGreaterThanOrEqual(m.value);
    }
  });

  it('matches model and colour, pays once, and posts a new round when the board is done', () => {
    const board = new ExportBoard(models, 11);
    expect(board.match('zzz', 1)).toBe(-1);
    const first = board.wants[0];
    const wrongColour = first.colour === null ? -1 : first.colour + 100;
    if (first.colour !== null) expect(board.match(first.model, wrongColour)).toBe(-1);
    const i = board.match(first.model, first.colour ?? 12345);
    expect(i).toBe(0);
    expect(board.deliver(i)).toBe(first.payout);
    expect(board.deliver(i)).toBe(0);
    expect(board.match(first.model, first.colour ?? 12345)).toBe(-1);
    const round = board.round;
    for (let k = 1; k < EXPORT.slots; k++) board.deliver(k);
    expect(board.round).toBe(round + 1);
    expect(board.delivered).toBe(EXPORT.slots);
    expect(board.wants.every((w) => !w.done)).toBe(true);
  });

  it('restores a saved round', () => {
    const board = new ExportBoard(models, 3);
    board.deliver(1);
    board.deliver(2);
    const copy = new ExportBoard(models, 3);
    copy.restore(board.round, board.doneMask, board.delivered);
    expect(copy.wants).toEqual(board.wants);
    expect(copy.delivered).toBe(2);
  });
});

describe('colourName', () => {
  it('names paints plainly', async () => {
    const { colourName } = await import('./export-board');
    expect(colourName(0xf2f2f2)).toBe('white');
    expect(colourName(0x111111)).toBe('black');
    expect(colourName(0xc8102e)).toBe('red');
    expect(colourName(0x0f4c81)).toBe('blue');
  });
});
