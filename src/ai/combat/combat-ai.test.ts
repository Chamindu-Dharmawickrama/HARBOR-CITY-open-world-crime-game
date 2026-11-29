import { describe, expect, it } from 'vitest';
import { COVER, CoverIndex, coverFromBox, coverFromFootprint, type CoverPoint } from './cover-points';
import { bearingFrom, rankCover, scoreCover, type CoverSearch } from './cover-scoring';
import { Morale, MORALE } from './morale';
import { Awareness, footstepRange, noticeRate, PERCEPTION, type SightSample } from './perception';
import { chooseTactic, emptyScores, emptyTacticContext, scoreTactics } from './tactics';

const sight = (over: Partial<SightSample> = {}): SightSample => ({
  lineOfSight: true,
  distance: 10,
  angle: 0,
  crouched: false,
  speed: 0,
  light: 1,
  ...over,
});

/** Seconds of constant sight until spotted. */
function timeToNotice(s: SightSample): number {
  const a = new Awareness();
  let t = 0;
  while (!a.spotted && t < 60) {
    a.see(1 / 60, s, 0, 0, 0);
    t += 1 / 60;
  }
  return t;
}

describe('perception', () => {
  it('notices faster up close, in daylight, standing tall and moving', () => {
    const near = timeToNotice(sight({ distance: 5 }));
    const far = timeToNotice(sight({ distance: 30 }));
    expect(near).toBeLessThan(1);
    expect(far).toBeGreaterThan(near * 3);
    expect(timeToNotice(sight({ light: 0.1 }))).toBeGreaterThan(timeToNotice(sight()) * 1.5);
    expect(timeToNotice(sight({ crouched: true }))).toBeGreaterThan(timeToNotice(sight()) * 1.5);
    expect(timeToNotice(sight({ speed: 4 }))).toBeLessThan(timeToNotice(sight()));
    expect(timeToNotice(sight({ angle: 1.4 }))).toBeGreaterThan(timeToNotice(sight()) * 2);
  });

  it('sees nothing behind, through walls or beyond range (shorter at night)', () => {
    expect(noticeRate(sight({ angle: 2.5 }))).toBe(0);
    expect(noticeRate(sight({ lineOfSight: false }))).toBe(0);
    expect(noticeRate(sight({ distance: PERCEPTION.range + 1 }))).toBe(0);
    expect(noticeRate(sight({ distance: 35, light: 0 }))).toBe(0);
    expect(noticeRate(sight({ distance: 35, light: 1 }))).toBeGreaterThan(0);
  });

  it('awareness fades if the glimpse was short; memory keeps the last position', () => {
    const a = new Awareness();
    for (let i = 0; i < 20; i++) a.see(1 / 60, sight({ distance: 25 }), 1, 0, 2);
    const glimpse = a.level;
    expect(glimpse).toBeGreaterThan(0);
    expect(a.spotted).toBe(false);
    for (let i = 0; i < 300; i++) a.see(1 / 60, sight({ lineOfSight: false }), 0, 0, 0);
    expect(a.level).toBeLessThan(glimpse);
    // Spotted: tracked while seen, remembered after.
    a.alert(5, 0, 5);
    a.see(1 / 60, sight({ distance: 8 }), 6, 0, 7);
    expect(a.visible).toBe(true);
    expect(a.last).toEqual({ x: 6, y: 0, z: 7 });
    for (let i = 0; i < 120; i++) a.see(1 / 60, sight({ lineOfSight: false }), 9, 0, 9);
    expect(a.visible).toBe(false);
    expect(a.spotted).toBe(true);
    expect(a.last).toEqual({ x: 6, y: 0, z: 7 });
    expect(a.sinceSeen).toBeCloseTo(2, 1);
  });

  it('hearing raises awareness and gives a position, short of spotting', () => {
    const a = new Awareness();
    a.hear(3, 0, 4, 1);
    expect(a.known).toBe(true);
    expect(a.heard).toBe(true);
    expect(a.spotted).toBe(false);
    expect(a.level).toBeGreaterThan(0.5);
    expect(footstepRange(7, false)).toBeGreaterThan(footstepRange(4.6, false));
    expect(footstepRange(1.6, true)).toBeLessThan(footstepRange(1.6, false));
    expect(footstepRange(0, false)).toBe(0);
  });
});

describe('cover points', () => {
  it('a low crate gets spots on every face, facing into it', () => {
    const out: CoverPoint[] = [];
    coverFromBox(0, 0, 0, 1, 0.5, 0, 1, out);
    expect(out.length).toBeGreaterThanOrEqual(4);
    for (const p of out) {
      expect(p.low).toBe(true);
      // Outside the box by the offset, pointing back at it.
      expect(Math.abs(p.x) > 1 || Math.abs(p.z) > 0.5).toBe(true);
      expect(p.nx * -p.x + p.nz * -p.z).toBeGreaterThan(0);
    }
  });

  it('a tall wall gets corner spots that peek sideways past the ends', () => {
    const out: CoverPoint[] = [];
    // A 6 m wall along X, rotated 90° (so along Z).
    coverFromBox(10, 0, 0, 3, 0.2, Math.PI / 2, 2.5, out);
    expect(out.every((p) => !p.low)).toBe(true);
    // Two corners on each long face (the 0.4 m ends are too short to stand behind).
    expect(out.length).toBe(4);
    for (const p of out) {
      const peekX = p.x + p.px;
      const peekZ = p.z + p.pz;
      // Peeking moves toward (or past) the end of the wall it sits at.
      expect(Math.abs(peekZ)).toBeGreaterThanOrEqual(Math.abs(p.z) - 1e-9);
      expect(Math.hypot(p.px, p.pz)).toBeCloseTo(COVER.peek);
      void peekX;
    }
  });

  it('building corners: two peekable spots per convex corner, either winding', () => {
    const square = [
      { x: 0, z: 0 },
      { x: 10, z: 0 },
      { x: 10, z: 10 },
      { x: 0, z: 10 },
    ];
    for (const poly of [square, [...square].reverse()]) {
      const out: CoverPoint[] = [];
      coverFromFootprint(poly, 0, out);
      expect(out).toHaveLength(8);
      for (const p of out) {
        // Outside the footprint, facing it.
        const inside = p.x > 0 && p.x < 10 && p.z > 0 && p.z < 10;
        expect(inside).toBe(false);
        expect(p.nx * (5 - p.x) + p.nz * (5 - p.z)).toBeGreaterThan(0);
        // The peek step leaves the wall's line (past the corner).
        const px = p.x + p.px;
        const pz = p.z + p.pz;
        expect(px < 0 || px > 10 || pz < 0 || pz > 10).toBe(true);
      }
    }
    // A concave (L-shaped) inner corner is not used.
    const l = [
      { x: 0, z: 0 },
      { x: 10, z: 0 },
      { x: 10, z: 4 },
      { x: 4, z: 4 },
      { x: 4, z: 10 },
      { x: 0, z: 10 },
    ];
    const out: CoverPoint[] = [];
    coverFromFootprint(l, 0, out);
    expect(out).toHaveLength(10);
  });

  it('the index finds points by radius', () => {
    const index = new CoverIndex(8);
    const pts: CoverPoint[] = [];
    coverFromBox(0, 0, 0, 1, 1, 0, 1, pts);
    coverFromBox(40, 40, 0, 1, 1, 0, 1, pts);
    index.add(pts);
    const found: CoverPoint[] = [];
    index.near(0, 0, 5, found);
    expect(found.length).toBeGreaterThan(0);
    expect(found.every((p) => Math.hypot(p.x, p.z) < 5)).toBe(true);
  });
});

describe('cover scoring', () => {
  // A row of crates between the fighter (z = 20) and the threat (z = 0).
  const points: CoverPoint[] = [];
  for (const x of [-12, -6, 0, 6, 12]) coverFromBox(x, 14, 0, 1, 0.5, 0, 1, points);
  const base: CoverSearch = {
    mode: 'hold',
    x: 0,
    z: 22,
    tx: 0,
    tz: 0,
    range: 14,
    avoidBearing: 0,
    maxTravel: 30,
  };

  it('only takes spots with the obstacle between them and the threat', () => {
    for (const p of points) {
      const s = scoreCover(p, base);
      if (Number.isFinite(s)) expect(p.z).toBeGreaterThanOrEqual(14);
    }
  });

  it('holding prefers the nearest good spot at the preferred range', () => {
    const best: number[] = [];
    rankCover(points, base, 3, best, []);
    const p = points[best[0]];
    expect(Math.abs(p.x)).toBeLessThan(2);
    expect(p.z).toBeGreaterThan(14);
  });

  it('flanking swings around the threat away from the squad side', () => {
    const best: number[] = [];
    rankCover(points, { ...base, mode: 'flank', avoidBearing: bearingFrom(0, 0, 0, 22) }, 3, best, []);
    expect(best.length).toBeGreaterThan(0);
    const p = points[best[0]];
    expect(Math.abs(p.x)).toBeGreaterThanOrEqual(6);
  });

  it('retreating only takes spots farther from the threat', () => {
    const far: CoverPoint[] = [];
    coverFromBox(0, 36, 0, 1, 0.5, 0, 1, far);
    const all = [...points, ...far];
    const best: number[] = [];
    rankCover(all, { ...base, z: 16, mode: 'retreat' }, 3, best, []);
    for (const i of best) expect(all[i].z).toBeGreaterThan(30);
  });
});

describe('morale', () => {
  it('drops with damage and losses, recovers when calm, never past its cap', () => {
    const m = new Morale(0.7);
    m.damaged(0.4);
    expect(m.value).toBeCloseTo(0.7 - 0.4 * MORALE.perDamage);
    m.allyKilled(10);
    expect(m.breaking).toBe(true);
    for (let i = 0; i < 600; i++) m.step(1 / 60, 1, false, false);
    expect(m.value).toBeGreaterThan(0.11);
    for (let i = 0; i < 6000; i++) m.step(1 / 60, 0.5, false, false);
    expect(m.value).toBeCloseTo(0.7 * (0.45 + 0.55 * 0.5));
    const alone = new Morale(0.5);
    for (let i = 0; i < 600; i++) alone.step(1 / 60, 1, true, true);
    expect(alone.value).toBeLessThan(0.5 - 0.2);
  });
});

describe('tactics', () => {
  const pick = (
    over: Partial<ReturnType<typeof emptyTacticContext>>,
    current: Parameters<typeof chooseTactic>[1] = null,
  ): string | null => {
    const c = { ...emptyTacticContext(), ...over };
    const scores = emptyScores();
    scoreTactics(c, scores);
    return chooseTactic(scores, current);
  };

  it('exposed under fire → cover; in cover → peek and shoot', () => {
    expect(pick({ targetVisible: true, coverAvailable: true, suppressed: 0.6, morale: 0.6 })).toBe('cover');
    expect(pick({ targetVisible: true, inCover: true, coverAvailable: true, morale: 0.6 })).toBe('peek');
  });

  it('a target hiding for a while gets flanked (one flanker at a time) or a grenade', () => {
    const hidden = {
      inCover: true,
      coverAvailable: true,
      flankAvailable: true,
      targetHidden: 7,
      morale: 0.7,
      allies: 2,
    };
    expect(pick(hidden)).toBe('flank');
    expect(pick({ ...hidden, flankers: 1 })).toBe('peek');
    expect(pick({ ...hidden, flankers: 1, grenades: 1, distance: 18 })).toBe('grenade');
    expect(pick({ ...hidden, flankers: 1, grenades: 1, distance: 18, allyNearTarget: true })).toBe('peek');
  });

  it('low morale retreats; broken and close surrenders (if the type does)', () => {
    expect(pick({ morale: 0.25, inCover: true, coverAvailable: true, targetVisible: true })).toBe('retreat');
    expect(pick({ morale: 0.1, targetVisible: true, distance: 10 })).toBe('surrender');
    expect(pick({ morale: 0.1, targetVisible: true, distance: 10, surrenders: false })).toBe('retreat');
    expect(pick({ morale: 0.1, targetVisible: true, distance: 30 })).toBe('retreat');
  });

  it('aggressive fighters and melee fighters rush; nothing to do when the target is long gone → search', () => {
    expect(
      pick({ aggressive: true, distance: 6, targetVisible: true, morale: 0.8, coverAvailable: true }),
    ).toBe('rush');
    expect(pick({ melee: true, distance: 20, targetVisible: true })).toBe('rush');
    expect(pick({ sinceSeen: 12, targetHidden: 0, coverAvailable: false, morale: 0.7 })).toBe('search');
  });

  it('arrest orders: close in to arrest (never shoot, cover or grenade); search when the target is gone', () => {
    const exposed = { targetVisible: true, coverAvailable: true, suppressed: 0.6, morale: 0.8, grenades: 2 };
    expect(pick({ ...exposed, arrest: true })).toBe('arrest');
    expect(pick({ ...exposed, arrest: true, inCover: true, targetHidden: 9, flankAvailable: true })).toBe(
      'arrest',
    );
    expect(pick({ arrest: true, sinceSeen: 8, morale: 0.8 })).toBe('search');
    // Nerve gone: run, even under arrest orders.
    expect(pick({ ...exposed, arrest: true, morale: 0.25 })).toBe('retreat');
    // The same fighter without the orders takes cover.
    expect(pick(exposed)).toBe('cover');
  });

  it('sticks with the current tactic when scores are close', () => {
    const c = {
      ...emptyTacticContext(),
      targetVisible: true,
      inCover: true,
      coverAvailable: true,
      morale: 0.6,
    };
    const scores = emptyScores();
    scoreTactics(c, scores);
    scores.flank = scores.peek + 0.1;
    expect(chooseTactic(scores, 'peek')).toBe('peek');
    expect(chooseTactic(scores, null)).toBe('flank');
  });
});
