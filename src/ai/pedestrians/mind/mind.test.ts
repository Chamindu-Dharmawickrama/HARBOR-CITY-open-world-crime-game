import { describe, expect, it } from 'vitest';
import { randomAppearance } from '../../../characters/rig/appearance';
import { REACTION_TABLE } from '../../../content/reactions';
import { STIMULI } from '../../../content/senses';
import { Rng } from '../../../core/rng';
import { Memory } from '../../senses/memory';
import { StimulusBoard, type StimulusKind } from '../../senses/stimulus';
import { characterFor } from './character';
import { HOLD, Mind, type Decision } from './mind';
import type { Reaction, Situation } from './reactions';
import type { Traits } from './traits';

const looks = new Rng('people');
const PEOPLE = Array.from({ length: 1000 }, () => characterFor(randomAppearance(looks)));

interface Scene {
  kind: StimulusKind;
  distance: number;
  strength?: number;
  /** Only heard, from behind a corner. */
  heard?: boolean;
  judge?: (s: Situation) => void;
}

/** What one person decides about one thing. */
function decide(character: (typeof PEOPLE)[number], scene: Scene): Decision | null {
  const memory = new Memory();
  const board = new StimulusBoard(STIMULI);
  const s = board.raise(scene.kind, scene.distance, 0, 0, { strength: scene.strength ?? 1 });
  memory.take(s, scene.heard !== true, 0, 0).noticed = true;
  const judge = (x: Situation): void => {
    if (scene.heard) x.shelter = 0.9;
    scene.judge?.(x);
  };
  return new Mind(character, memory, new Rng('chance')).think(0, 0, 0.5, { table: REACTION_TABLE, judge });
}

/** Shares of the reactions among 1,000 people. */
function shares(scene: Scene, people = PEOPLE): Partial<Record<Reaction, number>> {
  const out: Partial<Record<Reaction, number>> = {};
  for (const c of people) {
    const r = decide(c, scene)?.reaction;
    if (r) out[r] = (out[r] ?? 0) + 1 / people.length;
  }
  return out;
}

const sum = (s: Partial<Record<Reaction, number>>, ...of: Reaction[]): number =>
  of.reduce((n, r) => n + (s[r] ?? 0), 0);
const having = (test: (t: Traits) => boolean): typeof PEOPLE => PEOPLE.filter((c) => test(c.traits));

const HURT = (s: Situation): void => void (s.need = 1);

describe('REG-N01: people differ', () => {
  it('the same person has the same character, and characters spread over the whole range', () => {
    const a = randomAppearance(new Rng('someone'));
    expect(characterFor(a)).toEqual(characterFor({ ...a }));
    for (const trait of ['nervous', 'curious', 'helpful', 'bold', 'alert'] as const) {
      const values = PEOPLE.map((c) => c.traits[trait]).sort((x, y) => x - y);
      expect(values[100], trait).toBeLessThan(0.3);
      expect(values[900], trait).toBeGreaterThan(0.7);
    }
  });

  const scenes: Record<string, Scene> = {
    'a crash': { kind: 'crash', distance: 20 },
    'somebody lying there': { kind: 'body', distance: 10, judge: HURT },
    'a fight': { kind: 'fight', distance: 8, judge: (s) => void (s.blame = 0.75) },
    'a fire': { kind: 'fire', distance: 25 },
  };
  for (const [name, scene] of Object.entries(scenes)) {
    it(`${name} makes them do at least four different things, none of them everybody`, () => {
      const s = shares(scene);
      const common = Object.values(s).filter((n) => n >= 0.05);
      expect(common.length, JSON.stringify(s)).toBeGreaterThanOrEqual(4);
      expect(Math.max(...common)).toBeLessThan(0.6);
    });
  }

  it('character shows: the curious film, the helpful help, the bold confront, the nervous freeze', () => {
    const crash: Scene = { kind: 'crash', distance: 20 };
    const more = (scene: Scene, reaction: Reaction, trait: keyof Traits): void => {
      const high =
        shares(
          scene,
          having((t) => t[trait] > 0.7),
        )[reaction] ?? 0;
      const low =
        shares(
          scene,
          having((t) => t[trait] < 0.3),
        )[reaction] ?? 0;
      expect(high, `${reaction} by ${trait}`).toBeGreaterThan(low * 2 + 0.05);
    };
    more(crash, 'film', 'curious');
    more({ kind: 'body', distance: 10, judge: HURT }, 'help', 'helpful');
    more({ kind: 'fight', distance: 8, judge: (s) => void (s.blame = 0.75) }, 'confront', 'bold');
    more({ kind: 'gun', distance: 20 }, 'freeze', 'nervous');
  });
});

describe('REG-N02: the reaction fits what happened', () => {
  it('a shot near by sends people running, a distant one only turns heads', () => {
    expect(sum(shares({ kind: 'shot', distance: 20 }), 'flee', 'freeze', 'hide')).toBeGreaterThan(0.95);
    expect(shares({ kind: 'shot', distance: 40, heard: true }).hide ?? 0).toBeGreaterThan(0.1);
    expect(sum(shares({ kind: 'shot', distance: 90, heard: true }), 'flee', 'freeze')).toBeLessThan(0.05);
  });

  it('a light bump makes fewer than 10 % leave', () => {
    const s = shares({ kind: 'bump', distance: 4, judge: (x) => void (x.blame = 0.35) });
    expect(sum(s, 'flee', 'hide', 'freeze', 'stepBack')).toBeLessThan(0.1);
    expect(sum(s, 'ignore', 'look')).toBeGreaterThan(0.7);
  });

  it('nobody watches from beside a fire: they step back first, then look on from there', () => {
    expect(shares({ kind: 'fire', distance: 6 }).watch ?? 0).toBeLessThan(0.02);
    const c = PEOPLE.find((p) => decide(p, { kind: 'fire', distance: 7 })?.reaction === 'stepBack');
    expect(c).toBeDefined();
  });

  it('where enough people watch, film and call already, others walk on', () => {
    const crowded = (s: Situation): void => {
      s.watchers = 8;
      s.filming = 4;
      s.callers = 3;
    };
    const before = shares({ kind: 'crash', distance: 20 });
    const after = shares({ kind: 'crash', distance: 20, judge: crowded });
    expect(sum(after, 'watch', 'film', 'call')).toBeLessThan(sum(before, 'watch', 'film', 'call') / 2);
  });
});

describe('making up one’s mind', () => {
  /** Five minutes of a bad day: all kinds of things happen at all distances. */
  const day = (seed: string): { at: number; reaction: Reaction; changed: boolean }[] => {
    const rng = new Rng(`day:${seed}`);
    const board = new StimulusBoard(STIMULI);
    const memory = new Memory();
    const mind = new Mind(PEOPLE[Math.floor(rng.next() * 1000)], memory, new Rng(`mind:${seed}`));
    const kinds = Object.keys(STIMULI) as StimulusKind[];
    const out: { at: number; reaction: Reaction; changed: boolean }[] = [];
    for (let t = 0; t < 300; t += 0.2) {
      if (rng.chance(0.15)) {
        const s = board.raise(rng.pick(kinds), rng.range(-50, 50), 0, rng.range(-50, 50));
        memory.take(s, rng.chance(0.7), t, t).noticed = true;
      }
      const changes = mind.changes;
      const d = mind.think(0, 0, t, { table: REACTION_TABLE, judge: () => undefined });
      if (d) out.push({ at: t, reaction: d.reaction, changed: mind.changes > changes });
      if (mind.reaction && t >= mind.until) mind.finish();
      board.update(t, 0.2);
    }
    return out;
  };

  it('happens at most once in two seconds', () => {
    let changes = 0;
    for (let i = 0; i < 40; i++) {
      const at = day(String(i))
        .filter((d) => d.changed)
        .map((d) => d.at);
      changes += at.length;
      for (let k = 1; k < at.length; k++) expect(at[k] - at[k - 1]).toBeGreaterThanOrEqual(HOLD - 1e-6);
    }
    expect(changes).toBeGreaterThan(20);
  });

  it('comes out the same way every time (PB-18)', () => {
    expect(day('again')).toEqual(day('again'));
  });
});
