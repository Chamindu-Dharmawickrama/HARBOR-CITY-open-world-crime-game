/** What people can notice. A new situation is a new kind with a row of numbers (content/senses.ts). */
export type StimulusKind =
  'shot' | 'explosion' | 'crash' | 'bump' | 'struck' | 'fight' | 'horn' | 'gun' | 'fire' | 'cry' | 'body';

/** How a kind of stimulus reaches people, and what it means to them (content data). */
export interface StimulusDef {
  /** Heard in the open up to this far (m; 0 = silent). Half as far through a wall. */
  readonly loudness: number;
  /** Seen in daylight up to this far (m; 0 = nothing to see). */
  readonly visible: number;
  /** It shines: the dark does not hide it. */
  readonly glows?: boolean;
  /** How dangerous it is where it happens (0..1), and up to where people feel in danger (m). */
  readonly threat: number;
  readonly reach: number;
  /** It holds people in check rather than chasing them away (0..1). */
  readonly cows?: number;
  /** How much there is to see (0..1). */
  readonly interest: number;
  /** It can be noticed for this long after it was last raised (s). */
  readonly lasts: number;
  /** Height above the given point at which it is looked for (m). */
  readonly height: number;
}

export type StimulusTable = Readonly<Record<StimulusKind, StimulusDef>>;

/** Something that happens, or goes on, at one place. */
export interface Stimulus {
  /** Never used twice. */
  id: number;
  kind: StimulusKind;
  def: StimulusDef;
  x: number;
  y: number;
  z: number;
  /** Scales loudness, view and threat (1 = as in the table). */
  strength: number;
  /** Whoever does it and whoever suffers it (entities; −1: nobody known). */
  source: number;
  victim: number;
  /** When it began and when it was last raised (simulated s), and how often. */
  since: number;
  raised: number;
  count: number;
}

export interface StimulusOptions {
  source?: number;
  victim?: number;
  strength?: number;
}

/** What goes on for a while is asked for this often (s): fires, people lying there, drawn weapons. */
export const WATCH_EVERY = 0.25;
/** The same thing raised again within this distance of the last time stays one stimulus (m). */
const SAME_PLACE = 5;

/**
 * Everything there is to notice right now. Single events are raised when they happen (`raise`); what goes on
 * for a while is raised again and again by whoever knows about it (`watch`). The same shooter, fire or
 * person lying there stays one stimulus, so that people react to it once.
 */
export class StimulusBoard {
  readonly active: Stimulus[] = [];
  /** Raised so far, by kind (probe). */
  readonly counts: Partial<Record<StimulusKind, number>> = {};
  private readonly spare: Stimulus[] = [];
  private readonly watchers: ((board: StimulusBoard) => void)[] = [];
  private nextId = 1;
  private time = 0;
  private wait = 0;

  constructor(readonly table: StimulusTable) {}

  /** `raise` calls back this often for what goes on for a while. */
  watch(look: (board: StimulusBoard) => void): void {
    this.watchers.push(look);
  }

  /** Something happens at (x, y, z). */
  raise(
    kind: StimulusKind,
    x: number,
    y: number,
    z: number,
    { source = -1, victim = -1, strength = 1 }: StimulusOptions = {},
  ): Stimulus {
    let s = this.sameAs(kind, x, z, source, victim);
    if (s) {
      s.strength = Math.max(strength, s.strength * 0.9);
      if (victim >= 0) s.victim = victim;
    } else {
      s = this.spare.pop() ?? blank(this.table[kind]);
      s.id = this.nextId++;
      s.kind = kind;
      s.def = this.table[kind];
      s.strength = strength;
      s.source = source;
      s.victim = victim;
      s.since = this.time;
      s.count = 0;
      this.active.push(s);
      this.counts[kind] = (this.counts[kind] ?? 0) + 1;
    }
    s.x = x;
    s.y = y;
    s.z = z;
    s.raised = this.time;
    s.count++;
    return s;
  }

  /** Asks the watchers and drops what is over. `time`: simulated seconds. */
  update(time: number, dt: number): void {
    this.time = time;
    this.wait -= dt;
    if (this.wait <= 0) {
      this.wait += WATCH_EVERY;
      for (const look of this.watchers) look(this);
    }
    for (let i = this.active.length - 1; i >= 0; i--) {
      const s = this.active[i];
      if (time - s.raised <= s.def.lasts) continue;
      this.active.splice(i, 1);
      this.spare.push(s);
    }
  }

  clear(): void {
    this.spare.push(...this.active);
    this.active.length = 0;
  }

  /** By whoever does it, else by whoever suffers it, else by the place. */
  private sameAs(kind: StimulusKind, x: number, z: number, source: number, victim: number): Stimulus | null {
    for (const s of this.active) {
      if (s.kind !== kind || s.source !== source) continue;
      if (source >= 0) return s;
      if (s.victim !== victim) continue;
      if (victim >= 0 || (s.x - x) ** 2 + (s.z - z) ** 2 < SAME_PLACE ** 2) return s;
    }
    return null;
  }
}

function blank(def: StimulusDef): Stimulus {
  return {
    id: 0,
    kind: 'shot',
    def,
    x: 0,
    y: 0,
    z: 0,
    strength: 1,
    source: -1,
    victim: -1,
    since: 0,
    raised: 0,
    count: 0,
  };
}
