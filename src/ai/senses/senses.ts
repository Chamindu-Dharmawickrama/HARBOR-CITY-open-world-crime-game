import { clamp } from '../../core/math';
import type { Rng } from '../../core/rng';
import type { Impression, Memory } from './memory';
import { WATCH_EVERY, type Stimulus, type StimulusBoard } from './stimulus';

export const SENSES = {
  /** People notice what happens within this angle on either side of where they look (rad). */
  halfView: 1.75,
  /** Share of the daylight range that is left in full darkness, for things that do not shine. */
  darkness: 0.4,
  /** A wall in between leaves this share of the distance at which a sound is heard. */
  wall: 0.5,
  /** Height of the eyes above the feet (m). */
  eyes: 1.6,
  /** Shortest and longest time from the event to being aware of it (s). */
  soonest: 0.2,
  latest: 1.5,
  /** What is seen registers sooner than a noise that has to be placed first (s): the least, and what chance adds. */
  seen: [0.2, 0.75],
  heard: [0.35, 0.85],
  speedOfSound: 343,
  /** At most this many lines of sight are tested per step; the others wait for the next one. */
  raysPerStep: 20,
} as const;

/** Somebody with eyes and ears. */
export interface Observer {
  readonly memory: Memory;
  readonly rng: Rng;
  /** Feet. */
  readonly pos: Readonly<{ x: number; y: number; z: number }>;
  /** Where the head looks (rad; 0 = +Z). */
  readonly gaze: number;
  /** Entity: nobody notices what they do or suffer themselves. */
  readonly self: number;
  /** 0 = lost in thought … 1 = wide awake. */
  readonly alertness: number;
  /** Lying unconscious or in a fall, they notice nothing. */
  readonly awake: boolean;
}

/** Whether a sound carries as far as `distance` (a wall in between dampens it). */
export function hears(s: Stimulus, distance: number, wall: boolean): boolean {
  const range = s.def.loudness * s.strength * (wall ? SENSES.wall : 1);
  return distance <= range;
}

/** Whether something could be seen from a distance and an angle to the direction of view (without walls). */
export function inView(s: Stimulus, distance: number, angle: number, light: number): boolean {
  if (angle > SENSES.halfView) return false;
  const dim = s.def.glows ? 1 : SENSES.darkness + (1 - SENSES.darkness) * clamp(light, 0, 1);
  return distance <= s.def.visible * s.strength * dim;
}

/** Seconds from the event to being aware of it. `chance` 0..1. */
export function reactionDelay(seen: boolean, distance: number, alertness: number, chance: number): number {
  const [least, spread] = seen ? SENSES.seen : SENSES.heard;
  const travel = seen ? 0 : distance / SENSES.speedOfSound;
  return clamp(least + travel + spread * chance * (1.25 - 0.5 * alertness), SENSES.soonest, SENSES.latest);
}

export interface SensesDeps {
  board: StimulusBoard;
  people: readonly Observer[];
  /** Nothing solid between two points. */
  clear: (ax: number, ay: number, az: number, bx: number, by: number, bz: number) => boolean;
  /** 0 = darkest night, 1 = daylight. */
  light: () => number;
  /** Someone has become aware of something, or (`again`) it goes on and reaches them again. */
  notice: (who: Observer, what: Impression, again: boolean) => void;
}

/**
 * What people see and hear. Each stimulus is offered to everyone within its reach several times per second.
 * Those who could see it need a free line of sight; behind a wall it can only be heard, and not as far. It takes them
 * a moment to become aware of it. Who only heard something may see it later, once they have turned round.
 */
export class Senses {
  /** Lines of sight tested in the last step, and the most in any (probe). */
  rays = 0;
  mostRays = 0;
  /** Pairs that wait for a line of sight. */
  private readonly who: (Observer | null)[] = [];
  private readonly what: number[] = [];
  private head = 0;
  private turn = 0;

  constructor(private readonly deps: SensesDeps) {}

  update(time: number, dt: number): void {
    const { board, people } = this.deps;
    board.update(time, dt);
    this.rays = 0;
    this.turn = (this.turn + 1) % Math.round(WATCH_EVERY / dt);
    const light = this.deps.light();
    for (let i = 0; i < board.active.length; i++) {
      const s = board.active[i];
      // New ones at once, those that go on in turns.
      if (s.raised < time - 1.5 * dt && (s.id + this.turn) % Math.round(WATCH_EVERY / dt) !== 0) continue;
      for (const p of people) this.offer(p, s, time, light);
    }
    this.look(time, light);
    for (const p of people) this.becomeAware(p, time);
  }

  /** Forgets who waits for a line of sight to somebody who has left. */
  forget(who: Observer): void {
    for (let i = this.head; i < this.who.length; i++) if (this.who[i] === who) this.who[i] = null;
  }

  /** A stimulus reaches a person, or it needs a line of sight to say so. */
  private offer(p: Observer, s: Stimulus, time: number, light: number): void {
    if (!p.awake || s.source === p.self || s.victim === p.self) return;
    const d = Math.hypot(s.x - p.pos.x, s.z - p.pos.z, s.y - p.pos.y);
    const known = p.memory.find(s.id);
    if (known?.seen) {
      // They know about it: only news is that it goes on.
      if (s.raised > known.last && (hears(s, d, true) || inView(s, d, this.angleTo(p, s), light)))
        this.reaches(p, s, true, d, time);
      return;
    }
    const loud = hears(s, d, false);
    const visible = inView(s, d, this.angleTo(p, s), light);
    if (!loud && !visible) return;
    if (!visible && hears(s, d, true)) {
      if (!known || s.raised > known.last) this.reaches(p, s, false, d, time);
      return;
    }
    if (known && !visible) return;
    this.who.push(p);
    this.what.push(s.id);
  }

  /** Works off the pairs that need a line of sight, a limited number per step. */
  private look(time: number, light: number): void {
    const { board, clear } = this.deps;
    while (this.head < this.who.length && this.rays < SENSES.raysPerStep) {
      const p = this.who[this.head];
      const id = this.what[this.head];
      this.head++;
      const s = p && board.active.find((a) => a.id === id);
      if (!p?.awake || !s || p.memory.find(id)?.seen) continue;
      const { x, y, z } = p.pos;
      this.rays++;
      const free = clear(x, y + SENSES.eyes, z, s.x, s.y + s.def.height, s.z);
      const d = Math.hypot(s.x - x, s.z - z, s.y - y);
      if (free && inView(s, d, this.angleTo(p, s), light)) this.reaches(p, s, true, d, time);
      else if (hears(s, d, !free) && !p.memory.find(id)) this.reaches(p, s, false, d, time);
    }
    if (this.head === this.who.length) {
      this.head = 0;
      this.who.length = 0;
      this.what.length = 0;
    }
    this.mostRays = Math.max(this.mostRays, this.rays);
  }

  private reaches(p: Observer, s: Stimulus, seen: boolean, distance: number, time: number): void {
    const { memory } = p;
    let m = memory.find(s.id);
    if (m && (m.seen || !seen)) {
      memory.refresh(m, s, time);
      if (m.noticed) this.deps.notice(p, m, true);
      return;
    }
    const cause = m ?? memory.sameCause(s);
    if (cause?.noticed) {
      // Heard before and seen now, or the next burst of the same shooter.
      cause.id = s.id;
      cause.seen ||= seen;
      memory.refresh(cause, s, time);
      this.deps.notice(p, cause, true);
      return;
    }
    const aware = time + reactionDelay(seen, distance, p.alertness, p.rng.next());
    m = cause;
    if (!m) memory.take(s, seen, time, aware);
    else {
      m.id = s.id;
      m.seen ||= seen;
      m.aware = Math.min(m.aware, aware);
      memory.refresh(m, s, time);
    }
  }

  private becomeAware(p: Observer, time: number): void {
    for (const m of p.memory.impressions) {
      if (m.id === 0 || m.noticed || m.aware > time) continue;
      m.noticed = true;
      if (p.awake) this.deps.notice(p, m, false);
    }
  }

  /** Angle between where they look and the place of the stimulus (rad). */
  private angleTo(p: Observer, s: Stimulus): number {
    const dx = s.x - p.pos.x;
    const dz = s.z - p.pos.z;
    const d = Math.hypot(dx, dz);
    if (d < 0.5) return 0;
    return Math.acos(clamp((dx * Math.sin(p.gaze) + dz * Math.cos(p.gaze)) / d, -1, 1));
  }
}
