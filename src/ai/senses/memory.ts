import type { Stimulus, StimulusDef, StimulusKind } from './stimulus';

/** What one person knows about one thing that happened. */
export interface Impression {
  /** The stimulus (0 = this place in the memory is free). */
  id: number;
  kind: StimulusKind;
  def: StimulusDef;
  /** Where they believe it is: where they last saw or heard it. */
  x: number;
  y: number;
  z: number;
  strength: number;
  source: number;
  victim: number;
  /** Seen with their own eyes; else only heard. */
  seen: boolean;
  /** When it reached them, when they become aware of it, and when it last reached them (simulated s). */
  sensed: number;
  aware: number;
  last: number;
  /** They have become aware of it. */
  noticed: boolean;
  /** They have done about it what they were going to do. */
  dealt: boolean;
  /** They have stepped back from it. */
  backedOff: boolean;
}

/** So many things are kept in mind at once; the least important one makes room. */
const PLACES = 8;
/** Forgotten this long after they last saw or heard it (s). */
export const FORGET_AFTER = 90;

const NOTHING: StimulusDef = {
  loudness: 0,
  visible: 0,
  threat: 0,
  reach: 0,
  interest: 0,
  lasts: 0,
  height: 0,
};

/** The short memory of one person: a fixed number of impressions. */
export class Memory {
  readonly impressions: readonly Impression[] = Array.from({ length: PLACES }, blank);

  find(stimulus: number): Impression | null {
    for (const m of this.impressions) if (m.id === stimulus) return m;
    return null;
  }

  /** The same person at the same thing a little earlier: the next burst of a shooter is no news. */
  sameCause(s: Stimulus): Impression | null {
    if (s.source < 0) return null;
    for (const m of this.impressions) if (m.id > 0 && m.kind === s.kind && m.source === s.source) return m;
    return null;
  }

  /** They have become aware of something of this kind (`seen`: with their own eyes). */
  knows(kind: StimulusKind, seen = false): boolean {
    return this.impressions.some((m) => m.id > 0 && m.kind === kind && m.noticed && (m.seen || !seen));
  }

  /** Takes in a stimulus that reached them now and of which they become aware at `aware`. */
  take(s: Stimulus, seen: boolean, now: number, aware: number): Impression {
    let m = this.impressions[0];
    let least = Infinity;
    for (const place of this.impressions) {
      const worth = place.id === 0 ? -Infinity : place.last + 30 * (place.def.threat + place.def.interest);
      if (worth >= least) continue;
      least = worth;
      m = place;
    }
    m.id = s.id;
    m.kind = s.kind;
    m.def = s.def;
    m.source = s.source;
    m.sensed = now;
    m.aware = aware;
    m.noticed = false;
    m.dealt = false;
    m.backedOff = false;
    m.seen = seen;
    this.refresh(m, s, now);
    return m;
  }

  /** The same thing reaches them again. */
  refresh(m: Impression, s: Stimulus, now: number): void {
    m.x = s.x;
    m.y = s.y;
    m.z = s.z;
    m.strength = s.strength;
    m.victim = s.victim;
    m.last = now;
  }

  /** Drops what happened too long ago. */
  fade(now: number): void {
    for (const m of this.impressions) if (m.id > 0 && now - m.last > FORGET_AFTER) m.id = 0;
  }

  clear(): void {
    for (const m of this.impressions) m.id = 0;
  }
}

function blank(): Impression {
  return {
    id: 0,
    kind: 'shot',
    def: NOTHING,
    x: 0,
    y: 0,
    z: 0,
    strength: 0,
    source: -1,
    victim: -1,
    seen: false,
    sensed: 0,
    aware: 0,
    last: 0,
    noticed: false,
    dealt: false,
    backedOff: false,
  };
}
