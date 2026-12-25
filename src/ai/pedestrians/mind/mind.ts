import { clamp01 } from '../../../core/math';
import type { Rng } from '../../../core/rng';
import type { Impression, Memory } from '../../senses/memory';
import {
  appealOf,
  emptySituation,
  FEARFUL,
  REACTIONS,
  type Reaction,
  type ReactionTable,
  type Situation,
} from './reactions';
import type { Character } from './character';

/** Nobody changes their mind sooner than this (s). */
export const HOLD = 2;
/** Another reaction has to be this much better than the present one. */
const FIRM = 0.15;
/** Fear fades this long after the last sign of danger (s), interest a little later. */
const CALM_AFTER = 9;
const BORED_AFTER = 14;
/** Something they are done with frightens them again from this danger on. */
const SETTLED = 0.3;
/** Below this nothing is worth a thought. */
const FAINT = 0.04;

/** How dangerous something is at a distance from it (0..1). */
export function dangerOf(m: Impression, distance: number, now: number): number {
  const reach = Math.max(0.1, m.def.reach * m.strength);
  const u = distance / reach;
  const near = u <= 1 ? 1 - 0.5 * u * u : Math.max(0, (0.5 * (2.2 - u)) / 1.2);
  return (
    clamp01(m.def.threat * Math.min(1, m.strength) * near) * fading(now - m.last, m.def.lasts, CALM_AFTER)
  );
}

/** How much there is to see at a distance (0..1); what was only heard is half as interesting. */
export function interestOf(m: Impression, distance: number, now: number): number {
  if (m.dealt) return 0;
  const far = Math.max(1, m.def.visible * 0.55);
  const near = distance <= far ? 1 : Math.max(0.3, far / distance);
  return m.def.interest * near * (m.seen ? 1 : 0.55) * fading(now - m.last, m.def.lasts, BORED_AFTER);
}

function fading(age: number, lasts: number, seconds: number): number {
  return age <= lasts + 1 ? 1 : Math.exp(-(age - lasts - 1) / seconds);
}

/** What the mind has to ask the world. */
export interface MindDeps {
  table: ReactionTable;
  /** Completes a situation about `focus`: who is hurt, who is to blame, cover, what others do. */
  judge: (situation: Situation, focus: Impression) => void;
}

/** A decision, for the overlay and the tests. */
export interface Decision {
  reaction: Reaction;
  focus: Impression;
  score: number;
}

/**
 * What one person makes of what they have noticed. Everything they know adds up to a danger; the most striking
 * thing is what they react to. Each reaction gets a score from the situation, their traits and habits, and the best one wins.
 * The same person in the same situation decides the same way.
 */
export class Mind {
  /** What they are doing about it (null: nothing on their mind). */
  reaction: Reaction | null = null;
  focus: Impression | null = null;
  /** When they decided, and until when it takes (simulated s). */
  since = -Infinity;
  until = 0;
  score = 0;
  /** Changes of mind so far: from one reaction to another before the first was over. */
  changes = 0;
  readonly situation = emptySituation();
  /** Until then nothing makes them think again (simulated s). */
  private set = -Infinity;

  constructor(
    readonly character: Character,
    private readonly memory: Memory,
    private readonly rng: Rng,
  ) {}

  /** Out of fear they do not think about anything else. */
  get afraid(): boolean {
    return this.reaction !== null && FEARFUL.has(this.reaction);
  }

  /** Thinks it over at (x, z). Returns a decision when there is a new one. */
  think(x: number, z: number, now: number, deps: MindDeps): Decision | null {
    if (now < this.set) return null;
    const { situation: s, reaction, memory } = this;
    let calm = 1;
    let focus: Impression | null = null;
    let most = FAINT;
    s.interest = 0;
    for (const m of memory.impressions) {
      if (m.id === 0 || !m.noticed) continue;
      const d = Math.hypot(m.x - x, m.z - z);
      const danger = dangerOf(m, d, now);
      const interest = interestOf(m, d, now);
      calm *= 1 - danger;
      const weight = 2 * danger + interest;
      if (weight <= most) continue;
      most = weight;
      focus = m;
      s.interest = interest;
      s.cowed = (m.def.cows ?? 0) * danger;
      s.backedOff = m.backedOff;
      s.seen = m.seen;
    }
    s.danger = 1 - calm;
    if (!focus || (focus.dealt && s.danger < SETTLED)) return null;
    // A mind that is made up stays so for a while.
    const busy = reaction !== null && now < this.until;
    if (busy && now - this.since < HOLD) return null;
    s.need = 0;
    s.blame = 0;
    s.shelter = 0;
    s.watchers = s.filming = s.callers = s.helpers = s.confronting = 0;
    deps.judge(s, focus);

    let best: Reaction = 'ignore';
    let score = -Infinity;
    for (const r of REACTIONS) {
      let v = appealOf(r, s, this.character.traits, deps.table);
      if (v <= 0) continue;
      v += this.character.habits[r] + (busy && r === reaction ? FIRM : 0);
      if (v <= score) continue;
      score = v;
      best = r;
    }
    if (busy && best === reaction) return null;
    if (busy) this.changes++;
    const [least, longest] = deps.table[best].seconds;
    this.reaction = best;
    this.focus = focus;
    this.since = now;
    this.until = now + least + (longest - least) * this.rng.next();
    this.score = score;
    return { reaction: best, focus, score };
  }

  /** Done with it: it is nothing to look at any more. Whoever only stepped back looks at it again from there. */
  finish(): void {
    if (this.focus && this.reaction === 'stepBack' && !this.focus.backedOff) this.focus.backedOff = true;
    else if (this.focus) this.focus.dealt = true;
    this.reaction = null;
    this.focus = null;
  }

  /** Something else decided for them (a car came). */
  interrupt(): void {
    this.reaction = null;
    this.focus = null;
  }

  /** Somebody attacks them: until then they do nothing but run. */
  mustRun(until: number): void {
    this.reaction = 'flee';
    this.focus = null;
    this.set = until;
    this.until = until;
  }
}
